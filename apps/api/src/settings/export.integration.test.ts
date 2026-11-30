import { sql } from 'kysely'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { KyselyUnitOfWork } from '../data/KyselyUnitOfWork.js'
import { asUser } from '../db/client.js'
import { pluginRoleName } from '../db/plugin-roles.js'
import { PluginSqlRejectedError } from '../plugins/PluginSqlRejectedError.js'
import { PluginService } from '../plugins/service/PluginService.js'
import { exportAs } from '../testing/exportTicket.js'
import { auth, createHarness, createUser, type Harness, type TestUser } from '../testing/harness.js'
import type { PluginExporter } from './service/PluginExporter.js'
import { SettingsService } from './service/SettingsService.js'

const BUDGETS = 'wickermoney.budgets'
const IMPORT = 'wickermoney.import-csv'
const DEBT_PAYOFF = 'wickermoney.debt-payoff'
const REPORTS = 'wickermoney.reports'

let h: Harness

beforeAll(async () => {
  h = await createHarness()
  const { seedBundledPlugins } = await import('../plugins/registry.js')
  await seedBundledPlugins(h.db)
})
afterAll(async () => { await h.close() })

interface Fixture {
  readonly user: TestUser
  readonly accountId: string
  readonly categoryId: string
  readonly otherCategoryId: string
  readonly transactionId: string
  readonly ruleId: string
}

async function send(
  u: TestUser, method: 'POST' | 'PUT', url: string, payload: Record<string, unknown>, plugin?: string,
): Promise<Record<string, unknown>> {
  const res = await h.app.inject({
    method, url, payload,
    headers: { ...auth(u), ...(plugin === undefined ? {} : { 'x-wickermoney-plugin': plugin }) },
  })
  if (res.statusCode >= 300) throw new Error(`${method} ${url} failed: ${res.statusCode} ${res.body}`)
  return res.json() as Record<string, unknown>
}

/** Gives a user one of everything an export should carry, tagged with `label` so rows can be told apart. */
async function fixture(label: string): Promise<Fixture> {
  const user = await createUser(h)
  const account = await send(user, 'POST', '/api/v1/accounts', { name: `${label} account`, accountType: 'checking' })
  const cat = await send(user, 'POST', '/api/v1/categories', { name: `${label} groceries`, slug: `groceries-${label}` })
  const other = await send(user, 'POST', '/api/v1/categories', { name: `${label} dining`, slug: `dining-${label}` })
  const tx = await send(user, 'POST', '/api/v1/transactions', {
    accountId: account['id'], amount: '-90.00', merchant: `${label} shop`,
    transactionDate: '2026-03-10', categoryId: cat['id'],
  })
  await send(user, 'PUT', `/api/v1/transactions/${tx['id']}/splits`, {
    splits: [
      { amount: '-60.00', categoryId: cat['id'] },
      { amount: '-30.00', categoryId: other['id'] },
    ],
  })
  const rule = await send(user, 'POST', '/api/v1/category-rules', {
    categoryId: cat['id'], priority: 0,
    conditions: [{ conditionType: 'merchant_contains', textValue: `${label}-rule` }],
  })
  await send(user, 'PUT', `/api/v1/p/${BUDGETS}/line`,
    { month: '2026-03', categoryId: cat['id'], planned: '400.0000', rollover: false }, BUDGETS)
  await send(user, 'POST', `/api/v1/p/${IMPORT}/commit`, {
    accountId: account['id'], fileName: `${label}.csv`,
    csv: `Date,Description,Amount,Id\n03/04/2026,${label} IMPORTED,-4.50,${label}-1`,
    sourceName: `${label} Bank`,
    columns: { date: 'Date', merchant: 'Description', amount: 'Amount', externalId: 'Id' },
    dateFormat: 'MM/DD/YYYY', amountStyle: 'signed', invertAmount: false,
  }, IMPORT)
  return {
    user, accountId: account['id'] as string, categoryId: cat['id'] as string,
    otherCategoryId: other['id'] as string, transactionId: tx['id'] as string, ruleId: (rule['rule'] as { id: string }).id,
  }
}

