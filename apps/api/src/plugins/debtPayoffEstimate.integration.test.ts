import { sql } from 'kysely'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { asPlugin } from '../db/client.js'
import { auth, createHarness, createUser, TEST_APP_ROLE, type Harness, type TestUser } from '../testing/harness.js'

/**
 * The debt payoff estimate against real PostgreSQL: payments read from the real
 * ledger through the plugin's read grants, row-level security between two
 * people, the ownership keys on the new columns, and what core does when a
 * source category or bill goes away.
 *
 * Every debt here has a 0% rate, so the estimate is the balance less the
 * payments and no figure depends on interest. Dates are worked from today (UTC,
 * which the requests ask for), so the suite does not depend on the day it runs.
 */

const PLUGIN = 'wickermoney.debt-payoff'
const BASE = `/api/v1/p/${PLUGIN}`
const ROLE = `${TEST_APP_ROLE}_plugin_debt_payoff`

let h: Harness
let alice: TestUser
let bob: TestUser

const headers = (u: TestUser) => ({ ...auth(u), 'x-wickermoney-plugin': PLUGIN })
const req = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, u: TestUser, payload?: unknown) =>
  h.app.inject({ method, url: `${BASE}${url}`, headers: headers(u), ...(payload === undefined ? {} : { payload: payload as Record<string, unknown> }) })
const core = async (method: 'POST' | 'PUT', url: string, u: TestUser, payload: unknown): Promise<Record<string, unknown>> => {
  const res = await h.app.inject({ method, url, headers: auth(u), payload: payload as Record<string, unknown> })
  if (res.statusCode >= 300) throw new Error(`${method} ${url}: ${res.statusCode} ${res.body}`)
  return res.json() as Record<string, unknown>
}
const asRole = (userId: string, text: string, ...params: unknown[]) =>
  asPlugin(h.db, ROLE, userId, async (trx) => (await sql(text.split('?') as unknown as TemplateStringsArray, ...params).execute(trx)).rows)

const day = (offset: number): string => {
  const d = new Date()
  d.setUTCDate(d.getUTCDate() + offset)
  return d.toISOString().slice(0, 10)
}

interface Estimate {
  estimated: boolean; estimatedBalance: string; balanceAsOf: string; interestAccrued: string
  paymentsTotal: string; paymentsCount: number; paymentsCounted: Array<{ date: string; amount: string; transactionId: string }> | null
  unmatchedCount: number; unmatchedExpected: Array<{ date: string; nominalDate: string }> | null
  warnings: Array<{ code: string; message: string; otherDebtId?: string }>
}
interface DebtBody {
  id: string; balance: string; balanceAsOf: string; paymentSource: string
  paymentCategoryId: string | null; paymentMerchantContains: string | null; paymentRecurringItemId: string | null
  estimate: Estimate | null
}

async function account(u: TestUser, name: string, accountType = 'checking'): Promise<string> {
  return (await core('POST', '/api/v1/accounts', u, { name, accountType, initialBalance: '0.00' }))['id'] as string
}
async function category(u: TestUser, name: string): Promise<string> {
  return (await core('POST', '/api/v1/categories', u, { name, slug: name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), kind: 'expense' }))['id'] as string
}
async function tx(u: TestUser, accountId: string, amount: string, date: string, merchant: string, categoryId: string | null): Promise<string> {
  return (await core('POST', '/api/v1/transactions', u, { accountId, amount, merchant, transactionDate: date, categoryId }))['id'] as string
}
async function debt(u: TestUser, over: Record<string, unknown> = {}): Promise<DebtBody> {
  const res = await req('POST', '/debts', u, { name: 'Card', balance: '1000.00', apr: '0', minimumPayment: '50.00', ...over })
  if (res.statusCode !== 200) throw new Error(`debt failed: ${res.statusCode} ${res.body}`)
  return res.json() as DebtBody
}
async function anchor(u: TestUser, id: string, balanceAsOf: string): Promise<void> {
  await asRole(u.id, "UPDATE plugin_debt_payoff.debts SET balance_as_of = ?::date WHERE id = ?::uuid", balanceAsOf, id)
}
async function read(u: TestUser, id: string): Promise<DebtBody> {
  const res = await req('GET', `/debts/${id}?tz=UTC`, u)
  expect(res.statusCode, res.body).toBe(200)
  return res.json() as DebtBody
}

beforeAll(async () => {
  h = await createHarness()
  alice = await createUser(h)
  bob = await createUser(h)
  const { seedBundledPlugins } = await import('./registry.js')
  await seedBundledPlugins(h.db)
})
afterAll(async () => { await h.close() })

