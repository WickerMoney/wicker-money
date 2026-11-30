import { describe, expect, it } from 'vitest'
import { compare, leftOverOf, runwayOf, shortfallOf, sum } from './figures.js'

describe('compare', () => {
  it('gives the change and a one-decimal percentage of the prior figure', () => {
    expect(compare('120.00', '100.00')).toEqual({ current: '120.0000', prior: '100.0000', change: '20.0000', percent: '20.0' })
    expect(compare('80', '100')).toMatchObject({ change: '-20.0000', percent: '-20.0' })
    expect(compare('100.01', '300')).toMatchObject({ percent: '-66.7' })
  })

  it('rounds half away from zero and keeps cents exact', () => {
    // (0.3 - 0.1) / 0.1 = 200%; 0.1 + 0.2 style sums never go through a float.
    expect(compare('0.30', '0.10')).toMatchObject({ change: '0.2000', percent: '200.0' })
    expect(compare('1.0005', '1')).toMatchObject({ change: '0.0005', percent: '0.1' })
    expect(compare('-1.0005', '-1')).toMatchObject({ change: '-0.0005', percent: '-0.1' })
  })

  it('has no percentage when the prior figure is zero, and measures against the size of a negative one', () => {
    expect(compare('50', '0')).toMatchObject({ change: '50.0000', percent: null })
    expect(compare('0', '0')).toMatchObject({ change: '0.0000', percent: null })
    // Left over improved from -800 to -400: +50%, not -50%.
    expect(compare('-400', '-800')).toMatchObject({ change: '400.0000', percent: '50.0' })
  })
})

describe('left over and the shortfall', () => {
  it('is income less spending less debt payments, exactly', () => {
    expect(leftOverOf('5000.10', '3000.05', '1200.00')).toBe('800.0500')
    expect(leftOverOf('1000', '1500', '300')).toBe('-800.0000')
  })

  it('is not a shortfall when something is left, and is covered up to what left the savings accounts', () => {
    expect(shortfallOf('0.0000', '500')).toBeNull()
    expect(shortfallOf('200', '500')).toBeNull()
    expect(shortfallOf('-800', '800')).toEqual({ amount: '800.0000', coveredFromSavings: '800.0000', otherSources: '0.0000' })
    expect(shortfallOf('-800', '500')).toEqual({ amount: '800.0000', coveredFromSavings: '500.0000', otherSources: '300.0000' })
    expect(shortfallOf('-800', '1500')).toEqual({ amount: '800.0000', coveredFromSavings: '800.0000', otherSources: '0.0000' })
    expect(shortfallOf('-800', '0')).toEqual({ amount: '800.0000', coveredFromSavings: '0.0000', otherSources: '800.0000' })
  })
})

describe('sum', () => {
  it('adds in exact units', () => {
    expect(sum(['0.1', '0.2'])).toBe('0.3000')
    expect(sum([])).toBe('0.0000')
    expect(sum(['9999999999999999.9999', '0.0001'])).toBe('10000000000000000.0000')
  })
})

describe('runwayOf', () => {
  const base = { emergencyAccounts: 1, balance: '12000', asOf: '2026-12-01' } as const

  it('divides the balance by the average monthly outflow over twelve months', () => {
    // 36 000 over 365 days is about 3 000 a month (30.4375 days): 12 000 lasts about 4 months (3 002.05 a month).
    const r = runwayOf({ ...base, outflow: '36000', firstTransaction: '2020-01-01' })
    expect(r).toMatchObject({ months: '4.0', reason: null, basis: 'full', from: '2025-12-01', to: '2026-12-01', days: 365 })
    expect(r.averageMonthly).toBe('3002.0548')
  })

  it('is a partial window from the first transaction when there is less than a year', () => {
    // 100 days of history, 3 000 out: 913.125 a month... 12 000 / 913.125 = 13.1 months.
    const r = runwayOf({ ...base, outflow: '3000', firstTransaction: '2026-08-23' })
    expect(r).toMatchObject({ basis: 'partial', from: '2026-08-23', days: 100 })
    expect(r.months).toBe('13.1')
    expect(r.averageMonthly).toBe('913.1250')
  })

  it('gives no answer, with the reason, rather than a wild one', () => {
    expect(runwayOf({ ...base, emergencyAccounts: 0, outflow: '100', firstTransaction: '2020-01-01' })).toMatchObject({ months: null, reason: 'no_emergency_fund' })
    expect(runwayOf({ ...base, outflow: '100', firstTransaction: '2026-11-20' })).toMatchObject({ months: null, reason: 'not_enough_data', days: 11, basis: 'partial' })
    expect(runwayOf({ ...base, outflow: '100', firstTransaction: null })).toMatchObject({ months: null, reason: 'not_enough_data' })
    expect(runwayOf({ ...base, outflow: '0', firstTransaction: '2020-01-01' })).toMatchObject({ months: null, reason: 'no_spending' })
  })

  it('shows zero months for a fund that is empty or overdrawn', () => {
    expect(runwayOf({ ...base, balance: '-50', outflow: '36000', firstTransaction: '2020-01-01' }).months).toBe('0.0')
  })
})
