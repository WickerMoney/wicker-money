import type { Debt, DebtEstimate } from '../models/index.js'

let counter = 0

/** A saved debt with sensible defaults; override what a test cares about. */
export function makeDebt(over: Partial<Debt> = {}): Debt {
  counter += 1
  return {
    id: `debt-${counter}`,
    name: `Debt ${counter}`,
    balance: '1000.0000',
    apr: '12.0000',
    minimumPayment: '100.0000',
    accountId: null,
    sortOrder: counter,
    archived: false,
    included: true,
    extraPayment: '0.0000',
    repaymentStartsOn: null,
    promoApr: null,
    promoEndsOn: null,
    promoDeferredInterest: false,
    promoInterestBase: 'original',
    compounding: 'monthly',
    balanceAsOf: '2026-10-10',
    paymentSource: 'none',
    paymentCategoryId: null,
    paymentMerchantContains: null,
    paymentRecurringItemId: null,
    estimate: null,
    ...over,
  }
}

/** An estimate for a debt, for a test; the total is whatever the test says it is (there is no arithmetic here). */
export function makeEstimate(over: Partial<DebtEstimate> = {}): DebtEstimate {
  const payments = over.paymentsCounted ?? []
  return {
    estimated: true,
    estimatedBalance: '800.0000',
    balanceAsOf: '2026-10-01',
    interestAccrued: '0.0000',
    paymentsTotal: '0.0000',
    paymentsCount: payments.length,
    paymentsCounted: payments,
    unmatchedCount: 0,
    unmatchedExpected: [],
    warnings: [],
    ...over,
  }
}