interface ExportDoc {
  exportedAt: string
  core: {
    profile: { id: string; email: string } & Record<string, unknown>
    accounts: Array<{ id: string; name: string }>
    categories: Array<{ id: string }>
    categoryRules: Array<{ id: string }>
    categoryRuleConditions: Array<{ rule_id: string; text_value: string }>
    transactions: Array<{ id: string; merchant: string }>
    transactionSplits: Array<{ transaction_id: string; category_id: string; amount: string }>
    recurringItems: unknown[]
  } & Record<string, unknown>
  plugins: Record<string, Record<string, Array<Record<string, unknown>>>>
}

async function exportFor(u: TestUser): Promise<{ body: string; doc: ExportDoc; headers: Record<string, unknown> }> {
  const res = await exportAs(h.app, u)
  expect(res.statusCode).toBe(200)
  return { body: res.body, doc: JSON.parse(res.body) as ExportDoc, headers: res.headers }
}

describe('GET /api/v1/settings/export', () => {
  let alice: Fixture
  let bob: Fixture

  beforeAll(async () => {
    alice = await fixture('alice')
    bob = await fixture('bob')
  })

  it('requires authentication', async () => {
    const res = await h.app.inject({ method: 'GET', url: '/api/v1/settings/export' })
    expect(res.statusCode).toBe(401)
  })

  it('is served as a JSON file download that parses', async () => {
    const { doc, headers } = await exportFor(alice.user)
    expect(String(headers['content-type'])).toContain('application/json')
    expect(String(headers['content-disposition'])).toMatch(/^attachment; filename="wickermoney-export-\d{4}-\d{2}-\d{2}\.json"$/)
    expect(Object.keys(doc)).toEqual(['exportedAt', 'core', 'plugins'])
    expect(Object.keys(doc.core)).toEqual([
      'profile', 'accounts', 'categories', 'categoryRules', 'categoryRuleConditions',
      'transactions', 'transactionSplits', 'recurringItems', 'recurringItemLegs',
      'recurringOccurrences', 'recurringOccurrenceLegs', 'recurringMatchDismissals',
    ])
    expect(new Date(doc.exportedAt).toString()).not.toBe('Invalid Date')
  })

  it('contains only the caller\'s rows, for each of two users', async () => {
    const a = (await exportFor(alice.user)).doc
    const b = (await exportFor(bob.user)).doc

    expect(a.core.profile.id).toBe(alice.user.id)
    expect(a.core.profile.email).toBe(alice.user.email)
    expect(a.core.accounts.map((r) => r.name)).toEqual(['alice account'])
    expect(b.core.accounts.map((r) => r.name)).toEqual(['bob account'])

    expect(a.core.transactions.every((t) => t.merchant.startsWith('alice'))).toBe(true)
    expect(b.core.transactions.every((t) => t.merchant.startsWith('bob'))).toBe(true)

    const aBody = JSON.stringify(a)
    const bBody = JSON.stringify(b)
    for (const id of [bob.user.id, bob.accountId, bob.categoryId, bob.transactionId, bob.ruleId, bob.user.email]) {
      expect(aBody).not.toContain(id)
    }
    for (const id of [alice.user.id, alice.accountId, alice.categoryId, alice.transactionId, alice.ruleId, alice.user.email]) {
      expect(bBody).not.toContain(id)
    }
  })

  it('includes splits, rules with their conditions, categories and transactions', async () => {
    const { doc } = await exportFor(alice.user)

    expect(doc.core.categories.map((c) => c.id).sort()).toEqual([alice.categoryId, alice.otherCategoryId].sort())
    expect(doc.core.transactions.map((t) => t.id)).toContain(alice.transactionId)

    const splits = doc.core.transactionSplits.filter((s) => s.transaction_id === alice.transactionId)
    expect(splits.map((s) => [s.category_id, s.amount]).sort()).toEqual([
      [alice.categoryId, '-60.0000'],
      [alice.otherCategoryId, '-30.0000'],
    ].sort())

    expect(doc.core.categoryRules.map((r) => r.id)).toEqual([alice.ruleId])
    expect(doc.core.categoryRuleConditions).toEqual([
      expect.objectContaining({ rule_id: alice.ruleId, text_value: 'alice-rule' }),
    ])
  })

  it('includes each bundled plugin\'s own data, and only the caller\'s', async () => {
    const { doc } = await exportFor(alice.user)
    expect(Object.keys(doc.plugins).sort()).toEqual([BUDGETS, DEBT_PAYOFF, IMPORT, REPORTS].sort())

    expect(doc.plugins[BUDGETS]?.['budgetLines']).toEqual([
      expect.objectContaining({ category_id: alice.categoryId, period_start: '2026-03-01' }),
    ])
    expect(doc.plugins[BUDGETS]?.['accountLines']).toEqual([])
    expect(doc.plugins[IMPORT]?.['importBatches']).toEqual([
      expect.objectContaining({ file_name: 'alice.csv', account_id: alice.accountId }),
    ])
    expect(JSON.stringify(doc.plugins)).not.toContain('bob')
  })

  it('exports the debt payoff plugin\'s debts and settings, and only the caller\'s', async () => {
    const mine = await createUser(h)
    await send(mine, 'POST', '/api/v1/p/wickermoney.debt-payoff/debts',
      { name: 'Exported card', balance: '500', apr: '19.99', minimumPayment: '25', included: false, extraPayment: '15',
        repaymentStartsOn: '2027-04-10', promoApr: '0', promoEndsOn: '2027-10-10', promoDeferredInterest: true, compounding: 'daily' }, DEBT_PAYOFF)
    await send(mine, 'PUT', '/api/v1/p/wickermoney.debt-payoff/settings',
      { strategy: 'snowball', extraPayment: '40' }, DEBT_PAYOFF)

    const { doc } = await exportFor(mine)
    const exported = doc.plugins[DEBT_PAYOFF] as unknown as { debts: Array<Record<string, unknown>>; settings: Record<string, unknown> | null }
    expect(exported.debts).toEqual([
      expect.objectContaining({
        name: 'Exported card', included: false, extra_payment: '15.0000',
        repayment_starts_on: '2027-04-10', promo_apr: '0.0000', promo_ends_on: '2027-10-10',
        promo_deferred_interest: true, promo_interest_base: 'original', compounding: 'daily', sort_order: 0,
      }),
    ])
    expect(exported.settings).toEqual(expect.objectContaining({ strategy: 'snowball' }))

    const { doc: theirs } = await exportFor(alice.user)
    expect(JSON.stringify(theirs.plugins[DEBT_PAYOFF])).not.toContain('Exported card')
  })

  it('exports the payment source columns under pinned keys, and only the caller\'s', async () => {
    // There is no plugin-data import, so these keys are what a future one will read: they must not drift.
    const mine = await createUser(h)
    const url = '/api/v1/p/wickermoney.debt-payoff'
    const category = await send(mine, 'POST', '/api/v1/categories', { name: 'Card payments', slug: 'card-payments' }) as { id: string }
    await send(mine, 'POST', `${url}/debts`,
      { name: 'Sourced card', balance: '700', apr: '10', minimumPayment: '25',
        paymentSource: 'category', paymentCategoryId: category.id, paymentMerchantContains: 'Visa' }, DEBT_PAYOFF)
    await send(mine, 'POST', `${url}/debts`, { name: 'Plain card', balance: '50', apr: '1', minimumPayment: '5' }, DEBT_PAYOFF)

    const { doc } = await exportFor(mine)
    const exported = doc.plugins[DEBT_PAYOFF] as unknown as { debts: Array<Record<string, unknown>> }
    const sourced = exported.debts.find((d) => d['name'] === 'Sourced card')
    const plain = exported.debts.find((d) => d['name'] === 'Plain card')
    expect(sourced).toEqual(expect.objectContaining({
      balance_as_of: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), payment_source: 'category',
      payment_category_id: category.id, payment_merchant_contains: 'Visa', payment_recurring_item_id: null,
    }))
    expect(plain).toEqual(expect.objectContaining({
      payment_source: 'none', payment_category_id: null, payment_merchant_contains: null, payment_recurring_item_id: null,
    }))
    expect(Object.keys(sourced ?? {}).sort()).toEqual([
      'account_id', 'apr', 'archived', 'balance', 'balance_as_of', 'compounding', 'created_at', 'extra_payment', 'id',
      'included', 'minimum_payment', 'name', 'payment_category_id', 'payment_merchant_contains',
      'payment_recurring_item_id', 'payment_source', 'promo_apr', 'promo_deferred_interest', 'promo_ends_on',
      'promo_interest_base', 'repayment_starts_on', 'sort_order', 'updated_at',
    ].sort())

    const { doc: theirs } = await exportFor(alice.user)
    expect(JSON.stringify(theirs.plugins[DEBT_PAYOFF])).not.toContain('Sourced card')
  })

  it('exports the order of the debts and a Custom order choice', async () => {
    const mine = await createUser(h)
    const url = '/api/v1/p/wickermoney.debt-payoff'
    const make = async (name: string) => await send(mine, 'POST', `${url}/debts`, { name, balance: '10', apr: '1', minimumPayment: '1' }, DEBT_PAYOFF) as { id: string }
    const [a, b, c] = [await make('First'), await make('Second'), await make('Third')] as [{ id: string }, { id: string }, { id: string }]
    await send(mine, 'PUT', `${url}/debts/order`, { ids: [c.id, a.id, b.id] }, DEBT_PAYOFF)
    await send(mine, 'PUT', `${url}/settings`, { strategy: 'custom' }, DEBT_PAYOFF)

    const { doc } = await exportFor(mine)
    const exported = doc.plugins[DEBT_PAYOFF] as unknown as { debts: Array<Record<string, unknown>>; settings: Record<string, unknown> | null }
    expect(exported.debts.map((d) => [d['name'], d['sort_order']])).toEqual([['Third', 0], ['First', 1], ['Second', 2]])
    expect(exported.settings).toEqual(expect.objectContaining({ strategy: 'custom' }))
  })

  it('exports lump sums with their allocations, only the caller\'s, and an empty list for someone who has none', async () => {
    const mine = await createUser(h)
    const url = '/api/v1/p/wickermoney.debt-payoff'
    const card = await send(mine, 'POST', `${url}/debts`, { name: 'Lump card', balance: '500', apr: '10', minimumPayment: '25' }, DEBT_PAYOFF) as { id: string }
    await send(mine, 'POST', `${url}/lump-sums`,
      { onDate: '2027-03-01', amount: '800', note: 'Exported refund', allocations: [{ debtId: card.id, amount: '300' }] }, DEBT_PAYOFF)

    const { doc } = await exportFor(mine)
    const exported = doc.plugins[DEBT_PAYOFF] as unknown as { debts: unknown[]; settings: unknown; lumpSums: Array<Record<string, unknown>> }
    expect(exported.lumpSums).toEqual([
      expect.objectContaining({
        on_date: '2027-03-01', amount: '800.0000', note: 'Exported refund',
        allocations: [{ debt_id: card.id, amount: '300.0000' }],
      }),
    ])
    expect(exported.lumpSums[0]?.['created_at']).toBeDefined()

    // Everyone else gets an empty list, which is also what an export made before lump sums existed is: the other
    // keys are all still there and unchanged, and the new one is additive.
    const { doc: theirs } = await exportFor(alice.user)
    const theirExport = theirs.plugins[DEBT_PAYOFF] as unknown as Record<string, unknown>
    expect(Object.keys(theirExport).sort()).toEqual(['debts', 'lumpSums', 'settings'])
    expect(theirExport['lumpSums']).toEqual([])
    expect(JSON.stringify(theirExport)).not.toContain('Exported refund')
  })

  it('exports the reports plugin\'s roles and aliases under pinned keys, and only the caller\'s', async () => {
    const mine = await createUser(h)
    const url = '/api/v1/p/wickermoney.reports'
    const account = await send(mine, 'POST', '/api/v1/accounts', { name: 'Exported savings', accountType: 'savings', initialBalance: '0.00' }) as { id: string }
    const category = await send(mine, 'POST', '/api/v1/categories', { name: 'Exported loan', slug: 'exported-loan' }) as { id: string }
    await send(mine, 'PUT', `${url}/account-roles/${account.id}`, { role: 'sinking_fund' }, REPORTS)
    await send(mine, 'PUT', `${url}/category-roles/${category.id}`, { role: 'debt_payment' }, REPORTS)
    await send(mine, 'POST', `${url}/aliases`, { pattern: 'Exported Pattern', matchType: 'exact', canonical: 'Exported Canonical' }, REPORTS)

    const { doc } = await exportFor(mine)
    const exported = doc.plugins[REPORTS] as unknown as Record<string, Array<Record<string, unknown>>>
    // There is no plugin-data import, so these keys are what a future one will read: they must not drift.
    expect(Object.keys(exported).sort()).toEqual(['accountRoles', 'categoryRoles', 'merchantAliases'])
    expect(exported['accountRoles']).toEqual([expect.objectContaining({ account_id: account.id, role: 'sinking_fund' })])
    expect(exported['categoryRoles']).toEqual([expect.objectContaining({ category_id: category.id, role: 'debt_payment' })])
    expect(exported['merchantAliases']).toEqual([
      expect.objectContaining({ pattern: 'exported pattern', match_type: 'exact', canonical: 'Exported Canonical' }),
    ])

    const { doc: theirs } = await exportFor(alice.user)
    expect(JSON.stringify(theirs.plugins[REPORTS])).not.toContain('Exported')
  })

  it('never includes password hashes or sessions', async () => {
    const hash = await asUser(h.db, alice.user.id, async (trx) => {
      const row = await trx.selectFrom('core.users').select('password_hash').where('id', '=', alice.user.id).executeTakeFirstOrThrow()
      return row.password_hash
    })
    expect(hash.length).toBeGreaterThan(20)

    const { body, doc } = await exportFor(alice.user)
    expect(body).not.toContain(hash)
    expect(body).not.toContain(alice.user.refreshToken)
    expect(body).not.toContain('password')
    expect(body).not.toContain('token_hash')
    expect(Object.keys(doc.core.profile).sort()).toEqual(
      ['created_at', 'email', 'id', 'onboarded_at', 'onboarding_situations', 'timezone'].sort(),
    )
    expect(Object.keys(doc.core)).not.toContain('sessions')
  })

  it('leaves out a live Undo snapshot: no key for it, and none of its payload text', async () => {
    // A deleted transaction's Undo is a short-lived copy of rows that are, to the person, deleted.
    // An export (and so an import) must not bring them back.
    const u = await createUser(h)
    const account = await send(u, 'POST', '/api/v1/accounts', { name: 'Undo export account', accountType: 'checking' })
    const doomed = await send(u, 'POST', '/api/v1/transactions', {
      accountId: account['id'], amount: '-31.4159', merchant: 'UNDO-EXPORT-PAYLOAD-MARKER',
      transactionDate: '2026-03-11', notes: 'undo-export-note-marker',
    })
    const deleted = await h.app.inject({ method: 'DELETE', url: `/api/v1/transactions/${doomed['id']}?undo=1`, headers: auth(u) })
    expect(deleted.statusCode).toBe(200)
    const undoId = (deleted.json() as { undo: { id: string } }).undo.id
    const live = await asUser(h.db, u.id, async (trx) =>
      Number((await sql<{ n: string }>`SELECT count(*)::text AS n FROM core.transaction_undo_snapshots WHERE restored_at IS NULL`.execute(trx)).rows[0]?.n))
    expect(live).toBe(1)

    const { body, doc } = await exportFor(u)
    expect(Object.keys(doc.core).filter((k) => /undo|snapshot/i.test(k))).toEqual([])
    expect(Object.keys(doc.plugins).filter((k) => /undo|snapshot/i.test(k))).toEqual([])
    for (const text of ['UNDO-EXPORT-PAYLOAD-MARKER', 'undo-export-note-marker', '31.4159', undoId, String(doomed['id']), 'payload']) {
      expect(body, text).not.toContain(text)
    }
    expect(doc.core.transactions).toEqual([])
  })

  it('has empty collections, not missing ones, for a user with no data', async () => {
    const empty = await createUser(h)
    const { doc } = await exportFor(empty)
    expect(doc.core.accounts).toEqual([])
    expect(doc.core.transactionSplits).toEqual([])
    expect(doc.plugins[BUDGETS]).toEqual({ budgetLines: [], accountLines: [] })
  })
})

