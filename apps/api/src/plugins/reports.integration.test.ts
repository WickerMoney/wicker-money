import { sql } from 'kysely'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { asPlugin } from '../db/client.js'
import { auth, createHarness, createUser, TEST_APP_ROLE, type Harness, type TestUser } from '../testing/harness.js'

/**
 * The reports plugin against real PostgreSQL: the figures it reports against a
 * hand-worked ledger, roles and aliases, row-level security between two people,
 * and the grant boundary of the plugin's own database role (read-only on five
 * core tables, nothing else).
 *
 * The ledger below is built through the real API so the rows are the ones a
 * person would make. Periods are explicit custom ranges, so no figure depends on
 * the date the suite runs on.
 */

const PLUGIN = 'wickermoney.reports'
const BASE = `/api/v1/p/${PLUGIN}`
const ROLE = `${TEST_APP_ROLE}_plugin_reports`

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

/** Runs one statement as the plugin's own database role, bound to a user. */
const asRole = (userId: string, text: string, ...params: unknown[]) =>
  asPlugin(h.db, ROLE, userId, async (trx) => (await sql(text.split('?') as unknown as TemplateStringsArray, ...params).execute(trx)).rows)

// The period and the one before it (an equal-length range ends where this one starts).
const Q3 = 'preset=custom&from=2026-07-01&to=2026-10-01'

interface Ledger {
  checking: string; savings: string; cushion: string; vacation: string; visa: string
  groceries: string; carLoan: string; rentTx: string; splitTx: string
}
let ledger: Ledger

async function account(u: TestUser, name: string, accountType: string, initialBalance = '0.00'): Promise<string> {
  return (await core('POST', '/api/v1/accounts', u, { name, accountType, initialBalance }))['id'] as string
}
async function category(u: TestUser, name: string, kind = 'expense'): Promise<string> {
  return (await core('POST', '/api/v1/categories', u, { name, slug: name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), kind }))['id'] as string
}
async function tx(u: TestUser, accountId: string, amount: string, date: string, merchant: string, categoryId: string | null = null): Promise<string> {
  return (await core('POST', '/api/v1/transactions', u, { accountId, amount, merchant, transactionDate: date, categoryId }))['id'] as string
}
const transfer = (u: TestUser, fromAccountId: string, toAccountId: string, amount: string, date: string) =>
  core('POST', '/api/v1/transactions/transfer', u, { fromAccountId, toAccountId, amount, transactionDate: date })

