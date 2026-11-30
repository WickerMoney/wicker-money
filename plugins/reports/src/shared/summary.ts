import { addMonths } from '@wickermoney/plugin-sdk/date'
import { moneyToUnits, unitsToMoney } from '@wickermoney/plugin-sdk/money'
import { leftOverOf, sum } from './figures.js'
import type { Period } from './period.js'
import {
  defaultAccountRole,
  type AccountRole,
  type CategoryLine,
  type MonthRow,
  type PeriodSummary,
  type SavedAccount,
  type SinkingFund,
} from './types.js'

/** One row of the ledger query: money for one month, category and bucket. */
export interface PartRow {
  /** `YYYY-MM`. */
  readonly month: string
  readonly categoryId: string | null
  readonly categoryName: string | null
  /** `income`: money in. `spending`: everyday spending. `debt`: a category the person marked as a debt payment. */
  readonly bucket: 'income' | 'spending' | 'debt'
  /** Income as a positive amount, spending and debt payments as positive amounts of money out. Refunds reduce them. */
  readonly total: string
}

/** One row of the account query: an account's balances and what moved in the period. */
export interface SavedRow {
  readonly accountId: string
  readonly name: string
  readonly accountType: string
  readonly archived: boolean
  /** The role stored for the account, or `null` for none (the default applies). */
  readonly storedRole: AccountRole | null
  readonly startBalance: string
  readonly endBalance: string
  readonly depositsIn: string
  readonly withdrawalsOut: string
  readonly otherIn: string
  readonly movedIn: string
  readonly movedOut: string
  /** How many transactions the account had in the period. */
  readonly activity: number
}

/** Every `YYYY-MM` the half-open period touches. */
function monthsOf(period: Period): string[] {
  const out: string[] = []
  const last = period.to
  for (let start = `${period.from.slice(0, 7)}-01`; start < last; start = addMonths(start, 1)) out.push(start.slice(0, 7))
  return out
}

/**
 * Works out one period's figures from the rows the database returned.
 *
 * Totals, months and Saved are sums of those rows in exact integer units, so a
 * month's figures add up to the period's. The role an account has is its stored
 * role, else its type's default (`savings` for a savings account); Savings and
 * Emergency fund accounts feed Saved, Sinking fund accounts are listed apart,
 * and an archived account appears only if it had activity in the period.
 *
 * @param period - The half-open period the rows are for.
 * @param parts - The ledger rows grouped by month, category and bucket.
 * @param accounts - Every checking and savings account with its balances and movements.
 * @returns The period's summary.
 */
export function buildPeriodSummary(period: Period, parts: readonly PartRow[], accounts: readonly SavedRow[]): PeriodSummary {
  const months: MonthRow[] = monthsOf(period).map((month) => {
    const of = (bucket: PartRow['bucket']) => sum(parts.filter((p) => p.month === month && p.bucket === bucket).map((p) => p.total))
    const income = of('income')
    const spending = of('spending')
    const debtPayments = of('debt')
    return { month, income, spending, debtPayments, leftOver: leftOverOf(income, spending, debtPayments) }
  })
  const income = sum(months.map((m) => m.income))
  const spending = sum(months.map((m) => m.spending))
  const debtPayments = sum(months.map((m) => m.debtPayments))

  const savedAccounts: SavedAccount[] = []
  const sinkingFunds: SinkingFund[] = []
  for (const a of accounts) {
    const role = a.storedRole ?? defaultAccountRole(a.accountType)
    if (role === null || (a.archived && a.activity === 0)) continue
    if (role === 'sinking_fund') {
      sinkingFunds.push({
        accountId: a.accountId, name: a.name, startBalance: a.startBalance, endBalance: a.endBalance,
        moneyIn: sum([a.depositsIn, a.otherIn, a.movedIn]), moneyOut: sum([a.withdrawalsOut, a.movedOut]),
      })
      continue
    }
    const net = unitsToMoney(
      moneyToUnits(a.depositsIn) + moneyToUnits(a.otherIn) + moneyToUnits(a.movedIn)
        - moneyToUnits(a.withdrawalsOut) - moneyToUnits(a.movedOut),
    )
    savedAccounts.push({
      accountId: a.accountId, name: a.name, role, startBalance: a.startBalance, endBalance: a.endBalance,
      depositsIn: a.depositsIn, withdrawalsOut: a.withdrawalsOut, interestAndOther: a.otherIn,
      movedIn: a.movedIn, movedOut: a.movedOut, net,
    })
  }

  return {
    period,
    totals: { income, spending, debtPayments, leftOver: leftOverOf(income, spending, debtPayments) },
    months,
    saved: {
      accounts: savedAccounts,
      depositsIn: sum(savedAccounts.map((a) => a.depositsIn)),
      withdrawalsOut: sum(savedAccounts.map((a) => a.withdrawalsOut)),
      interestAndOther: sum(savedAccounts.map((a) => a.interestAndOther)),
      movedNet: unitsToMoney(savedAccounts.reduce((n, a) => n + moneyToUnits(a.movedIn) - moneyToUnits(a.movedOut), 0n)),
      net: sum(savedAccounts.map((a) => a.net)),
    },
    sinkingFunds,
  }
}

/**
 * Spending by category for two periods, side by side.
 *
 * Only the `spending` bucket: income and debt payments are not categories of
 * spending. A category with nothing in one of the periods shows zero there.
 * Largest first, by the bigger of the two amounts, then by name.
 *
 * @param current - The period's ledger rows.
 * @param prior - The prior period's ledger rows.
 * @returns One line per category that has spending in either period.
 */
export function categoryLines(current: readonly PartRow[], prior: readonly PartRow[]): CategoryLine[] {
  const lines = new Map<string, { id: string | null; name: string; now: bigint; before: bigint }>()
  const add = (rows: readonly PartRow[], side: 'now' | 'before') => {
    for (const r of rows) {
      if (r.bucket !== 'spending') continue
      const key = r.categoryId ?? ''
      const line = lines.get(key) ?? { id: r.categoryId, name: r.categoryName ?? 'Uncategorized', now: 0n, before: 0n }
      line[side] += moneyToUnits(r.total)
      lines.set(key, line)
    }
  }
  add(current, 'now')
  add(prior, 'before')
  return [...lines.values()]
    .filter((l) => l.now !== 0n || l.before !== 0n)
    .sort((a, b) => {
      const big = (l: typeof a) => (l.now > l.before ? l.now : l.before)
      const d = big(b) - big(a)
      return d !== 0n ? (d > 0n ? 1 : -1) : a.name < b.name ? -1 : a.name > b.name ? 1 : 0
    })
    .map((l) => ({
      categoryId: l.id, name: l.name, amount: unitsToMoney(l.now), prior: unitsToMoney(l.before), change: unitsToMoney(l.now - l.before),
    }))
}

