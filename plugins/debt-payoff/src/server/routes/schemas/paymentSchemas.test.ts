import { describe, expect, it } from 'vitest'
import { createDebtBody } from './createDebtBody.js'
import { debtQuery } from './debtQuery.js'
import { listDebtsQuery } from './listDebtsQuery.js'
import { reorderDebtsBody } from './reorderDebtsBody.js'
import { updateDebtBody } from './updateDebtBody.js'

const ID = '00000000-0000-4000-8000-000000000001'
const base = { name: 'Visa', balance: '10', apr: '1', minimumPayment: '1' }

describe('payment source fields', () => {
  it('are accepted with their source, and optional', () => {
    expect(createDebtBody.safeParse(base).success).toBe(true)
    expect(createDebtBody.safeParse({ ...base, paymentSource: 'category', paymentCategoryId: ID, paymentMerchantContains: 'toyota' }).success).toBe(true)
    expect(createDebtBody.safeParse({ ...base, paymentSource: 'recurring_item', paymentRecurringItemId: ID }).success).toBe(true)
    expect(updateDebtBody.safeParse({ paymentSource: 'none' }).success).toBe(true)
  })

  it('refuse an unknown source, a malformed id, an over-long filter and fields sent without their source', () => {
    expect(createDebtBody.safeParse({ ...base, paymentSource: 'account' }).success).toBe(false)
    expect(createDebtBody.safeParse({ ...base, paymentSource: 'category', paymentCategoryId: 'x' }).success).toBe(false)
    expect(createDebtBody.safeParse({ ...base, paymentSource: 'category', paymentCategoryId: ID, paymentMerchantContains: 'x'.repeat(201) }).success).toBe(false)
    const without = createDebtBody.safeParse({ ...base, paymentCategoryId: ID })
    expect(without.success).toBe(false)
    expect(updateDebtBody.safeParse({ paymentMerchantContains: 'x' }).success).toBe(false)
  })

  it('make a lone tz not a change, so an update needs a real field', () => {
    expect(updateDebtBody.safeParse({ tz: 'UTC' }).success).toBe(false)
    expect(updateDebtBody.safeParse({ balance: '5', tz: 'America/New_York' }).success).toBe(true)
  })
})

describe('the time zone', () => {
  it('is checked wherever it is accepted', () => {
    for (const parse of [
      (tz: string) => createDebtBody.safeParse({ ...base, tz }),
      (tz: string) => updateDebtBody.safeParse({ balance: '1', tz }),
      (tz: string) => listDebtsQuery.safeParse({ tz }),
      (tz: string) => debtQuery.safeParse({ tz }),
      (tz: string) => reorderDebtsBody.safeParse({ ids: [], tz }),
    ]) {
      expect(parse('America/New_York').success).toBe(true)
      expect(parse('Mars/Olympus').success).toBe(false)
    }
  })
})