beforeAll(async () => {
  h = await createHarness()
  alice = await createUser(h)
  bob = await createUser(h)
  const { seedBundledPlugins } = await import('./registry.js')
  await seedBundledPlugins(h.db)

  const checking = await account(alice, 'Checking', 'checking')
  const savings = await account(alice, 'Savings', 'savings', '1000.00')
  const cushion = await account(alice, 'Cushion', 'savings', '600.00')
  const vacation = await account(alice, 'Vacation', 'checking')
  const visa = await account(alice, 'Visa', 'credit_card')
  const salary = await category(alice, 'Salary', 'income')
  const interest = await category(alice, 'Interest', 'income')
  const rent = await category(alice, 'Rent')
  const groceries = await category(alice, 'Groceries')
  const dining = await category(alice, 'Dining')
  const carLoan = await category(alice, 'Car loan')
  const shopping = await category(alice, 'Shopping')

  // The period before (2026-03-31 to 2026-07-01, the same 92 days): 4 000 in, 1 999 out (rent 1 000 and the 999 on Jun 30). Also the first transactions there are.
  await tx(alice, checking, '4000.00', '2026-06-01', 'Employer', salary)
  await tx(alice, checking, '-1000.00', '2026-06-15', 'Landlord', rent)

  // The period (2026-07-01 to 2026-10-01).
  await tx(alice, checking, '5000.00', '2026-07-01', 'Employer', salary)
  const rentTx = await tx(alice, checking, '-1500.00', '2026-07-03', 'Landlord', rent)
  await tx(alice, checking, '-50.25', '2026-07-05', 'AMZN Mktp US*2K4', groceries)
  await tx(alice, checking, '-30.00', '2026-07-20', 'AMZN MKTP US*9X1QW', groceries)
  const splitTx = await tx(alice, checking, '-200.00', '2026-08-02', 'COSTCO #1', groceries)
  await core('PUT', `/api/v1/transactions/${splitTx}/splits`, alice, { splits: [{ amount: '-120.00', categoryId: groceries }, { amount: '-80.00', categoryId: dining }] })
  await tx(alice, checking, '-12.00', '2026-08-10', 'SQ *BLUE BOTTLE', dining)
  await tx(alice, checking, '-8.00', '2026-08-11', 'Blue Bottle Coffee', dining)
  await tx(alice, checking, '-400.00', '2026-08-15', 'Auto Finance', carLoan)
  await tx(alice, checking, '5000.00', '2026-09-01', 'Employer', salary)
  await tx(alice, checking, '20.00', '2026-09-05', 'Grocer refund', groceries)
  await tx(alice, checking, '-1800.00', '2026-09-20', 'Laptop Store', shopping)
  await tx(alice, savings, '5.00', '2026-09-30', 'Bank interest', interest)
  // Transfers: money moved is neither income nor spending.
  await transfer(alice, checking, savings, '300.00', '2026-08-20')
  await transfer(alice, savings, checking, '100.00', '2026-09-10')
  await transfer(alice, checking, cushion, '200.00', '2026-08-25')
  await transfer(alice, savings, cushion, '50.00', '2026-09-15')
  await transfer(alice, checking, vacation, '150.00', '2026-09-12')
  await transfer(alice, vacation, checking, '40.00', '2026-09-25')
  // A card payment typed as a transfer-kind category is money moving too.
  await tx(alice, checking, '-90.00', '2026-09-02', 'Visa payment', await category(alice, 'Card payment', 'transfer'))
  // Outside the period on both sides (the day before, and the day the period ends).
  await tx(alice, checking, '-999.00', '2026-06-30', 'Before', shopping)
  await tx(alice, checking, '-888.00', '2026-10-01', 'After', shopping)

  // Rent is matched to a recurring bill.
  const bill = await core('POST', '/api/v1/recurring-items', alice, { name: 'Rent bill', kind: 'bill', frequency: 'monthly', seriesStartDate: '2026-07-03', legs: [{ accountId: checking, amount: '-1500.00' }] })
  await core('POST', `/api/v1/recurring-items/${bill['id']}/occurrences/2026-07-03/matches`, alice, { transactionId: rentTx })

  ledger = { checking, savings, cushion, vacation, visa, groceries, carLoan, rentTx, splitTx }
  expect((await req('PUT', `/account-roles/${cushion}`, alice, { role: 'emergency_fund' })).statusCode).toBe(200)
  expect((await req('PUT', `/account-roles/${vacation}`, alice, { role: 'sinking_fund' })).statusCode).toBe(200)
  expect((await req('PUT', `/category-roles/${carLoan}`, alice, { role: 'debt_payment' })).statusCode).toBe(200)
})
afterAll(async () => { await h.close() })

