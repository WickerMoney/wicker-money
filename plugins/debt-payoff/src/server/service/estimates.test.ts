import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { identityCorpus } from '../../shared/strategy/identityCorpus.js'
import { STRATEGIES } from '../../shared/index.js'
import { InMemoryDebtStore, type StoredTransaction } from '../testing/InMemoryDebtStore.js'
import { InMemoryDebtUnitOfWork } from '../testing/InMemoryDebtUnitOfWork.js'
import type { NewDebtInput } from './DebtFields.js'
import { DebtPayoffError } from './DebtPayoffError.js'
import { DebtPayoffService } from './DebtPayoffService.js'

const ALICE = 'alice'
const BOB = 'bob'
// Today is 2026-10-11 in UTC (still the 10th in New York).
const NOW = new Date('2026-10-11T02:30:00Z')

let store: InMemoryDebtStore
let service: DebtPayoffService

const card: NewDebtInput = { name: 'Visa', balance: '1000.0000', apr: '12.0000', minimumPayment: '35.0000' }

const category = (userId: string, name: string, over: Partial<{ kind: 'expense' | 'income' | 'transfer'; parentName: string | null; enabled: boolean }> = {}): string => {
  const id = store.newId()
  store.categories.push({ userId, id, name, parentName: over.parentName ?? null, kind: over.kind ?? 'expense', enabled: over.enabled ?? true })
  return id
}

const bill = (userId: string, name: string, over: Partial<{ kind: 'bill' | 'income'; frequency: string; seriesStartDate: string }> = {}): string => {
  const id = store.newId()
  store.bills.push({
    userId, id, name, kind: over.kind ?? 'bill', frequency: over.frequency ?? 'monthly', amount: '-100.0000',
    categoryName: null, endDate: null, seriesStartDate: over.seriesStartDate ?? '2026-01-15', occurrences: [],
  })
  return id
}

let nextTx = 1
const tx = (userId: string, date: string, amount: string, over: Partial<StoredTransaction> = {}): string => {
  const id = `10000000-0000-4000-8000-${String(nextTx++).padStart(12, '0')}`
  store.transactions.push({
    userId, id, date, merchant: 'Lender', categoryId: null, amount, splits: [], transfer: false, settles: null, ...over,
  })
  return id
}

/** Moves a debt's anchor, which `createDebt` sets to today. */
const anchor = (debtId: string, date: string): void => {
  const row = store.debts.find((d) => d.id === debtId)
  if (row === undefined) throw new Error('no such debt')
  row.balance_as_of = date
}

async function codeOf(work: Promise<unknown>): Promise<{ status: number; code: string; field?: string }> {
  try {
    await work
  } catch (error) {
    if (error instanceof DebtPayoffError) return { status: error.statusCode, code: error.code, ...(error.issues?.[0]?.path[0] === undefined ? {} : { field: String(error.issues[0].path[0]) }) }
    throw error
  }
  throw new Error('Expected the call to be refused.')
}

beforeEach(() => {
  store = new InMemoryDebtStore()
  service = new DebtPayoffService(new InMemoryDebtUnitOfWork(store), () => NOW)
})

