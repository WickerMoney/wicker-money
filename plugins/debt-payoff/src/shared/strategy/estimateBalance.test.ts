import { describe, expect, it } from 'vitest'
import { addMonths } from '@wickermoney/plugin-sdk/date'
import { buildPayoffPlan } from './buildPayoffPlan.js'
import type { Compounding } from './Compounding.js'
import type { DebtInput } from './DebtInput.js'
import { estimateBalance } from './estimateBalance.js'
import type { EstimatePayment } from './EstimatePayment.js'
import { periodInterest } from './periodInterest.js'

const debt = (over: Partial<DebtInput> = {}): DebtInput => ({
  id: 'd', name: 'Card', balance: '1000', apr: '12', minimumPayment: '0', ...over,
})
const pay = (date: string, amount: string): EstimatePayment => ({ date, amount })

describe('estimateBalance: the simple cases', () => {
  it('is the stored balance when the anchor is today, and says nothing was accrued', () => {
    const e = estimateBalance(debt(), '2026-11-29', '2026-11-29', [pay('2026-11-29', '50')])
    expect(e).toMatchObject({
      estimatedBalance: '1000.0000', interestAccrued: '0.0000', paymentsTotal: '0.0000', paymentsApplied: 0,
      clamped: false, anchorInFuture: false,
    })
  })

  it('is the stored balance, flagged, when the anchor date is in the future', () => {
    const e = estimateBalance(debt(), '2026-12-15', '2026-11-29', [pay('2026-12-20', '50')])
    expect(e.estimatedBalance).toBe('1000.0000')
    expect(e.anchorInFuture).toBe(true)
    expect(e.paymentsApplied).toBe(0)
  })

  it('accrues interest with no payments: one whole month is the plan\'s monthly interest', () => {
    // 1,000 at 12% a year is 10.00 a month; January 31 to February 28 is a whole calendar month.
    const e = estimateBalance(debt(), '2026-01-31', '2026-02-28', [])
    expect(e.estimatedBalance).toBe('1010.0000')
    expect(e.interestAccrued).toBe('10.0000')
    expect(e.paymentsTotal).toBe('0.0000')
  })

  it('pro-rates the first partial month by days', () => {
    // 21 of January\'s 31 days: 10.00 x 21 / 31 = 6.7742 (rounded once, half away from zero).
    const e = estimateBalance(debt(), '2026-01-10', '2026-01-31', [])
    expect(e.interestAccrued).toBe('6.7742')
    expect(e.estimatedBalance).toBe('1006.7742')
  })

  it('pro-rates the current partial month up to today', () => {
    // January 31 to February 14 is 14 of February\'s 28 days: 5.00.
    const e = estimateBalance(debt(), '2026-01-31', '2026-02-14', [])
    expect(e.interestAccrued).toBe('5.0000')
  })

  it('counts a payment dated in the anchor month after the anchor, and takes it off at the end of the period', () => {
    // Interest 21/31 of 10.00 on 1,000 first, then the 100 payment.
    const e = estimateBalance(debt(), '2026-01-10', '2026-01-31', [pay('2026-01-20', '100')])
    expect(e.estimatedBalance).toBe('906.7742')
    expect(e.paymentsTotal).toBe('100.0000')
    expect(e.paymentsApplied).toBe(1)
  })

  it('ignores a payment on the anchor date (already in the stored balance), before it, and after today', () => {
    const e = estimateBalance(debt(), '2026-01-10', '2026-01-31', [
      pay('2026-01-10', '100'), pay('2026-01-05', '100'), pay('2026-02-01', '100'),
    ])
    expect(e.paymentsApplied).toBe(0)
    expect(e.estimatedBalance).toBe('1006.7742')
  })

  it('counts a payment dated today', () => {
    const e = estimateBalance(debt(), '2026-01-31', '2026-02-14', [pay('2026-02-14', '100')])
    expect(e.estimatedBalance).toBe('905.0000')
  })

  it('takes many payments over many months, each off its own month\'s balance', () => {
    // Interest 10.00, 10.09 (on 1,009), ... exactly as the plan would, with 100 paid at each month\'s end.
    const e = estimateBalance(debt(), '2026-01-31', '2026-04-30', [
      pay('2026-02-28', '100'), pay('2026-03-31', '100'), pay('2026-04-30', '100'),
    ])
    // 1000 -> 1010 -> 910 -> 919.1 -> 819.1 -> 827.291 -> 727.291
    expect(e.estimatedBalance).toBe('727.2910')
    expect(e.interestAccrued).toBe('27.2910')
    expect(e.paymentsTotal).toBe('300.0000')
    expect(e.paymentsApplied).toBe(3)
  })

  it('lets a refund put the balance back up', () => {
    const e = estimateBalance(debt(), '2026-01-31', '2026-02-28', [pay('2026-02-10', '100'), pay('2026-02-20', '-30')])
    // 1000 + 10 interest - (100 - 30)
    expect(e.estimatedBalance).toBe('940.0000')
    expect(e.paymentsTotal).toBe('70.0000')
  })

  it('holds the balance at zero and says so when more was paid than owed', () => {
    const e = estimateBalance(debt({ balance: '100' }), '2026-01-31', '2026-03-31', [pay('2026-02-28', '150'), pay('2026-03-31', '20')])
    expect(e.estimatedBalance).toBe('0.0000')
    expect(e.clamped).toBe(true)
    expect(e.paymentsTotal).toBe('170.0000')
  })

  it('does not call a debt paid to exactly zero clamped', () => {
    const e = estimateBalance(debt({ balance: '100', apr: '0' }), '2026-01-31', '2026-02-28', [pay('2026-02-28', '100')])
    expect(e.estimatedBalance).toBe('0.0000')
    expect(e.clamped).toBe(false)
  })

  it('refuses a date that is not on the calendar and an invalid amount', () => {
    expect(() => estimateBalance(debt(), '2026-02-30', '2026-03-01', [])).toThrow(RangeError)
    expect(() => estimateBalance(debt(), '2026-01-31', '2026-02-31', [])).toThrow(RangeError)
    expect(() => estimateBalance(debt(), '2026-01-31', '2026-02-28', [pay('2026-02-10', '1.00001')])).toThrow(RangeError)
  })
})

