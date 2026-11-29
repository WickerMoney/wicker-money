import { addDays } from '@wickermoney/plugin-sdk/date'
import { moneyToUnits, unitsToMoney } from '@wickermoney/plugin-sdk/money'
import {
  buildPeriodSummary, categoryLines, compare, defaultAccountRole, foldMerchants, leftOverOf, merchantKey,
  PeriodError, resolvePeriod, ROLE_ACCOUNT_TYPES, runwayOf, runwayWindowFrom, shortfallOf, suggestMerges, sum, todayIn,
  type AccountRole, type AliasMatchType, type CategoryRole, type MerchantAlias, type MerchantsResponse, type PeriodPreset,
  type PurchasesResponse, type ResolvedPeriod, type RoleAccount, type RoleCategory, type RolesResponse, type SummaryResponse,
} from '../../shared/index.js'
import { DEFAULT_PURCHASES, MAX_ALIASES, MAX_PURCHASES } from '../constants.js'
import type { ReportsRepository, ReportsUnitOfWork } from '../repository/ReportsRepository.js'
import type { Clock } from './Clock.js'
import { isConstraintError } from './isConstraintError.js'
import { ReportsError } from './ReportsError.js'

/** What a request that names a period carries. */
export interface PeriodQuery {
  readonly preset: PeriodPreset
  readonly from?: string
  readonly to?: string
  /** The person's IANA time zone, which decides what today is. */
  readonly timezone: string
}

/** The most groups, and the most spellings of each, a merchants answer carries. */
const MAX_GROUPS = 100
const MAX_VARIANTS = 5

/** The report logic: figures from the ledger, the roles and aliases that shape them. */
export class ReportsService {
  /**
   * @param uow - Opens one transaction as one user.
   * @param now - The current instant; defaults to the real clock.
   */
  constructor(private readonly uow: ReportsUnitOfWork, private readonly now: Clock = () => new Date()) {}

  private resolve(query: PeriodQuery): ResolvedPeriod {
    try {
      return resolvePeriod(
        { preset: query.preset, ...(query.from === undefined ? {} : { from: query.from }), ...(query.to === undefined ? {} : { to: query.to }) },
        todayIn(query.timezone, this.now()),
      )
    } catch (error) {
      if (error instanceof PeriodError) throw ReportsError.field(error.field, error.message, error.code)
      throw error
    }
  }

  /**
   * The period summary: income, spending, debt payments, left over, Saved,
   * Sinking funds and the emergency runway, with the same figures for the
   * period before and the comparison between them.
   *
   * @param userId - The person.
   * @param query - The period and time zone.
   * @returns The summary.
   * @throws {ReportsError} `400` for a period that is not valid.
   */
  async summary(userId: string, query: PeriodQuery): Promise<SummaryResponse> {
    const { preset, today, period, prior } = this.resolve(query)
    return this.uow.run(userId, async (repo) => {
      const curParts = await repo.partRows(period.from, period.to)
      const prevParts = await repo.partRows(prior.from, prior.to)
      const curAccounts = await repo.savedRows(period.from, period.to)
      const prevAccounts = await repo.savedRows(prior.from, prior.to)
      const current = buildPeriodSummary(period, curParts, curAccounts)
      const previous = buildPeriodSummary(prior, prevParts, prevAccounts)

      const withdrawals = sum(current.sinkingFunds.map((f) => f.moneyOut))
      const spending = current.totals.spending
      const adjustment = moneyToUnits(withdrawals) < moneyToUnits(spending) ? withdrawals : spending
      const adjusted = moneyToUnits(adjustment) > 0n ? adjustment : unitsToMoney(0n)

      const hasActivity = (rows: readonly { activity: number }[]) => rows.some((a) => a.activity > 0)
      return {
        preset,
        today,
        current,
        previous,
        comparison: {
          income: compare(current.totals.income, previous.totals.income),
          spending: compare(current.totals.spending, previous.totals.spending),
          debtPayments: compare(current.totals.debtPayments, previous.totals.debtPayments),
          leftOver: compare(current.totals.leftOver, previous.totals.leftOver),
          saved: compare(current.saved.net, previous.saved.net),
        },
        categories: categoryLines(curParts, prevParts),
        shortfall: shortfallOf(current.totals.leftOver, current.saved.withdrawalsOut),
        sinking: {
          withdrawals,
          adjustment: adjusted,
          leftOverExcluding: leftOverOf(current.totals.income, unitsToMoney(moneyToUnits(spending) - moneyToUnits(adjusted)), current.totals.debtPayments),
        },
        runway: await this.runway(repo, period.to, today),
        hasData: curParts.length > 0 || prevParts.length > 0 || hasActivity(curAccounts) || hasActivity(prevAccounts),
      }
    })
  }