describe('with no payment source: nothing changes', () => {
  const corpus = identityCorpus()
  const digests = (file: string): Record<string, string> =>
    JSON.parse(readFileSync(join(import.meta.dirname, '../../shared/strategy', file), 'utf8')) as Record<string, string>
  const expected = { ...digests('identityDigests.json'), ...digests('identityDigestsCustom.json') }

  it.each(STRATEGIES)('builds the byte-identical %s plan for every corpus case through the service', async (strategy) => {
    const mismatches: string[] = []
    for (const c of corpus) {
      const s = new InMemoryDebtStore()
      c.debts.forEach((d, i) => {
        s.debts.push({
          id: d.id, userId: ALICE, createdAt: i, name: d.name, balance: d.balance, apr: d.apr, minimum_payment: d.minimumPayment,
          account_id: null, sort_order: i, archived: false, included: true, extra_payment: d.extraPayment ?? '0',
          repayment_starts_on: d.repaymentStartsOn ?? null, promo_apr: d.promoApr ?? null, promo_ends_on: d.promoEndsOn ?? null,
          promo_deferred_interest: d.promoDeferredInterest ?? false, promo_interest_base: d.promoInterestBase ?? 'original',
          compounding: d.compounding ?? 'monthly',
          // Whatever the anchor is, a debt with no source is not estimated.
          balance_as_of: '2020-01-01', payment_source: 'none', payment_category_id: null, payment_merchant_contains: null, payment_recurring_item_id: null,
        })
      })
      const svc = new DebtPayoffService(new InMemoryDebtUnitOfWork(s), () => new Date(`${c.startDate}T12:00:00Z`))
      const { excludedDebts, estimatedBalances, ...plan } = await svc.getPlan(ALICE, { timezone: 'UTC', strategy, extraPayment: c.extraPayment })
      expect(excludedDebts).toEqual([])
      expect(estimatedBalances).toBeUndefined()
      const digest = createHash('sha256').update(JSON.stringify(plan)).digest('hex')
      if (digest !== expected[`${c.name} ${strategy}`]) mismatches.push(c.name)
    }
    expect(mismatches).toEqual([])
  })

  it('shows a debt with a stored balance and no source exactly as before: no estimate, the balance as the balance', async () => {
    const debt = await service.createDebt(ALICE, card)
    expect(debt).toMatchObject({ paymentSource: 'none', paymentCategoryId: null, paymentMerchantContains: null, paymentRecurringItemId: null, estimate: null })
    const listed = await service.listDebts(ALICE, false)
    expect(listed[0]?.estimate).toBeNull()
    const plan = await service.getPlan(ALICE, { timezone: 'UTC' })
    expect(plan.debts[0]?.startingBalance).toBe('1000.0000')
    expect('estimatedBalances' in plan).toBe(false)
  })
})