describe('summary', () => {
  it('reports income, spending, debt payments and left over for the period, transfers and the days outside it left out', async () => {
    const res = await req('GET', `/summary?${Q3}`, alice)
    expect(res.statusCode, res.body).toBe(200)
    const s = res.json()
    // Income 5 000 + 5 000 + 5 interest. Spending: rent 1 500, Amazon 80.25, Costco 200 (by line), Blue Bottle 20,
    // the refund -20, the laptop 1 800 = 3 580.25. Debt payments: the car loan, 400. The card payment is a transfer.
    expect(s.current.totals).toEqual({ income: '10005.0000', spending: '3580.2500', debtPayments: '400.0000', leftOver: '6024.7500' })
    expect(s.current.period).toMatchObject({ from: '2026-07-01', to: '2026-10-01', days: 92 })
    expect(s.current.months.map((m: { month: string; spending: string }) => [m.month, m.spending])).toEqual([
      ['2026-07', '1580.2500'], ['2026-08', '220.0000'], ['2026-09', '1780.0000'],
    ])
    expect(s.hasData).toBe(true)
  })

  it('compares with the equal-length range before it', async () => {
    const s = (await req('GET', `/summary?${Q3}`, alice)).json()
    expect(s.previous.period).toMatchObject({ from: '2026-03-31', to: '2026-07-01' })
    expect(s.previous.totals).toEqual({ income: '4000.0000', spending: '1999.0000', debtPayments: '0.0000', leftOver: '2001.0000' })
    expect(s.comparison.income).toEqual({ current: '10005.0000', prior: '4000.0000', change: '6005.0000', percent: '150.1' })
    expect(s.comparison.spending).toMatchObject({ change: '1581.2500', percent: '79.1' })
    expect(s.comparison.leftOver).toMatchObject({ change: '4023.7500', percent: '201.1' })
    expect(s.categories.find((c: { name: string }) => c.name === 'Rent')).toMatchObject({ amount: '1500.0000', prior: '1000.0000', change: '500.0000' })
    // A split transaction counts by line, in each split's own category.
    expect(s.categories.find((c: { name: string }) => c.name === 'Dining')).toMatchObject({ amount: '100.0000' })
    expect(s.categories.find((c: { name: string }) => c.name === 'Groceries')).toMatchObject({ amount: '180.2500' })
  })

  it('counts a savings account by default and by role, lists the sinking fund apart, and shows withdrawals', async () => {
    const s = (await req('GET', `/summary?${Q3}`, alice)).json()
    const byName = Object.fromEntries(s.current.saved.accounts.map((a: { name: string }) => [a.name, a]))
    // Savings: +300 in, -100 out, +5 interest, 50 moved to the emergency fund; 1 000 at the start.
    expect(byName['Savings']).toMatchObject({
      role: 'savings', startBalance: '1000.0000', endBalance: '1155.0000', depositsIn: '300.0000', withdrawalsOut: '100.0000',
      interestAndOther: '5.0000', movedIn: '0.0000', movedOut: '50.0000', net: '155.0000',
    })
    // The cushion starts at 600 and gets 200 from checking and 50 from savings.
    expect(byName['Cushion']).toMatchObject({ role: 'emergency_fund', startBalance: '600.0000', endBalance: '850.0000', depositsIn: '200.0000', movedIn: '50.0000', net: '250.0000' })
    expect(s.current.saved).toMatchObject({ depositsIn: '500.0000', withdrawalsOut: '100.0000', interestAndOther: '5.0000', movedNet: '0.0000', net: '405.0000' })
    expect(s.current.sinkingFunds).toEqual([{ accountId: ledger.vacation, name: 'Vacation', startBalance: '0.0000', endBalance: '110.0000', moneyIn: '150.0000', moneyOut: '40.0000' }])
    // Checking is not a savings account and has no role, so it is not Saved; neither is the card.
    expect(Object.keys(byName).sort()).toEqual(['Cushion', 'Savings'])
    expect(s.previous.saved.net).toBe('0.0000')
    expect(s.comparison.saved).toMatchObject({ current: '405.0000', prior: '0.0000', percent: null })
  })

  it('offers left over without the sinking fund\'s withdrawals, and says nothing was a shortfall when something was left', async () => {
    const s = (await req('GET', `/summary?${Q3}`, alice)).json()
    expect(s.sinking).toEqual({ withdrawals: '40.0000', adjustment: '40.0000', leftOverExcluding: '6064.7500' })
    expect(s.shortfall).toBeNull()
  })

  it('works the runway out from the emergency fund, over the history there is', async () => {
    const s = (await req('GET', `/summary?${Q3}`, alice)).json()
    // Balance 850 at 2026-10-01; history starts 2026-06-01 (122 days). Spending and debt over it:
    // 3 980.25 in the period, 1 000 rent on Jun 15 and 999 on Jun 30 = 5 979.25.
    expect(s.runway).toMatchObject({ reason: null, balance: '850.0000', basis: 'partial', from: '2026-06-01', to: '2026-10-01', days: 122 })
    expect(s.runway.months).toBe('0.6')
    expect(Number(s.runway.averageMonthly)).toBeCloseTo((5979.25 / 122) * 30.4375, 3)
  })

  it('reconciles a shortfall with what left savings', async () => {
    // August alone: spending 220 + debt 400, income 0.
    const s = (await req('GET', '/summary?preset=custom&from=2026-08-01&to=2026-09-01', alice)).json()
    expect(s.current.totals.leftOver).toBe('-620.0000')
    // Nothing left Savings or the cushion in August (they only received money), so none of it is covered from savings.
    expect(s.shortfall).toEqual({ amount: '620.0000', coveredFromSavings: '0.0000', otherSources: '620.0000' })
    const sept = (await req('GET', '/summary?preset=custom&from=2026-09-10&to=2026-09-11', alice)).json()
    expect(sept.current.saved.withdrawalsOut).toBe('100.0000')
    expect(sept.current.totals.leftOver).toBe('0.0000')
  })

  it('honours the half-open boundary: the day before and the day the period ends are outside it', async () => {
    const day = async (from: string, to: string) => (await req('GET', `/summary?preset=custom&from=${from}&to=${to}`, alice)).json().current.totals.spending
    expect(await day('2026-06-30', '2026-07-01')).toBe('999.0000')
    expect(await day('2026-09-30', '2026-10-01')).toBe('0.0000')
    expect(await day('2026-10-01', '2026-10-02')).toBe('888.0000')
  })

  it('reads the period from a preset in the time zone sent', async () => {
    const utc = (await req('GET', '/summary?preset=this-month&tz=UTC', alice)).json()
    expect(utc.current.period.label).toMatch(/^[A-Z][a-z]+ \d{4}$/)
    expect(utc.preset).toBe('this-month')
    expect((await req('GET', '/summary?tz=Pacific/Kiritimati', alice)).json().preset).toBe('last-month')
  })

  it('refuses a period that is not valid with the field named', async () => {
    for (const [query, code, field] of [
      ['preset=custom', 'bad_period', 'from'],
      ['preset=custom&from=2026-03-01&to=2026-03-01', 'bad_period', 'to'],
      ['preset=custom&from=2019-01-01&to=2026-01-01', 'period_too_long', 'to'],
      ['preset=ytd&from=2026-01-01', 'bad_period', 'preset'],
    ] as const) {
      const res = await req('GET', `/summary?${query}`, alice)
      expect(res.statusCode, query).toBe(400)
      expect(res.json().code, query).toBe(code)
      expect(res.json().issues?.[0]?.path, query).toEqual([field])
    }
  })
})

