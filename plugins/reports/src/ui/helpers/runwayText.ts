import type { Runway } from '../../shared/index.js'

/**
 * The emergency fund's runway as a sentence that also says what it rests on.
 *
 * @param runway - The server's figure.
 * @param formatMoney - The host's money formatter.
 * @param formatDate - The host's date formatter.
 */
export function runwayText(runway: Runway, formatMoney: (v: string) => string, formatDate: (v: string) => string): string {
  if (runway.reason === 'no_emergency_fund') {
    return 'Runway needs an account marked Emergency fund. Set one under Setup.'
  }
  if (runway.reason === 'no_spending') return 'Runway cannot be worked out because nothing was spent over the history there is.'
  if (runway.reason === 'not_enough_data') {
    return `Runway needs at least 30 days of history; there are ${runway.days}.`
  }
  return `Your emergency fund of ${formatMoney(runway.balance)} covers about ${runway.months ?? ''} months at ${formatMoney(runway.averageMonthly)} a month.`
}

/**
 * What the runway figure rests on, for the "How this is worked out" fold: the spending it averages and over which days.
 * `null` when there is no figure to explain.
 */
export function runwayBasis(runway: Runway, formatDate: (v: string) => string): string | null {
  if (runway.reason !== null) return null
  const basis = runway.basis === 'full'
    ? 'the twelve months'
    : `the ${runway.days} days of history there are, which is less than twelve months,`
  return `Spending and debt payments, averaged over ${basis} from ${formatDate(runway.from)} to the day before ${formatDate(runway.to)}.`
}