describe('the estimate from a category', () => {
  it('counts payments after the anchor, accrues interest, and starts the plan from the estimate', async () => {
    const car = category(ALICE, 'Car Payment')
    const debt = await service.createDebt(ALICE, { ...card, paymentSource: 'category', paymentCategoryId: car })
    anchor(debt.id, '2026-07-31')
    // Payments on the last day of August and September, 100 each, and one that is not in the category.
    const a = tx(ALICE, '2026-08-31', '-100.0000', { categoryId: car })
    const b = tx(ALICE, '2026-09-30', '-100.0000', { categoryId: car })
    tx(ALICE, '2026-09-15', '-500.0000', { categoryId: category(ALICE, 'Groceries') })

    const detail = await service.getDebt(ALICE, debt.id)
    // 1000 -> 1010 -> 910 -> 919.1 -> 819.1, then October 1 to 11 (11 of 31 days): 8.191 x 11 / 31 = 2.9065.
    expect(detail.estimate).toMatchObject({
      estimated: true, balanceAsOf: '2026-07-31', paymentsTotal: '200.0000', paymentsCount: 2,
      paymentsCounted: [
        { date: '2026-08-31', amount: '100.0000', transactionId: a },
        { date: '2026-09-30', amount: '100.0000', transactionId: b },
      ],
    })
    expect(detail.estimate?.estimatedBalance).toBe('822.0065')
    expect(detail.estimate?.interestAccrued).toBe('22.0065')
    expect(detail.balance).toBe('1000.0000')

    const plan = await service.getPlan(ALICE, { timezone: 'UTC' })
    expect(plan.debts[0]?.startingBalance).toBe(detail.estimate?.estimatedBalance)
    expect(plan.estimatedBalances).toEqual([
      { debtId: debt.id, storedBalance: '1000.0000', estimatedBalance: detail.estimate?.estimatedBalance, balanceAsOf: '2026-07-31' },
    ])
  })

  it('gives the plan of a debt whose stored balance is set to the estimate, to the byte', async () => {
    const car = category(ALICE, 'Car Payment')
    const sourced = await service.createDebt(ALICE, { ...card, paymentSource: 'category', paymentCategoryId: car })
    anchor(sourced.id, '2026-07-31')
    tx(ALICE, '2026-08-31', '-100.0000', { categoryId: car })
    tx(ALICE, '2026-09-30', '-150.5000', { categoryId: car })
    const estimate = (await service.getDebt(ALICE, sourced.id)).estimate?.estimatedBalance ?? ''

    // Bob has the same debt with the balance typed in as the estimate, and no source.
    await service.createDebt(BOB, { ...card, balance: estimate })
    const withSource = await service.getPlan(ALICE, { timezone: 'UTC', strategy: 'avalanche', extraPayment: '25' })
    const typed = await service.getPlan(BOB, { timezone: 'UTC', strategy: 'avalanche', extraPayment: '25' })
    const { estimatedBalances, excludedDebts, ...a } = withSource
    const { excludedDebts: ignored, ...b } = typed
    expect(estimatedBalances).toHaveLength(1)
    expect(excludedDebts).toEqual(ignored)
    // The ids differ between the two users' debts; everything else is the same bytes.
    const strip = (p: typeof a): string => JSON.stringify(p).replaceAll(sourced.id, 'X').replaceAll((store.debts.find((d) => d.userId === BOB)?.id ?? ''), 'X')
    expect(strip(a)).toBe(strip(b))
  })

  it('counts a split transaction by its lines, a refund as a negative payment, and leaves transfers out', async () => {
    const car = category(ALICE, 'Car Payment')
    const other = category(ALICE, 'Groceries')
    const debt = await service.createDebt(ALICE, { ...card, apr: '0', paymentSource: 'category', paymentCategoryId: car })
    anchor(debt.id, '2026-09-01')
    // One 300 debit: 120 in the car category, 180 in groceries. The car line counts, the grocery line does not.
    tx(ALICE, '2026-09-10', '-300.0000', { categoryId: null, splits: [
      { id: 's1', categoryId: car, amount: '-120.0000' }, { id: 's2', categoryId: other, amount: '-180.0000' },
    ] })
    // A refund of 20 into the category.
    tx(ALICE, '2026-09-12', '20.0000', { categoryId: car })
    // A transfer coded to the category is not a payment.
    tx(ALICE, '2026-09-14', '-999.0000', { categoryId: car, transfer: true })
    const e = (await service.getDebt(ALICE, debt.id)).estimate
    expect(e?.paymentsTotal).toBe('100.0000')
    expect(e?.paymentsCounted?.map((p) => p.amount)).toEqual(['120.0000', '-20.0000'])
    expect(e?.estimatedBalance).toBe('900.0000')
  })

  it('counts a split transaction with two lines in the category as one payment', async () => {
    const car = category(ALICE, 'Car Payment')
    const debt = await service.createDebt(ALICE, { ...card, apr: '0', paymentSource: 'category', paymentCategoryId: car })
    anchor(debt.id, '2026-09-01')
    const id = tx(ALICE, '2026-09-10', '-300.0000', { splits: [
      { id: 's1', categoryId: car, amount: '-100.0000' }, { id: 's2', categoryId: car, amount: '-50.0000' },
      { id: 's3', categoryId: null, amount: '-150.0000' },
    ] })
    const e = (await service.getDebt(ALICE, debt.id)).estimate
    expect(e?.paymentsCounted).toEqual([{ date: '2026-09-10', amount: '150.0000', transactionId: id }])
  })

  it('filters by the normalized merchant', async () => {
    const car = category(ALICE, 'Loans')
    const toyota = await service.createDebt(ALICE, { ...card, name: 'Toyota', apr: '0', paymentSource: 'category', paymentCategoryId: car, paymentMerchantContains: ' Toyota  Financial ' })
    expect(toyota.paymentMerchantContains).toBe('Toyota  Financial')
    anchor(toyota.id, '2026-09-01')
    tx(ALICE, '2026-09-05', '-200.0000', { categoryId: car, merchant: 'TOYOTA FINANCIAL SVCS #8841' })
    tx(ALICE, '2026-09-06', '-75.0000', { categoryId: car, merchant: 'Honda Finance' })
    const e = (await service.getDebt(ALICE, toyota.id)).estimate
    expect(e?.paymentsTotal).toBe('200.0000')
  })

  it('ignores a payment on the anchor date, before it and after today, and another person\'s', async () => {
    const car = category(ALICE, 'Car Payment')
    const debt = await service.createDebt(ALICE, { ...card, apr: '0', paymentSource: 'category', paymentCategoryId: car })
    anchor(debt.id, '2026-09-10')
    tx(ALICE, '2026-09-10', '-100.0000', { categoryId: car })
    tx(ALICE, '2026-09-01', '-100.0000', { categoryId: car })
    tx(ALICE, '2026-10-12', '-100.0000', { categoryId: car })
    tx(BOB, '2026-09-20', '-100.0000', { categoryId: car })
    tx(ALICE, '2026-09-11', '-40.0000', { categoryId: car })
    const e = (await service.getDebt(ALICE, debt.id)).estimate
    expect(e?.paymentsTotal).toBe('40.0000')
    expect(e?.estimatedBalance).toBe('960.0000')
  })

  it('lists the debts with counts and not the payments, in one read of the ledger', async () => {
    const car = category(ALICE, 'Car Payment')
    const debt = await service.createDebt(ALICE, { ...card, apr: '0', paymentSource: 'category', paymentCategoryId: car })
    anchor(debt.id, '2026-09-01')
    tx(ALICE, '2026-09-10', '-100.0000', { categoryId: car })
    const [listed] = await service.listDebts(ALICE, false)
    expect(listed?.estimate).toMatchObject({ paymentsCount: 1, paymentsTotal: '100.0000', paymentsCounted: null, unmatchedExpected: null })
  })
})