describe('estimateBalance: compounding', () => {
  it('daily compounding uses the real days of each month, a leap February included', () => {
    const e = estimateBalance(debt({ compounding: 'daily', apr: '24' }), '2028-01-31', '2028-02-29', [])
    expect(e.interestAccrued).toBe(
      (Number(periodInterest('daily', 10_000_000n, 240_000n, 29)) / 10_000).toFixed(4),
    )
  })

  it('daily compounding over a partial month is the engine\'s interest for those days', () => {
    const e = estimateBalance(debt({ compounding: 'daily', apr: '24' }), '2026-03-10', '2026-03-31', [])
    expect(e.interestAccrued).toBe((Number(periodInterest('daily', 10_000_000n, 240_000n, 21)) / 10_000).toFixed(4))
  })

  it('simple daily interest does not earn interest on interest', () => {
    const e = estimateBalance(debt({ compounding: 'daily_simple', apr: '36.5' }), '2026-01-31', '2026-03-31', [])
    // 1000 x 36.5% / 365 = 1.00 a day: 28 days then 31 days, on the principal each time.
    // February: 28.00 on 1,000. March: 31 days on the 1,028 balance (nothing is deferred) is 31.868.
    expect(e.estimatedBalance).toBe('1059.8680')
  })
})

describe('estimateBalance: promotions and deferment', () => {
  it('uses the promotional rate for periods that end on or before its last day, then the standard rate', () => {
    const d = debt({ apr: '12', promoApr: '0', promoEndsOn: '2026-03-31' })
    const e = estimateBalance(d, '2026-01-31', '2026-05-31', [])
    // February and March at 0%, April and May at 1% a month: 1000 -> 1010 -> 1020.10
    expect(e.estimatedBalance).toBe('1020.1000')
  })

  it('takes a promotion that ended before the anchor as over', () => {
    const d = debt({ apr: '12', promoApr: '0', promoEndsOn: '2025-12-31', promoDeferredInterest: true })
    const e = estimateBalance(d, '2026-01-31', '2026-02-28', [])
    expect(e.estimatedBalance).toBe('1010.0000')
    expect(e.deferredInterestPending).toBe('0.0000')
  })

  it('charges backdated interest at the end of the promotion when something is still owed', () => {
    const d = debt({ apr: '12', promoApr: '0', promoEndsOn: '2026-03-31', promoDeferredInterest: true })
    // February and March are the promotion's months, at 0%, with 10.00 each tracked on the original 1,000.
    const e = estimateBalance(d, '2026-01-31', '2026-04-30', [])
    // 20.00 charged when the promotion ends, then April at 1% on 1,020.00.
    expect(e.interestAccrued).toBe('30.2000')
    expect(e.estimatedBalance).toBe('1030.2000')
    expect(e.deferredInterestPending).toBe('0.0000')
  })

  it('does not charge backdated interest when the debt was cleared inside the promotion', () => {
    const d = debt({ apr: '12', promoApr: '0', promoEndsOn: '2026-03-31', promoDeferredInterest: true })
    const e = estimateBalance(d, '2026-01-31', '2026-04-30', [pay('2026-03-31', '1000')])
    expect(e.estimatedBalance).toBe('0.0000')
    expect(e.interestAccrued).toBe('0.0000')
  })

  it('reports tracked interest of a running deferred promotion as pending', () => {
    const d = debt({ apr: '12', promoApr: '0', promoEndsOn: '2026-12-31', promoDeferredInterest: true })
    const e = estimateBalance(d, '2026-01-31', '2026-03-31', [])
    expect(e.estimatedBalance).toBe('1000.0000')
    expect(e.deferredInterestPending).toBe('20.0000')
  })

  it('tracks the declining base when asked', () => {
    const d = debt({ apr: '12', promoApr: '0', promoEndsOn: '2026-03-31', promoDeferredInterest: true, promoInterestBase: 'declining' })
    const e = estimateBalance(d, '2026-01-31', '2026-04-30', [pay('2026-02-28', '500')])
    // February: 10.00 on 1,000; March: 5.00 on 500. Charged 15.00 when the promotion ends, then April\'s own 1% on 515.
    expect(e.interestAccrued).toBe('20.1500')
    expect(e.estimatedBalance).toBe('520.1500')
  })

  it('charges simple daily interest on a deferred loan on the anchor balance less what was paid', () => {
    const d = debt({ compounding: 'daily_simple', apr: '36.5', repaymentStartsOn: '2026-12-01' })
    const withOne = estimateBalance(d, '2026-01-31', '2026-03-31', [pay('2026-02-28', '100')])
    // February 28 days on 1,000, then March 31 days on 1,000 - 100 (not on the 1,028 balance).
    expect(withOne.estimatedBalance).toBe('955.9000')
  })
})

