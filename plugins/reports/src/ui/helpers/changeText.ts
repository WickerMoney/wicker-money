import type { Change } from '../../shared/index.js'

/**
 * Says how a figure moved against the period before it: an arrow, the size and the percentage.
 * The period compared against is named once above the figures, not under each of them. An arrow
 * and a sign are used so colour is never the only cue.
 *
 * @param change - The comparison.
 * @param formatMoney - The host's money formatter.
 * @returns For example `↑ $50.00 (5.0%)`, or `no change`.
 */
export function changeText(change: Change, formatMoney: (value: string) => string): string {
  const negative = change.change.startsWith('-')
  if (Number(change.change) === 0) return 'no change'
  const size = formatMoney(negative ? change.change.slice(1) : change.change)
  const pct = change.percent === null ? '' : ` (${change.percent.replace('-', '')}%)`
  return `${negative ? '↓' : '↑'} ${size}${pct}`
}

/** A signed amount for a table cell: `+$5.00` or `-$5.00`; zero reads `no change`, as it does beside the headline figures. */
export function signedMoney(value: string, formatMoney: (value: string) => string): string {
  if (Number(value) === 0) return 'no change'
  return value.startsWith('-') ? `-${formatMoney(value.slice(1))}` : `+${formatMoney(value)}`
}
