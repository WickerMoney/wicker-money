import { unitsToMoney } from '@wickermoney/plugin-sdk/money'
import { buildPayoffPlan, STRATEGIES, whatIfLumpSum, whatIfPutHere, type PlanResponse, type PutHereResult, type Strategy, type WhatIfResult } from '../../shared/index.js'
import { MAX_ACTIVE_DEBTS, MAX_LUMP_SUMS } from '../constants.js'
import type { DebtRepositories } from '../repository/DebtRepositories.js'
import type { DebtRow } from '../repository/DebtRow.js'
import type { DebtUnitOfWork } from '../repository/DebtUnitOfWork.js'
import type { NewLumpSum } from '../repository/NewLumpSum.js'
import type { AccountSuggestion } from './AccountSuggestion.js'
import type { Clock } from './Clock.js'
import type { Debt } from './Debt.js'
import { checkLumpSum } from './checkLumpSum.js'
import { checkTimeline } from './checkTimeline.js'
import { DebtPayoffError } from './DebtPayoffError.js'
import type { DebtChanges, NewDebtInput } from './DebtFields.js'
import { isConstraintError } from './isConstraintError.js'
import type { LumpSum } from './LumpSum.js'
import type { LumpSumFields } from './LumpSumFields.js'
import type { PlanRequest } from './PlanRequest.js'
import type { PutHereRequest } from './PutHereRequest.js'
import type { Settings, SettingsChanges } from './Settings.js'
import { todayIn } from './todayIn.js'
import { toDebt } from './toDebt.js'
import { toLumpSum, toLumpSumInput } from './toLumpSum.js'
import type { WhatIfRequest } from './WhatIfRequest.js'

/** The name of the unique index that allows one active debt per account. */
const ONE_PER_ACCOUNT = 'ux_debts_user_account_active'

/** What a person gets before they have saved a choice: the cheapest strategy and no extra. */
const DEFAULT_STRATEGY: Strategy = 'avalanche'
const NO_EXTRA = unitsToMoney(0n)

/** The id the candidate of a what-if carries; a saved lump sum's id is a UUID, so it cannot clash. */
const WHAT_IF_ID = 'what-if'

/** Account types a debt can track. */
const LIABILITY_TYPES: readonly string[] = ['credit_card', 'loan']

/**
 * Debts, the plan settings and the payoff plan.
 *
 * Business rules only: what may be linked, how many debts, what a plan
 * defaults to. SQL lives in the repositories and the arithmetic in the shared
 * strategy module, so this class can be tested with in-memory repositories.
 */
export class DebtPayoffService {
  /**
   * @param uow - Opens a transaction as a user and hands out the repositories.
   * @param now - The current instant; defaults to the real clock.
   */
  constructor(
    private readonly uow: DebtUnitOfWork,
    private readonly now: Clock = () => new Date(),
  ) {}

  /**
   * Lists the user's debts in their own order.
   *
   * @param userId - The signed-in user.
   * @param includeArchived - Whether archived debts are listed too.
   * @returns The debts.
   */
  listDebts(userId: string, includeArchived: boolean): Promise<Debt[]> {
    return this.uow.run(userId, async ({ debts }) => (await debts.list(includeArchived)).map(toDebt))
  }

  /**
   * @param userId - The signed-in user.
   * @param id - The debt's id.
   * @returns The debt.
   * @throws {DebtPayoffError} `404 not_found` if the user has no such debt, which includes another user's.
   */
  getDebt(userId: string, id: string): Promise<Debt> {
    return this.uow.run(userId, async ({ debts }) => {
      const row = await debts.find(id)
      if (row === undefined) throw DebtPayoffError.debtNotFound()
      return toDebt(row)
    })
  }

