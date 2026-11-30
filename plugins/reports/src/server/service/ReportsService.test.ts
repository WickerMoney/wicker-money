import { describe, expect, it } from 'vitest'
import type { MerchantAlias, MerchantRow, PartRow, Purchase, SavedRow } from '../../shared/index.js'
import type { AccountInfo, CategoryInfo, ReportsRepository, ReportsUnitOfWork } from '../repository/ReportsRepository.js'
import { ReportsError } from './ReportsError.js'
import { ReportsService } from './ReportsService.js'

const NOW = () => new Date('2026-11-29T15:00:00Z')

/** A repository that returns what it is given and records which queries ran. */
class FakeRepo implements ReportsRepository {
  calls: string[] = []
  parts: (from: string, to: string) => PartRow[] = () => []
  saved: (from: string, to: string) => SavedRow[] = () => []
  merchants: MerchantRow[] = []
  fund = { accounts: 0, balance: '0.0000' }
  first: string | null = '2020-01-01'
  accounts: AccountInfo[] = []
  categories: CategoryInfo[] = []
  aliases: MerchantAlias[] = []
  stored: Record<string, string | null> = {}
  createAliasError: unknown

  async partRows(from: string, to: string) { this.calls.push(`parts ${from}..${to}`); return this.parts(from, to) }
  async savedRows(from: string, to: string) { this.calls.push(`saved ${from}..${to}`); return this.saved(from, to) }
  async merchantRows() { return this.merchants }
  async purchases(from: string, to: string, limit: number, excludeRecurring: boolean): Promise<Purchase[]> {
    this.calls.push(`purchases ${from}..${to} ${limit} ${excludeRecurring}`); return []
  }
  async emergencyFund(asOf: string) { this.calls.push(`fund ${asOf}`); return this.fund }
  async firstTransactionDate() { this.calls.push('first'); return this.first }
  async listAccounts() { return this.accounts }
  async findAccount(id: string) { return this.accounts.find((a) => a.id === id) }
  async setAccountRole(id: string, role: string | null) { this.stored[id] = role }
  async listCategories() { return this.categories }
  async findCategory(id: string) { return this.categories.find((c) => c.id === id) }
  async setCategoryRole(id: string, role: string) { this.stored[id] = role }
  async listAliases() { return this.aliases }
  async countAliases() { return this.aliases.length }
  async createAlias(pattern: string, matchType: 'exact' | 'contains', canonical: string): Promise<MerchantAlias> {
    if (this.createAliasError !== undefined) throw this.createAliasError
    const a = { id: `id-${this.aliases.length}`, pattern, matchType, canonical }
    this.aliases.push(a)
    return a
  }
  async deleteAlias(id: string) { const n = this.aliases.length; this.aliases = this.aliases.filter((a) => a.id !== id); return this.aliases.length < n }
  async exportAll() { return { accountRoles: [], categoryRoles: [], merchantAliases: [] } }
}

const service = (repo: FakeRepo) => {
  const uow: ReportsUnitOfWork = { run: (_user, work) => work(repo) }
  return new ReportsService(uow, NOW)
}
const query = { preset: 'last-month' as const, timezone: 'UTC' }
const part = (month: string, bucket: PartRow['bucket'], total: string): PartRow => ({ month, categoryId: 'c', categoryName: 'C', bucket, total })
const saved = (over: Partial<SavedRow>): SavedRow => ({
  accountId: 'a', name: 'S', accountType: 'savings', archived: false, storedRole: null, startBalance: '0.0000', endBalance: '0.0000',
  depositsIn: '0.0000', withdrawalsOut: '0.0000', otherIn: '0.0000', movedIn: '0.0000', movedOut: '0.0000', activity: 0, ...over,
})

