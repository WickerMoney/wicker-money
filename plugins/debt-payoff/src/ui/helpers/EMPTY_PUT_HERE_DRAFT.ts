import type { PutHereDraft } from '../models/index.js'

/** A blank "put money here" form: every month, no amount. */
export const EMPTY_PUT_HERE_DRAFT: PutHereDraft = { mode: 'monthly', amount: '', onDate: '' }