  /**
   * Adds a debt.
   *
   * @param userId - The signed-in user.
   * @param input - The debt. Amounts are validated decimal strings.
   * @returns The debt as saved.
   * @throws {DebtPayoffError} `400 bad_account` if `accountId` is not one of
   *   the user's loan or credit card accounts, `409 account_already_linked` if
   *   another active debt already tracks it, `409 too_many_debts` at the limit.
   */
  createDebt(userId: string, input: NewDebtInput): Promise<Debt> {
    return this.uow.run(userId, async (repos) => {
      const archived = input.archived ?? false
      if (!archived) await this.requireRoom(repos)
      const accountId = input.accountId ?? null
      if (accountId !== null) await this.requireLinkableAccount(repos, accountId)
      const timeline = {
        repaymentStartsOn: input.repaymentStartsOn ?? null,
        promoApr: input.promoApr ?? null,
        promoEndsOn: input.promoEndsOn ?? null,
        promoDeferredInterest: input.promoDeferredInterest ?? false,
        promoInterestBase: input.promoInterestBase ?? 'original',
        compounding: input.compounding ?? 'monthly',
      } as const
      checkTimeline(timeline)

      const row = await this.linking(() =>
        repos.debts.insert({
          name: input.name,
          balance: input.balance,
          apr: input.apr,
          minimumPayment: input.minimumPayment,
          accountId,
          sortOrder: input.sortOrder,
          archived,
          included: input.included ?? true,
          extraPayment: input.extraPayment ?? NO_EXTRA,
          ...timeline,
        }),
      )
      if (row === undefined) throw new DebtPayoffError('The debt could not be saved.', 500, 'not_saved')
      return toDebt(row)
    })
  }

  /**
   * Changes a debt. Fields not sent keep their value; `accountId: null` removes the link.
   *
   * @param userId - The signed-in user.
   * @param id - The debt's id.
   * @param changes - What to change.
   * @returns The debt as saved.
   * @throws {DebtPayoffError} `404 not_found`, and as {@link createDebt} for the account and the limit (the limit applies when un-archiving).
   */
  updateDebt(userId: string, id: string, changes: DebtChanges): Promise<Debt> {
    return this.uow.run(userId, async (repos) => {
      const current = await repos.debts.findForUpdate(id)
      if (current === undefined) throw DebtPayoffError.debtNotFound()

      const accountId = changes.accountId === undefined ? current.account_id : changes.accountId
      const archived = changes.archived ?? current.archived
      if (accountId !== null && accountId !== current.account_id) {
        await this.requireLinkableAccount(repos, accountId)
      }
      if (current.archived && !archived) await this.requireRoom(repos)
      const timeline = {
        repaymentStartsOn: changes.repaymentStartsOn === undefined ? current.repayment_starts_on : changes.repaymentStartsOn,
        promoApr: changes.promoApr === undefined ? current.promo_apr : changes.promoApr,
        promoEndsOn: changes.promoEndsOn === undefined ? current.promo_ends_on : changes.promoEndsOn,
        promoDeferredInterest: changes.promoDeferredInterest ?? current.promo_deferred_interest,
        promoInterestBase: changes.promoInterestBase ?? current.promo_interest_base,
        compounding: changes.compounding ?? current.compounding,
      } as const
      checkTimeline(timeline)

      const row = await this.linking(() =>
        repos.debts.replace(id, {
          name: changes.name ?? current.name,
          balance: changes.balance ?? current.balance,
          apr: changes.apr ?? current.apr,
          minimumPayment: changes.minimumPayment ?? current.minimum_payment,
          accountId,
          sortOrder: changes.sortOrder ?? current.sort_order,
          archived,
          included: changes.included ?? current.included,
          extraPayment: changes.extraPayment ?? current.extra_payment,
          ...timeline,
        }),
      )
      if (row === undefined) throw DebtPayoffError.debtNotFound()
      return toDebt(row)
    })
  }

