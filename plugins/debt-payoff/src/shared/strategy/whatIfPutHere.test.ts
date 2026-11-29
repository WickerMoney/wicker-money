import { moneyToUnits } from '@wickermoney/plugin-sdk/money'
import { describe, expect, it } from 'vitest'
import { buildPayoffPlan } from './buildPayoffPlan.js'
import type { DebtInput } from './DebtInput.js'
import { STRATEGIES } from './STRATEGIES.js'
import { whatIfLumpSum } from './whatIfLumpSum.js'
import { whatIfPutHere } from './whatIfPutHere.js'

const START = '2026-10-10'
const debt = (id: string, balance: string, apr: string, minimumPayment: string, extra: Partial<DebtInput> = {}): DebtInput => ({
  id, name: id, balance, apr, minimumPayment, ...extra,
})
const a = debt('a', '5000', '24', '150')
const b = debt('b', '1200', '8', '50')
const c = debt('c', '8000', '6', '200')
const debts = [a, b, c]
const options = { strategy: 'avalanche' as const, extraPayment: '300', startDate: START }
const units = (value: string | null): bigint => moneyToUnits(value ?? '0')

describe('put it here, every month', () => {
  it('is the plan with the amount added to that debt\'s own extra', () => {
    const result = whatIfPutHere(debts, options, { kind: 'monthly', debtId: 'c', amount: '100' })
    const now = buildPayoffPlan(debts, options)
    const raised = buildPayoffPlan([a, b, debt('c', '8000', '6', '200', { extraPayment: '100.0000' })], options)
    expect(result.current.totalInterest).toBe(now.totalInterest)
    expect(result.withChange.totalInterest).toBe(raised.totalInterest)
    expect(result.withChange.debtFreeDate).toBe(raised.debtFreeDate)
    expect(units(result.interestSaved)).toBe(units(now.totalInterest) - units(raised.totalInterest))
    expect(result.monthsSaved).toBe(now.months - raised.months)
    expect(result.lumpSum).toBeNull()
    expect(result.kind).toBe('monthly')
  })

  it('adds to an extra the debt already has', () => {
    const withEarmark = [a, b, debt('c', '8000', '6', '200', { extraPayment: '50' })]
    const result = whatIfPutHere(withEarmark, options, { kind: 'monthly', debtId: 'c', amount: '100' })
    const expected = buildPayoffPlan([a, b, debt('c', '8000', '6', '200', { extraPayment: '150.0000' })], options)
    expect(result.withChange.totalInterest).toBe(expected.totalInterest)
    expect(result.current.totalInterest).toBe(buildPayoffPlan(withEarmark, options).totalInterest)
  })

  it('reports when this debt itself is cleared, now and with the change', () => {
    const result = whatIfPutHere(debts, options, { kind: 'monthly', debtId: 'c', amount: '100' })
    const now = buildPayoffPlan(debts, options).debts.find((d) => d.id === 'c')
    const next = buildPayoffPlan([a, b, debt('c', '8000', '6', '200', { extraPayment: '100.0000' })], options).debts.find((d) => d.id === 'c')
    expect(result.debt).toEqual({ current: now?.payoffDate, withChange: next?.payoffDate })
    expect(result.debt.withChange! < result.debt.current!).toBe(true)
  })

  it('never saves less than nothing, and saves nothing on a debt that is already paid in month one', () => {
    const tiny = debt('t', '10', '12', '25')
    const result = whatIfPutHere([tiny, a], options, { kind: 'monthly', debtId: 't', amount: '500' })
    expect(units(result.interestSaved)).toBeGreaterThanOrEqual(0n)
    expect(result.coversBalance).toBe(true)
  })

  it('says the extra covers the balance only when it does', () => {
    expect(whatIfPutHere(debts, options, { kind: 'monthly', debtId: 'b', amount: '100' }).coversBalance).toBe(false)
    expect(whatIfPutHere(debts, options, { kind: 'monthly', debtId: 'b', amount: '1200' }).coversBalance).toBe(true)
  })

  it('pays a deferred debt before its repayment starts, as any extra does', () => {
    const deferred = debt('d', '3000', '6', '100', { repaymentStartsOn: '2027-06-01' })
    const result = whatIfPutHere([deferred], { ...options, extraPayment: '0' }, { kind: 'monthly', debtId: 'd', amount: '200' })
    const plan = buildPayoffPlan([debt('d', '3000', '6', '100', { repaymentStartsOn: '2027-06-01', extraPayment: '200.0000' })], { ...options, extraPayment: '0' })
    expect(plan.schedule[0]?.debts[0]?.payment).toBe('200.0000')
    expect(result.withChange.debtFreeDate).toBe(plan.debtFreeDate)
    expect(units(result.interestSaved)).toBeGreaterThan(0n)
  })

  it('is the same under every strategy as saving the extra', () => {
    for (const strategy of STRATEGIES) {
      const opts = { ...options, strategy }
      const result = whatIfPutHere(debts, opts, { kind: 'monthly', debtId: 'a', amount: '75' })
      const expected = buildPayoffPlan([debt('a', '5000', '24', '150', { extraPayment: '75.0000' }), b, c], opts)
      expect(result.withChange.totalInterest, strategy).toBe(expected.totalInterest)
    }
  })
})

