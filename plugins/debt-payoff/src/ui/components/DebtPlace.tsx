import { isZeroMoney } from '@wickermoney/plugin-sdk/money'
import { Button } from '@wickermoney/ui-kit'
import type { PlanDebt, Strategy } from '../../shared/index.js'
import { STRATEGY_INFO } from '../helpers/STRATEGY_INFO.js'
import type { Debt } from '../models/index.js'
import { shownBalance } from '../helpers/shownBalance.js'

/** Props for {@link DebtPlace}. */
export interface DebtPlaceProps {
  readonly debt: Debt
  /** The saved strategy, or `null` while the settings load. */
  readonly strategy: Strategy | null
  /** How the plan treats the debt, or `null` when it is not in the plan or the plan has not loaded. */
  readonly planDebt: PlanDebt | null
  readonly place: { readonly position: number; readonly of: number } | null
  /** Whether the plan has loaded, so "not in the plan" is not said while it is still on its way. */
  readonly planLoaded: boolean
  readonly busy: boolean
  readonly formatMoney: (value: string) => string
  readonly formatDate: (value: string) => string
  /** Puts a debt that was left out back in the plan. */
  readonly onPutBack: () => void
}

/**
 * Where the debt stands in the active strategy, in words: its number in the order, what reaches it and when,
 * or why it has no place (archived, left out of the plan, nothing owed).
 */
export function DebtPlace({ debt, strategy, planDebt, place, planLoaded, busy, formatMoney, formatDate, onPutBack }: DebtPlaceProps) {
  if (debt.archived) {
    return <p className="dp-muted" data-testid="debt-place">This debt is archived. Archived debts are left out of every plan, so it has no place in the order and no payoff date.</p>
  }
  if (!debt.included) {
    return (
      <div data-testid="debt-place">
        <p className="dp-muted">
          This debt is left out of the plan, so it has no place in the order, no payoff date and no effect on your
          debt-free date. Its extra amount, if it has one, is not used while it is out.
        </p>
        <Button onClick={onPutBack} busy={busy}>Put it back in the plan</Button>
      </div>
    )
  }
  if (!planLoaded || strategy === null) return <p className="dp-muted" role="status">Working out the plan…</p>
  if (isZeroMoney(shownBalance(debt))) {
    return <p className="dp-muted" data-testid="debt-place">Nothing is owed on this debt, so it takes no part in the plan.</p>
  }
  if (place === null || planDebt === null) return <p className="dp-muted" data-testid="debt-place">This debt is not part of the plan.</p>
  const ahead = place.position - 1
  const label = STRATEGY_INFO[strategy].label
  return (
    <div data-testid="debt-place">
      <p>
        <strong>{label}: number {place.position} of {place.of}.</strong>{' '}
        {ahead === 0
          ? 'Extra money from the pool goes here first.'
          : `Extra money from the pool reaches it once the ${ahead === 1 ? 'debt' : `${ahead} debts`} ahead of it ${ahead === 1 ? 'is' : 'are'} paid off.`}
      </p>
      <ul className="dp-assume">
        <li>
          Its minimum of {formatMoney(planDebt.minimumPayment)} is paid every month
          {planDebt.repaymentStartsOn !== null ? `, from ${formatDate(planDebt.repaymentStartsOn)}` : ''}.
        </li>
        {planDebt.repaymentStartsOn !== null ? (
          <li>
            Repayment has not started: until then the pool skips it, interest is added to what it owes, and only its
            own extra (or a lump sum aimed at it) can pay it.
          </li>
        ) : null}
        {!isZeroMoney(planDebt.extraPayment) ? (
          <li>
            Its own extra of {formatMoney(planDebt.extraPayment)} a month is paid first, outside the pool, until the
            debt is paid off; it does not move to another debt after that.
          </li>
        ) : null}
      </ul>
    </div>
  )
}
