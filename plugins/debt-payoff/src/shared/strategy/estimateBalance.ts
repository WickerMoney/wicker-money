import { addDays } from '@wickermoney/plugin-sdk/date'
import { divideUnits, moneyToUnits, unitsToMoney } from '@wickermoney/plugin-sdk/money'
import type { BalanceEstimate } from './BalanceEstimate.js'
import { daysBetween } from './daysBetween.js'
import type { DebtInput } from './DebtInput.js'
import type { EstimatePayment } from './EstimatePayment.js'
import { monthlyInterest } from './monthlyInterest.js'
import { parseDebts } from './parseDebts.js'
import { periodInterest } from './periodInterest.js'

/** 12 months x 100 (a percentage to a fraction) x 10,000 (the scale of an APR in units), as in {@link monthlyInterest}. */
const MONTHLY_DENOMINATOR = 12n * 100n * 10_000n

/**
 * @module
 * The estimated balance: what a debt probably owes today, from the balance the
 * person last typed in (the anchor), the interest since, and the payments seen.
 *
 * **Conventions** (the plan's, applied from the anchor to today instead of from
 * today forward, so the estimate and the plan agree):
 *
 * - **Periods.** From the anchor date to today in calendar months: the rest of
 *   the anchor's month, each whole month, then the days of the current month up
 *   to today. Interest accrues over a period and payments dated in it are taken
 *   off at its end, like the plan (interest first, then the payment).
 * - **Pro-rating.** A partial month earns its share by days. For `monthly`
 *   compounding that is `balance x APR / 12 x days / days in the month`, rounded
 *   once (a whole month is exactly the plan's monthly interest); for `daily` and
 *   `daily_simple` it is the engine's own `periodInterest` over the real number
 *   of days, so there is nothing to pro-rate.
 * - **The anchor day.** Interest starts the day after the anchor date, and a
 *   payment dated on the anchor date is taken as already in the stored balance:
 *   payments count from the day after. A payment after today (a future-dated
 *   transaction) is not counted.
 * - **Promotions.** A period uses the promotional APR while it ends on or before
 *   the promotion's last day. With deferred interest, standard-rate interest is
 *   tracked for those periods (on the anchor balance or the falling balance, as
 *   chosen) and charged at the end of the last of them once the promotion's last
 *   day has passed, if anything is still owed, as the plan does. A running promotion's tracked interest is returned
 *   as `deferredInterestPending`; the plan starts from today and does not carry it.
 * - **Deferment.** `daily_simple` interest on a loan in deferment is charged on
 *   what was owed at the anchor less what was paid, as in the plan.
 * - **Never negative.** Paying more than is owed holds the balance at zero and
 *   sets `clamped`.
 *
 * Pure: no clock, no I/O, exact `bigint` units of 0.0001, rounded by the SDK's
 * `divideUnits` (half away from zero) once per period.
 */

/**
 * Estimates a debt's balance today.
 *
 * @param debt - The debt as the plan reads it; `balance` is the anchor balance. Its promotion, deferment and compounding are used.
 * @param balanceAsOf - The date `debt.balance` is true, `YYYY-MM-DD`.
 * @param today - The date to estimate for, `YYYY-MM-DD`.
 * @param payments - The payments seen. Those outside (anchor, today] are ignored.
 * @returns The estimate.
 * @throws {RangeError} For an invalid debt (see `parseDebts`), a date that is not on the calendar, or an invalid payment amount.
 */