describe('put it here, once', () => {
  const on = '2026-12-10'

  it('is a lump sum aimed wholly at that debt', () => {
    const result = whatIfPutHere(debts, options, { kind: 'once', debtId: 'b', amount: '500', onDate: on })
    const viaLump = whatIfLumpSum(debts, options, {
      id: 'x', onDate: on, amount: '500', allocations: [{ debtId: 'b', amount: '500' }],
    })
    expect(result.withChange).toEqual(viaLump.withLumpSum)
    expect(result.current).toEqual(viaLump.current)
    expect(result.interestSaved).toBe(viaLump.interestSaved)
    expect(result.monthsSaved).toBe(viaLump.monthsSaved)
    expect(result.lumpSum).toMatchObject({ status: 'applied', paid: '500.0000', unused: '0.0000' })
    expect(result.coversBalance).toBe(false)
  })

  it('keeps the saved lump sums in both scenarios, so the difference is the amount alone', () => {
    const saved = { id: 'saved', onDate: '2026-11-10', amount: '2000' }
    const result = whatIfPutHere(debts, { ...options, lumpSums: [saved] }, { kind: 'once', debtId: 'a', amount: '1000', onDate: on })
    expect(result.current.totalInterest).toBe(buildPayoffPlan(debts, { ...options, lumpSums: [saved] }).totalInterest)
  })

  it('changes nothing for a date that has passed, and says so', () => {
    const result = whatIfPutHere(debts, options, { kind: 'once', debtId: 'a', amount: '9999', onDate: '2026-01-01' })
    expect(result.lumpSum?.status).toBe('past')
    expect(result.interestSaved).toBe('0.0000')
    expect(result.monthsSaved).toBe(0)
    expect(result.withChange).toEqual(result.current)
    expect(result.debt.withChange).toBe(result.debt.current)
  })

  it('changes nothing for a date after the plan ends, and says so', () => {
    const result = whatIfPutHere(debts, options, { kind: 'once', debtId: 'a', amount: '500', onDate: '2099-01-01' })
    expect(result.lumpSum?.status).toBe('beyond_limit')
    expect(result.withChange).toEqual(result.current)
  })

  it('reports what the debt could not take as unused instead of sending it to another debt', () => {
    const result = whatIfPutHere(debts, options, { kind: 'once', debtId: 'b', amount: '5000', onDate: on })
    expect(units(result.lumpSum?.paid ?? '0')).toBeGreaterThan(0n)
    // Debt b owes far less than 5000 by December; what it cannot take follows the strategy to the others.
    expect(units(result.lumpSum?.paid ?? '0') + units(result.lumpSum?.unused ?? '0')).toBe(5000_0000n)
  })

  it('has no comparison when either plan never ends', () => {
    const stuck = debt('s', '100000', '30', '1')
    const result = whatIfPutHere([stuck], { ...options, extraPayment: '0' }, { kind: 'once', debtId: 's', amount: '10', onDate: on })
    expect(result.interestSaved).toBeNull()
    expect(result.monthsSaved).toBeNull()
    expect(result.debt.current).toBeNull()
  })
})

describe('what it refuses', () => {
  it('a debt that is not in the plan', () => {
    expect(() => whatIfPutHere(debts, options, { kind: 'monthly', debtId: 'zzz', amount: '10' })).toThrow(/not in the plan/)
    expect(() => whatIfPutHere(debts, options, { kind: 'once', debtId: 'zzz', amount: '10', onDate: '2026-12-10' })).toThrow(/not in the plan/)
  })

  it('an amount the engine cannot read', () => {
    expect(() => whatIfPutHere(debts, options, { kind: 'monthly', debtId: 'a', amount: '1.23456' })).toThrow(RangeError)
    expect(() => whatIfPutHere(debts, options, { kind: 'once', debtId: 'a', amount: '0', onDate: '2026-12-10' })).toThrow(RangeError)
  })

  it('does not touch its input, and answers the same twice', () => {
    const copy = structuredClone({ debts, options })
    const first = JSON.stringify(whatIfPutHere(debts, options, { kind: 'monthly', debtId: 'a', amount: '50' }))
    expect({ debts, options }).toEqual(copy)
    expect(JSON.stringify(whatIfPutHere(debts, options, { kind: 'monthly', debtId: 'a', amount: '50' }))).toBe(first)
  })
})
