import { addDays, addMonths } from '@wickermoney/plugin-sdk/date'
import { daysBetween, isCalendarDate } from './dates.js'

/** The periods a person can pick. */
export const PERIOD_PRESETS = [
  'last-month', 'this-month', 'last-quarter', 'this-quarter', 'ytd', 'last-year', 'this-year', 'custom',
] as const
/** One of {@link PERIOD_PRESETS}. */
export type PeriodPreset = (typeof PERIOD_PRESETS)[number]

/** The preset the page opens on: the last whole month, which is the first complete period to look back on. */
export const DEFAULT_PRESET: PeriodPreset = 'last-month'

/** The longest custom range, five years of days; a longer one is refused rather than slow. */
export const MAX_PERIOD_DAYS = 1830

/** A half-open range of calendar dates in the person's time zone: `from` is included, `to` is not. */
export interface Period {
  /** First day, `YYYY-MM-DD`. */
  readonly from: string
  /** The day after the last day, `YYYY-MM-DD`. */
  readonly to: string
  /** A short English name for headings: `November 2026`, `Q3 2026`, `2025`, `2026 so far`, or the two dates. */
  readonly label: string
  /** How many days the range covers. */
  readonly days: number
}

/** A period, the one before it to compare against, and the day it was worked out for. */
export interface ResolvedPeriod {
  readonly preset: PeriodPreset
  /** The person's today, `YYYY-MM-DD`. */
  readonly today: string
  readonly period: Period
  /** The period compared against: the previous month, quarter or year, or an equal-length range just before a custom one. */
  readonly prior: Period
}

/** What a request asks for: a preset, and for `custom` the two dates (`to` is the day after the last day). */
export interface PeriodSpec {
  readonly preset: PeriodPreset
  readonly from?: string
  readonly to?: string
}

/** A refusal with a stable code, so the route can answer with the field and message. */
export class PeriodError extends Error {
  constructor(message: string, readonly code: string, readonly field: string) {
    super(message)
    this.name = 'PeriodError'
  }
}

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
]

const make = (from: string, to: string, label: string): Period => ({ from, to, label, days: daysBetween(from, to) })

const monthStart = (year: number, month: number): string => `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-01`

function monthPeriod(start: string): Period {
  const year = Number(start.slice(0, 4))
  const month = Number(start.slice(5, 7))
  return make(start, addMonths(start, 1), `${MONTH_NAMES[month - 1] ?? ''} ${year}`)
}

function quarterPeriod(start: string): Period {
  const year = Number(start.slice(0, 4))
  const quarter = Math.floor((Number(start.slice(5, 7)) - 1) / 3) + 1
  return make(start, addMonths(start, 3), `Q${quarter} ${year}`)
}

function yearPeriod(year: number): Period {
  return make(monthStart(year, 1), monthStart(year + 1, 1), String(year))
}

/**
 * Turns a preset (or a custom range) into half-open dates in the person's time zone.
 *
 * `today` is passed in rather than read from a clock, so the same call always
 * gives the same answer and the route decides what "today" is for the person.
 * Every preset is a calendar unit (a month, a quarter, a year) except
 * `ytd`, which runs from January 1 to the end of today, and `custom`.
 *
 * The prior period is the same kind of unit one step back: the month before, the
 * quarter before, the year before. For `ytd` it is the same stretch of the year
 * before (January 1 to the same day, with a February 29 end clamped), for
 * `custom` it is the range of equal length ending where this one starts.
 *
 * @param spec - The preset and, for `custom`, `from` and `to`.
 * @param today - The person's current day, `YYYY-MM-DD`.
 * @returns The period, its prior period and `today`.
 * @throws {PeriodError} For a custom range that is missing, not a calendar date, empty, reversed or over {@link MAX_PERIOD_DAYS} days; or `from` and `to` sent with a preset other than `custom`.
 */
export function resolvePeriod(spec: PeriodSpec, today: string): ResolvedPeriod {
  const year = Number(today.slice(0, 4))
  const month = Number(today.slice(5, 7))
  const thisMonth = monthStart(year, month)
  const thisQuarter = monthStart(year, Math.floor((month - 1) / 3) * 3 + 1)

  if (spec.preset !== 'custom' && (spec.from !== undefined || spec.to !== undefined)) {
    throw new PeriodError('from and to are only used with the custom period.', 'bad_period', 'preset')
  }

  const build = (period: Period, prior: Period): ResolvedPeriod => ({ preset: spec.preset, today, period, prior })

  switch (spec.preset) {
    case 'this-month': return build(monthPeriod(thisMonth), monthPeriod(addMonths(thisMonth, -1)))
    case 'last-month': return build(monthPeriod(addMonths(thisMonth, -1)), monthPeriod(addMonths(thisMonth, -2)))
    case 'this-quarter': return build(quarterPeriod(thisQuarter), quarterPeriod(addMonths(thisQuarter, -3)))
    case 'last-quarter': return build(quarterPeriod(addMonths(thisQuarter, -3)), quarterPeriod(addMonths(thisQuarter, -6)))
    case 'this-year': return build(yearPeriod(year), yearPeriod(year - 1))
    case 'last-year': return build(yearPeriod(year - 1), yearPeriod(year - 2))
    case 'ytd': {
      const to = addDays(today, 1)
      const priorTo = addMonths(to, -12)
      return build(
        make(monthStart(year, 1), to, `${year} so far`),
        make(monthStart(year - 1, 1), priorTo, `${year - 1} to the same day`),
      )
    }
    case 'custom': {
      const { from, to } = spec
      if (from === undefined || to === undefined) {
        throw new PeriodError('Choose the first and last day.', 'bad_period', from === undefined ? 'from' : 'to')
      }
      if (!isCalendarDate(from)) throw new PeriodError('Enter the first day as YYYY-MM-DD.', 'bad_period', 'from')
      if (!isCalendarDate(to)) throw new PeriodError('Enter the end as YYYY-MM-DD.', 'bad_period', 'to')
      const days = daysBetween(from, to)
      if (days < 1) throw new PeriodError('The last day must not be before the first day.', 'bad_period', 'to')
      if (days > MAX_PERIOD_DAYS) {
        throw new PeriodError(`Choose a range of ${MAX_PERIOD_DAYS} days (five years) or fewer.`, 'period_too_long', 'to')
      }
      const priorFrom = addDays(from, -days)
      return build(
        make(from, to, `${from} to ${addDays(to, -1)}`),
        make(priorFrom, from, `${priorFrom} to ${addDays(from, -1)}`),
      )
    }
  }
}
