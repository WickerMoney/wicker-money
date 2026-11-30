import { z } from 'zod'
import { timeZoneField } from './paymentFields.js'

/** The query string of `GET /debts/:id`: `tz` decides what today is for the estimate. */
export const debtQuery = z.object({ tz: timeZoneField.optional() })
