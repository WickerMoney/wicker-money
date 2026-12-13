import type { PayoffPlan } from '../../shared/index.js'
import { durationText } from '../helpers/durationText.js'

/** Props for {@link MinimumsNote}. */
export interface MinimumsNoteProps {
  readonly plan: PayoffPlan
  readonly formatMoney: (value: string) => string
  readonly formatDate: (value: string) => string
}

/** One sentence on what paying only the minimums would do, the plan's yardstick for "saved". */
export function MinimumsNote({ plan, formatMoney, formatDate }: MinimumsNoteProps) {
  const baseline = plan.minimumsOnly
  return (
    <p className="dp-muted dp-minimums">
      {baseline.capped
        ? `Paying only the minimums, you would not be debt free within ${durationText(plan.monthLimit)}.`
        : `Paying only the minimums: debt free ${baseline.debtFreeDate === null ? '' : formatDate(baseline.debtFreeDate)}, ${durationText(baseline.months)}, ${formatMoney(baseline.totalInterest)} of interest.`}
    </p>
  )
}