describe('merchants', () => {
  it('groups by normalized key, adds a split transaction once, and leaves out debt payments and transfers', async () => {
    const m = (await req('GET', `/merchants?${Q3}`, alice)).json()
    expect(m.groups.map((g: { name: string; total: string; count: number }) => [g.name, g.total, g.count])).toEqual([
      ['Laptop Store', '1800.0000', 1],
      ['Landlord', '1500.0000', 1],
      ['COSTCO', '200.0000', 1],
      ['AMZN Mktp US', '80.2500', 2],
      ['BLUE BOTTLE', '12.0000', 1],
      ['Blue Bottle Coffee', '8.0000', 1],
    ])
    // The refund is money back, not a purchase, so it is not a merchant group and is not in this total.
    expect(m.total).toBe('3600.2500')
    // Seven stored spellings (the two Amazon strings count apart) become six groups.
    expect(m.distinctMerchants).toBe(7)
    expect(m.suggestions).toEqual([expect.objectContaining({ reason: 'prefix', from: expect.objectContaining({ name: 'Blue Bottle Coffee' }), into: expect.objectContaining({ name: 'BLUE BOTTLE' }) })])
  })

  it('applies an alias at read time, never rewriting the stored merchant', async () => {
    const created = await req('POST', '/aliases', alice, { pattern: 'SQ *Blue Bottle #9', matchType: 'contains', canonical: 'Blue Bottle' })
    expect(created.statusCode, created.body).toBe(200)
    expect(created.json()).toMatchObject({ pattern: 'blue bottle', matchType: 'contains', canonical: 'Blue Bottle' })
    const m = (await req('GET', `/merchants?${Q3}`, alice)).json()
    expect(m.groups.find((g: { name: string }) => g.name === 'Blue Bottle')).toMatchObject({ total: '20.0000', count: 2, viaAlias: true })
    expect(m.suggestions).toEqual([])
    const stored = await asRole(alice.id, "SELECT count(*)::int AS n FROM core.transactions WHERE merchant IN ('SQ *BLUE BOTTLE', 'Blue Bottle Coffee')")
    expect(stored).toEqual([{ n: 2 }])
  })

  it('refuses a second alias for the same pattern and match type, and deletes by id', async () => {
    const dup = await req('POST', '/aliases', alice, { pattern: 'blue bottle', matchType: 'contains', canonical: 'Other' })
    expect([dup.statusCode, dup.json().code]).toEqual([409, 'alias_exists'])
    const exact = await req('POST', '/aliases', alice, { pattern: 'blue bottle', matchType: 'exact', canonical: 'Exact' })
    expect(exact.statusCode).toBe(200)
    const list = (await req('GET', '/aliases', alice)).json().aliases as { id: string; matchType: string }[]
    expect(list.map((a) => a.matchType)).toEqual(['contains', 'exact'])
    expect((await req('DELETE', `/aliases/${list[1]!.id}`, alice)).json()).toEqual({ removed: 1 })
    expect((await req('DELETE', `/aliases/${list[1]!.id}`, alice)).statusCode).toBe(404)
    expect((await req('DELETE', `/aliases/${list[0]!.id}`, alice)).statusCode).toBe(200)
  })

  it('stops at 200 aliases', async () => {
    const u = await createUser(h)
    await asPlugin(h.db, ROLE, u.id, async (trx) => {
      await sql`INSERT INTO plugin_reports.report_merchant_aliases (user_id, pattern, match_type, canonical)
        SELECT core.current_user_id(), 'p' || g, 'exact', 'X' FROM generate_series(1, 200) g`.execute(trx)
    })
    const res = await req('POST', '/aliases', u, { pattern: 'one more', matchType: 'exact', canonical: 'X' })
    expect([res.statusCode, res.json().code]).toEqual([409, 'too_many_aliases'])
  })
})

