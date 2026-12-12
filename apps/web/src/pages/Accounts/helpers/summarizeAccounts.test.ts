import { describe, expect, it } from 'vitest'
import type { Account } from '../../../models/index.js'
import { dominantCurrency, summarizeAccounts } from './summarizeAccounts.js'

const acct = (over: Partial<Account>): Account => ({
  id: 'a', name: 'A', accountType: 'checking', initialBalance: '0', balance: '0', currencyCode: 'USD',
  bufferAmount: '0', spendable: false, archivedAt: null, ...over,
})

describe('summarizeAccounts', () => {
  it('totals assets and debts exactly', () => {
    const s = summarizeAccounts([
      acct({ balance: '0.10' }),
      acct({ accountType: 'savings', balance: '0.20' }),
      acct({ accountType: 'credit_card', balance: '-250.5' }),
      acct({ accountType: 'loan', balance: '-1000.25' }),
    ])
    expect(s).toEqual({ currencyCode: 'USD', assets: '0.3000', debts: '-1250.7500' })
  })

  it('skips archived accounts', () => {
    const s = summarizeAccounts([acct({ balance: '5' }), acct({ balance: '99', archivedAt: '2026-01-01T00:00:00Z' })])
    expect(s?.assets).toBe('5.0000')
  })

  it('is null for no accounts, mixed currencies, or a malformed balance', () => {
    expect(summarizeAccounts([])).toBeNull()
    expect(summarizeAccounts([acct({}), acct({ currencyCode: 'EUR' })])).toBeNull()
    expect(summarizeAccounts([acct({ balance: '1e3' })])).toBeNull()
  })
})

describe('dominantCurrency', () => {
  it('picks the most common code', () => {
    expect(dominantCurrency([acct({ currencyCode: 'EUR' }), acct({}), acct({})])).toBe('USD')
    expect(dominantCurrency([])).toBeNull()
  })
})
