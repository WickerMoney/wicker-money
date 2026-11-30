import type { Compounding, PaymentSource, PromoInterestBase } from '../../shared/index.js'

/** A debt as stored. Numeric columns are read as text so they never pass through a JavaScript number. */
export interface DebtRow {
  id: string
  name: string
  balance: string
  apr: string
  minimum_payment: string
  account_id: string | null
  sort_order: number
  archived: boolean
  included: boolean
  extra_payment: string
  /** `YYYY-MM-DD` for a deferred loan, else `null`. */
  repayment_starts_on: string | null
  /** The promotional APR percentage, or `null` for none. */
  promo_apr: string | null
  /** The promotion's last day, `YYYY-MM-DD`, or `null`. */
  promo_ends_on: string | null
  promo_deferred_interest: boolean
  promo_interest_base: PromoInterestBase
  compounding: Compounding
  /** The date `balance` is true, `YYYY-MM-DD`: the anchor the estimate counts forward from. */
  balance_as_of: string
  payment_source: PaymentSource
  /** The category whose transactions are payments, or `null`: none chosen, or the category was deleted. */
  payment_category_id: string | null
  /** Only transactions whose merchant contains this (normalized) count, or `null` for all of the category. */
  payment_merchant_contains: string | null
  /** The recurring bill whose matched transactions are payments, or `null`: none chosen, or the item was deleted. */
  payment_recurring_item_id: string | null
}
