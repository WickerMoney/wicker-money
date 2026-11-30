import { unitsToMoney } from '@wickermoney/plugin-sdk/money'
import { buildPayoffPlan, STRATEGIES, whatIfLumpSum, whatIfPutHere, type DebtInput, type EstimatedBalanceNote, type PlanResponse, type PutHereResult, type Strategy, type WhatIfResult } from '../../shared/index.js'
import { MAX_ACTIVE_DEBTS, MAX_LUMP_SUMS } from '../constants.js'
import type { DebtRepositories } from '../repository/DebtRepositories.js'
import type { DebtRow } from '../repository/DebtRow.js'
import type { DebtUnitOfWork } from '../repository/DebtUnitOfWork.js'
import type { NewLumpSum } from '../repository/NewLumpSum.js'
import type { AccountSuggestion } from './AccountSuggestion.js'
import type { Clock } from './Clock.js'
import type { Debt } from './Debt.js'
import type { DebtEstimate } from './DebtEstimate.js'
import { checkPaymentSource } from './checkPaymentSource.js'
import { estimateDebts } from './estimateDebts.js'
import type { PaymentOptions } from './PaymentOptions.js'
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
   * Lists the user's debts in their own order, each with its estimate when it has a payment source.
   *
   * @param userId - The signed-in user.
   * @param includeArchived - Whether archived debts are listed too (they have no estimate).
   * @param timezone - The IANA zone that decides what today is, which the estimate counts up to.
   * @returns The debts. The estimates carry counts but not the payments themselves; see {@link getDebt}.
   */
  listDebts(userId: string, includeArchived: boolean, timezone: string = 'UTC'): Promise<Debt[]> {
    return this.uow.run(userId, async ({ debts, payments }) => {
      const rows = await debts.list(includeArchived)
      const estimates = await estimateDebts(payments, rows.filter((row) => !row.archived), todayIn(timezone, this.now()), false)
      return rows.map((row) => toDebt(row, estimates.get(row.id) ?? null))
    })
  }

  /**
   * @param userId - The signed-in user.
   * @param id - The debt's id.
   * @param timezone - The IANA zone that decides what today is.
   * @returns The debt, with its estimate in full (every payment counted, the occurrences nobody settled) when it has a payment source.
   * @throws {DebtPayoffError} `404 not_found` if the user has no such debt, which includes another user's.
   */
  getDebt(userId: string, id: string, timezone: string = 'UTC'): Promise<Debt> {
    return this.uow.run(userId, async (repos) => {
      const row = await repos.debts.find(id)
      if (row === undefined) throw DebtPayoffError.debtNotFound()
      return this.withEstimate(repos, row, timezone)
    })
  }

  /**
   * What the person can choose as a payment source: their enabled expense
   * categories and their recurring bills, each with the debts that already use it.
   *
   * @param userId - The signed-in user.
   * @returns The categories (by name, a child after its parent) and the bills (by name).
   */
  paymentOptions(userId: string): Promise<PaymentOptions> {
    return this.uow.run(userId, async ({ debts, payments }) => {
      const active = (await debts.list(false)).filter((row) => row.payment_source !== 'none')
      const users = (pick: (row: DebtRow) => string | null): Map<string, Array<{ debtId: string; name: string }>> => {
        const map = new Map<string, Array<{ debtId: string; name: string }>>()
        for (const row of active) {
          const id = pick(row)
          if (id !== null) map.set(id, [...(map.get(id) ?? []), { debtId: row.id, name: row.name }])
        }
        return map
      }
      const byCategory = users((row) => (row.payment_source === 'category' ? row.payment_category_id : null))
      const byBill = users((row) => (row.payment_source === 'recurring_item' ? row.payment_recurring_item_id : null))
      return {
        categories: (await payments.listCategories()).map((c) => ({
          id: c.id, name: c.name, parentName: c.parent_name, usedBy: byCategory.get(c.id) ?? [],
        })),
        bills: (await payments.listBills()).map((b) => ({
          id: b.id, name: b.name, frequency: b.frequency, amount: b.amount, categoryName: b.category_name,
          endDate: b.end_date, usedBy: byBill.get(b.id) ?? [],
        })),
      }
    })
  }

  /**
   * Adds a debt.
   *
   * @param userId - The signed-in user.
   * @param input - The debt. Amounts are validated decimal strings.
   * @param timezone - The IANA zone that decides what today is: the date the balance is true as of.
   * @returns The debt as saved.
   * @throws {DebtPayoffError} `400 bad_account` if `accountId` is not one of
   *   the user's loan or credit card accounts, `400` on a payment source field
   *   (see {@link checkPaymentSource}), `409 account_already_linked` if
   *   another active debt already tracks it, `409 too_many_debts` at the limit.
   */
  createDebt(userId: string, input: NewDebtInput, timezone: string = 'UTC'): Promise<Debt> {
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
      const source = await checkPaymentSource(repos.payments, {
        paymentSource: input.paymentSource ?? 'none',
        paymentCategoryId: input.paymentCategoryId ?? null,
        paymentMerchantContains: input.paymentMerchantContains ?? null,
        paymentRecurringItemId: input.paymentRecurringItemId ?? null,
      })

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
          ...source,
          balanceAsOf: todayIn(timezone, this.now()),
        }),
      )
      if (row === undefined) throw new DebtPayoffError('The debt could not be saved.', 500, 'not_saved')
      return this.withEstimate(repos, row, timezone)
    })
  }

  /**
   * Changes a debt. Fields not sent keep their value; `accountId: null` removes the link.
   *
   * **Sending `balance` is Reconcile.** It writes the balance and sets the date
   * it is true as of to the person's today, which is the anchor the estimate
   * counts forward from, so the estimate restarts from what the person just
   * said. A change that leaves `balance` out keeps the balance and its date.
   * `paymentSource` replaces the whole source, with the fields it needs.
   *
   * @param userId - The signed-in user.
   * @param id - The debt's id.
   * @param changes - What to change.
   * @param timezone - The IANA zone that decides what today is, for a Reconcile.
   * @returns The debt as saved.
   * @throws {DebtPayoffError} `404 not_found`, and as {@link createDebt} for the account, the payment source and the limit (the limit applies when un-archiving).
   */
  updateDebt(userId: string, id: string, changes: DebtChanges, timezone: string = 'UTC'): Promise<Debt> {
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
      const source = changes.paymentSource === undefined
        ? {
            paymentSource: current.payment_source, paymentCategoryId: current.payment_category_id,
            paymentMerchantContains: current.payment_merchant_contains, paymentRecurringItemId: current.payment_recurring_item_id,
          }
        : await checkPaymentSource(repos.payments, {
            paymentSource: changes.paymentSource,
            paymentCategoryId: changes.paymentCategoryId ?? null,
            paymentMerchantContains: changes.paymentMerchantContains ?? null,
            paymentRecurringItemId: changes.paymentRecurringItemId ?? null,
          })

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
          ...source,
          balanceAsOf: changes.balance === undefined ? current.balance_as_of : todayIn(timezone, this.now()),
        }),
      )
      if (row === undefined) throw DebtPayoffError.debtNotFound()
      return this.withEstimate(repos, row, timezone)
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
   * @param timezone - The IANA zone that decides what today is, for the estimates in the answer.
   * @returns The user's debts that are not archived, in their new order, with their estimates.
   * @throws {DebtPayoffError} `400` on the `ids` field: `duplicate_debt`,
   *   `unknown_debt` or `missing_debt`.
   */
  reorderDebts(userId: string, ids: readonly string[], timezone: string = 'UTC'): Promise<Debt[]> {
    return this.uow.run(userId, async ({ debts, payments }) => {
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
      const rows = await debts.list(false)
      const estimates = await estimateDebts(payments, rows, todayIn(timezone, this.now()), false)
      return rows.map((row) => toDebt(row, estimates.get(row.id) ?? null))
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
   * A debt with a payment source starts from its estimated balance (see
   * {@link estimateDebts}), and the plan lists those in `estimatedBalances`;
   * every other debt starts from its stored balance, so a person with no
   * payment source gets the plan they always got, byte for byte.
   *
   * Three reads at most for such a person, in one transaction, however many
   * debts and lump sums there are: the debts, the lump sums with their
   * allocations, and the saved settings only when the request leaves out the
   * strategy or the extra. A payment source adds at most four more, however
   * many debts have one.
   *
   * @param userId - The signed-in user.
   * @param request - What the plan is asked for; anything left out comes from the saved settings.
   * @returns The plan, dated from today in the request's time zone.
   */
  getPlan(userId: string, request: PlanRequest): Promise<PlanResponse> {
    return this.uow.run(userId, async ({ debts, lumpSums, settings, payments }) => {
      const rows = await debts.list(false)
      const today = todayIn(request.timezone, this.now())
      const estimates = await estimateDebts(payments, rows, today, false)
      const lumps = await lumpSums.list()
      const needsSettings = request.strategy === undefined || request.extraPayment === undefined
      const saved = needsSettings ? await this.currentSettings(settings) : undefined
      const included = rows.filter((row) => row.included)
      const plan = buildPayoffPlan(
        included.map((row) => toDebtInput(row, estimates.get(row.id))),
        {
          strategy: request.strategy ?? saved?.strategy ?? DEFAULT_STRATEGY,
          extraPayment: request.extraPayment ?? saved?.extraPayment ?? NO_EXTRA,
          startDate: today,
          ...(lumps.length === 0 ? {} : { lumpSums: lumps.map(toLumpSumInput) }),
        },
      )
      const notes: EstimatedBalanceNote[] = included.flatMap((row) => {
        const estimate = estimates.get(row.id)
        return estimate?.estimated === true
          ? [{ debtId: row.id, storedBalance: row.balance, estimatedBalance: estimate.estimatedBalance, balanceAsOf: estimate.balanceAsOf }]
          : []
      })
      return {
        ...plan,
        excludedDebts: rows.filter((row) => !row.included).map((row) => ({ id: row.id, name: row.name })),
        ...(notes.length === 0 ? {} : { estimatedBalances: notes }),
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
    return this.uow.run(userId, async ({ debts, lumpSums, settings, payments }) => {
      const owned = await debts.list(true)
      checkLumpSum(request.candidate, new Set(owned.map((row) => row.id)))
      const today = todayIn(request.timezone, this.now())
      const estimates = await estimateDebts(payments, owned.filter((row) => !row.archived), today, false)
      const lumps = await lumpSums.list()
      const needsSettings = request.strategy === undefined || request.extraPayment === undefined
      const saved = needsSettings ? await this.currentSettings(settings) : undefined
      return whatIfLumpSum(
        owned.filter((row) => !row.archived && row.included).map((row) => toDebtInput(row, estimates.get(row.id))),
        {
          strategy: request.strategy ?? saved?.strategy ?? DEFAULT_STRATEGY,
          extraPayment: request.extraPayment ?? saved?.extraPayment ?? NO_EXTRA,
          startDate: today,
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
    return this.uow.run(userId, async ({ debts, lumpSums, settings, payments }) => {
      const owned = await debts.list(true)
      const target = owned.find((row) => row.id === request.debtId)
      if (target === undefined) throw DebtPayoffError.debtNotFound()
      if (target.archived) {
        throw new DebtPayoffError('An archived debt is not in any plan, so there is nothing to compare with.', 409, 'debt_archived')
      }
      if (!target.included) {
        throw new DebtPayoffError('That debt is left out of the plan. Put it back in the plan to see what this would change.', 409, 'debt_not_in_plan')
      }
      const today = todayIn(request.timezone, this.now())
      const estimates = await estimateDebts(payments, owned.filter((row) => !row.archived), today, false)
      const lumps = await lumpSums.list()
      const needsSettings = request.strategy === undefined || request.extraPayment === undefined
      const saved = needsSettings ? await this.currentSettings(settings) : undefined
      const options = {
        strategy: request.strategy ?? saved?.strategy ?? DEFAULT_STRATEGY,
        extraPayment: request.extraPayment ?? saved?.extraPayment ?? NO_EXTRA,
        startDate: today,
        lumpSums: lumps.map(toLumpSumInput),
      }
      const inPlan = owned.filter((row) => !row.archived && row.included).map((row) => toDebtInput(row, estimates.get(row.id)))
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

  /**
   * A debt with its estimate in full. The overlap between debts is decided
   * across every active debt, so the others are read too; an archived debt has
   * no estimate and reads nothing more.
   */
  private async withEstimate(repos: DebtRepositories, row: DebtRow, timezone: string): Promise<Debt> {
    if (row.archived) return toDebt(row)
    const active = await repos.debts.list(false)
    const estimates = await estimateDebts(repos.payments, active, todayIn(timezone, this.now()), true)
    return toDebt(row, estimates.get(row.id) ?? null)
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

/**
 * A debt row as the strategy engine's input. A debt with an estimate starts
 * from it; every other debt starts from its stored balance.
 */
function toDebtInput(row: DebtRow, estimate?: DebtEstimate): DebtInput {
  return {
    id: row.id,
    name: row.name,
    balance: estimate?.estimated === true ? estimate.estimatedBalance : row.balance,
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