  /**
   * Puts the user's debts that are not archived in a new order, in one write.
   *
   * The list must be exactly those debts, each once: the order is the whole
   * list or nothing, so a client that is out of date (a debt added or removed
   * elsewhere) is told rather than half-applied. Positions become `0..n-1`,
   * which also removes any repeated positions an explicit `sortOrder` left.
   * Archived debts are not touched. Another person's debt is not one of the
   * user's, so it is refused as unknown, the same as an id that does not exist.
   *
   * @param userId - The signed-in user.
   * @param ids - The debts' ids, first in line first.
   * @returns The user's debts that are not archived, in their new order.
   * @throws {DebtPayoffError} `400` on the `ids` field: `duplicate_debt`,
   *   `unknown_debt` or `missing_debt`.
   */
  reorderDebts(userId: string, ids: readonly string[]): Promise<Debt[]> {
    return this.uow.run(userId, async ({ debts }) => {
      const mine = await debts.list(false)
      const known = new Set(mine.map((row) => row.id))
      const seen = new Set<string>()
      for (const id of ids) {
        if (seen.has(id)) throw DebtPayoffError.field('ids', 'Send each debt once.', 'duplicate_debt')
        seen.add(id)
        if (!known.has(id)) throw DebtPayoffError.field('ids', 'Send only your own debts that are not archived.', 'unknown_debt')
      }
      if (seen.size !== known.size) throw DebtPayoffError.field('ids', 'Send every debt that is not archived.', 'missing_debt')

      if (ids.length > 0) await debts.reorder(ids)
      return (await debts.list(false)).map(toDebt)
    })
  }

  /**
   * Deletes a debt.
   *
   * @param userId - The signed-in user.
   * @param id - The debt's id.
   * @returns `{ removed: 1 }`.
   * @throws {DebtPayoffError} `404 not_found` if the user has no such debt.
   */
  deleteDebt(userId: string, id: string): Promise<{ removed: number }> {
    return this.uow.run(userId, async ({ debts }) => {
      const removed = await debts.delete(id)
      if (removed === 0) throw DebtPayoffError.debtNotFound()
      return { removed }
    })
  }

  /**
   * @param userId - The signed-in user.
   * @returns The saved settings, or the defaults (`saved: false`) before any are saved.
   */
  getSettings(userId: string): Promise<Settings> {
    return this.uow.run(userId, ({ settings }) => this.currentSettings(settings))
  }

  /**
   * Saves the plan settings. Fields not sent keep their value.
   *
   * @param userId - The signed-in user.
   * @param changes - What to change.
   * @returns The settings as saved.
   */
  saveSettings(userId: string, changes: SettingsChanges): Promise<Settings> {
    return this.uow.run(userId, async ({ settings }) => {
      const current = await this.currentSettings(settings)
      const saved = await settings.save(
        changes.extraPayment ?? current.extraPayment,
        changes.strategy ?? current.strategy,
      )
      if (saved === undefined) throw new DebtPayoffError('The settings could not be saved.', 500, 'not_saved')
      return { extraPayment: saved.extra_payment, strategy: asStrategy(saved.strategy), saved: true }
    })
  }

  /**
   * Lists the user's lump sums, soonest first.
   *
   * @param userId - The signed-in user.
   * @returns The lump sums, each with its allocations. Past-dated ones are included: the person can still see and remove them.
   */
  listLumpSums(userId: string): Promise<LumpSum[]> {
    return this.uow.run(userId, async ({ lumpSums }) => (await lumpSums.list()).map(toLumpSum))
  }

  /**
   * Adds a lump sum.
   *
   * @param userId - The signed-in user.
   * @param fields - The lump sum. Amounts are validated decimal strings.
   * @returns The lump sum as saved.
   * @throws {DebtPayoffError} `400` on `allocations` (see {@link checkLumpSum}),
   *   `409 too_many_lump_sums` at the limit.
   */
  createLumpSum(userId: string, fields: LumpSumFields): Promise<LumpSum> {
    return this.uow.run(userId, async ({ debts, lumpSums }) => {
      if ((await lumpSums.count()) >= MAX_LUMP_SUMS) {
        throw new DebtPayoffError(
          `You can have up to ${MAX_LUMP_SUMS} lump sums. Remove one that has passed to make room.`,
          409,
          'too_many_lump_sums',
        )
      }
      checkLumpSum(fields, await this.ownDebtIds(debts))
      return toLumpSum(await lumpSums.insert(newLumpSum(fields)))
    })
  }