describe('export paging', () => {
  it('writes every row of a table larger than one page, once and in order', async () => {
    const u = await createUser(h)
    const account = await send(u, 'POST', '/api/v1/accounts', { name: 'Big', accountType: 'checking' })
    await asUser(h.db, u.id, (trx) => sql`
      INSERT INTO core.transactions (user_id, account_id, amount, merchant, transaction_date)
      SELECT ${u.id}::uuid, ${account['id'] as string}::uuid, -1.00, 'bulk ' || n, DATE '2026-01-01' + (n % 28)
      FROM generate_series(1, 1203) AS n
    `.execute(trx))

    const chunks: string[] = []
    const service = settingsService()
    await service.exportUserData(u.id, { write: async (c) => { chunks.push(c) } })

    const doc = JSON.parse(chunks.join('')) as ExportDoc
    const ids = doc.core.transactions.map((t) => t.id)
    expect(ids).toHaveLength(1203)
    expect(new Set(ids).size).toBe(1203)
    expect([...ids].sort()).toEqual(ids)
    // Streamed in pieces rather than assembled first: at least one chunk per page.
    expect(chunks.length).toBeGreaterThan(3)
    expect(Math.max(...chunks.map((c) => c.length))).toBeLessThan(500 * 1000)
  })
})

function settingsService(exporters?: Readonly<Record<string, PluginExporter>>): SettingsService {
  const uow = new KyselyUnitOfWork(h.db)
  return new SettingsService(uow, {
    config: h.config,
    plugins: new PluginService(uow, { cacheTtlMs: 0 }),
    ...(exporters === undefined ? {} : { exporters }),
  })
}