describe('an estimate over the real ledger', () => {
  it('counts what was paid into the category after the anchor, and nothing else', async () => {
    const u = await createUser(h)
    const checking = await account(u, 'Checking')
    const savings = await account(u, 'Savings', 'savings')
    const pay = await category(u, 'Card payments')
    const food = await category(u, 'Food')
    const ids = [
      await tx(u, checking, '-100.00', day(-10), 'Visa', pay),
      await tx(u, checking, '-200.00', day(-5), 'Visa', pay),
      await tx(u, checking, '-999.00', day(-40), 'Visa', pay), // before the anchor
      await tx(u, checking, '-77.00', day(-4), 'Groceries', food), // another category
      await tx(u, checking, '25.00', day(-3), 'Visa refund', pay), // a refund takes a payment back
    ]
    await core('POST', '/api/v1/transactions/transfer', u, { fromAccountId: checking, toAccountId: savings, amount: '300.00', transactionDate: day(-2) })

    const d = await debt(u, { paymentSource: 'category', paymentCategoryId: pay })
    await anchor(u, d.id, day(-30))
    const got = await read(u, d.id)

    expect(got.estimate).toMatchObject({
      estimated: true, estimatedBalance: '725.0000', balanceAsOf: day(-30), interestAccrued: '0.0000',
      paymentsTotal: '275.0000', paymentsCount: 3,
    })
    expect(got.estimate?.paymentsCounted?.map((p) => [p.date, p.amount])).toEqual([
      [day(-10), '100.0000'], [day(-5), '200.0000'], [day(-3), '-25.0000'],
    ])
    expect(got.estimate?.paymentsCounted?.map((p) => p.transactionId)).toEqual([ids[0], ids[1], ids[4]])
    expect(got.balance).toBe('1000.0000')
  })

  it('applies a merchant filter, and counts a split by its category', async () => {
    const u = await createUser(h)
    const checking = await account(u, 'Checking')
    const pay = await category(u, 'Loan')
    const other = await category(u, 'Other')
    await tx(u, checking, '-100.00', day(-6), 'Chase Card Payment', pay)
    await tx(u, checking, '-60.00', day(-5), 'Somewhere else', pay)
    const splitTx = await tx(u, checking, '-90.00', day(-4), 'Chase card split', null)
    await core('PUT', `/api/v1/transactions/${splitTx}/splits`, u, { splits: [{ amount: '-40.00', categoryId: pay }, { amount: '-50.00', categoryId: other }] })

    const d = await debt(u, { paymentSource: 'category', paymentCategoryId: pay, paymentMerchantContains: 'chase' })
    await anchor(u, d.id, day(-20))
    const got = await read(u, d.id)
    expect(got.estimate).toMatchObject({ paymentsTotal: '140.0000', estimatedBalance: '860.0000', paymentsCount: 2 })
  })

  it('leaves a debt with no source exactly as its stored balance', async () => {
    const u = await createUser(h)
    const d = await debt(u)
    await anchor(u, d.id, day(-60))
    const got = await read(u, d.id)
    expect(got.estimate).toBeNull()
    expect(got.balance).toBe('1000.0000')
    expect(got.paymentSource).toBe('none')
  })

  it('counts a bill by its matched transactions, and lists an expected payment nothing matched', async () => {
    const u = await createUser(h)
    const checking = await account(u, 'Checking')
    const cat = await category(u, 'Loan')
    const first = await tx(u, checking, '-150.00', day(-45), 'Lender', cat)
    const bill = await core('POST', '/api/v1/recurring-items', u, {
      name: 'Loan bill', kind: 'bill', frequency: 'monthly', seriesStartDate: day(-45),
      legs: [{ accountId: checking, amount: '-150.00' }],
    })
    await core('POST', `/api/v1/recurring-items/${bill['id']}/occurrences/${day(-45)}/matches`, u, { transactionId: first })

    const d = await debt(u, { paymentSource: 'recurring_item', paymentRecurringItemId: bill['id'] })
    await anchor(u, d.id, day(-50))
    const got = await read(u, d.id)
    expect(got.estimate?.paymentsTotal).toBe('150.0000')
    expect(got.estimate?.estimatedBalance).toBe('850.0000')
    expect(got.estimate?.unmatchedCount).toBe(1)
    expect(got.estimate?.unmatchedExpected).toHaveLength(1)
  })

  it('warns when two debts count the same category, and says which', async () => {
    const u = await createUser(h)
    const checking = await account(u, 'Checking')
    const pay = await category(u, 'Shared')
    await tx(u, checking, '-100.00', day(-3), 'Bank', pay)
    const a = await debt(u, { name: 'A', paymentSource: 'category', paymentCategoryId: pay })
    const b = await debt(u, { name: 'B', paymentSource: 'category', paymentCategoryId: pay })
    await anchor(u, a.id, day(-10))
    await anchor(u, b.id, day(-10))
    const [ga, gb] = [await read(u, a.id), await read(u, b.id)]
    const overlaps = [ga, gb].map((g) => g.estimate?.warnings.find((w) => w.code === 'overlap'))
    expect(overlaps.every((w) => w !== undefined)).toBe(true)
    expect(overlaps[0]?.otherDebtId).toBe(b.id)
    expect(overlaps[1]?.otherDebtId).toBe(a.id)
    // The payment is counted once, by one of them.
    const totals = [ga, gb].map((g) => g.estimate?.paymentsTotal).sort()
    expect(totals).toEqual(['0.0000', '100.0000'])
  })

  it('Reconcile sets the balance as of today in the person\'s time zone and drops the counted payments', async () => {
    const u = await createUser(h)
    const checking = await account(u, 'Checking')
    const pay = await category(u, 'Pay')
    await tx(u, checking, '-100.00', day(-3), 'Bank', pay)
    const d = await debt(u, { paymentSource: 'category', paymentCategoryId: pay })
    await anchor(u, d.id, day(-10))
    expect((await read(u, d.id)).estimate?.estimatedBalance).toBe('900.0000')

    const res = await req('PUT', `/debts/${d.id}`, u, { balance: '880.00', tz: 'UTC' })
    expect(res.statusCode, res.body).toBe(200)
    const body = res.json() as DebtBody
    expect(body).toMatchObject({ balance: '880.0000', balanceAsOf: day(0), paymentSource: 'category' })
    expect(body.estimate?.estimatedBalance).toBe('880.0000')
    expect(body.estimate?.paymentsCount).toBe(0)

    // A time zone far ahead of UTC can be on the next day.
    const later = await req('PUT', `/debts/${d.id}`, u, { balance: '870.00', tz: 'Pacific/Kiritimati' })
    expect((later.json() as DebtBody).balanceAsOf >= day(0)).toBe(true)
  })

  it('GET /payment-sources lists the person\'s categories and bills, and who uses each', async () => {
    const u = await createUser(h)
    const checking = await account(u, 'Checking')
    const pay = await category(u, 'Listed')
    const bill = await core('POST', '/api/v1/recurring-items', u, {
      name: 'Listed bill', kind: 'bill', frequency: 'monthly', seriesStartDate: day(5), legs: [{ accountId: checking, amount: '-20.00' }],
    })
    const d = await debt(u, { name: 'Lister', paymentSource: 'category', paymentCategoryId: pay })
    const res = await req('GET', '/payment-sources', u)
    expect(res.statusCode, res.body).toBe(200)
    const body = res.json() as { categories: Array<{ id: string; usedBy: Array<{ debtId: string }> }>; bills: Array<{ id: string }> }
    expect(body.categories.find((c) => c.id === pay)?.usedBy.map((x) => x.debtId)).toEqual([d.id])
    expect(body.bills.map((b) => b.id)).toContain(bill['id'])
  })
})