describe('summary', () => {
  it('asks for the period and the one before it, in the time zone the page sent', async () => {
    const repo = new FakeRepo()
    const s = await service(repo).summary('u', { preset: 'last-month', timezone: 'Pacific/Kiritimati' })
    // 2026-11-29 15:00Z is already 30 November in Kiritimati (UTC+14), still the 29th in UTC.
    expect(s.today).toBe('2026-11-30')
    expect(repo.calls.slice(0, 2)).toEqual(['parts 2026-10-01..2026-11-01', 'parts 2026-09-01..2026-10-01'])
    expect((await service(new FakeRepo()).summary('u', { preset: 'this-month', timezone: 'UTC' })).current.period.label).toBe('November 2026')
    expect((await service(new FakeRepo()).summary('u', { preset: 'this-month', timezone: 'Pacific/Kiritimati' })).current.period.label).toBe('November 2026')
  })

  it('reconciles a shortfall with what left savings, and offers left over without the sinking-fund spending', async () => {
    const repo = new FakeRepo()
    repo.parts = (from) => from === '2026-10-01'
      ? [part('2026-10', 'income', '1000'), part('2026-10', 'spending', '1800')]
      : [part('2026-09', 'income', '1000'), part('2026-09', 'spending', '500')]
    repo.saved = (from) => from === '2026-10-01' ? [
      saved({ accountId: 'a1', depositsIn: '0', withdrawalsOut: '500', endBalance: '500' }),
      saved({ accountId: 'a2', name: 'Vacation', accountType: 'checking', storedRole: 'sinking_fund', depositsIn: '0', withdrawalsOut: '300', activity: 1 }),
    ] : []
    const s = await service(repo).summary('u', query)
    expect(s.current.totals.leftOver).toBe('-800.0000')
    expect(s.shortfall).toEqual({ amount: '800.0000', coveredFromSavings: '500.0000', otherSources: '300.0000' })
    expect(s.sinking).toEqual({ withdrawals: '300.0000', adjustment: '300.0000', leftOverExcluding: '-500.0000' })
    expect(s.comparison.spending).toMatchObject({ current: '1800.0000', prior: '500.0000', change: '1300.0000', percent: '260.0' })
    expect(s.comparison.saved.current).toBe('-500.0000')
    expect(s.hasData).toBe(true)
  })

  it('never takes more off spending than there was', async () => {
    const repo = new FakeRepo()
    repo.parts = (from) => from === '2026-10-01' ? [part('2026-10', 'spending', '100')] : []
    repo.saved = () => [saved({ accountId: 'a2', accountType: 'checking', storedRole: 'sinking_fund', withdrawalsOut: '300', activity: 1 })]
    const s = await service(repo).summary('u', query)
    expect(s.sinking).toMatchObject({ withdrawals: '300.0000', adjustment: '100.0000', leftOverExcluding: '0.0000' })
  })

  it('has no data, and skips the runway queries, for a person with nothing and no emergency fund', async () => {
    const repo = new FakeRepo()
    const s = await service(repo).summary('u', query)
    expect(s.hasData).toBe(false)
    expect(s.runway).toMatchObject({ months: null, reason: 'no_emergency_fund' })
    expect(repo.calls.filter((c) => c === 'first')).toHaveLength(0)
    expect(repo.calls.filter((c) => c.startsWith('parts'))).toHaveLength(2)
  })

  it('works the runway out as of the period end, or of tomorrow when the period runs on', async () => {
    const repo = new FakeRepo()
    repo.fund = { accounts: 1, balance: '9000.0000' }
    repo.parts = (from, to) => (to === '2026-12-01' ? [part('2026-02', 'spending', '20000'), part('2026-03', 'debt', '16000'), part('2026-04', 'income', '99999')] : [])
    const running = await service(repo).summary('u', { preset: 'this-month', timezone: 'UTC' })
    // This month ends 2026-12-01, which is not later than tomorrow (2026-11-30)... it is, so the window ends tomorrow.
    expect(running.runway.to).toBe('2026-11-30')
    expect(repo.calls).toContain('fund 2026-11-30')

    const repo2 = new FakeRepo()
    repo2.fund = { accounts: 1, balance: '9000.0000' }
    repo2.parts = (from, to) => (to === '2026-11-01' ? [part('2026-02', 'spending', '20000'), part('2026-03', 'debt', '16000'), part('2026-04', 'income', '99999')] : [])
    const past = await service(repo2).summary('u', query)
    expect(repo2.calls).toContain('fund 2026-11-01')
    expect(past.runway).toMatchObject({ to: '2026-11-01', from: '2025-11-01', basis: 'full', days: 365 })
    // Spending and debt payments (36 000, income left out) over a year: 9 000 / 3 002.0548 = 3.0 months.
    expect(past.runway.months).toBe('3.0')
  })
})

