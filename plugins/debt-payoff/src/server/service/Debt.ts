import type { Compounding, PaymentSource, PromoInterestBase } from '../../shared/index.js'
import type { DebtEstimate } from './DebtEstimate.js'

/** A debt as the API returns it. Amounts are decimal strings with four decimal places. */
export interface Debt {
  readonly id: string
  readonly name: string
  /**
   * The balance the person last set: the anchor `estimate` counts forward from
   * (or, with no payment source, simply what is owed). Reconcile writes it.
   */
  readonly balance: string
  /** The annual percentage rate as a percentage: `'24.9900'` is 24.99%. */
  readonly apr: string
  /** The least the lender requires each month. */
  readonly minimumPayment: string
  /** The loan or credit card account it tracks, or `null`. */
  readonly accountId: string | null
  /** Position in the person's own list; lower comes first. */
  readonly sortOrder: number
  /** Hidden from the list and left out of plans, but kept. */
  readonly archived: boolean
  /** Whether the debt is part of the payoff plan. `false` leaves it in the list but out of the plan and its date. */
  readonly included: boolean
  /** Extra paid toward this debt every month on top of its minimum and outside the shared extra: `'0.0000'` for none. */
  readonly extraPayment: string
  /** The day repayment begins for a loan in deferment, `YYYY-MM-DD`, or `null` if it has begun. */
  readonly repaymentStartsOn: string | null
  /** The promotional APR percentage (`'0.0000'` for a 0% promotion), or `null` for none. */
  readonly promoApr: string | null
  /** The promotion's last day, `YYYY-MM-DD`, or `null`. */
  readonly promoEndsOn: string | null
  /** Whether interest is charged back to the start if the debt is not cleared by `promoEndsOn`. */
  readonly promoDeferredInterest: boolean
  /** What that backdated interest is charged on. */
  readonly promoInterestBase: PromoInterestBase
  /** How interest is worked out each month. */
  readonly compounding: Compounding
  /** The date `balance` was true, `YYYY-MM-DD`; the person's today when they last set it. */
  readonly balanceAsOf: string
  /** Where payments come from. `none` leaves `balance` exactly as the balance. */
  readonly paymentSource: PaymentSource
  /** The category whose transactions are payments; `null` for another source, or if it was deleted. */
  readonly paymentCategoryId: string | null
  /** Only transactions whose merchant contains this count; `null` for all. */
  readonly paymentMerchantContains: string | null
  /** The recurring bill whose matched transactions are payments; `null` for another source, or if it was deleted. */
  readonly paymentRecurringItemId: string | null
  /**
   * What the debt is estimated to owe today, from `balance` as of `balanceAsOf`,
   * the interest since and the payments counted. `null` when there is no payment
   * source or the debt is archived: the stored balance is then the balance.
   */
  readonly estimate: DebtEstimate | null
}
