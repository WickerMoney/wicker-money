import { z } from 'zod'
import { timeZoneField } from './paymentFields.js'

/** The query string of `GET /debts`: `includeArchived=true` lists archived debts too, and `tz` decides what today is for the estimates. */
export const listDebtsQuery = z.object({
  includeArchived: z.enum(['true', 'false'], { error: 'Send true or false.' }).optional(),
  tz: timeZoneField.optional(),
})