  /**
   * Replaces a lump sum's date, amount, note and allocations.
   *
   * @param userId - The signed-in user.
   * @param id - The lump sum's id.
   * @param fields - What it becomes.
   * @returns The lump sum as saved.
   * @throws {DebtPayoffError} `404 not_found` if the user has no such lump sum, which includes another user's; `400` as {@link createLumpSum}.
   */
  updateLumpSum(userId: string, id: string, fields: LumpSumFields): Promise<LumpSum> {
    return this.uow.run(userId, async ({ debts, lumpSums }) => {
      if ((await lumpSums.find(id)) === undefined) throw DebtPayoffError.lumpSumNotFound()
      checkLumpSum(fields, await this.ownDebtIds(debts))
      const saved = await lumpSums.replace(id, newLumpSum(fields))
      if (saved === undefined) throw DebtPayoffError.lumpSumNotFound()
      return toLumpSum(saved)
    })
  }

  /**
   * Deletes a lump sum and its allocations.
   *
   * @param userId - The signed-in user.
   * @param id - The lump sum's id.
   * @returns `{ removed: 1 }`.
   * @throws {DebtPayoffError} `404 not_found` if the user has no such lump sum.
   */
  deleteLumpSum(userId: string, id: string): Promise<{ removed: number }> {
    return this.uow.run(userId, async ({ lumpSums }) => {
      const removed = await lumpSums.delete(id)
      if (removed === 0) throw DebtPayoffError.lumpSumNotFound()
      return { removed }
    })
  }

  /**
   * Builds the payoff plan for the user's active debts that are in the plan.
   *
   * A debt the person switched out of the plan is not in the simulation, the
   * totals, the minimums-only comparison, the pool or the debt-free date; it
   * is listed in `excludedDebts` so the page can say what the date leaves out.
   * Archived debts are neither in the plan nor listed. The person's lump sums
   * are applied on their dates; a past-dated one is ignored and reported in
   * the plan's `lumpSums`, which is absent when the person has none.
   *
   * Three reads at most, in one transaction, however many debts and lump sums
   * there are: the debts, the lump sums with their allocations, and the saved
   * settings only when the request leaves out the strategy or the extra.
   *
   * @param userId - The signed-in user.
   * @param request - What the plan is asked for; anything left out comes from the saved settings.
   * @returns The plan, dated from today in the request's time zone.
   */
  getPlan(userId: string, request: PlanRequest): Promise<PlanResponse> {
    return this.uow.run(userId, async ({ debts, lumpSums, settings }) => {
      const rows = await debts.list(false)
      const lumps = await lumpSums.list()
      const needsSettings = request.strategy === undefined || request.extraPayment === undefined
      const saved = needsSettings ? await this.currentSettings(settings) : undefined
      const plan = buildPayoffPlan(
        rows.filter((row) => row.included).map(toDebtInput),
        {
          strategy: request.strategy ?? saved?.strategy ?? DEFAULT_STRATEGY,
          extraPayment: request.extraPayment ?? saved?.extraPayment ?? NO_EXTRA,
          startDate: todayIn(request.timezone, this.now()),
          ...(lumps.length === 0 ? {} : { lumpSums: lumps.map(toLumpSumInput) }),
        },
      )
      return {
        ...plan,
        excludedDebts: rows.filter((row) => !row.included).map((row) => ({ id: row.id, name: row.name })),
      }
    })
  }

