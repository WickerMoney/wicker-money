import type { Debt, PaymentSourceDraft } from '../models/index.js'

/** The picker as a saved debt has it. */
export function sourceDraftFrom(debt: Debt): PaymentSourceDraft {
  return {
    source: debt.paymentSource,
    categoryId: debt.paymentCategoryId ?? '',
    merchant: debt.paymentMerchantContains ?? '',
    billId: debt.paymentRecurringItemId ?? '',
  }
}

/** The problem with a picker, or `null`: a category or a bill has to be chosen once a source is. */
export function sourceProblem(draft: PaymentSourceDraft): { readonly field: 'categoryId' | 'billId'; readonly message: string } | null {
  if (draft.source === 'category' && draft.categoryId === '') return { field: 'categoryId', message: 'Choose the category your payments are in.' }
  if (draft.source === 'recurring_item' && draft.billId === '') return { field: 'billId', message: 'Choose the recurring bill that pays this debt.' }
  if (draft.merchant.trim().length > 200) return { field: 'categoryId', message: 'Keep the merchant text under 200 characters.' }
  return null
}

/** The request body for a picker. Only what the chosen source uses is sent, and a blank merchant is `null`. */
export function sourceBody(draft: PaymentSourceDraft): Record<string, unknown> {
  if (draft.source === 'category') {
    return {
      paymentSource: 'category',
      paymentCategoryId: draft.categoryId,
      paymentMerchantContains: draft.merchant.trim() === '' ? null : draft.merchant.trim(),
    }
  }
  if (draft.source === 'recurring_item') return { paymentSource: 'recurring_item', paymentRecurringItemId: draft.billId }
  return { paymentSource: 'none' }
}

/** Whether the picker differs from what is saved. */
export function sourceChanged(draft: PaymentSourceDraft, debt: Debt): boolean {
  const saved = sourceDraftFrom(debt)
  if (draft.source !== saved.source) return true
  if (draft.source === 'category') return draft.categoryId !== saved.categoryId || draft.merchant.trim() !== saved.merchant
  if (draft.source === 'recurring_item') return draft.billId !== saved.billId
  return false
}
