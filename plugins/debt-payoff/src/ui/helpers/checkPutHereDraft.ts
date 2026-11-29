import { moneyToUnits } from '@wickermoney/plugin-sdk/money'
import { NO_FORM_ERRORS, hasFormErrors, type FormErrors } from '@wickermoney/ui-kit'
import type { PutHereDraft } from '../models/index.js'
import { dateProblem } from './dateProblem.js'
import { moneyProblem } from './moneyProblem.js'

/**
 * Checks the "put money here" form with the API's own rules, so a mistake is shown on its field before anything
 * is sent. The server still has the last word.
 *
 * @param draft - The form as typed.
 * @returns The problems by field (`amount`, `onDate`), or no errors.
 */
export function checkPutHereDraft(draft: PutHereDraft): FormErrors {
  const fields: Record<string, string> = {}
  const amount = moneyProblem(draft.amount)
  if (amount !== null) fields['amount'] = amount
  else if (moneyToUnits(draft.amount.trim()) === 0n) fields['amount'] = 'Enter an amount more than zero.'
  if (draft.mode === 'once') {
    const date = dateProblem(draft.onDate)
    if (date !== null) fields['onDate'] = draft.onDate.trim() === '' ? 'Enter the date.' : date
  }
  const errors: FormErrors = { fields, form: null }
  return hasFormErrors(errors) ? errors : NO_FORM_ERRORS
}
