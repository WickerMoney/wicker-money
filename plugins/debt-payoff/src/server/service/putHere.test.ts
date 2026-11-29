import { beforeEach, describe, expect, it } from 'vitest'
import { buildPayoffPlan } from '../../shared/index.js'
import { InMemoryDebtStore } from '../testing/InMemoryDebtStore.js'
import { InMemoryDebtUnitOfWork } from '../testing/InMemoryDebtUnitOfWork.js'
import type { NewDebtInput } from './DebtFields.js'
import { DebtPayoffError } from './DebtPayoffError.js'
import { DebtPayoffService } from './DebtPayoffService.js'

const ALICE = 'alice'
const BOB = 'bob'
const NOW = new Date('2026-10-11T02:30:00Z')

let service: DebtPayoffService
const visa: NewDebtInput = { name: 'Visa', balance: '5000.0000', apr: '24.0000', minimumPayment: '150.0000' }
const loan: NewDebtInput = { name: 'Loan', balance: '8000.0000', apr: '6.0000', minimumPayment: '200.0000' }

async function codeOf(work: Promise<unknown>): Promise<{ status: number; code: string }> {
  try {
    await work
  } catch (error) {
    if (error instanceof DebtPayoffError) return { status: error.statusCode, code: error.code }
    throw error
  }
  throw new Error('Expected the call to be refused.')
}

beforeEach(() => {
  service = new DebtPayoffService(new InMemoryDebtUnitOfWork(new InMemoryDebtStore()), () => NOW)
})

