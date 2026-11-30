/** What {@link estimateBalance} worked out. Every amount is a four-place decimal string. */
export interface BalanceEstimate {
  /** The balance today: the anchor, plus the interest accrued since, less the payments counted. Never negative. */
  readonly estimatedBalance: string
  /** The interest added between the anchor date and today, including backdated promotional interest if it was charged. */
  readonly interestAccrued: string
  /** The payments counted, net of refunds, as given (before the balance was held at zero). */
  readonly paymentsTotal: string
  /** How many payments fell after the anchor date and up to today, and so were applied. */
  readonly paymentsApplied: number
  /** Whether payments took the balance to zero and more was paid than was owed, so the balance was held at zero. */
  readonly clamped: boolean
  /** Whether the anchor date is after today. Nothing is accrued or paid then, and the estimate is the stored balance. */
  readonly anchorInFuture: boolean
  /** Backdated interest from a deferred-interest promotion that is still running: accrued so far, not yet charged, and not carried into the plan. `'0.0000'` for none. */
  readonly deferredInterestPending: string
}
