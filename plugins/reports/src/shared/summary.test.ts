import { describe, expect, it } from 'vitest'
import { resolvePeriod } from './period.js'
import { buildPeriodSummary, categoryLines, type PartRow, type SavedRow } from './summary.js'

const period = resolvePeriod({ preset: 'last-quarter' }, '2026-11-29').period // 2026-07-01..2026-10-01
const part = (month: string, bucket: PartRow['bucket'], total: string, categoryId: string | null = 'c1', categoryName: string | null = 'Groceries'): PartRow =>
  ({ month, categoryId, categoryName, bucket, total })

const account = (over: Partial<SavedRow>): SavedRow => ({
  accountId: 'a1', name: 'Savings', accountType: 'savings', archived: false, storedRole: null,
  startBalance: '1000.0000', endBalance: '1000.0000', depositsIn: '0.0000', withdrawalsOut: '0.0000', otherIn: '0.0000',
  movedIn: '0.0000', movedOut: '0.0000', activity: 0, ...over,
})

describe('buildPeriodSummary', () => {
  it('lists every month of the period, adds exactly, and makes left over income less spending less debt payments', () => {
    const s = buildPeriodSummary(period, [
      part('2026-07', 'income', '5000.10', 'inc', 'Pay'), part('2026-07', 'spending', '3000.05'), part('2026-07', 'debt', '400.00', 'd1', 'Car loan'),
      part('2026-09', 'income', '4000.00', 'inc', 'Pay'), part('2026-09', 'spending', '4500.00'),
    ], [])
    expect(s.months.map((m) => [m.month, m.income, m.spending, m.debtPayments, m.leftOver])).toEqual([
      ['2026-07', '5000.1000', '3000.0500', '400.0000', '1600.0500'],
      ['2026-08', '0.0000', '0.0000', '0.0000', '0.0000'],
      ['2026-09', '4000.0000', '4500.0000', '0.0000', '-500.0000'],
    ])
    expect(s.totals).toEqual({ income: '9000.1000', spending: '7500.0500', debtPayments: '400.0000', leftOver: '1100.0500' })
  })

  it('a custom range reports the months it touches, the edge ones in part', () => {
    const p = resolvePeriod({ preset: 'custom', from: '2026-01-20', to: '2026-03-05' }, '2026-11-29').period
    expect(buildPeriodSummary(p, [], []).months.map((m) => m.month)).toEqual(['2026-01', '2026-02', '2026-03'])
  })

  it('counts a savings account by default, an emergency fund by role, and keeps sinking funds apart from Saved', () => {
    const s = buildPeriodSummary(period, [], [
      account({ accountId: 'a1', name: 'HYSA', depositsIn: '500.0000', withdrawalsOut: '200.0000', otherIn: '12.5000', endBalance: '1312.5000', activity: 4 }),
      account({ accountId: 'a2', name: 'Cushion', accountType: 'checking', storedRole: 'emergency_fund', depositsIn: '100.0000', movedOut: '50.0000', activity: 2, endBalance: '1050.0000' }),
      account({ accountId: 'a3', name: 'Vacation', accountType: 'checking', storedRole: 'sinking_fund', startBalance: '300.0000', endBalance: '650.0000', depositsIn: '400.0000', withdrawalsOut: '50.0000', activity: 2 }),
      account({ accountId: 'a4', name: 'Checking', accountType: 'checking', depositsIn: '9999.0000', activity: 9 }),
    ])
    expect(s.saved.accounts.map((a) => [a.name, a.role, a.net])).toEqual([['HYSA', 'savings', '312.5000'], ['Cushion', 'emergency_fund', '50.0000']])
    expect(s.saved).toMatchObject({ depositsIn: '600.0000', withdrawalsOut: '200.0000', interestAndOther: '12.5000', movedNet: '-50.0000', net: '362.5000' })
    expect(s.sinkingFunds).toEqual([{ accountId: 'a3', name: 'Vacation', startBalance: '300.0000', endBalance: '650.0000', moneyIn: '400.0000', moneyOut: '50.0000' }])
    // The identity the table shows: deposits + interest + moved - withdrawals = net.
    expect(600 + 12.5 - 50 - 200).toBe(362.5)
  })

  it('shows an archived account only when it had activity', () => {
    const s = buildPeriodSummary(period, [], [
      account({ accountId: 'a1', name: 'Old', archived: true, activity: 0 }), account({ accountId: 'a2', name: 'Closed', archived: true, activity: 1, withdrawalsOut: '10.0000' }),
    ])
    expect(s.saved.accounts.map((a) => a.name)).toEqual(['Closed'])
  })
})

describe('categoryLines', () => {
  it('puts the period and the prior side by side for spending only, biggest first, and shows zero where there was none', () => {
    const lines = categoryLines(
      [part('2026-09', 'spending', '120.00', 'g', 'Groceries'), part('2026-09', 'spending', '30.00', 'n', 'New thing'), part('2026-09', 'income', '9999', 'i', 'Pay'), part('2026-09', 'debt', '500', 'd', 'Loan')],
      [part('2026-06', 'spending', '100.00', 'g', 'Groceries'), part('2026-06', 'spending', '400.00', 'o', 'Gone')],
    )
    expect(lines).toEqual([
      { categoryId: 'o', name: 'Gone', amount: '0.0000', prior: '400.0000', change: '-400.0000' },
      { categoryId: 'g', name: 'Groceries', amount: '120.0000', prior: '100.0000', change: '20.0000' },
      { categoryId: 'n', name: 'New thing', amount: '30.0000', prior: '0.0000', change: '30.0000' },
    ])
  })

  it('names uncategorized spending and drops a category whose months cancel out', () => {
    const lines = categoryLines([part('2026-09', 'spending', '12.00', null, null), part('2026-09', 'spending', '5.00', 'x', 'X'), part('2026-08', 'spending', '-5.00', 'x', 'X')], [])
    expect(lines).toEqual([{ categoryId: null, name: 'Uncategorized', amount: '12.0000', prior: '0.0000', change: '12.0000' }])
  })
})
