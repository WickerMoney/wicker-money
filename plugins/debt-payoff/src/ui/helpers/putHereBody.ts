import type { PutHereDraft } from '../models/index.js'

/**
 * The request body for the "put money here" form: text as typed, trimmed (the server parses and normalises it, so
 * the client never turns money into a number), and the date only for a one-time amount.
 *
 * @param debtId - The debt the money is for.
 * @param draft - A form that passed `checkPutHereDraft`.
 */
export function putHereBody(debtId: string, draft: PutHereDraft): Record<string, unknown> {
  return {
    debtId,
    mode: draft.mode,
    amount: draft.amount.trim(),
    ...(draft.mode === 'once' ? { onDate: draft.onDate.trim() } : {}),
  }
}