describe('largest purchases', () => {
  it('lists single purchases largest first, split transactions by line, without transfers, debt payments or refunds', async () => {
    const p = (await req('GET', `/largest-purchases?${Q3}&limit=6`, alice)).json()
    expect(p.purchases.map((x: { merchant: string; amount: string; splitLine: boolean }) => [x.merchant, x.amount, x.splitLine])).toEqual([
      ['Laptop Store', '1800.0000', false],
      ['Landlord', '1500.0000', false],
      ['COSTCO #1', '120.0000', true],
      ['COSTCO #1', '80.0000', true],
      ['AMZN Mktp US*2K4', '50.2500', false],
      ['AMZN MKTP US*9X1QW', '30.0000', false],
    ])
    expect(p.purchases[1]).toMatchObject({ recurringName: 'Rent bill', categoryName: 'Rent', accountName: 'Checking' })
    expect(p.purchases.every((x: { merchant: string }) => x.merchant !== 'Auto Finance' && x.merchant !== 'Visa payment')).toBe(true)
  })

  it('can leave out what is matched to a recurring item, and defaults to ten', async () => {
    const p = (await req('GET', `/largest-purchases?${Q3}&excludeRecurring=true`, alice)).json()
    expect(p.purchases.map((x: { merchant: string }) => x.merchant)).not.toContain('Landlord')
    expect(p.purchases[0].merchant).toBe('Laptop Store')
    expect(p.limit).toBe(10)
    expect(p.purchases.length).toBeLessThanOrEqual(10)
  })
})

describe('roles', () => {
  it('lists the role in effect, whether it is the default, and which accounts can have one', async () => {
    const r = (await req('GET', '/roles', alice)).json()
    const a = Object.fromEntries(r.accounts.map((x: { name: string }) => [x.name, x]))
    expect(a['Savings']).toMatchObject({ role: 'savings', isDefault: true, canHaveRole: true })
    expect(a['Cushion']).toMatchObject({ role: 'emergency_fund', isDefault: false })
    expect(a['Checking']).toMatchObject({ role: null, isDefault: true, canHaveRole: true })
    expect(a['Visa']).toMatchObject({ role: null, canHaveRole: false })
    const names = r.categories.map((c: { name: string; role: string }) => [c.name, c.role])
    expect(names).toContainEqual(['Car loan', 'debt_payment'])
    expect(names).toContainEqual(['Rent', 'spending'])
    // Income and transfer categories are not offered.
    expect(r.categories.map((c: { name: string }) => c.name)).not.toContain('Salary')
  })

  it('puts an account back on its default, and refuses a card and debt payment on an income category', async () => {
    expect((await req('PUT', `/account-roles/${ledger.cushion}`, alice, { role: 'default' })).json()).toMatchObject({ role: 'savings', isDefault: true })
    expect((await req('PUT', `/account-roles/${ledger.cushion}`, alice, { role: 'emergency_fund' })).statusCode).toBe(200)
    const card = await req('PUT', `/account-roles/${ledger.visa}`, alice, { role: 'savings' })
    expect([card.statusCode, card.json().code]).toEqual([400, 'role_not_allowed'])
    const salary = (await h.app.inject({ method: 'GET', url: '/api/v1/categories', headers: auth(alice) })).json() as { id: string; name: string }[]
    const income = await req('PUT', `/category-roles/${salary.find((c) => c.name === 'Salary')!.id}`, alice, { role: 'debt_payment' })
    expect([income.statusCode, income.json().code]).toEqual([400, 'role_not_allowed'])
  })

  it('changes what the report counts: the car loan as spending puts it back in spending', async () => {
    expect((await req('PUT', `/category-roles/${ledger.carLoan}`, alice, { role: 'spending' })).statusCode).toBe(200)
    try {
      const s = (await req('GET', `/summary?${Q3}`, alice)).json()
      expect(s.current.totals).toMatchObject({ spending: '3980.2500', debtPayments: '0.0000' })
      const m = (await req('GET', `/merchants?${Q3}`, alice)).json()
      expect(m.groups.map((g: { name: string }) => g.name)).toContain('Auto Finance')
    } finally {
      expect((await req('PUT', `/category-roles/${ledger.carLoan}`, alice, { role: 'debt_payment' })).statusCode).toBe(200)
    }
  })
})

