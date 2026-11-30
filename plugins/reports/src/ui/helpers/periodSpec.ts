import { addDays } from '@wickermoney/plugin-sdk/date'
import { MAX_PERIOD_DAYS, daysBetween, isCalendarDate, type PeriodPreset } from '../../shared/index.js'

/** What the period controls hold: the preset and, for Custom, the two dates as typed. `to` is the last day, included. */
export interface PeriodDraft {
  readonly preset: PeriodPreset
  readonly from: string
  readonly to: string
}

/** A period ready to ask for. `to` is the day after the last day, as the API wants it. */
export interface PeriodRequest {
  readonly preset: PeriodPreset
  readonly from?: string
  readonly to?: string
}

/** Problems by field, or the request. */
export type PeriodCheck =
  | { readonly ok: true; readonly request: PeriodRequest }
  | { readonly ok: false; readonly errors: Readonly<Record<'from' | 'to', string | undefined>> }

/**
 * Checks the controls and turns them into a request.
 *
 * The person types the last day they want included; the API's range is half
 * open, so one day is added here. Every problem is found before anything is sent.
 *
 * @param draft - The controls.
 * @returns The request, or a message for each field that is wrong.
 */
export function checkPeriod(draft: PeriodDraft): PeriodCheck {
  if (draft.preset !== 'custom') return { ok: true, request: { preset: draft.preset } }
  const from = draft.from.trim()
  const to = draft.to.trim()
  const errors: Record<'from' | 'to', string | undefined> = { from: undefined, to: undefined }
  if (!isCalendarDate(from)) errors.from = 'Enter the first day as year-month-day, such as 2026-01-01.'
  if (!isCalendarDate(to)) errors.to = 'Enter the last day as year-month-day, such as 2026-03-31.'
  if (errors.from === undefined && errors.to === undefined) {
    const exclusive = addDays(to, 1)
    const days = daysBetween(from, exclusive)
    if (days < 1) errors.to = 'The last day must be the same day as the first, or later.'
    else if (days > MAX_PERIOD_DAYS) errors.to = 'Choose a range of five years or less.'
    else return { ok: true, request: { preset: 'custom', from, to: exclusive } }
  }
  return { ok: false, errors }
}

/** The query string for a request, with the person's time zone. */
export function periodQuery(request: PeriodRequest, timezone: string): string {
  const params = new URLSearchParams({ preset: request.preset })
  if (request.from !== undefined) params.set('from', request.from)
  if (request.to !== undefined) params.set('to', request.to)
  params.set('tz', timezone)
  return params.toString()
}