describe('the estimate from a recurring item', () => {
  it('counts the transactions matched to the bill and lists past occurrences nobody settled', async () => {
    const item = bill(ALICE, 'Car loan', { seriesStartDate: '2026-06-15' })
    const debt = await service.createDebt(ALICE, { ...card, apr: '0', paymentSource: 'recurring_item', paymentRecurringItemId: item })
    anchor(debt.id, '2026-07-01')
    // Occurrences: Jul 15, Aug 15, Sep 15 (Oct 15 is in the future). Aug is matched, Sep is skipped, Jul is not.
    tx(ALICE, '2026-08-16', '-100.0000', { settles: { itemId: item, nominalDate: '2026-08-15' } })
    store.bills.find((b) => b.id === item)?.occurrences.push({ nominalDate: '2026-09-15', skipped: true, expectedDate: null })
    const e = (await service.getDebt(ALICE, debt.id)).estimate
    expect(e?.paymentsTotal).toBe('100.0000')
    expect(e?.unmatchedCount).toBe(1)
    expect(e?.unmatchedExpected).toEqual([{ date: '2026-07-15', nominalDate: '2026-07-15' }])
  })

  it('does not count a transaction that merely looks like it: only matched ones', async () => {
    const item = bill(ALICE, 'Car loan')
    const car = category(ALICE, 'Car Payment')
    const debt = await service.createDebt(ALICE, { ...card, apr: '0', paymentSource: 'recurring_item', paymentRecurringItemId: item })
    anchor(debt.id, '2026-09-01')
    tx(ALICE, '2026-09-16', '-100.0000', { categoryId: car })
    expect((await service.getDebt(ALICE, debt.id)).estimate?.paymentsTotal).toBe('0.0000')
  })
})