describe('export snapshot', () => {
  it('shows core tables and plugin data as of one instant, even while the user keeps writing', async () => {
    const f = await fixture('snap')
    let raced = false
    const chunks: string[] = []

    await settingsService().exportUserData(f.user.id, {
      write: async (chunk) => {
        chunks.push(chunk)
        if (raced) return
        raced = true
        // The export has started. Commit changes to a core table and to plugin
        // data from other connections; a snapshot must not show either.
        await send(f.user, 'POST', '/api/v1/accounts', { name: 'added mid-export', accountType: 'savings' })
        await send(f.user, 'PUT', `/api/v1/p/${BUDGETS}/line`,
          { month: '2026-04', categoryId: f.categoryId, planned: '10.0000', rollover: false }, BUDGETS)
      },
    })

    const doc = JSON.parse(chunks.join('')) as ExportDoc
    expect(doc.core.accounts.map((a) => a.name)).toEqual(['snap account'])
    expect(doc.plugins[BUDGETS]?.['budgetLines']).toHaveLength(1)

    // The writes did commit: a later export sees them.
    const later = (await exportFor(f.user)).doc
    expect(later.core.accounts).toHaveLength(2)
    expect(later.plugins[BUDGETS]?.['budgetLines']).toHaveLength(2)
  })
})

