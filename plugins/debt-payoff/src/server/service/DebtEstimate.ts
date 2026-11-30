/** A payment counted toward a debt. */
export interface CountedPayment {
  /** The day, `YYYY-MM-DD`. */
  readonly date: string
  /** Money paid, a four-place string; negative for a refund. A split transaction is one payment, the sum of its lines in the category. */
  readonly amount: string
  readonly transactionId: string
}

/** A past occurrence of a recurring bill that no transaction settles. */
export interface UnmatchedExpected {
  /** The day it was expected, `YYYY-MM-DD`. */
  readonly date: string
  /** The schedule's own date for it, which differs from `date` when it was moved. */
  readonly nominalDate: string
}

/** What a warning is about. */
export type EstimateWarningCode =
  | 'anchor_old'
  | 'anchor_in_future'
  | 'overlap'
  | 'no_recent_payments'
  | 'paid_off'
  | 'source_deleted'
  | 'deferred_interest_pending'
  | 'payments_truncated'

/** Something the person should look at before trusting an estimate. */
export interface EstimateWarning {
  readonly code: EstimateWarningCode
  /** A sentence for the page. */
  readonly message: string
  /** The other debt, for `overlap`. */
  readonly otherDebtId?: string
}

/**
 * What a debt with a payment source is estimated to owe today.
 *
 * `estimated` is `false` for a source that has lost its category or item: the
 * stored balance is then the balance, and a `source_deleted` warning says why.
 */
export interface DebtEstimate {
  readonly estimated: boolean
  /** The balance today, a four-place string. Equal to the stored balance when `estimated` is `false`. */
  readonly estimatedBalance: string
  /** The date the stored balance was true, `YYYY-MM-DD`. */
  readonly balanceAsOf: string
  /** Interest added since then, a four-place string. */
  readonly interestAccrued: string
  /** The payments counted, net of refunds. */
  readonly paymentsTotal: string
  readonly paymentsCount: number
  /** Each payment counted, oldest first; `null` in a list of debts (the counts are there, the rows are on the debt's own page). */
  readonly paymentsCounted: readonly CountedPayment[] | null
  /** Past occurrences of a recurring source with no matched transaction: how many, and (on the debt's own page) the most recent. */
  readonly unmatchedCount: number
  readonly unmatchedExpected: readonly UnmatchedExpected[] | null
  readonly warnings: readonly EstimateWarning[]
}
