import {
  compareMoney, divideUnits, isNegativeMoney, moneyToUnits, negateMoney, subtractMoney, unitsToMoney, ZERO_MONEY,
} from '@wickermoney/plugin-sdk/money'
import { daysBetween } from './dates.js'
import { addMonths } from '@wickermoney/plugin-sdk/date'

/** Average days in a month (365.25 / 12), as ten-thousandths, so a runway divides by exact integers. */
const DAYS_PER_MONTH_SCALED = 304_375n

/** Fewer days of history than this and a runway is not worked out: one month of spending says little about the next. */
export const RUNWAY_MIN_DAYS = 30

/** A saved-balance figure and the comparison with the same figure a period earlier. */
export interface Change {
  /** This period's figure. */
  readonly current: string
  /** The prior period's figure. */
  readonly prior: string
  /** `current - prior`. */
  readonly change: string
  /** The change as a percentage of the prior figure's size, one decimal, or `null` when the prior figure is zero. */
  readonly percent: string | null
}

/**
 * How much a figure moved, in money and as a percentage.
 *
 * All arithmetic is exact, in the SDK's integer units: the percentage is
 * `(current - prior) / |prior|` rounded half away from zero to one decimal.
 *
 * @param current - This period's amount, a decimal string.
 * @param prior - The prior period's amount.
 * @returns The two amounts, their difference and the percentage.
 * @example
 * compare('120.00', '100.00') // { change: '20.0000', percent: '20.0', ... }
 */
export function compare(current: string, prior: string): Change {
  const p = moneyToUnits(prior)
  const c = moneyToUnits(current)
  return {
    current: unitsToMoney(c),
    prior: unitsToMoney(p),
    change: subtractMoney(current, prior),
    percent: p === 0n ? null : tenths(divideUnits((c - p) * 1000n, p < 0n ? -p : p)),
  }
}

/** Formats a count of tenths (`-123n`) as `-12.3`. */
function tenths(value: bigint): string {
  const negative = value < 0n
  const abs = negative ? -value : value
  const text = `${abs / 10n}.${abs % 10n}`
  return negative && abs !== 0n ? `-${text}` : text
}

/** Sums decimal strings exactly. */
export function sum(values: Iterable<string>): string {
  let total = 0n
  for (const v of values) total += moneyToUnits(v)
  return unitsToMoney(total)
}

/**
 * Left over: income less spending less debt payments.
 *
 * @param income - Money in.
 * @param spending - Everyday spending, as a positive amount.
 * @param debtPayments - Debt payments, as a positive amount.
 * @returns The difference; negative when more went out than came in.
 */
export function leftOverOf(income: string, spending: string, debtPayments: string): string {
  return subtractMoney(subtractMoney(income, spending), debtPayments)
}

/** How a shortfall (negative left over) was met, as far as the ledger shows. */
export interface Shortfall {
  /** How much more went out than came in, positive. */
  readonly amount: string
  /** The part that left a savings or emergency fund account in the period (money out of those accounts, up to the shortfall). */
  readonly coveredFromSavings: string
  /** The rest: cards, cash, income not recorded, or anything else the ledger does not tie to a savings account. */
  readonly otherSources: string
}

/**
 * Reconciles a negative left over with the savings that left in the period.
 *
 * @param leftOver - Income less spending less debt payments.
 * @param savingsWithdrawals - Money that left Savings and Emergency fund accounts (a positive amount, transfers between those accounts left out).
 * @returns `null` when left over is not negative; otherwise how much of the shortfall the withdrawals cover.
 */
export function shortfallOf(leftOver: string, savingsWithdrawals: string): Shortfall | null {
  if (!isNegativeMoney(leftOver)) return null
  const amount = negateMoney(leftOver)
  const covered = unitsToMoney(moneyToUnits(compareMoney(savingsWithdrawals, amount) < 0 ? savingsWithdrawals : amount))
  return { amount, coveredFromSavings: covered, otherSources: subtractMoney(amount, covered) }
}