describe('one payment counts toward at most one debt', () => {
  it('gives a payment matched to a bill to the debt that uses the bill, not to the category debt', async () => {
    const car = category(ALICE, 'Car Payment')
    const item = bill(ALICE, 'Car loan')
    const byCategory = await service.createDebt(ALICE, { ...card, name: 'By category', apr: '0', paymentSource: 'category', paymentCategoryId: car })
    const byBill = await service.createDebt(ALICE, { ...card, name: 'By bill', apr: '0', paymentSource: 'recurring_item', paymentRecurringItemId: item })
    anchor(byCategory.id, '2026-09-01')
    anchor(byBill.id, '2026-09-01')
    tx(ALICE, '2026-09-16', '-100.0000', { categoryId: car, settles: { itemId: item, nominalDate: '2026-09-15' } })
    tx(ALICE, '2026-09-20', '-30.0000', { categoryId: car })

    const loser = (await service.getDebt(ALICE, byCategory.id)).estimate
    const winner = (await service.getDebt(ALICE, byBill.id)).estimate
    expect(winner?.paymentsTotal).toBe('100.0000')
    expect(loser?.paymentsTotal).toBe('30.0000')
    expect(loser?.warnings.find((w) => w.code === 'overlap')).toMatchObject({ otherDebtId: byBill.id })
    expect(loser?.warnings.find((w) => w.code === 'overlap')?.message).toContain('By bill')
    expect(winner?.warnings.find((w) => w.code === 'overlap')).toMatchObject({ otherDebtId: byCategory.id })
  })

  it('gives it to the debt earlier in the custom order when two category sources match, and warns both', async () => {
    const card1 = category(ALICE, 'Credit card debt')
    const first = await service.createDebt(ALICE, { ...card, name: 'First', apr: '0', paymentSource: 'category', paymentCategoryId: card1 })
    const second = await service.createDebt(ALICE, { ...card, name: 'Second', apr: '0', paymentSource: 'category', paymentCategoryId: card1 })
    anchor(first.id, '2026-09-01')
    anchor(second.id, '2026-09-01')
    tx(ALICE, '2026-09-16', '-100.0000', { categoryId: card1 })

    expect((await service.getDebt(ALICE, first.id)).estimate?.paymentsTotal).toBe('100.0000')
    const lost = (await service.getDebt(ALICE, second.id)).estimate
    expect(lost?.paymentsTotal).toBe('0.0000')
    expect(lost?.warnings.map((w) => w.code)).toContain('overlap')

    // Move Second up: now it wins. The strategy in use (here snowball) does not change that.
    await service.saveSettings(ALICE, { strategy: 'snowball', extraPayment: '0' })
    await service.reorderDebts(ALICE, [second.id, first.id])
    expect((await service.getDebt(ALICE, second.id)).estimate?.paymentsTotal).toBe('100.0000')
    expect((await service.getDebt(ALICE, first.id)).estimate?.paymentsTotal).toBe('0.0000')
  })

  it('keeps two debts apart when a merchant filter tells their payments apart: no overlap', async () => {
    const shared = category(ALICE, 'Credit card debt')
    const visa = await service.createDebt(ALICE, { ...card, name: 'Visa', apr: '0', paymentSource: 'category', paymentCategoryId: shared, paymentMerchantContains: 'visa' })
    const amex = await service.createDebt(ALICE, { ...card, name: 'Amex', apr: '0', paymentSource: 'category', paymentCategoryId: shared, paymentMerchantContains: 'amex' })
    anchor(visa.id, '2026-09-01')
    anchor(amex.id, '2026-09-01')
    tx(ALICE, '2026-09-16', '-100.0000', { categoryId: shared, merchant: 'VISA PAYMENT' })
    tx(ALICE, '2026-09-17', '-60.0000', { categoryId: shared, merchant: 'AMEX EPAYMENT' })
    const a = (await service.getDebt(ALICE, visa.id)).estimate
    const b = (await service.getDebt(ALICE, amex.id)).estimate
    expect([a?.paymentsTotal, b?.paymentsTotal]).toEqual(['100.0000', '60.0000'])
    expect(a?.warnings.map((w) => w.code)).not.toContain('overlap')
    expect(b?.warnings.map((w) => w.code)).not.toContain('overlap')
  })

  it('gives a bill two debts name to the earlier one', async () => {
    const item = bill(ALICE, 'Shared bill')
    const a = await service.createDebt(ALICE, { ...card, name: 'A', apr: '0', paymentSource: 'recurring_item', paymentRecurringItemId: item })
    const b = await service.createDebt(ALICE, { ...card, name: 'B', apr: '0', paymentSource: 'recurring_item', paymentRecurringItemId: item })
    anchor(a.id, '2026-09-01')
    anchor(b.id, '2026-09-01')
    tx(ALICE, '2026-09-16', '-100.0000', { settles: { itemId: item, nominalDate: '2026-09-15' } })
    expect((await service.getDebt(ALICE, a.id)).estimate?.paymentsTotal).toBe('100.0000')
    expect((await service.getDebt(ALICE, b.id)).estimate?.paymentsTotal).toBe('0.0000')
  })

  it('does not let an archived debt claim payments; a debt left out of the plan still does', async () => {
    const shared = category(ALICE, 'Credit card debt')
    const archived = await service.createDebt(ALICE, { ...card, name: 'Old', apr: '0', archived: true, paymentSource: 'category', paymentCategoryId: shared })
    const left = await service.createDebt(ALICE, { ...card, name: 'Left out', apr: '0', included: false, paymentSource: 'category', paymentCategoryId: shared })
    const live = await service.createDebt(ALICE, { ...card, name: 'Live', apr: '0', paymentSource: 'category', paymentCategoryId: shared })
    for (const d of [archived, left, live]) anchor(d.id, '2026-09-01')
    tx(ALICE, '2026-09-16', '-100.0000', { categoryId: shared })

    expect((await service.getDebt(ALICE, archived.id)).estimate).toBeNull()
    // The debt left out of the plan is first in the list among the active ones, so it counts the payment.
    expect((await service.getDebt(ALICE, left.id)).estimate?.paymentsTotal).toBe('100.0000')
    expect((await service.getDebt(ALICE, live.id)).estimate?.paymentsTotal).toBe('0.0000')
    const plan = await service.getPlan(ALICE, { timezone: 'UTC' })
    expect(plan.debts.map((d) => d.id)).toEqual([live.id])
    expect(plan.excludedDebts.map((d) => d.id)).toEqual([left.id])
    expect(plan.estimatedBalances?.map((n) => n.debtId)).toEqual([live.id])
  })
})