  /**
   * The runway as of the end of the period, or of today if the period runs on.
   *
   * No emergency fund account means no further query; with one, the average
   * is over the twelve months before that day, or fewer if the history is
   * shorter (see `runwayOf`).
   */
  private async runway(repo: ReportsRepository, periodEnd: string, today: string) {
    const tomorrow = addDays(today, 1)
    const asOf = periodEnd < tomorrow ? periodEnd : tomorrow
    const fund = await repo.emergencyFund(asOf)
    const first = fund.accounts === 0 ? null : await repo.firstTransactionDate()
    let outflow = unitsToMoney(0n)
    if (fund.accounts > 0) {
      const from = runwayWindowFrom(asOf, first)
      if (from < asOf) {
        const rows = await repo.partRows(from, asOf)
        outflow = sum(rows.filter((r) => r.bucket !== 'income').map((r) => r.total))
      }
    }
    return runwayOf({ emergencyAccounts: fund.accounts, balance: fund.balance, outflow, asOf, firstTransaction: first })
  }

  /**
   * Where the money went, grouped by merchant: normalized keys, then the
   * person's aliases, and the merges worth suggesting.
   *
   * @param userId - The person.
   * @param query - The period and time zone.
   * @returns The 100 largest groups, the total across all of them, and suggestions.
   * @throws {ReportsError} `400` for a period that is not valid.
   */
  async merchants(userId: string, query: PeriodQuery): Promise<MerchantsResponse> {
    const { period } = this.resolve(query)
    return this.uow.run(userId, async (repo) => {
      const rows = await repo.merchantRows(period.from, period.to)
      const aliases = await repo.listAliases()
      const groups = foldMerchants(rows, aliases)
      return {
        period,
        total: sum(groups.map((g) => g.total)),
        groups: groups.slice(0, MAX_GROUPS).map((g) => ({ ...g, variants: g.variants.slice(0, MAX_VARIANTS) })),
        distinctMerchants: rows.length,
        suggestions: suggestMerges(groups),
      }
    })
  }

