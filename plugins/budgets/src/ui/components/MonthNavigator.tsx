import { Button } from '@wickermoney/ui-kit'
import { monthLabel } from '../helpers/monthLabel.js'

/** Props for {@link MonthNavigator}. */
export interface MonthNavigatorProps {
  /** The month being shown, `YYYY-MM`. */
  readonly monthKey: string
  /** `true` when the month is showing an unsaved preview of the previous month's lines. */
  readonly draft: boolean
  readonly onPrevious: () => void
  readonly onNext: () => void
  readonly onThisMonth: () => void
  /** `true` when the month shown is the current one, so there is nowhere to jump back to. */
  readonly isThisMonth?: boolean
}

/** A month stepper beside the page title: previous, the month, next, and a way back to this month (only when away from it). */
export function MonthNavigator({ monthKey, draft, onPrevious, onNext, onThisMonth, isThisMonth = false }: MonthNavigatorProps) {
  return (
    <div className="bud__month">
      <Button aria-label="Previous month" onClick={onPrevious}>←</Button>
      <span className="bud__month-label" aria-live="polite">{monthLabel(monthKey)}</span>
      <Button aria-label="Next month" onClick={onNext}>→</Button>
      {isThisMonth ? null : <Button onClick={onThisMonth}>This month</Button>}
      {draft ? <span className="bud__badge">Draft, nothing saved yet</span> : null}
    </div>
  )
}