describe('warnings', () => {
  it('says the anchor is old after 45 days, and that no payments were found in two months', async () => {
    const car = category(ALICE, 'Car Payment')
    const debt = await service.createDebt(ALICE, { ...card, apr: '0', paymentSource: 'category', paymentCategoryId: car })
    anchor(debt.id, '2026-08-26') // 46 days before 2026-10-11
    const codes = (await service.getDebt(ALICE, debt.id)).estimate?.warnings.map((w) => w.code)
    expect(codes).toContain('anchor_old')
    expect(codes).not.toContain('no_recent_payments')
    anchor(debt.id, '2026-08-27') // 45 days: not old, and not two months of quiet either
    expect((await service.getDebt(ALICE, debt.id)).estimate?.warnings).toEqual([])
    anchor(debt.id, '2026-08-11') // two months of quiet
    const old = (await service.getDebt(ALICE, debt.id)).estimate?.warnings.map((w) => w.code)
    expect(old).toEqual(expect.arrayContaining(['anchor_old', 'no_recent_payments']))
    tx(ALICE, '2026-09-20', '-100.0000', { categoryId: car })
    expect((await service.getDebt(ALICE, debt.id)).estimate?.warnings.map((w) => w.code)).not.toContain('no_recent_payments')
  })

  it('says a debt looks paid off when payments exceed what it owed, and holds it at zero', async () => {
    const car = category(ALICE, 'Car Payment')
    const debt = await service.createDebt(ALICE, { ...card, balance: '100.0000', apr: '0', paymentSource: 'category', paymentCategoryId: car })
    anchor(debt.id, '2026-09-01')
    tx(ALICE, '2026-09-10', '-150.0000', { categoryId: car })
    const e = (await service.getDebt(ALICE, debt.id)).estimate
    expect(e?.estimatedBalance).toBe('0.0000')
    expect(e?.warnings.map((w) => w.code)).toContain('paid_off')
    const plan = await service.getPlan(ALICE, { timezone: 'UTC' })
    expect(plan.debts[0]?.startingBalance).toBe('0.0000')
  })

  it('treats a debt whose category was deleted as having no source, with a warning, and keeps its balance', async () => {
    const car = category(ALICE, 'Car Payment')
    const debt = await service.createDebt(ALICE, { ...card, paymentSource: 'category', paymentCategoryId: car, paymentMerchantContains: 'toyota' })
    // What ON DELETE SET NULL does.
    const row = store.debts.find((d) => d.id === debt.id)
    if (row !== undefined) row.payment_category_id = null
    const e = (await service.getDebt(ALICE, debt.id)).estimate
    expect(e).toMatchObject({ estimated: false, estimatedBalance: '1000.0000' })
    expect(e?.warnings.map((w) => w.code)).toEqual(['source_deleted'])
    const plan = await service.getPlan(ALICE, { timezone: 'UTC' })
    expect(plan.debts[0]?.startingBalance).toBe('1000.0000')
    expect('estimatedBalances' in plan).toBe(false)
    // Choosing a new source repairs it.
    const fixed = await service.updateDebt(ALICE, debt.id, { paymentSource: 'category', paymentCategoryId: car })
    expect(fixed.estimate?.estimated).toBe(true)
  })

  it('treats an anchor dated after today as the stored balance, with a warning', async () => {
    const car = category(ALICE, 'Car Payment')
    const debt = await service.createDebt(ALICE, { ...card, paymentSource: 'category', paymentCategoryId: car })
    anchor(debt.id, '2026-10-20')
    tx(ALICE, '2026-10-15', '-100.0000', { categoryId: car })
    const e = (await service.getDebt(ALICE, debt.id)).estimate
    expect(e).toMatchObject({ estimated: false, estimatedBalance: '1000.0000', paymentsCount: 0 })
    expect(e?.warnings.map((w) => w.code)).toEqual(['anchor_in_future'])
  })

  it('names tracked interest of a running deferred promotion', async () => {
    const car = category(ALICE, 'Store card')
    const debt = await service.createDebt(ALICE, {
      ...card, paymentSource: 'category', paymentCategoryId: car,
      promoApr: '0', promoEndsOn: '2027-03-31', promoDeferredInterest: true,
    })
    anchor(debt.id, '2026-09-01')
    const e = (await service.getDebt(ALICE, debt.id)).estimate
    expect(e?.warnings.map((w) => w.code)).toContain('deferred_interest_pending')
  })
})

