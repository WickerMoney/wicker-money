import { z } from 'zod'
import { DEFAULT_PRESET, isCalendarDate, isTimeZone, PERIOD_PRESETS } from '../../../shared/index.js'

/**
 * The query string every report route shares.
 *
 * `preset` defaults to the last whole month. `from` and `to` are used only with
 * `preset=custom` (the service refuses them otherwise) and are half-open: `to`
 * is the day after the last day. `tz` is the person's IANA time zone, which
 * decides what today is; it defaults to UTC. Other parameters are ignored.
 */
export const periodQuery = z.object({
  preset: z.enum(PERIOD_PRESETS, { error: `Use one of: ${PERIOD_PRESETS.join(', ')}.` }).default(DEFAULT_PRESET),
  from: z.string().refine(isCalendarDate, 'Enter a date as year-month-day, such as 2026-01-01.').optional(),
  to: z.string().refine(isCalendarDate, 'Enter a date as year-month-day, such as 2026-02-01.').optional(),
  tz: z.string().refine(isTimeZone, 'Send an IANA time zone such as America/New_York.').optional(),
})

/** `GET /largest-purchases` adds how many and whether to leave recurring ones out. */
export const purchasesQuery = periodQuery.extend({
  limit: z.string().regex(/^\d{1,3}$/, 'Send a whole number.').transform(Number).optional(),
  excludeRecurring: z.enum(['true', 'false'], { error: 'Use true or false.' }).optional(),
})
