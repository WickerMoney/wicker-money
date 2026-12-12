/**
 * The key for the income/spending chart. The totals are the headline tiles above it, not repeated here.
 *
 * Two series, so a key is not optional.
 */
export function TrendLegend() {
  return (
    <div className="viz__legend viz__legend--inline">
      <div className="viz__legend-row">
        <span className="viz__swatch" style={{ background: 'var(--viz-1)' }} />
        <span>Income</span>
      </div>
      <div className="viz__legend-row">
        <span className="viz__swatch" style={{ background: 'var(--viz-2)' }} />
        <span>Spending</span>
      </div>
      <div className="viz__legend-row">
        <span className="viz__net-key" aria-hidden="true" />
        <span>Net</span>
      </div>
    </div>
  )
}
