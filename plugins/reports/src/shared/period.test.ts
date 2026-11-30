import { addDays } from '@wickermoney/plugin-sdk/date'
import { describe, expect, it } from 'vitest'
import { MAX_PERIOD_DAYS, PeriodError, resolvePeriod, type PeriodPreset } from './period.js'

const at = (preset: PeriodPreset, today: string) => resolvePeriod({ preset }, today)
const range = (p: { from: string; to: string }) => `${p.from}..${p.to}`

describe('resolvePeriod, half-open and in the person\'s today', () => {
  it('this and last month, with the month before as the prior', () => {
    const t = at('this-month', '2026-11-29')
    expect([range(t.period), t.period.label, t.period.days]).toEqual(['2026-11-01..2026-12-01', 'November 2026', 30])
    expect(range(t.prior)).toBe('2026-10-01..2026-11-01')
    const l = at('last-month', '2026-11-29')
    expect([range(l.period), range(l.prior)]).toEqual(['2026-10-01..2026-11-01', '2026-09-01..2026-10-01'])
  })

  it('last month in January is December of the year before', () => {
    const l = at('last-month', '2027-01-03')
    expect([range(l.period), l.period.label, range(l.prior)]).toEqual(['2026-12-01..2027-01-01', 'December 2026', '2026-11-01..2026-12-01'])
  })

  it('quarters, across a year boundary too', () => {
    const q = at('this-quarter', '2026-11-29')
    expect([range(q.period), q.period.label, range(q.prior)]).toEqual(['2026-10-01..2027-01-01', 'Q4 2026', '2026-07-01..2026-10-01'])
    const l = at('last-quarter', '2027-02-10')
    expect([range(l.period), l.period.label, range(l.prior)]).toEqual(['2026-10-01..2027-01-01', 'Q4 2026', '2026-07-01..2026-10-01'])
  })

  it('years: this year is the whole calendar year, last year is the one before', () => {
    expect(range(at('this-year', '2026-11-29').period)).toBe('2026-01-01..2027-01-01')
    const l = at('last-year', '2026-11-29')
    expect([range(l.period), l.period.label, range(l.prior)]).toEqual(['2025-01-01..2026-01-01', '2025', '2024-01-01..2025-01-01'])
  })

  it('year to date runs to the end of today, and its prior is the same stretch a year earlier', () => {
    const y = at('ytd', '2026-11-29')
    expect([range(y.period), range(y.prior)]).toEqual(['2026-01-01..2026-11-30', '2025-01-01..2025-11-30'])
    // A leap day ends the prior period on the 1st of March, clamped.
    const leap = at('ytd', '2028-02-29')
    expect([range(leap.period), range(leap.prior)]).toEqual(['2028-01-01..2028-03-01', '2027-01-01..2027-03-01'])
  })

  it('custom: the prior is the equal-length range ending where this one starts', () => {
    const c = resolvePeriod({ preset: 'custom', from: '2026-03-10', to: '2026-03-20' }, '2026-11-29')
    expect([range(c.period), c.period.days, c.period.label]).toEqual(['2026-03-10..2026-03-20', 10, '2026-03-10 to 2026-03-19'])
    expect(range(c.prior)).toBe('2026-02-28..2026-03-10')
  })

  it('takes today from the caller, so a different day in another zone gives another month', () => {
    expect(at('this-month', '2026-12-31').period.label).toBe('December 2026')
    expect(at('this-month', '2027-01-01').period.label).toBe('January 2027')
  })

  it('refuses a custom range that is missing, reversed, empty, not a date or too long, naming the field', () => {
    const bad = (spec: Parameters<typeof resolvePeriod>[0]) => {
      try { resolvePeriod(spec, '2026-11-29') } catch (e) { return e instanceof PeriodError ? [e.code, e.field] : String(e) }
      return 'accepted'
    }
    expect(bad({ preset: 'custom' })).toEqual(['bad_period', 'from'])
    expect(bad({ preset: 'custom', from: '2026-01-01' })).toEqual(['bad_period', 'to'])
    expect(bad({ preset: 'custom', from: '2026-02-30', to: '2026-03-01' })).toEqual(['bad_period', 'from'])
    expect(bad({ preset: 'custom', from: '2026-03-01', to: '2026-03-01' })).toEqual(['bad_period', 'to'])
    expect(bad({ preset: 'custom', from: '2026-03-02', to: '2026-03-01' })).toEqual(['bad_period', 'to'])
    expect(bad({ preset: 'custom', from: '2020-01-01', to: '2026-01-01' })).toEqual(['period_too_long', 'to'])
    expect(bad({ preset: 'ytd', from: '2026-01-01' })).toEqual(['bad_period', 'preset'])
  })

  it('accepts exactly the longest range', () => {
    const c = resolvePeriod({ preset: 'custom', from: '2021-01-01', to: addDays('2021-01-01', MAX_PERIOD_DAYS) }, '2026-11-29')
    expect(c.period.days).toBe(MAX_PERIOD_DAYS)
    expect(() => resolvePeriod({ preset: 'custom', from: '2021-01-01', to: addDays('2021-01-01', MAX_PERIOD_DAYS + 1) }, '2026-11-29')).toThrow(PeriodError)
  })
})