  /**
   * The largest single purchases in the period, split transactions by line.
   *
   * @param userId - The person.
   * @param query - The period and time zone.
   * @param limit - How many; defaults to 10, at most 50.
   * @param excludeRecurring - Leave out transactions matched to a recurring item.
   * @returns The purchases, largest first.
   * @throws {ReportsError} `400` for a period or limit that is not valid.
   */
  async purchases(userId: string, query: PeriodQuery, limit: number = DEFAULT_PURCHASES, excludeRecurring = false): Promise<PurchasesResponse> {
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_PURCHASES) {
      throw ReportsError.field('limit', `Ask for between 1 and ${MAX_PURCHASES}.`, 'bad_limit')
    }
    const { period } = this.resolve(query)
    return this.uow.run(userId, async (repo) => ({
      period, limit, excludeRecurring, purchases: await repo.purchases(period.from, period.to, limit, excludeRecurring),
    }))
  }

  /** The accounts and expense categories with the role each has. */
  async roles(userId: string): Promise<RolesResponse> {
    return this.uow.run(userId, async (repo) => ({
      accounts: (await repo.listAccounts()).map((a): RoleAccount => {
        const canHaveRole = (ROLE_ACCOUNT_TYPES as readonly string[]).includes(a.accountType)
        return {
          id: a.id, name: a.name, accountType: a.accountType, canHaveRole,
          role: canHaveRole ? a.storedRole ?? defaultAccountRole(a.accountType) : null,
          isDefault: canHaveRole && a.storedRole === null,
        }
      }),
      categories: (await repo.listCategories()).map((c): RoleCategory => ({ ...c })),
    }))
  }

  /**
   * Gives an account a role, or puts it back on its default.
   *
   * @param userId - The person.
   * @param accountId - The account.
   * @param role - A role, or `default` to remove the stored one.
   * @returns The account as `GET /roles` lists it.
   * @throws {ReportsError} `404` for an account the person does not have; `400 role_not_allowed` for a card, loan or investment account.
   */
  async setAccountRole(userId: string, accountId: string, role: AccountRole | 'default'): Promise<RoleAccount> {
    return this.uow.run(userId, async (repo) => {
      const account = await repo.findAccount(accountId)
      if (account === undefined) throw ReportsError.accountNotFound()
      if (!(ROLE_ACCOUNT_TYPES as readonly string[]).includes(account.accountType)) {
        throw ReportsError.field('role', 'Only checking and savings accounts can have a role in reports.', 'role_not_allowed')
      }
      const stored = role === 'default' ? null : role
      await repo.setAccountRole(accountId, stored)
      return {
        id: account.id, name: account.name, accountType: account.accountType, canHaveRole: true,
        role: stored ?? defaultAccountRole(account.accountType), isDefault: stored === null,
      }
    })
  }

  /**
   * Marks a category as everyday spending or as a debt payment.
   *
   * @param userId - The person.
   * @param categoryId - The category.
   * @param role - The role; `spending` removes the stored row.
   * @returns The category as `GET /roles` lists it.
   * @throws {ReportsError} `404` for a category the person does not have; `400 role_not_allowed` for debt payment on an income or transfer category.
   */
  async setCategoryRole(userId: string, categoryId: string, role: CategoryRole): Promise<RoleCategory> {
    return this.uow.run(userId, async (repo) => {
      const category = await repo.findCategory(categoryId)
      if (category === undefined) throw ReportsError.categoryNotFound()
      if (role === 'debt_payment' && category.kind !== 'expense') {
        throw ReportsError.field('role', 'Only an expense category can be a debt payment.', 'role_not_allowed')
      }
      await repo.setCategoryRole(categoryId, role)
      return { ...category, role }
    })
  }

  /** The person's merchant aliases, oldest first. */
  async listAliases(userId: string): Promise<MerchantAlias[]> {
    return this.uow.run(userId, (repo) => repo.listAliases())
  }

  /**
   * Adds a merchant alias.
   *
   * The pattern is stored in its comparison form (the same key a merchant is
   * reduced to), so `SQ *Blue Bottle #12` and `blue bottle` are one pattern.
   *
   * @param userId - The person.
   * @param pattern - What to match, as typed.
   * @param matchType - `exact` (the whole key) or `contains` (part of it).
   * @param canonical - The name the matching merchants are shown under.
   * @returns The stored alias.
   * @throws {ReportsError} `400` for an empty pattern; `409 alias_exists` for a pattern and match type already stored; `409 too_many_aliases` at the cap.
   */
  async createAlias(userId: string, pattern: string, matchType: AliasMatchType, canonical: string): Promise<MerchantAlias> {
    const key = merchantKey(pattern)
    if (key === '') throw ReportsError.field('pattern', 'Enter a merchant name or part of one, with at least one letter or digit.', 'bad_pattern')
    if (key.length > 200) throw ReportsError.field('pattern', 'Use 200 characters or fewer.', 'bad_pattern')
    return this.uow.run(userId, async (repo) => {
      if ((await repo.countAliases()) >= MAX_ALIASES) {
        throw new ReportsError(`You can have at most ${MAX_ALIASES} merchant aliases. Remove one to make room.`, 409, 'too_many_aliases')
      }
      try {
        return await repo.createAlias(key, matchType, canonical)
      } catch (error) {
        if (isConstraintError(error, '23505', 'ux_report_merchant_aliases_user_pattern')) {
          throw ReportsError.field('pattern', 'There is already an alias for that.', 'alias_exists', 409)
        }
        throw error
      }
    })
  }

  /**
   * Removes an alias.
   *
   * @param userId - The person.
   * @param id - The alias.
   * @returns `{ removed: 1 }`.
   * @throws {ReportsError} `404` for an alias the person does not have.
   */
  async deleteAlias(userId: string, id: string): Promise<{ removed: 1 }> {
    return this.uow.run(userId, async (repo) => {
      if (!(await repo.deleteAlias(id))) throw ReportsError.aliasNotFound()
      return { removed: 1 }
    })
  }
}