describe('validation and sign-in', () => {
  it('refuses a source that is not the person\'s, a merchant without a category, and fields without a source', async () => {
    const theirs = await category(bob, 'Bob only')
    for (const body of [
      { paymentSource: 'category', paymentCategoryId: theirs },
      { paymentSource: 'category', paymentCategoryId: '00000000-0000-4000-8000-000000000001' },
      { paymentSource: 'recurring_item', paymentRecurringItemId: '00000000-0000-4000-8000-000000000001' },
      { paymentSource: 'none', paymentMerchantContains: 'x' },
      { paymentCategoryId: theirs },
      { paymentSource: 'bogus' },
    ]) {
      const res = await req('POST', '/debts', alice, { name: 'Bad', balance: '1', apr: '0', minimumPayment: '1', ...body })
      expect([400, 404, 409, 422], JSON.stringify(body)).toContain(res.statusCode)
    }
    const list = (await req('GET', '/debts', alice)).json() as { debts: Array<{ name: string }> }
    expect(list.debts.map((d) => d.name)).not.toContain('Bad')
  })

  it('requires a sign-in for the new route', async () => {
    expect((await h.app.inject({ method: 'GET', url: `${BASE}/payment-sources` })).statusCode).toBe(401)
  })
})

describe('row-level security and ownership', () => {
  it('keeps one person\'s payments out of another person\'s estimate', async () => {
    const checking = await account(bob, 'Bob checking')
    const bobCat = await category(bob, 'Bob pay')
    await tx(bob, checking, '-500.00', day(-2), 'Bob bank', bobCat)

    // Alice cannot name Bob's category, and a debt of hers pointing at it by a back door is refused by the database.
    const mine = await debt(alice, { name: 'Mine' })
    await expect(asRole(alice.id,
      "UPDATE plugin_debt_payoff.debts SET payment_source = 'category', payment_category_id = ?::uuid WHERE id = ?::uuid", bobCat, mine.id,
    )).rejects.toThrow(/fk_debts_payment_category_owned|foreign key/)
    await expect(asRole(alice.id,
      "UPDATE plugin_debt_payoff.debts SET payment_source = 'recurring_item', payment_recurring_item_id = ?::uuid WHERE id = ?::uuid",
      '00000000-0000-4000-8000-000000000002', mine.id,
    )).rejects.toThrow(/foreign key|fk_debts_payment/)

    // The plugin role sees none of Bob's rows through Alice's session, and none of Alice's through Bob's.
    expect(await asRole(alice.id, 'SELECT count(*)::int AS n FROM core.transactions WHERE merchant = ?', 'Bob bank')).toEqual([{ n: 0 }])
    expect(await asRole(alice.id, 'SELECT count(*)::int AS n FROM core.categories WHERE id = ?::uuid', bobCat)).toEqual([{ n: 0 }])
    expect(await asRole(bob.id, 'SELECT count(*)::int AS n FROM plugin_debt_payoff.debts WHERE id = ?::uuid', mine.id)).toEqual([{ n: 0 }])
    expect((await read(alice, mine.id)).estimate).toBeNull()
    expect((await req('GET', `/debts/${mine.id}?tz=UTC`, bob)).statusCode).toBe(404)
    expect((await req('PUT', `/debts/${mine.id}`, bob, { balance: '1', tz: 'UTC' })).statusCode).toBe(404)
    expect((await req('PUT', `/debts/${mine.id}`, bob, { paymentSource: 'none' })).statusCode).toBe(404)

    const sources = (await req('GET', '/payment-sources', alice)).json() as { categories: Array<{ id: string }> }
    expect(sources.categories.map((c) => c.id)).not.toContain(bobCat)
  })

  it('does not let one person\'s plugin session read the new columns of another\'s debts', async () => {
    const d = await debt(alice, { name: 'Alice columns' })
    const rows = await asRole(bob.id,
      'SELECT payment_source, balance_as_of FROM plugin_debt_payoff.debts WHERE id = ?::uuid', d.id)
    expect(rows).toEqual([])
  })
})

