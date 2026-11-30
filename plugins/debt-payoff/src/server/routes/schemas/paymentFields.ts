import { isUuid } from '@wickermoney/plugin-sdk/server'
import { z } from 'zod'
import { PAYMENT_SOURCES } from '../../../shared/index.js'
import { isTimeZone } from '../../service/isTimeZone.js'

/** The IANA time zone that decides what today is; left out, UTC. */
export const timeZoneField = z.string().refine(isTimeZone, 'Send an IANA time zone such as America/New_York.')

/**
 * The payment source fields of a debt body. `paymentSource` names the source and
 * the others are the fields it uses; a source takes exactly its own (the service
 * checks them against the person's categories and items).
 */
export const paymentFields = {
  paymentSource: z.enum(PAYMENT_SOURCES, { error: 'Choose no source, a category or a recurring item.' }).optional(),
  paymentCategoryId: z.string({ error: 'Choose a category.' }).refine(isUuid, 'Choose a category.').nullable().optional(),
  paymentMerchantContains: z.string({ error: 'Send the merchant text as text.' }).max(200, 'Use at most 200 characters.').nullable().optional(),
  paymentRecurringItemId: z.string({ error: 'Choose a recurring item.' }).refine(isUuid, 'Choose a recurring item.').nullable().optional(),
} as const

/** Whether a body sends a payment field without the source that gives it meaning. */
export function sendsFieldsWithoutSource(body: {
  paymentSource?: unknown; paymentCategoryId?: unknown; paymentMerchantContains?: unknown; paymentRecurringItemId?: unknown
}): boolean {
  return body.paymentSource === undefined
    && (body.paymentCategoryId !== undefined || body.paymentMerchantContains !== undefined || body.paymentRecurringItemId !== undefined)
}
