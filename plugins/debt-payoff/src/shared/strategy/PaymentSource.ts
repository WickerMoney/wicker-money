/**
 * Where a debt's payments come from.
 *
 * - `none`: nothing is counted; the stored balance is the balance, as it was
 *   before the estimate existed.
 * - `category`: transactions in one expense category (splits counted by their
 *   lines), optionally only those whose merchant contains some text.
 * - `recurring_item`: the transactions matched to one recurring bill.
 */
export type PaymentSource = 'none' | 'category' | 'recurring_item'

/** Every {@link PaymentSource} value, `none` first because it is the default. */
export const PAYMENT_SOURCES: readonly PaymentSource[] = ['none', 'category', 'recurring_item']