describe('plugin exporters run under the host-managed role', () => {
  const whoAmI: PluginExporter = async (q) => q`SELECT current_user::text AS role`

  it('assumes each plugin\'s own role, releases it between plugins, and exports as the caller', async () => {
    const u = await createUser(h)
    const chunks: string[] = []
    await settingsService({ [BUDGETS]: whoAmI, [IMPORT]: whoAmI })
      .exportUserData(u.id, { write: async (c) => { chunks.push(c) } })

    const doc = JSON.parse(chunks.join('')) as { plugins: Record<string, Array<{ role: string }>> }
    expect(doc.plugins[BUDGETS]?.[0]?.role).toBe(pluginRoleName(BUDGETS))
    expect(doc.plugins[IMPORT]?.[0]?.role).toBe(pluginRoleName(IMPORT))
  })

  it('runs the export, plugin exporters included, under the long statement limit', async () => {
    const u = await createUser(h)
    const limit: PluginExporter = async (q) => q`SELECT current_setting('statement_timeout') AS statement_timeout`
    const service = new SettingsService(new KyselyUnitOfWork(h.db), {
      config: { ...h.config, DB_STATEMENT_TIMEOUT: 2_000, DB_LONG_STATEMENT_TIMEOUT: 7_000 },
      plugins: new PluginService(new KyselyUnitOfWork(h.db), { cacheTtlMs: 0 }),
      exporters: { [BUDGETS]: limit },
    })
    const chunks: string[] = []
    await service.exportUserData(u.id, { write: async (c) => { chunks.push(c) } })

    const doc = JSON.parse(chunks.join('')) as { plugins: Record<string, Array<{ statement_timeout: string }>> }
    expect(doc.plugins[BUDGETS]?.[0]?.statement_timeout).toBe('7s')
    // The limit ended with the export's transaction.
    const { rows } = await sql<{ t: string }>`SELECT current_setting('statement_timeout') AS t`.execute(h.db)
    expect(rows[0]?.t).not.toBe('7s')
  })

  it('cannot read a core table its manifest did not grant', async () => {
    const u = await createUser(h)
    const snoop: PluginExporter = async (q) => q`SELECT count(*) FROM core.recurring_items`
    await expect(
      settingsService({ [BUDGETS]: snoop }).exportUserData(u.id, { write: async () => undefined }),
    ).rejects.toThrow(/permission denied/)
  })

  it('cannot use the runner to drop its role', async () => {
    const u = await createUser(h)
    const escape: PluginExporter = async (q) => q`RESET ROLE`
    await expect(
      settingsService({ [BUDGETS]: escape }).exportUserData(u.id, { write: async () => undefined }),
    ).rejects.toBeInstanceOf(PluginSqlRejectedError)
  })

  it('stops reading when the consumer goes away, and frees the connection', async () => {
    const u = await createUser(h)
    await send(u, 'POST', '/api/v1/accounts', { name: 'A', accountType: 'checking' })
    await expect(
      settingsService().exportUserData(u.id, {
        write: () => Promise.reject(new Error('client disconnected')),
      }),
    ).rejects.toThrow('client disconnected')

    // The pool still works, so the transaction was rolled back and released.
    const { rows } = await sql<{ ok: number }>`SELECT 1 AS ok`.execute(h.db)
    expect(rows[0]?.ok).toBe(1)
  })
})

describe('GET /api/v1/settings/config', () => {
  it('requires authentication', async () => {
    const res = await h.app.inject({ method: 'GET', url: '/api/v1/settings/config' })
    expect(res.statusCode).toBe(401)
  })

  it('reports allow-listed facts and no secrets', async () => {
    const u = await createUser(h)
    const res = await h.app.inject({ method: 'GET', url: '/api/v1/settings/config', headers: auth(u) })
    expect(res.statusCode).toBe(200)
    const body = res.json() as Record<string, unknown>
    expect(Object.keys(body).sort()).toEqual(
      ['appRole', 'databaseName', 'latestMigration', 'logLevel', 'nodeEnv', 'port'].sort(),
    )
    expect(body['databaseName']).toBe(new URL(h.config.DATABASE_URL).pathname.slice(1))
    expect(typeof body['latestMigration']).toBe('string')
    expect(res.body).not.toContain(h.config.AUTH_SECRET)
    expect(res.body).not.toContain('testpw')
  })
})
