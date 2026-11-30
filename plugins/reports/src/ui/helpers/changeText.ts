import type { Change } from '../../shared/index.js'

/**
 * Says how a figure moved against the period before it, in words and a sign so colour is never the only cue.
 *
 * @param change - The comparison.
 * @param formatMoney - The host's money formatter.
 * @param priorLabel - The name of the period compared against.
 * @returns For example `up $50.00 (+5.0%) from March 2026`, or `no change from March 2026`.
 */
export function changeText(change: Change, formatMoney: (value: string) => string, priorLabel: string): string {
  const negative = change.change.startsWith('-')
  const zero = Number(change.change) === 0
  if (zero) return `no change from ${priorLabel}`
  const size = formatMoney(negative ? change.change.slice(1) : change.change)
  const pct = change.percent === null ? '' : ` (${negative ? '' : '+'}${change.percent}%)`
  return `${negative ? 'down' : 'up'} ${size}${pct} from ${priorLabel}`
}

/** A signed amount for a table cell: `+$5.00` or `-$5.00`; zero has no sign. */
export function signedMoney(value: string, formatMoney: (value: string) => string): string {
  if (Number(value) === 0) return formatMoney(value)
  return value.startsWith('-') ? `-${formatMoney(value.slice(1))}` : `+${formatMoney(value)}`
}