describe('two people', () => {
  it('never shows one person\'s ledger, roles or aliases to another', async () => {
    const empty = (await req('GET', `/summary?${Q3}`, bob)).json()
    expect(empty.hasData).toBe(false)
    expect(empty.current.totals).toEqual({ income: '0.0000', spending: '0.0000', debtPayments: '0.0000', leftOver: '0.0000' })
    expect(empty.current.saved.accounts).toEqual([])
    expect((await req('GET', `/merchants?${Q3}`, bob)).json().groups).toEqual([])
    expect((await req('GET', `/largest-purchases?${Q3}`, bob)).json().purchases).toEqual([])
    const roles = (await req('GET', '/roles', bob)).json()
    expect(roles.accounts).toEqual([])
    expect(roles.categories.map((c: { name: string }) => c.name)).not.toContain('Car loan')
    await req('POST', '/aliases', alice, { pattern: 'private thing', matchType: 'exact', canonical: 'Alice only' })
    expect(JSON.stringify((await req('GET', '/aliases', bob)).json())).not.toContain('private')
  })

  it('answers 404 for another person\'s account, category or alias, and writes nothing', async () => {
    const aliceAlias = ((await req('GET', '/aliases', alice)).json().aliases as { id: string }[])[0]!
    for (const [method, url, body] of [
      ['PUT', `/account-roles/${ledger.savings}`, { role: 'sinking_fund' }],
      ['PUT', `/category-roles/${ledger.groceries}`, { role: 'debt_payment' }],
      ['DELETE', `/aliases/${aliceAlias.id}`, undefined],
    ] as const) {
      const res = await req(method, url, bob, body)
      expect(res.statusCode, url).toBe(404)
      expect(res.json().code, url).toBe('not_found')
    }
    expect((await req('GET', '/roles', alice)).json().accounts.find((a: { name: string }) => a.name === 'Savings')).toMatchObject({ role: 'savings', isDefault: true })
    expect(((await req('GET', '/aliases', alice)).json().aliases as unknown[]).length).toBeGreaterThan(0)
  })

  it('has row-level security on every new table: as the plugin role, one person sees only their own rows', async () => {
    for (const table of ['report_account_roles', 'report_category_roles', 'report_merchant_aliases']) {
      const mine = await asRole(alice.id, `SELECT count(*)::int AS n FROM plugin_reports.${table}`)
      const theirs = await asRole(bob.id, `SELECT count(*)::int AS n FROM plugin_reports.${table}`)
      expect(mine[0], table).toMatchObject({ n: expect.any(Number) })
      expect((mine[0] as { n: number }).n, table).toBeGreaterThan(0)
      expect(theirs, table).toEqual([{ n: 0 }])
    }
    // And a write that names another person's user_id is refused, as is one that names their account.
    await expect(asRole(bob.id, "INSERT INTO plugin_reports.report_merchant_aliases (user_id, pattern, match_type, canonical) VALUES (?::uuid, 'x', 'exact', 'X')", alice.id)).rejects.toThrow(/row-level security/)
    await expect(asRole(bob.id, "INSERT INTO plugin_reports.report_account_roles (user_id, account_id, role) VALUES (core.current_user_id(), ?::uuid, 'savings')", ledger.savings)).rejects.toThrow(/fk_report_account_roles_account_owned/)
  })
})