describe('when a source goes away', () => {
  it('refuses to delete a category a debt counts, in words, and allows it once the debt stops counting it', async () => {
    const u = await createUser(h)
    const cat = await category(u, 'Counted loan')
    const d = await debt(u, { paymentSource: 'category', paymentCategoryId: cat })
    const refused = await h.app.inject({ method: 'DELETE', url: `/api/v1/categories/${cat}`, headers: auth(u) })
    expect(refused.statusCode, refused.body).toBe(409)
    expect(refused.json().message).toContain('1 debt payment source')

    const cleared = await req('PUT', `/debts/${d.id}`, u, { paymentSource: 'none' })
    expect(cleared.statusCode, cleared.body).toBe(200)
    expect((await h.app.inject({ method: 'DELETE', url: `/api/v1/categories/${cat}`, headers: auth(u) })).statusCode).toBe(204)
  })

  it('keeps the debt and says the source is gone when a bill is deleted', async () => {
    const u = await createUser(h)
    const checking = await account(u, 'Checking')
    const bill = await core('POST', '/api/v1/recurring-items', u, {
      name: 'Doomed bill', kind: 'bill', frequency: 'monthly', seriesStartDate: day(10), legs: [{ accountId: checking, amount: '-30.00' }],
    })
    const d = await debt(u, { paymentSource: 'recurring_item', paymentRecurringItemId: bill['id'] })
    const del = await h.app.inject({ method: 'DELETE', url: `/api/v1/recurring-items/${bill['id']}`, headers: auth(u) })
    expect(del.statusCode, del.body).toBeLessThan(300)

    const got = await read(u, d.id)
    expect(got.paymentSource).toBe('recurring_item')
    expect(got.paymentRecurringItemId).toBeNull()
    expect(got.balance).toBe('1000.0000')
    expect(got.estimate?.warnings.map((w) => w.code)).toContain('source_deleted')
  })
})