  /**
   * Works out what one more lump sum would change, without saving it.
   *
   * The plan is the one {@link getPlan} would build (same debts, same saved
   * lump sums, same strategy and extra); the candidate is added to a copy and
   * the two are compared: debt-free date, months and interest saved. Nothing is
   * written, and the request is a `POST` only because its body is a lump sum.
   *
   * @param userId - The signed-in user.
   * @param request - The candidate and, optionally, the strategy, extra and time zone to plan with.
   * @returns The two scenarios and the difference.
   * @throws {DebtPayoffError} `400` on `allocations` (see {@link checkLumpSum}).
   */
  whatIf(userId: string, request: WhatIfRequest): Promise<WhatIfResult> {
    return this.uow.run(userId, async ({ debts, lumpSums, settings }) => {
      const owned = await debts.list(true)
      checkLumpSum(request.candidate, new Set(owned.map((row) => row.id)))
      const lumps = await lumpSums.list()
      const needsSettings = request.strategy === undefined || request.extraPayment === undefined
      const saved = needsSettings ? await this.currentSettings(settings) : undefined
      return whatIfLumpSum(
        owned.filter((row) => !row.archived && row.included).map(toDebtInput),
        {
          strategy: request.strategy ?? saved?.strategy ?? DEFAULT_STRATEGY,
          extraPayment: request.extraPayment ?? saved?.extraPayment ?? NO_EXTRA,
          startDate: todayIn(request.timezone, this.now()),
          lumpSums: lumps.map(toLumpSumInput),
        },
        {
          id: WHAT_IF_ID,
          onDate: request.candidate.onDate,
          amount: request.candidate.amount,
          allocations: request.candidate.allocations ?? [],
        },
      )
    })
  }

  /**
   * Works out what putting an amount on one debt would change, every month or
   * once, without saving it.
   *
   * The plan is the one {@link getPlan} would build, and the comparison is
   * {@link whatIfPutHere}'s over it, so the answer is what saving the same
   * thing would give. The debt must be one the plan contains: an archived debt
   * or one switched out of the plan has no plan to compare against.
   *
   * @param userId - The signed-in user.
   * @param request - The debt, the amount and how it is paid, and optionally the strategy, extra and time zone to plan with.
   * @returns The two scenarios, the difference and when the debt is cleared in each.
   * @throws {DebtPayoffError} `404 not_found` if the user has no such debt (another user's included);
   *   `409 debt_archived` or `409 debt_not_in_plan`; `400 invalid_amount` for an amount the engine cannot take.
   */
  putHere(userId: string, request: PutHereRequest): Promise<PutHereResult> {
    return this.uow.run(userId, async ({ debts, lumpSums, settings }) => {
      const owned = await debts.list(true)
      const target = owned.find((row) => row.id === request.debtId)
      if (target === undefined) throw DebtPayoffError.debtNotFound()
      if (target.archived) {
        throw new DebtPayoffError('An archived debt is not in any plan, so there is nothing to compare with.', 409, 'debt_archived')
      }
      if (!target.included) {
        throw new DebtPayoffError('That debt is left out of the plan. Put it back in the plan to see what this would change.', 409, 'debt_not_in_plan')
      }
      const lumps = await lumpSums.list()
      const needsSettings = request.strategy === undefined || request.extraPayment === undefined
      const saved = needsSettings ? await this.currentSettings(settings) : undefined
      const options = {
        strategy: request.strategy ?? saved?.strategy ?? DEFAULT_STRATEGY,
        extraPayment: request.extraPayment ?? saved?.extraPayment ?? NO_EXTRA,
        startDate: todayIn(request.timezone, this.now()),
        lumpSums: lumps.map(toLumpSumInput),
      }
      const inPlan = owned.filter((row) => !row.archived && row.included).map(toDebtInput)
      try {
        return whatIfPutHere(inPlan, options, request.mode === 'once'
          ? { kind: 'once', debtId: request.debtId, amount: request.amount, onDate: request.onDate }
          : { kind: 'monthly', debtId: request.debtId, amount: request.amount })
      } catch (error) {
        // The only input the schema cannot bound is the sum of the debt's own extra and this amount.
        if (error instanceof RangeError) throw DebtPayoffError.field('amount', 'That amount is too large.', 'invalid_amount')
        throw error
      }
    })
  }

