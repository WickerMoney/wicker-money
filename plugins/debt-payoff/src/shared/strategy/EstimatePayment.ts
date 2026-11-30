/** One payment counted toward a debt: when it was made and how much. */
export interface EstimatePayment {
  /** The day it was made, `YYYY-MM-DD`. Only dates after the anchor and up to today count. */
  readonly date: string
  /** Decimal string with at most four places. Positive is money paid to the debt; negative is a refund, which puts the balance back up. */
  readonly amount: string
}