describe('estimateBalance agrees with the plan', () => {
  // The plan pays at the end of each month, after interest, and its months run on the same day of the month as its start date,
  // which is the last day of the month when the anchor is. So month k of a plan started on January 31 ends where the k-th
  // calendar period of the estimate does, and the two must give the same balance to the unit.
  const start = '2026-01-31'
  const planBalance = (d: DebtInput, month: number): string => {
    const plan = buildPayoffPlan([d], { strategy: 'avalanche', extraPayment: '0', startDate: start })
    const row = plan.schedule[month - 1]?.debts[0]
    if (row === undefined) throw new Error('the plan ended before that month')
    return row.balance
  }
  const endOf = (month: number): string => addMonths(start, month)

  for (const compounding of ['monthly', 'daily', 'daily_simple'] as Compounding[]) {
    it(`gives the plan's balance with no payments (${compounding})`, () => {
      const d = debt({ compounding, apr: '19.99', balance: '2345.67', minimumPayment: '0' })
      for (const month of [1, 2, 5, 11]) {
        expect(estimateBalance(d, start, endOf(month), []).estimatedBalance, `month ${month}`).toBe(planBalance(d, month))
      }
    })

    it(`gives the plan's balance with the minimum paid at each month end (${compounding})`, () => {
      const d = debt({ compounding, apr: '21.5', balance: '3000', minimumPayment: '150.25' })
      const payments = [1, 2, 3, 4, 5, 6, 7].map((m) => pay(endOf(m), '150.25'))
      for (const month of [1, 3, 7]) {
        expect(
          estimateBalance(d, start, endOf(month), payments).estimatedBalance, `month ${month}`,
        ).toBe(planBalance(d, month))
      }
    })
  }

  it('gives the plan\'s balance across a promotion that ends unpaid with deferred interest', () => {
    const d = debt({ apr: '22', balance: '900', promoApr: '0', promoEndsOn: '2026-04-30', promoDeferredInterest: true })
    for (const month of [2, 3, 4, 6]) {
      expect(estimateBalance(d, start, endOf(month), []).estimatedBalance, `month ${month}`).toBe(planBalance(d, month))
    }
  })

  it('gives the plan\'s balance across a promotion without deferred interest, and across a deferment', () => {
    const promo = debt({ apr: '22', balance: '900', promoApr: '3.5', promoEndsOn: '2026-04-30' })
    const deferred = debt({ apr: '6.8', balance: '12000', compounding: 'daily_simple', repaymentStartsOn: '2026-04-15' })
    for (const month of [2, 4, 6]) {
      expect(estimateBalance(promo, start, endOf(month), []).estimatedBalance, `promo ${month}`).toBe(planBalance(promo, month))
      expect(estimateBalance(deferred, start, endOf(month), []).estimatedBalance, `deferred ${month}`).toBe(planBalance(deferred, month))
    }
  })

  it('is exact for a balance near the column\'s limit: no number holds an amount', () => {
    const d = debt({ balance: '999999999999999.9999', apr: '0' })
    expect(estimateBalance(d, start, endOf(3), []).estimatedBalance).toBe('999999999999999.9999')
  })
})