describe('Reconcile', () => {
  it('writes the balance and sets the date to today in the person\'s zone; other changes keep both', async () => {
    const debt = await service.createDebt(ALICE, card, 'Pacific/Auckland')
    expect(debt.balanceAsOf).toBe('2026-10-11')
    anchor(debt.id, '2026-08-01')

    const renamed = await service.updateDebt(ALICE, debt.id, { name: 'Visa 2' }, 'America/New_York')
    expect(renamed).toMatchObject({ balance: '1000.0000', balanceAsOf: '2026-08-01' })

    const reconciledNy = await service.updateDebt(ALICE, debt.id, { balance: '777.0000' }, 'America/New_York')
    expect(reconciledNy).toMatchObject({ balance: '777.0000', balanceAsOf: '2026-10-10' })
    const reconciledUtc = await service.updateDebt(ALICE, debt.id, { balance: '770.0000' })
    expect(reconciledUtc.balanceAsOf).toBe('2026-10-11')
  })

  it('restarts the estimate from what the person said', async () => {
    const car = category(ALICE, 'Car Payment')
    const debt = await service.createDebt(ALICE, { ...card, apr: '0', paymentSource: 'category', paymentCategoryId: car })
    anchor(debt.id, '2026-09-01')
    tx(ALICE, '2026-09-10', '-100.0000', { categoryId: car })
    expect((await service.getDebt(ALICE, debt.id)).estimate?.estimatedBalance).toBe('900.0000')
    const after = await service.updateDebt(ALICE, debt.id, { balance: '850.0000' })
    expect(after.estimate).toMatchObject({ estimatedBalance: '850.0000', paymentsCount: 0, balanceAsOf: '2026-10-11' })
  })
})