/** The emergency fund's runway: how long its balance would cover the spending of recent months. */
export interface Runway {
  /** Months, one decimal, or `null` when it cannot be worked out (see `reason`). */
  readonly months: string | null
  /** Why `months` is `null`: no emergency fund account, spending of zero, or fewer than 30 days of history. */
  readonly reason: 'no_emergency_fund' | 'no_spending' | 'not_enough_data' | null
  /** The emergency fund accounts' combined balance at the end of the window. */
  readonly balance: string
  /** Spending and debt payments per month over the window; the divisor. */
  readonly averageMonthly: string
  /** First day of the window, `YYYY-MM-DD`. */
  readonly from: string
  /** The day after the window's last day. */
  readonly to: string
  /** How many days of history the average rests on. */
  readonly days: number
  /** `full` for twelve months, `partial` when the history is shorter than that. */
  readonly basis: 'full' | 'partial'
}

/**
 * The first day of the runway's window: twelve months before `asOf`, or the
 * first transaction if that is later.
 *
 * @param asOf - The day after the last day counted.
 * @param firstTransaction - The date of the person's first transaction, or `null`.
 * @returns A `YYYY-MM-DD` date.
 */
export function runwayWindowFrom(asOf: string, firstTransaction: string | null): string {
  const nominal = addMonths(asOf, -12)
  return firstTransaction !== null && firstTransaction > nominal ? firstTransaction : nominal
}

/** What a runway is worked out from. */
export interface RunwayInput {
  /** Number of accounts with the Emergency fund role. */
  readonly emergencyAccounts: number
  /** Their combined balance at `asOf`. */
  readonly balance: string
  /** Spending plus debt payments between the window's start and `asOf`. */
  readonly outflow: string
  /** The day after the last day counted (the period's end, or tomorrow if that is later). */
  readonly asOf: string
  /** The date of the person's first transaction, or `null` for none. */
  readonly firstTransaction: string | null
}

/**
 * The emergency fund's runway in months.
 *
 * The balance is divided by the average monthly outflow (spending and debt
 * payments, transfers left out) over the twelve months before `asOf`. With less
 * than twelve months of history the window starts at the first transaction and
 * the average is taken over the days that exist (`basis: 'partial'`); with less
 * than 30 days there is no answer, not a wild one.
 *
 * @param input - The balance, the outflow over the window and the dates.
 * @returns The runway, with the inputs it rests on.
 */
export function runwayOf(input: RunwayInput): Runway {
  const nominalFrom = addMonths(input.asOf, -12)
  const from = runwayWindowFrom(input.asOf, input.firstTransaction)
  const days = input.firstTransaction === null ? 0 : Math.max(0, daysBetween(from, input.asOf))
  const base = {
    balance: unitsToMoney(moneyToUnits(input.balance)), from, to: input.asOf, days,
    basis: from === nominalFrom ? 'full' : 'partial',
  } as const
  const outflowUnits = moneyToUnits(input.outflow)
  const none = (reason: NonNullable<Runway['reason']>, averageMonthly = ZERO_MONEY): Runway =>
    ({ ...base, months: null, reason, averageMonthly })

  if (input.emergencyAccounts === 0) return none('no_emergency_fund')
  if (days < RUNWAY_MIN_DAYS) return none('not_enough_data')
  const averageMonthly = unitsToMoney(divideUnits(outflowUnits * DAYS_PER_MONTH_SCALED, BigInt(days) * 10_000n))
  if (outflowUnits <= 0n) return none('no_spending', averageMonthly)

  // months = balance / (outflow / days * 30.4375); in tenths of a month.
  const balanceUnits = moneyToUnits(input.balance)
  const tenthsOfMonths = divideUnits(balanceUnits * BigInt(days) * 100_000n, outflowUnits * DAYS_PER_MONTH_SCALED)
  return { ...base, months: tenths(tenthsOfMonths < 0n ? 0n : tenthsOfMonths), reason: null, averageMonthly }
}
