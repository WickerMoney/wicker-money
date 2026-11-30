import type { DebtRow } from '../repository/DebtRow.js'
import type { Debt } from './Debt.js'
import type { DebtEstimate } from './DebtEstimate.js'

/**
 * Maps a stored debt to the shape the API returns.
 *
 * @param row - A debt row.
 * @param estimate - The debt's estimate, or `null` for none.
 * @returns The same debt with camel-cased names.
 */
export function toDebt(row: DebtRow, estimate: DebtEstimate | null = null): Debt {
  return {
    id: row.id,
    name: row.name,
    balance: row.balance,
    apr: row.apr,
    minimumPayment: row.minimum_payment,
    accountId: row.account_id,
    sortOrder: row.sort_order,
    archived: row.archived,
    included: row.included,
    extraPayment: row.extra_payment,
    repaymentStartsOn: row.repayment_starts_on,
    promoApr: row.promo_apr,
    promoEndsOn: row.promo_ends_on,
    promoDeferredInterest: row.promo_deferred_interest,
    promoInterestBase: row.promo_interest_base,
    compounding: row.compounding,
    balanceAsOf: row.balance_as_of,
    paymentSource: row.payment_source,
    paymentCategoryId: row.payment_category_id,
    paymentMerchantContains: row.payment_merchant_contains,
    paymentRecurringItemId: row.payment_recurring_item_id,
    estimate,
  }
}