describe('deleting what a role points at', () => {
  it('refuses a plain delete of an account with a role, in words, and allows it once the role is cleared', async () => {
    const u = await createUser(h)
    const acct = await account(u, 'Roled savings', 'savings')
    expect((await req('PUT', `/account-roles/${acct}`, u, { role: 'emergency_fund' })).statusCode).toBe(200)
    const refused = await h.app.inject({ method: 'DELETE', url: `/api/v1/accounts/${acct}`, headers: auth(u) })
    expect(refused.statusCode).toBe(409)
    expect(refused.json().message).toContain('1 report role')
    expect(refused.json().message).not.toContain('plugin_reports')
    expect((await req('PUT', `/account-roles/${acct}`, u, { role: 'default' })).statusCode).toBe(200)
    expect((await h.app.inject({ method: 'DELETE', url: `/api/v1/accounts/${acct}`, headers: auth(u) })).statusCode).toBe(204)
  })

  it('removes the role with the account when the account is deleted with its history', async () => {
    const u = await createUser(h)
    const acct = await account(u, 'Doomed savings', 'savings')
    expect((await req('PUT', `/account-roles/${acct}`, u, { role: 'sinking_fund' })).statusCode).toBe(200)
    const usage = (await h.app.inject({ method: 'GET', url: `/api/v1/accounts/${acct}/usage`, headers: auth(u) })).json() as { total: number }
    const gone = await h.app.inject({ method: 'POST', url: `/api/v1/accounts/${acct}/delete-with-history`, headers: auth(u), payload: { confirmCount: usage.total } })
    expect(gone.statusCode, gone.body).toBe(200)
    expect((await req('GET', '/roles', u)).json().accounts).toEqual([])
    expect(await asRole(u.id, 'SELECT count(*)::int AS n FROM plugin_reports.report_account_roles')).toEqual([{ n: 0 }])
  })

  it('treats a category with the debt-payment role as in use, and says so', async () => {
    const u = await createUser(h)
    const cat = await category(u, 'Roled loan')
    expect((await req('PUT', `/category-roles/${cat}`, u, { role: 'debt_payment' })).statusCode).toBe(200)
    const refused = await h.app.inject({ method: 'DELETE', url: `/api/v1/categories/${cat}`, headers: auth(u) })
        expect(refused.statusCode, refused.body).toBe(409)
    expect(refused.json().message).toContain('1 report role')
    expect((await req('PUT', `/category-roles/${cat}`, u, { role: 'spending' })).statusCode).toBe(200)
    expect((await h.app.inject({ method: 'DELETE', url: `/api/v1/categories/${cat}`, headers: auth(u) })).statusCode).toBe(204)
  })
})

describe('the grant boundary of the plugin\'s database role', () => {
  it('reads the five core tables it asked for and nothing it did not', async () => {
    for (const t of ['transactions', 'transaction_splits', 'categories', 'accounts', 'recurring_items', 'recurring_occurrences']) {
      await expect(asRole(alice.id, `SELECT 1 FROM core.${t} LIMIT 1`), t).resolves.toBeDefined()
    }
    for (const t of ['category_rules', 'category_rule_conditions', 'users', 'sessions', 'transaction_undo_snapshots']) {
      await expect(asRole(alice.id, `SELECT 1 FROM core.${t} LIMIT 1`), t).rejects.toThrow(/permission denied/)
    }
  })

  it('cannot write to any core table, even one it can read', async () => {
    const tx = ledger.rentTx
    for (const statement of [
      ["UPDATE core.transactions SET amount = 0 WHERE id = ?::uuid", tx],
      ["DELETE FROM core.transactions WHERE id = ?::uuid", tx],
      ["UPDATE core.accounts SET name = 'x' WHERE id = ?::uuid", ledger.checking],
      ["DELETE FROM core.categories WHERE id = ?::uuid", ledger.groceries],
      ["UPDATE core.transaction_splits SET amount = 0 WHERE transaction_id = ?::uuid", ledger.splitTx],
      ["UPDATE core.recurring_items SET name = 'x' WHERE user_id = core.current_user_id() AND ?::int = 1", 1],
    ] as [string, unknown][]) {
      await expect(asRole(alice.id, ...statement), statement[0]).rejects.toThrow(/permission denied/)
    }
    const rows = await asRole(alice.id, 'SELECT amount::text AS amount FROM core.transactions WHERE id = ?::uuid', tx)
    expect(rows).toEqual([{ amount: '-1500.0000' }])
  })

  it('cannot read another plugin\'s tables', async () => {
    for (const table of ['plugin_debt_payoff.debts', 'plugin_budgets.budget_lines', 'plugin_import_csv.import_batches']) {
      await expect(asRole(alice.id, `SELECT 1 FROM ${table} LIMIT 1`), table).rejects.toThrow(/permission denied/)
    }
  })

  it('cannot see through row-level security to another person\'s ledger', async () => {
    expect(await asRole(bob.id, 'SELECT count(*)::int AS n FROM core.transactions')).toEqual([{ n: 0 }])
    expect(await asRole(bob.id, 'SELECT count(*)::int AS n FROM core.accounts')).toEqual([{ n: 0 }])
  })
})