export function estimateBalance(
  debt: DebtInput,
  balanceAsOf: string,
  today: string,
  payments: readonly EstimatePayment[],
): BalanceEstimate {
  const [parsed] = parseDebts([debt], balanceAsOf)
  if (parsed === undefined) throw new RangeError('A debt is needed.')
  daysBetween(balanceAsOf, today) // both are read as dates below; addDays refuses one that is not on the calendar
  addDays(today, 0)

  const counted = payments
    .filter((p) => p.date > balanceAsOf && p.date <= today)
    .map((p) => ({ date: p.date, units: moneyToUnits(p.amount, 'payment') }))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
  const total = counted.reduce((sum, p) => sum + p.units, 0n)

  const anchorInFuture = balanceAsOf > today
  const done = (balance: bigint, interest: bigint, clamped: boolean, pending: bigint): BalanceEstimate => ({
    estimatedBalance: unitsToMoney(balance),
    interestAccrued: unitsToMoney(interest),
    paymentsTotal: unitsToMoney(anchorInFuture ? 0n : total),
    paymentsApplied: anchorInFuture ? 0 : counted.length,
    clamped,
    anchorInFuture,
    deferredInterestPending: unitsToMoney(pending),
  })
  if (anchorInFuture || balanceAsOf === today) return done(parsed.balance, 0n, false, 0n)

  const { promo, compounding } = parsed
  const deferredUntil = parsed.repaymentStartsOn
  let balance = parsed.balance
  let interest = 0n
  let paid = 0n
  let clamped = false
  let shadow = 0n
  let charged = false
  let cursor = balanceAsOf
  let next = 0

  while (cursor < today) {
    const end = minDate(lastDayOfMonth(addDays(cursor, 1)), today)
    const days = daysBetween(cursor, end)
    const monthDays = daysInMonthOf(end)

    const promoActive = promo !== null && end <= promo.endsOn
    const apr = promo !== null && promoActive ? promo.apr : parsed.apr
    if (promo !== null && promo.deferredInterest && promoActive) {
      const shadowBase = promo.base === 'original' ? parsed.balance : balance
      shadow += prorated(monthlyInterest(shadowBase, parsed.apr), shadowBase, parsed.apr, days, monthDays)
    }
    const base = compounding === 'daily_simple' && deferredUntil !== null && end < deferredUntil
      ? (parsed.balance > paid ? parsed.balance - paid : 0n)
      : balance
    const accrued = compounding === 'monthly'
      ? prorated(monthlyInterest(base, apr), base, apr, days, monthDays)
      : periodInterest(compounding, base, apr, days)
    balance += accrued
    interest += accrued

    let payment = 0n
    while (next < counted.length && (counted[next]?.date ?? '') <= end) {
      payment += counted[next]?.units ?? 0n
      next += 1
    }
    paid += payment
    balance -= payment
    if (balance < 0n) {
      balance = 0n
      clamped = true
    }

    // The last period inside a deferred-interest promotion ends with the backdated interest charged, as the plan
    // does in its last promotion month, if the promotion's last day has passed and anything is still owed.
    if (promo !== null && promo.deferredInterest && !charged && promoActive
        && lastDayOfMonth(addDays(end, 1)) > promo.endsOn && promo.endsOn <= today) {
      charged = true
      if (balance > 0n) {
        balance += shadow
        interest += shadow
      }
    }
    cursor = end
  }

  const pending = promo !== null && promo.deferredInterest && !charged ? shadow : 0n
  return done(balance, interest, clamped, pending)
}

/** A month's interest scaled to `days` of a `monthDays`-day month, rounded once; a whole month is `whole` unchanged. */
function prorated(whole: bigint, base: bigint, aprUnits: bigint, days: number, monthDays: number): bigint {
  if (days === monthDays) return whole
  return divideUnits(base * aprUnits * BigInt(days), MONTHLY_DENOMINATOR * BigInt(monthDays))
}

/** The earlier of two `YYYY-MM-DD` dates. */
function minDate(a: string, b: string): string {
  return a <= b ? a : b
}

/** The last day of the month a `YYYY-MM-DD` date is in. */
function lastDayOfMonth(date: string): string {
  return `${date.slice(0, 8)}${String(daysInMonthOf(date)).padStart(2, '0')}`
}

/** How many days the month a `YYYY-MM-DD` date is in has, leap years included. */
function daysInMonthOf(date: string): number {
  const year = Number(date.slice(0, 4))
  const month = Number(date.slice(5, 7))
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}
