import type { PutHereResult } from '../../shared/index.js'
import { durationText } from './durationText.js'

/**
 * What putting money on one debt would change, as one plain sentence that the page shows and its live region
 * announces, so neither depends on colour or a chart.
 *
 * @param result - The server's answer.
 * @param debtName - The debt it was aimed at.
 * @param amount - The amount asked about, as the server normalised it.
 * @param onDate - The date of a one-time amount.
 * @param formatMoney - Formats an amount.
 * @param formatDate - Formats a date.
 */
export function putHereSentence(
  result: PutHereResult,
  debtName: string,
  amount: string,
  formatMoney: (value: string) => string,
  formatDate: (value: string) => string,
  onDate?: string,
): string {
  const { lumpSum, current, withChange, interestSaved, monthsSaved, debt } = result
  if (lumpSum?.status === 'past') return 'That date has passed, so the plan would ignore it and nothing would change.'
  if (lumpSum?.status === 'beyond_limit') return 'That date is after the plan ends, so nothing would change.'
  const what = result.kind === 'monthly'
    ? `${formatMoney(amount)} more a month on ${debtName}`
    : `${formatMoney(amount)} on ${debtName} on ${onDate === undefined ? 'that day' : formatDate(onDate)}`
  const extra = [
    result.coversBalance ? ` That is more than ${debtName} owes, so it would be cleared in the first month and part of the extra would not be used.` : '',
    lumpSum !== null && Number(lumpSum.unused) > 0
      ? ` ${formatMoney(lumpSum.unused)} of it would not be needed, because every debt is paid off or not yet due by then.`
      : '',
  ].join('')
  if (withChange.debtFreeDate === null) {
    return `Even with ${what} the plan does not reach zero within its limit.${extra}`
  }
  const when = `${formatDate(withChange.debtFreeDate)}, ${durationText(withChange.months)} from now`
  if (current.debtFreeDate === null || interestSaved === null || monthsSaved === null) {
    return `With ${what} you would be debt free on ${when}. Without it the plan does not reach zero within its limit.${extra}`
  }
  const sooner = monthsSaved > 0 ? `${durationText(monthsSaved)} sooner` : 'the same date'
  const saved = Number(interestSaved) > 0 ? `saving ${formatMoney(interestSaved)} in interest` : 'saving no interest'
  const own = debt.withChange !== null && debt.withChange !== debt.current
    ? ` ${debtName} would be paid off on ${formatDate(debt.withChange)}${debt.current === null ? '' : ` instead of ${formatDate(debt.current)}`}.`
    : ''
  return `With ${what} you would be debt free on ${when}: ${sooner}, ${saved}.${own}${extra}`
}
