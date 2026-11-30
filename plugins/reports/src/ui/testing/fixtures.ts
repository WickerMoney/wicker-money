import type {
  AliasesResponse, MerchantsResponse, PeriodSummary, PurchasesResponse, RolesResponse, SummaryResponse,
} from '../../shared/index.js'

const period = { from: '2026-07-01', to: '2026-10-01', label: 'Q3 2026', days: 92 }

const summaryOf = (income: string, spending: string, label = 'Q3 2026'): PeriodSummary => ({
  period: { ...period, label },
  totals: { income, spending, debtPayments: '400.0000', leftOver: '1000.0000' },
  months: [{ month: '2026-07', income, spending, debtPayments: '400.0000', leftOver: '1000.0000' }],
  saved: { accounts: [], depositsIn: '0.0000', withdrawalsOut: '0.0000', interestAndOther: '0.0000', movedNet: '0.0000', net: '405.0000' },
  sinkingFunds: [],
})

/** A summary with data in it. */
export const SUMMARY: SummaryResponse = {
  preset: 'last-quarter', today: '2026-10-10',
  current: summaryOf('10005.0000', '3580.2500'),
  previous: summaryOf('4000.0000', '1999.0000', 'Q2 2026'),
  comparison: {
    income: { current: '10005.0000', prior: '4000.0000', change: '6005.0000', percent: '150.1' },
    spending: { current: '3580.2500', prior: '1999.0000', change: '1581.2500', percent: '79.1' },
    debtPayments: { current: '400.0000', prior: '400.0000', change: '0.0000', percent: '0.0' },
    leftOver: { current: '1000.0000', prior: '1000.0000', change: '0.0000', percent: '0.0' },
    saved: { current: '405.0000', prior: '0.0000', change: '405.0000', percent: null },
  },
  categories: [{ categoryId: 'c1', name: 'Rent', amount: '1500.0000', prior: '1000.0000', change: '500.0000' }],
  shortfall: null,
  sinking: { withdrawals: '0.0000', adjustment: '0.0000', leftOverExcluding: '1000.0000' },
  runway: { months: '3.4', reason: null, balance: '850.0000', averageMonthly: '250.0000', from: '2025-10-01', to: '2026-10-01', days: 365, basis: 'full' },
  hasData: true,
}

export const MERCHANTS: MerchantsResponse = {
  period: { ...period },
  total: '300.0000',
  groups: [
    { key: 'blue bottle', name: 'BLUE BOTTLE', total: '200.0000', count: 2, viaAlias: false, variants: [{ merchant: 'BLUE BOTTLE', total: '200.0000', count: 2 }] },
    { key: 'blue bottle coffee', name: 'Blue Bottle Coffee', total: '100.0000', count: 1, viaAlias: false, variants: [{ merchant: 'Blue Bottle Coffee', total: '100.0000', count: 1 }] },
  ],
  distinctMerchants: 2,
  suggestions: [{
    reason: 'prefix',
    from: { key: 'blue bottle coffee', name: 'Blue Bottle Coffee', total: '100.0000', count: 1 },
    into: { key: 'blue bottle', name: 'BLUE BOTTLE', total: '200.0000', count: 2 },
  }],
}

export const PURCHASES: PurchasesResponse = {
  period: { ...period }, limit: 10, excludeRecurring: false,
  purchases: [{
    transactionId: 't1', date: '2026-09-20', merchant: 'Laptop Store', amount: '1800.0000', categoryId: 'c2',
    categoryName: 'Shopping', accountName: 'Checking', splitLine: false, recurringName: null,
  }],
}

export const ROLES: RolesResponse = {
  accounts: [
    { id: 'a1', name: 'Savings', accountType: 'savings', role: 'savings', isDefault: true, canHaveRole: true },
    { id: 'a2', name: 'Visa', accountType: 'credit_card', role: null, isDefault: true, canHaveRole: false },
  ],
  categories: [{ id: 'c3', name: 'Car loan', parentId: null, kind: 'expense', role: 'spending' }],
}

export const ALIASES: AliasesResponse = { aliases: [{ id: 'al1', pattern: 'amzn', matchType: 'contains', canonical: 'Amazon' }] }