describe('put it here', () => {
  it('every month agrees with saving the extra on that debt', async () => {
    await service.createDebt(ALICE, visa)
    const target = await service.createDebt(ALICE, loan)
    await service.saveSettings(ALICE, { strategy: 'avalanche', extraPayment: '100.0000' })
    const result = await service.putHere(ALICE, { mode: 'monthly', debtId: target.id, amount: '75.0000', timezone: 'UTC' })
    expect(result.kind).toBe('monthly')
    expect(Number(result.interestSaved)).toBeGreaterThan(0)

    await service.updateDebt(ALICE, target.id, { extraPayment: '75.0000' })
    const saved = await service.getPlan(ALICE, { timezone: 'UTC' })
    expect(saved.totalInterest).toBe(result.withChange.totalInterest)
    expect(saved.debtFreeDate).toBe(result.withChange.debtFreeDate)
    expect(saved.debts.find((d) => d.id === target.id)?.payoffDate).toBe(result.debt.withChange)
  })

  it('once agrees with saving the lump sum aimed at that debt, and saves nothing', async () => {
    await service.createDebt(ALICE, visa)
    const target = await service.createDebt(ALICE, loan)
    const result = await service.putHere(ALICE, { mode: 'once', debtId: target.id, amount: '2000.0000', onDate: '2026-12-11', timezone: 'UTC' })
    expect(result.lumpSum).toMatchObject({ status: 'applied', paid: '2000.0000' })
    expect(await service.listLumpSums(ALICE)).toEqual([])

    await service.createLumpSum(ALICE, { onDate: '2026-12-11', amount: '2000.0000', allocations: [{ debtId: target.id, amount: '2000.0000' }] })
    const saved = await service.getPlan(ALICE, { timezone: 'UTC' })
    expect(saved.totalInterest).toBe(result.withChange.totalInterest)
    expect(saved.debtFreeDate).toBe(result.withChange.debtFreeDate)
  })

  it('starts from the saved lump sums and the saved settings, or the ones it is given', async () => {
    const a = await service.createDebt(ALICE, visa)
    await service.createDebt(ALICE, loan)
    await service.createLumpSum(ALICE, { onDate: '2026-11-11', amount: '1000.0000' })
    await service.saveSettings(ALICE, { strategy: 'snowball', extraPayment: '200.0000' })
    const req = { mode: 'monthly', debtId: a.id, amount: '50.0000', timezone: 'UTC' } as const
    const fromSaved = await service.putHere(ALICE, req)
    const plan = await service.getPlan(ALICE, { timezone: 'UTC' })
    expect(fromSaved.current.totalInterest).toBe(plan.totalInterest)
    expect(await service.putHere(ALICE, { ...req, strategy: 'snowball', extraPayment: '200.0000' })).toEqual(fromSaved)
    expect((await service.putHere(ALICE, { ...req, strategy: 'avalanche', extraPayment: '0.0000' })).current.totalInterest).not.toBe(plan.totalInterest)
  })

  it('says a date that has passed, or is past the plan, changes nothing', async () => {
    const a = await service.createDebt(ALICE, visa)
    const past = await service.putHere(ALICE, { mode: 'once', debtId: a.id, amount: '999.0000', onDate: '2020-01-01', timezone: 'UTC' })
    expect(past.lumpSum?.status).toBe('past')
    expect(past.interestSaved).toBe('0.0000')
    expect(past.monthsSaved).toBe(0)
    const far = await service.putHere(ALICE, { mode: 'once', debtId: a.id, amount: '999.0000', onDate: '2099-01-01', timezone: 'UTC' })
    expect(far.lumpSum?.status).toBe('beyond_limit')
    expect(far.withChange).toEqual(far.current)
  })

  it('uses the caller\'s time zone to decide what today is', async () => {
    const a = await service.createDebt(ALICE, visa)
    // 2026-10-11 02:30 UTC is still the 10th in New York: the 10th is not in the past there, and is in UTC? Both days are today or later.
    const ny = await service.putHere(ALICE, { mode: 'once', debtId: a.id, amount: '10.0000', onDate: '2026-10-10', timezone: 'America/New_York' })
    const utc = await service.putHere(ALICE, { mode: 'once', debtId: a.id, amount: '10.0000', onDate: '2026-10-10', timezone: 'UTC' })
    expect(ny.lumpSum?.status).toBe('applied')
    expect(utc.lumpSum?.status).toBe('past')
  })

  it('is the plan\'s own answer for a debt in deferment', async () => {
    const d = await service.createDebt(ALICE, { ...loan, repaymentStartsOn: '2027-06-01' })
    const result = await service.putHere(ALICE, { mode: 'monthly', debtId: d.id, amount: '200.0000', timezone: 'UTC' })
    expect(Number(result.interestSaved)).toBeGreaterThan(0)
    const plan = buildPayoffPlan([{ id: d.id, name: 'Loan', balance: '8000.0000', apr: '6.0000', minimumPayment: '200.0000', extraPayment: '200.0000', repaymentStartsOn: '2027-06-01' }],
      { strategy: 'avalanche', extraPayment: '0.0000', startDate: '2026-10-11' })
    expect(result.withChange.debtFreeDate).toBe(plan.debtFreeDate)
  })

  it('refuses an archived debt and a debt left out of the plan, with a reason each', async () => {
    const archived = await service.createDebt(ALICE, visa)
    const out = await service.createDebt(ALICE, loan)
    await service.updateDebt(ALICE, archived.id, { archived: true })
    await service.updateDebt(ALICE, out.id, { included: false })
    expect(await codeOf(service.putHere(ALICE, { mode: 'monthly', debtId: archived.id, amount: '10.0000', timezone: 'UTC' }))).toEqual({ status: 409, code: 'debt_archived' })
    expect(await codeOf(service.putHere(ALICE, { mode: 'once', debtId: out.id, amount: '10.0000', onDate: '2027-01-01', timezone: 'UTC' }))).toEqual({ status: 409, code: 'debt_not_in_plan' })
  })

  it('answers a debt that is not the caller\'s, or does not exist, as not found', async () => {
    await service.createDebt(ALICE, visa)
    const theirs = await service.createDebt(BOB, visa)
    expect(await codeOf(service.putHere(ALICE, { mode: 'monthly', debtId: theirs.id, amount: '10.0000', timezone: 'UTC' }))).toEqual({ status: 404, code: 'not_found' })
    expect(await codeOf(service.putHere(ALICE, { mode: 'monthly', debtId: '00000000-0000-4000-8000-000000000000', amount: '10.0000', timezone: 'UTC' }))).toEqual({ status: 404, code: 'not_found' })
  })

  it('refuses a sum with the debt\'s own extra that is too large to hold', async () => {
    const d = await service.createDebt(ALICE, { ...visa, extraPayment: '999999999999999.9999' })
    expect(await codeOf(service.putHere(ALICE, { mode: 'monthly', debtId: d.id, amount: '1.0000', timezone: 'UTC' }))).toEqual({ status: 400, code: 'invalid_amount' })
  })
})
