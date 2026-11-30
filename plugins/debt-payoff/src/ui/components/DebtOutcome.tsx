import { Stat } from '@wickermoney/ui-kit'
import type { PlanDebt } from '../../shared/index.js'
import { durationText } from '../helpers/durationText.js'

/** Props for {@link DebtOutcome}. */
export interface DebtOutcomeProps {
  readonly planDebt: PlanDebt
  /** The plan's longest schedule in months, for "not within 50 years". */
  readonly monthLimit: number
  /** The plan's start date, so "from now" can be counted in months. */
  readonly months: number | null
  readonly formatMoney: (value: string) => string
  readonly formatDate: (value: string) => string
}

/**
 * When this debt is paid off in the plan, and what it costs: the debt's own line of the plan.
 * Says so when the minimum does not cover the interest, because that is the one fact about a debt that a
 * payoff date alone hides.
 */
export function DebtOutcome({ planDebt, monthLimit, months, formatMoney, formatDate }: DebtOutcomeProps) {
  const limit = durationText(monthLimit)
  return (
    <>
      <p className="dp-headline" role="status" data-testid="debt-headline">
        {planDebt.payoffDate === null
          ? `Not paid off within ${limit} at these payments.`
          : `Paid off on ${formatDate(planDebt.payoffDate)}${months === null ? '' : `, ${durationText(months)} from now`}.`}
      </p>
      {!planDebt.minimumCoversInterest ? (
        <div className="dp-notice" role="status">
          <p>
            The minimum of {formatMoney(planDebt.minimumPayment)} does not cover this debt's first month of interest, so
            paying only the minimum would never reduce it. It is paid off only because extra money is aimed at it or
            freed up by other debts.
          </p>
        </div>
      ) : null}
      {planDebt.earmarkCoversBalance ? (
        <div className="dp-notice" role="status">
          <p>Its own extra is at least what this debt owes, so it is cleared in the first month and part of the extra is not used. Check the amount.</p>
        </div>
      ) : null}
      <div className="dp-totals">
        <div><Stat label="Paid off" value={planDebt.payoffDate === null ? `Not within ${limit}` : formatDate(planDebt.payoffDate)} /></div>
        <div><Stat label="Interest on this debt" value={formatMoney(planDebt.totalInterest)} /></div>
        <div><Stat label="Paid to this debt" value={formatMoney(planDebt.totalPaid)} /></div>
      </div>
    </>
  )
}
