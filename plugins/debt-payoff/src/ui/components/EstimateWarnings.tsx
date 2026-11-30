import type { EstimateWarning } from '../models/index.js'

/** Props for {@link EstimateWarnings}. */
export interface EstimateWarningsProps {
  readonly warnings: readonly EstimateWarning[]
}

/** What the estimate wants the person to know: overlaps, an old balance, no recent payments, and the like. */
export function EstimateWarnings({ warnings }: EstimateWarningsProps) {
  if (warnings.length === 0) return null
  return (
    <ul className="dp-warnings" aria-label="Notes about this estimate" data-testid="estimate-warnings">
      {warnings.map((w, i) => <li key={`${w.code}-${w.otherDebtId ?? i}`}>{w.message}</li>)}
    </ul>
  )
}
