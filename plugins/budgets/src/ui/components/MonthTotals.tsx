import { isZeroMoney, subtractMoney } from '@wickermoney/plugin-sdk/money'
import type { MonthSummary } from '../models/index.js'

/** Props for {@link MonthTotals}. */
export interface MonthTotalsProps {
  readonly summary: MonthSummary
  /** Formats a decimal string as money. */
  readonly formatMoney: (value: string) => string
}

/**
 * The month in one line and one bar: what has been spent of what is available, with what was planned and
 * what is left beneath. Four equal figures made the reader do the comparison; a bar does it.
 */
export function MonthTotals({ summary, formatMoney: money }: MonthTotalsProps) {
  const available = Number(summary.available)
  const spent = Number(summary.spent)
  const used = available > 0 ? Math.max(0, Math.min(1, spent / available)) : spent > 0 ? 1 : 0
  const over = spent > available
  // What earlier months handed in: the available amount is the plan plus it.
  const carriedIn = subtractMoney(summary.available, summary.planned)
  return (
    <div className="bud__summary">
      <div className="bud__summary-row">
        <p className="bud__summary-line">
          <span className="bud__summary-big">{money(summary.spent)}</span>
          <span className="bud__summary-of"> spent of {money(summary.available)} available</span>
          {over ? <span className="bud__summary-over"> · over</span> : null}
        </p>
        <p className="bud__summary-sub">
          Planned {money(summary.planned)}
          {isZeroMoney(carriedIn) ? null : ` · carried in ${money(carriedIn)}`}
          {' · '}<strong>{money(summary.remaining)} remaining</strong>
        </p>
      </div>
      <div
        className="bud__bar bud__bar--slim" role="img"
        aria-label={`${money(summary.spent)} of ${money(summary.available)} spent`}
      >
        <div
          className={`bud__bar-fill ${over ? 'is-over' : 'is-ok'}`}
          style={{ width: `${(used * 100).toFixed(1)}%` }}
        />
      </div>
    </div>
  )
}