describe('a reports token, which is all a frame holds', () => {
  const mint = async (u: TestUser): Promise<string> => {
    const res = await h.app.inject({ method: 'POST', url: `/api/v1/plugins/${PLUGIN}/token`, headers: auth(u) })
    expect(res.statusCode, res.body).toBe(200)
    return (res.json() as { token: string }).token
  }
  const withToken = (token: string, method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: unknown) =>
    h.app.inject({ method, url, headers: { authorization: `Bearer ${token}` }, ...(payload === undefined ? {} : { payload: payload as Record<string, unknown> }) })

  it('reaches its own namespace and the core aggregate reads its five grants cover', async () => {
    const token = await mint(alice)
    expect((await withToken(token, 'GET', `${BASE}/summary?${Q3}`)).statusCode).toBe(200)
    expect((await withToken(token, 'GET', '/api/v1/core/accounts/summary')).statusCode).toBe(200)
    expect((await withToken(token, 'GET', '/api/v1/core/recurring-items/upcoming')).statusCode).toBe(200)
  })

  it('is refused every other route class: the ledger itself, rules, settings, export, other plugins, tokens', async () => {
    const token = await mint(alice)
    const refused: [string, string, unknown?][] = [
      ['GET', '/api/v1/transactions'],
      ['POST', '/api/v1/transactions', { accountId: ledger.checking, amount: '-1', merchant: 'x', transactionDate: '2026-07-01' }],
      ['DELETE', `/api/v1/transactions/${ledger.rentTx}`],
      ['GET', '/api/v1/category-rules'],
      ['GET', '/api/v1/settings/export'],
      ['POST', '/api/v1/settings/erase-my-data', {}],
      ['GET', '/api/v1/users'],
      ['POST', `/api/v1/plugins/${PLUGIN}/token`],
      ['GET', '/api/v1/p/wickermoney.debt-payoff/debts'],
      ['GET', '/api/v1/p/wickermoney.budgets/month?month=2026-07&tz=UTC'],
    ]
    for (const [method, url, body] of refused) {
      const res = await withToken(token, method as 'GET', url, body)
      expect(res.statusCode, `${method} ${url}`).toBe(403)
      expect(['plugin_route_denied', 'grant_denied'], `${method} ${url}`).toContain(res.json().code)
    }
    // The ledger is as it was.
    expect((await asRole(alice.id, 'SELECT count(*)::int AS n FROM core.transactions WHERE id = ?::uuid', ledger.rentTx))[0]).toEqual({ n: 1 })
  })

  it('cannot reach another person\'s data with its own token, and stops working when the plugin is switched off', async () => {
    const bobToken = await mint(bob)
    expect((await withToken(bobToken, 'GET', `${BASE}/summary?${Q3}`)).json().hasData).toBe(false)
    const off = await h.app.inject({ method: 'PATCH', url: `/api/v1/plugins/${PLUGIN}`, headers: auth(alice), payload: { enabled: false } })
    // The first person on a fresh database is the owner; a member's switch is refused, and that is also fine.
    if (off.statusCode === 200) {
      expect((await withToken(bobToken, 'GET', `${BASE}/summary?${Q3}`)).statusCode).toBe(403)
      await h.app.inject({ method: 'PATCH', url: `/api/v1/plugins/${PLUGIN}`, headers: auth(alice), payload: { enabled: true } })
    } else {
      expect([401, 403]).toContain(off.statusCode)
    }
  })
})