describe('roles', () => {
  const repo = () => {
    const r = new FakeRepo()
    r.accounts = [
      { id: 's', name: 'Savings', accountType: 'savings', storedRole: null },
      { id: 'e', name: 'Cushion', accountType: 'savings', storedRole: 'emergency_fund' },
      { id: 'c', name: 'Checking', accountType: 'checking', storedRole: null },
      { id: 'v', name: 'Visa', accountType: 'credit_card', storedRole: null },
    ]
    r.categories = [{ id: 'k', name: 'Rent', parentId: null, kind: 'expense', role: 'spending' }, { id: 'i', name: 'Pay', parentId: null, kind: 'income', role: 'spending' }]
    return r
  }

  it('says what each account\'s role is: stored, default or none, and whether it can have one', async () => {
    const roles = await service(repo()).roles('u')
    expect(roles.accounts.map((a) => [a.id, a.role, a.isDefault, a.canHaveRole])).toEqual([
      ['s', 'savings', true, true], ['e', 'emergency_fund', false, true], ['c', null, true, true], ['v', null, false, false],
    ])
  })

  it('stores a role, removes it on default, and refuses a card, a missing account and debt payment on income', async () => {
    const r = repo()
    const svc = service(r)
    expect(await svc.setAccountRole('u', 'c', 'sinking_fund')).toMatchObject({ role: 'sinking_fund', isDefault: false })
    expect(r.stored['c']).toBe('sinking_fund')
    expect(await svc.setAccountRole('u', 's', 'default')).toMatchObject({ role: 'savings', isDefault: true })
    expect(r.stored['s']).toBeNull()
    await expect(svc.setAccountRole('u', 'v', 'savings')).rejects.toMatchObject({ code: 'role_not_allowed', statusCode: 400 })
    await expect(svc.setAccountRole('u', 'zzz', 'savings')).rejects.toMatchObject({ code: 'not_found', statusCode: 404 })
    expect(await svc.setCategoryRole('u', 'k', 'debt_payment')).toMatchObject({ id: 'k', role: 'debt_payment' })
    await expect(svc.setCategoryRole('u', 'i', 'debt_payment')).rejects.toMatchObject({ code: 'role_not_allowed' })
    expect(await svc.setCategoryRole('u', 'i', 'spending')).toMatchObject({ role: 'spending' })
    await expect(svc.setCategoryRole('u', 'zzz', 'spending')).rejects.toBeInstanceOf(ReportsError)
  })
})

describe('aliases', () => {
  it('stores the pattern in its comparison form', async () => {
    const r = new FakeRepo()
    const alias = await service(r).createAlias('u', 'SQ *Blue Bottle #12', 'exact', 'Blue Bottle')
    expect(alias).toMatchObject({ pattern: 'blue bottle', matchType: 'exact', canonical: 'Blue Bottle' })
  })

  it('answers a duplicate with 409 alias_exists and a full list with 409 too_many_aliases', async () => {
    const r = new FakeRepo()
    r.createAliasError = { code: '23505', constraint: 'ux_report_merchant_aliases_user_pattern' }
    await expect(service(r).createAlias('u', 'x', 'exact', 'X')).rejects.toMatchObject({ code: 'alias_exists', statusCode: 409 })
    const full = new FakeRepo()
    full.aliases = Array.from({ length: 200 }, (_, i) => ({ id: String(i), pattern: `p${i}`, matchType: 'exact' as const, canonical: 'X' }))
    await expect(service(full).createAlias('u', 'new', 'exact', 'X')).rejects.toMatchObject({ code: 'too_many_aliases', statusCode: 409 })
  })

  it('does not hide a database error that is not the duplicate', async () => {
    const r = new FakeRepo()
    r.createAliasError = new Error('connection lost')
    await expect(service(r).createAlias('u', 'x', 'exact', 'X')).rejects.toThrow('connection lost')
  })

  it('deletes by id and answers 404 for one that is not there', async () => {
    const r = new FakeRepo()
    await service(r).createAlias('u', 'abc', 'exact', 'X')
    expect(await service(r).deleteAlias('u', 'id-0')).toEqual({ removed: 1 })
    await expect(service(r).deleteAlias('u', 'id-0')).rejects.toMatchObject({ code: 'not_found', statusCode: 404 })
  })
})

describe('merchants and purchases', () => {
  it('folds with the person\'s aliases, totals every group and counts the distinct spellings', async () => {
    const r = new FakeRepo()
    r.merchants = [{ merchant: 'AMZN Mktp US*1', total: '10', count: 1 }, { merchant: 'AMZN Mktp US*2', total: '5', count: 1 }, { merchant: 'Target', total: '7', count: 2 }]
    r.aliases = [{ id: '1', pattern: 'target', matchType: 'exact', canonical: 'Target Stores' }]
    const m = await service(r).merchants('u', query)
    expect(m.groups.map((g) => [g.name, g.total])).toEqual([['AMZN Mktp US', '15.0000'], ['Target Stores', '7.0000']])
    expect([m.total, m.distinctMerchants]).toEqual(['22.0000', 3])
  })

  it('refuses a limit outside 1 to 50 and passes the rest through', async () => {
    const r = new FakeRepo()
    await expect(service(r).purchases('u', query, 0)).rejects.toMatchObject({ code: 'bad_limit' })
    await expect(service(r).purchases('u', query, 51)).rejects.toMatchObject({ code: 'bad_limit' })
    await service(r).purchases('u', query, undefined, true)
    expect(r.calls).toContain('purchases 2026-10-01..2026-11-01 10 true')
  })

  it('names the field when the period is not valid', async () => {
    await expect(service(new FakeRepo()).merchants('u', { preset: 'custom', timezone: 'UTC' })).rejects.toMatchObject({ code: 'bad_period', statusCode: 400 })
  })
})