describe('choosing a source', () => {
  it('refuses a category that is not the person\'s own enabled expense category', async () => {
    const mine = category(ALICE, 'Car')
    const theirs = category(BOB, 'Car')
    const income = category(ALICE, 'Salary', { kind: 'income' })
    const off = category(ALICE, 'Old', { enabled: false })
    const bad = (id: string | null) => service.createDebt(ALICE, { ...card, paymentSource: 'category', paymentCategoryId: id })
    for (const id of [theirs, income, off, '00000000-0000-4000-8000-0000000000ff', null]) {
      expect(await codeOf(bad(id))).toEqual({ status: 400, code: 'bad_category', field: 'paymentCategoryId' })
    }
    expect((await bad(mine)).paymentCategoryId).toBe(mine)
  })

  it('refuses a recurring item that is not the person\'s own bill', async () => {
    const mine = bill(ALICE, 'Loan')
    const theirs = bill(BOB, 'Loan')
    const salary = bill(ALICE, 'Pay', { kind: 'income' })
    const bad = (id: string | null) => service.createDebt(ALICE, { ...card, paymentSource: 'recurring_item', paymentRecurringItemId: id })
    for (const id of [theirs, salary, null]) {
      expect(await codeOf(bad(id))).toEqual({ status: 400, code: 'bad_recurring_item', field: 'paymentRecurringItemId' })
    }
    expect((await bad(mine)).paymentRecurringItemId).toBe(mine)
  })

  it('refuses fields the source does not use, and a merchant filter that matches everything', async () => {
    const car = category(ALICE, 'Car')
    const item = bill(ALICE, 'Loan')
    expect(await codeOf(service.createDebt(ALICE, { ...card, paymentSource: 'none', paymentCategoryId: car })))
      .toEqual({ status: 400, code: 'unused_field', field: 'paymentCategoryId' })
    expect(await codeOf(service.createDebt(ALICE, { ...card, paymentSource: 'category', paymentCategoryId: car, paymentRecurringItemId: item })))
      .toEqual({ status: 400, code: 'unused_field', field: 'paymentRecurringItemId' })
    expect(await codeOf(service.createDebt(ALICE, { ...card, paymentSource: 'recurring_item', paymentRecurringItemId: item, paymentMerchantContains: 'x' })))
      .toEqual({ status: 400, code: 'unused_field', field: 'paymentMerchantContains' })
    expect(await codeOf(service.createDebt(ALICE, { ...card, paymentSource: 'category', paymentCategoryId: car, paymentMerchantContains: '***' })))
      .toEqual({ status: 400, code: 'bad_merchant', field: 'paymentMerchantContains' })
    // A blank filter is no filter.
    expect((await service.createDebt(ALICE, { ...card, paymentSource: 'category', paymentCategoryId: car, paymentMerchantContains: '   ' })).paymentMerchantContains).toBeNull()
  })

  it('replaces the whole source on update and clears it with none', async () => {
    const car = category(ALICE, 'Car')
    const item = bill(ALICE, 'Loan')
    const debt = await service.createDebt(ALICE, { ...card, paymentSource: 'category', paymentCategoryId: car, paymentMerchantContains: 'toyota' })
    const toBill = await service.updateDebt(ALICE, debt.id, { paymentSource: 'recurring_item', paymentRecurringItemId: item })
    expect(toBill).toMatchObject({ paymentSource: 'recurring_item', paymentCategoryId: null, paymentMerchantContains: null, paymentRecurringItemId: item })
    const cleared = await service.updateDebt(ALICE, debt.id, { paymentSource: 'none' })
    expect(cleared).toMatchObject({ paymentSource: 'none', paymentRecurringItemId: null, estimate: null })
    // Unrelated changes keep the source.
    const kept = await service.updateDebt(ALICE, debt.id, { paymentSource: 'category', paymentCategoryId: car })
    expect((await service.updateDebt(ALICE, kept.id, { name: 'Renamed' })).paymentCategoryId).toBe(car)
  })

  it('lists the person\'s own categories and bills, with the debts that use them', async () => {
    const parent = category(ALICE, 'Loans')
    const child = category(ALICE, 'Car loan', { parentName: 'Loans' })
    category(ALICE, 'Salary', { kind: 'income' })
    category(BOB, 'Bob only')
    const item = bill(ALICE, 'Car payment')
    bill(ALICE, 'Pay', { kind: 'income' })
    bill(BOB, 'Bob bill')
    const debt = await service.createDebt(ALICE, { ...card, paymentSource: 'category', paymentCategoryId: child })
    const options = await service.paymentOptions(ALICE)
    expect(options.categories.map((c) => c.name)).toEqual(['Loans', 'Car loan'])
    expect(options.categories.find((c) => c.id === child)).toMatchObject({ parentName: 'Loans', usedBy: [{ debtId: debt.id, name: 'Visa' }] })
    expect(options.categories.find((c) => c.id === parent)?.usedBy).toEqual([])
    expect(options.bills).toEqual([expect.objectContaining({ id: item, name: 'Car payment', amount: '-100.0000', usedBy: [] })])
    expect((await service.paymentOptions(BOB)).categories.map((c) => c.name)).toEqual(['Bob only'])
  })
})

describe('what-if and put-here use the estimate too', () => {
  it('compare against the plan that starts from the estimate', async () => {
    const car = category(ALICE, 'Car Payment')
    const debt = await service.createDebt(ALICE, { ...card, paymentSource: 'category', paymentCategoryId: car })
    anchor(debt.id, '2026-07-31')
    tx(ALICE, '2026-08-31', '-200.0000', { categoryId: car })
    const plan = await service.getPlan(ALICE, { timezone: 'UTC', strategy: 'avalanche', extraPayment: '0' })
    const result = await service.putHere(ALICE, { mode: 'monthly', debtId: debt.id, amount: '50.0000', timezone: 'UTC', strategy: 'avalanche', extraPayment: '0' })
    expect(result.current.totalInterest).toBe(plan.totalInterest)
    expect(result.current.debtFreeDate).toBe(plan.debtFreeDate)
  })
})