  /**
   * Lists the loan and credit card accounts a debt could be started from.
   *
   * @param userId - The signed-in user.
   * @returns Those accounts that are not archived, each with the debt already tracking it, if any.
   */
  listAccountSuggestions(userId: string): Promise<AccountSuggestion[]> {
    return this.uow.run(userId, async ({ accounts }) =>
      (await accounts.listLiabilities()).map((a) => ({
        id: a.id, name: a.name, accountType: a.account_type, debtId: a.debt_id,
      })),
    )
  }

  /** The saved settings, or the defaults. */
  private async currentSettings(settings: DebtRepositories['settings']): Promise<Settings> {
    const row = await settings.get()
    return row === undefined
      ? { extraPayment: NO_EXTRA, strategy: DEFAULT_STRATEGY, saved: false }
      : { extraPayment: row.extra_payment, strategy: asStrategy(row.strategy), saved: true }
  }

  /** The ids of every debt the person has, archived included: an allocation may name any of them. */
  private async ownDebtIds(debts: DebtRepositories['debts']): Promise<Set<string>> {
    return new Set((await debts.list(true)).map((row) => row.id))
  }

  /** Refuses another active debt past {@link MAX_ACTIVE_DEBTS}. */
  private async requireRoom({ debts }: DebtRepositories): Promise<void> {
    if ((await debts.countActive()) >= MAX_ACTIVE_DEBTS) {
      throw new DebtPayoffError(
        `You can have up to ${MAX_ACTIVE_DEBTS} debts that are not archived. Archive one that is paid off to make room.`,
        409,
        'too_many_debts',
      )
    }
  }

  /**
   * Checks that an account is one of the user's own, not archived, and a loan
   * or credit card.
   *
   * The type is checked here rather than by a constraint because an account's
   * type can be changed later and lives in a table the plugin does not own.
   */
  private async requireLinkableAccount({ accounts }: DebtRepositories, accountId: string): Promise<void> {
    const account = await accounts.find(accountId)
    if (account === undefined || account.archived) {
      throw DebtPayoffError.field('accountId', 'Choose one of your loan or credit card accounts.', 'bad_account')
    }
    if (!LIABILITY_TYPES.includes(account.account_type)) {
      throw DebtPayoffError.field('accountId', 'Only a loan or credit card account can be linked.', 'bad_account')
    }
  }

  /** Runs a write and turns the one-debt-per-account violation into its own error. */
  private async linking<T>(write: () => Promise<T>): Promise<T> {
    try {
      return await write()
    } catch (error) {
      if (isConstraintError(error, '23505', ONE_PER_ACCOUNT)) {
        throw DebtPayoffError.field('accountId', 'That account already has a debt.', 'account_already_linked', 409)
      }
      throw error
    }
  }
}

/** The repository form of a lump sum's fields, with the defaults filled in. */
function newLumpSum(fields: LumpSumFields): NewLumpSum {
  return {
    onDate: fields.onDate,
    amount: fields.amount,
    note: fields.note ?? '',
    allocations: fields.allocations ?? [],
  }
}

/** Narrows a stored strategy, which the database constrains to the two known values. */
function asStrategy(value: string): Strategy {
  const found = STRATEGIES.find((s) => s === value)
  if (found === undefined) throw new Error(`Unknown stored strategy: ${value}`)
  return found
}

/** A debt row as the strategy engine's input. */
function toDebtInput(row: DebtRow) {
  return {
    id: row.id,
    name: row.name,
    balance: row.balance,
    apr: row.apr,
    minimumPayment: row.minimum_payment,
    extraPayment: row.extra_payment,
    repaymentStartsOn: row.repayment_starts_on,
    promoApr: row.promo_apr,
    promoEndsOn: row.promo_ends_on,
    promoDeferredInterest: row.promo_deferred_interest,
    promoInterestBase: row.promo_interest_base,
    compounding: row.compounding,
  }
}
