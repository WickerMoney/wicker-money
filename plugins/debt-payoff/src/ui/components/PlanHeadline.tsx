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
 * The three numbers the page is about, side by side: the date the last debt is gone, what the plan costs in
 * interest, and what it saves against paying only the minimums. Each has one line under it: how far away the
 * date is, what leaves the account each month, how much sooner.
 *
 * The monthly figure is the pooled amount plus any earmarks, which is what leaves the account in the first
 * month. Earmarks stop when their debt is paid, so later months can be lower. The tiles describe the debts that
 * are in the plan, so a debt left out is named underneath. "Saved" is the API's own comparison; when either
 * scenario never pays off within the limit there is nothing honest to subtract, so the tile says so.
 */
export function PlanHeadline({ plan, leftOut, formatMoney, formatDate }: PlanHeadlineProps) {
  const monthly = Number(plan.monthlyBudget) + Number(plan.earmarked)
  const free = plan.debtFreeDate
  const comparable = plan.monthsSaved !== null && plan.interestSaved !== null
  const saved = comparable && plan.interestSaved !== null ? Number(plan.interestSaved) : 0
  return (
    <div className="dp-headline-block">
      <div className="dp-headline-tiles">
        <div className="dp-headline-tiles__lead">
          <Stat label="Debt free on" value={free === null ? 'Not within the limit' : formatDate(free)} />
          <p className="dp-muted dp-headline-tiles__note">
            {free === null ? `Not reached within ${durationText(plan.monthLimit)} at these payments.` : `${durationText(plan.months)} from now`}
          </p>
        </div>
        <div>
          <Stat label="Interest you'll pay" value={formatMoney(plan.totalInterest)} />
          <p className="dp-muted dp-headline-tiles__note">{formatMoney(monthly.toFixed(4))} a month in total</p>
        </div>
        <div>
          <Stat
            label="Saved vs. minimums only"
            value={comparable && plan.interestSaved !== null ? formatMoney(plan.interestSaved) : 'Not comparable'}
            tone={saved > 0 ? 'positive' : 'neutral'}
          />
          <p className="dp-muted dp-headline-tiles__note">
            {comparable && plan.monthsSaved !== null && plan.monthsSaved > 0 ? `and ${durationText(plan.monthsSaved)} sooner` : 'against paying only the minimums'}
          </p>
        </div>
      </div>
      {leftOut === '' ? null : <p className="dp-muted">Not counting {leftOut}.</p>}
    </div>
  )
}
