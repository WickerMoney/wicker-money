/** One payment counted toward a debt's estimate. */
export interface CountedPayment {
  readonly date: string
  /** Positive for a payment; negative for a refund taken back out. */
  readonly amount: string
  readonly transactionId: string
}

/** One note about an estimate the person may need to act on. */
export interface EstimateWarning {
  readonly code: string
  readonly message: string
  /** The other debt, for an overlap. */
  readonly otherDebtId?: string
}

/**
 * What a debt is estimated to owe today, as `GET /debts` and `GET /debts/:id` return it. Only the per-debt answer
 * lists the payments (`paymentsCounted` and `unmatchedExpected` are `null` in the list).
 */
export interface DebtEstimate {
  readonly estimated: boolean
  readonly estimatedBalance: string
  /** The day the stored balance was true, `YYYY-MM-DD`: the estimate counts forward from it. */
  readonly balanceAsOf: string
  readonly interestAccrued: string
  readonly paymentsTotal: string
  readonly paymentsCount: number
  readonly paymentsCounted: readonly CountedPayment[] | null
  readonly unmatchedCount: number
  readonly unmatchedExpected: readonly { readonly date: string; readonly nominalDate: string }[] | null
  readonly warnings: readonly EstimateWarning[]
}
