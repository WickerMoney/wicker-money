import type { MonthLine } from '../models/index.js'
import { HEALTH_TEXT } from './HealthDot.js'
import { hasNoBudget } from '../helpers/noBudget.js'
import { LineBar } from './LineBar.js'

/** Props for {@link PaceCell}. */
export interface PaceCellProps {
  readonly line: MonthLine
  /** The month being shown, `YYYY-MM`. */
  readonly monthKey: string
  /** Today's date, `YYYY-MM-DD`. */
  readonly today: string
  /** Formats a decimal-string amount for display. */
  readonly formatMoney: (value: string) => string
}

/** A line's spend against what it has available, as a bar with today marked on it. */
export function PaceCell({ line, monthKey, today, formatMoney }: PaceCellProps) {
  const noBudget = line.window == null && hasNoBudget(line)
  // A window's bar is the whole pot, with the mark at how far through the window today is.
  const label = noBudget
    ? `${line.categoryName}: ${formatMoney(line.spent)} spent, no budget set`
    : line.window != null
      ? `${line.categoryName}: ${formatMoney(line.window.spentToDate)} of ${formatMoney(line.window.funded)} spent so far, ${HEALTH_TEXT[line.health].toLowerCase()}`
      : `${line.categoryName}: ${formatMoney(line.spent)} of ${formatMoney(line.available)}, ${HEALTH_TEXT[line.health].toLowerCase()}`
  return (
    <>
      <LineBar
        neutral={noBudget}
        used={line.used}
        health={line.health}
        monthKey={monthKey}
        today={today}
        elapsed={line.window != null ? line.elapsed : undefined}
        label={label}
      />
      {line.health === 'at-risk' && !noBudget ? (
        <span className="bud__pace-note" title="Spent faster than the month is passing: the tick on the bar is today.">
          Ahead of pace
        </span>
      ) : null}
    </>
  )
}
