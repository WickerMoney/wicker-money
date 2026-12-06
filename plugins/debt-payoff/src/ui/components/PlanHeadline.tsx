import { Stat } from '@wickermoney/ui-kit'
import type { PayoffPlan } from '../../shared/index.js'
import { durationText } from '../helpers/durationText.js'

/** Props for {@link PlanHeadline}. */
export interface PlanHeadlineProps {
  readonly plan: PayoffPlan
  /** The debts left out of the plan, as one phrase ("Mortgage"), or empty. */
  readonly leftOut: string
  readonly formatMoney: (value: string) => string
  readonly formatDate: (value: string) => string
}

/**
 * The three numbers the page is about, side by side: what is owed, what goes to debt each month, and the date
 * it is all gone. They describe the debts that are in the plan, so a debt left out is named underneath.
 *
 * The monthly figure is the pooled amount plus any earmarks, which is what leaves the account in the first
 * month. Earmarks stop when their debt is paid, so later months can be lower.
 */
export function PlanHeadline({ plan, leftOut, formatMoney, formatDate }: PlanHeadlineProps) {
  const monthly = Number(plan.monthlyBudget) + Number(plan.earmarked)
  const free = plan.debtFreeDate
  return (
    <div className="dp-headline-block">
      <div className="dp-headline-tiles">
        <Stat label="Total debt" value={formatMoney(plan.startingBalance)} />
        <Stat label="Debt payments a month" value={formatMoney(monthly.toFixed(4))} />
        <div>
          <Stat label="Debt payoff date" value={free === null ? 'Not within the limit' : formatDate(free)} />
          <p className="dp-muted dp-headline-tiles__note">
            {free === null ? `Not reached within ${durationText(plan.monthLimit)} at these payments.` : `${durationText(plan.months)} from now`}
          </p>
        </div>
      </div>
      {leftOut === '' ? null : <p className="dp-muted">Not counting {leftOut}.</p>}
    </div>
  )
}
