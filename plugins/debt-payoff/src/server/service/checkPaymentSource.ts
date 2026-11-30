import { normalizeMerchant, type PaymentSource } from '../../shared/index.js'
import type { PaymentRepository } from '../repository/PaymentRepository.js'
import { DebtPayoffError } from './DebtPayoffError.js'

/** A payment source as stored: the fields a source does not use are `null`. */
export interface PaymentSourceFields {
  readonly paymentSource: PaymentSource
  readonly paymentCategoryId: string | null
  readonly paymentMerchantContains: string | null
  readonly paymentRecurringItemId: string | null
}

/** The most characters a merchant filter may have; the column's check agrees. */
export const MAX_MERCHANT_FILTER = 200

/**
 * Checks a payment source against the person's own categories and recurring
 * items and returns it as it is stored.
 *
 * Each source takes exactly its own fields: `none` takes none, `category` takes
 * a category (and optionally a merchant filter) and no item, `recurring_item`
 * takes a bill and nothing else. A field the source does not use is refused,
 * not ignored, so a client that sent the wrong thing is told. The merchant
 * filter is kept as typed, trimmed (it is compared in its normalized form), and
 * is refused if nothing is left of it once normalized, which would match every
 * merchant.
 *
 * @param payments - Read access to categories and recurring items.
 * @param fields - The source as asked for.
 * @returns The source to store.
 * @throws {DebtPayoffError} `400` on the field that is wrong: `bad_category`
 *   (not one of the person's enabled expense categories, which includes another
 *   person's), `bad_recurring_item` (not one of their bills), `bad_merchant`,
 *   or `unused_field` for one the source does not use.
 */
export async function checkPaymentSource(payments: PaymentRepository, fields: PaymentSourceFields): Promise<PaymentSourceFields> {
  const unused = (field: string): DebtPayoffError =>
    DebtPayoffError.field(field, 'This is not used by the payment source you chose; leave it out.', 'unused_field')
  switch (fields.paymentSource) {
    case 'none': {
      if (fields.paymentCategoryId !== null) throw unused('paymentCategoryId')
      if (fields.paymentMerchantContains !== null) throw unused('paymentMerchantContains')
      if (fields.paymentRecurringItemId !== null) throw unused('paymentRecurringItemId')
      return fields
    }
    case 'category': {
      if (fields.paymentRecurringItemId !== null) throw unused('paymentRecurringItemId')
      const id = fields.paymentCategoryId
      if (id === null || (await payments.findCategory(id)) === undefined) {
        throw DebtPayoffError.field('paymentCategoryId', 'Choose one of your expense categories.', 'bad_category')
      }
      const typed = fields.paymentMerchantContains?.trim() || null
      if (typed !== null) {
        if (typed.length > MAX_MERCHANT_FILTER) {
          throw DebtPayoffError.field('paymentMerchantContains', `Use at most ${MAX_MERCHANT_FILTER} characters.`, 'bad_merchant')
        }
        if (normalizeMerchant(typed) === '') {
          throw DebtPayoffError.field('paymentMerchantContains', 'Enter some letters or digits to look for, or leave it empty to count the whole category.', 'bad_merchant')
        }
      }
      return { ...fields, paymentMerchantContains: typed }
    }
    case 'recurring_item': {
      if (fields.paymentCategoryId !== null) throw unused('paymentCategoryId')
      if (fields.paymentMerchantContains !== null) throw unused('paymentMerchantContains')
      const id = fields.paymentRecurringItemId
      if (id === null || (await payments.findBill(id)) === undefined) {
        throw DebtPayoffError.field('paymentRecurringItemId', 'Choose one of your recurring bills.', 'bad_recurring_item')
      }
      return fields
    }
  }
}
