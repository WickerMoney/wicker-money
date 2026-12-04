import { expect, test, type ApiClient, type Watch } from '../fixtures/index.js'

/**
 * Transaction Undo (#144): delete a transaction on the Transactions page, press Undo in the toast, and the row
 * comes back as it was, splits included. Deleting one leg of a transfer removes both legs, and Undo puts both back.
 *
 * `hero` owns the rows, under a marker in the merchant, dated today in UTC (the zone the seed accounts and the
 * browser use). Nothing is asserted about the rest of the ledger, only about these rows and their own figures.
 * Rows left by a failed run are deleted afterwards.
 */

const PREFIX = 'E2E undo '

interface Transaction {
  id: string
  merchant: string
  amount: string
  transfer_id: string | null
  is_split: boolean
}
interface Split { amount: string; category_id: string | null }
interface Account { id: string; name: string; accountType: string }
interface Category { id: string; kind: string; is_enabled: boolean }

async function mine(client: ApiClient): Promise<Transaction[]> {
  const { items } = await client.get<{ items: Transaction[] }>('/api/v1/transactions?limit=200')
  return items.filter((t) => t.merchant.startsWith(PREFIX))
}

async function removeMine(client: ApiClient): Promise<void> {
  // Deleting one leg of a transfer removes both, so look again after each delete.
  for (let left = await mine(client); left.length > 0; left = await mine(client)) {
    const first = left[0]
    if (first === undefined) break
    await client.delete(`/api/v1/transactions/${first.id}`)
  }
}

/**
 * Deleting or restoring reloads the table, and the page cancels the match lookup the earlier load had in flight
 * (a GET to /recurring-items/transaction-matches, ERR_ABORTED). That is the page dropping a superseded read, not a
 * failure; whether it shows depends on timing, so it is the one problem these specs accept. Everything else counts.
 */
function expectNoProblemsButCancelledReads(w: Watch): void {
  const cancelled = (p: string) => /^request failed: GET \S*\/api\/v1\/recurring-items\/transaction-matches\?\S* \(net::ERR_ABORTED\)$/.test(p)
  expect(w.problems.filter((p) => !cancelled(p)), w.problems.join('\n')).toEqual([])
}

const today = () => new Date().toISOString().slice(0, 10)

test.describe('transaction undo', () => {
  let hero: ApiClient
  test.beforeEach(async ({ api }) => {
    hero = await api('hero')
    await removeMine(hero)
  })
  test.afterEach(async () => {
    await removeMine(hero)
  })

  test('a deleted transaction returns with its splits when Undo is pressed', async ({ page, signIn, watch }) => {
    const merchant = `${PREFIX}split ${Date.now()}`
    const accounts = await hero.get<Account[]>('/api/v1/accounts')
    const checking = accounts.find((a) => a.accountType === 'checking')
    const categories = (await hero.get<Category[]>('/api/v1/categories')).filter((c) => c.kind === 'expense' && c.is_enabled)
    const [one, two] = categories
    if (checking === undefined || one === undefined || two === undefined) throw new Error('the seed has no checking account or two expense categories')
    const created = await hero.post<Transaction>('/api/v1/transactions', {
      accountId: checking.id, amount: '-90.00', merchant, transactionDate: today(),
    })
    await hero.put(`/api/v1/transactions/${created.id}/splits`, {
      splits: [{ amount: '-60.00', categoryId: one.id }, { amount: '-30.00', categoryId: two.id }],
    })

    await signIn('hero')
    const seen = watch()
    await page.locator('nav a[href="/transactions"]').first().click()
    const row = page.getByRole('row', { name: new RegExp(merchant) })
    await expect(row).toHaveCount(1)
    await expect(row).toContainText('-$90.00')

    page.once('dialog', (dialog) => { void dialog.accept() })
    await row.getByRole('button', { name: /^Actions for / }).click()
    await page.getByRole('menuitem', { name: 'Delete' }).click()
    await expect(row).toHaveCount(0)
    expect(await mine(hero), 'the row is gone from the ledger').toEqual([])

    // The toast names what went and offers Undo.
    const toast = page.getByRole('status').filter({ hasText: `Deleted '${merchant}'` })
    await expect(toast).toContainText('Undo is available')
    await page.getByRole('button', { name: 'Undo' }).click()

    await expect(page.getByRole('status').filter({ hasText: `Restored '${merchant}'` })).toBeVisible()
    await expect(row).toHaveCount(1)
    await expect(row).toContainText('-$90.00')

    // As it was: still one transaction, still split the same two ways.
    const back = await mine(hero)
    expect(back).toHaveLength(1)
    const restored = back[0]
    if (restored === undefined) throw new Error('unreachable')
    expect(restored.is_split).toBe(true)
    const splits = await hero.get<Split[]>(`/api/v1/transactions/${restored.id}/splits`)
    expect(splits.map((s) => [Number(s.amount), s.category_id]).sort()).toEqual(
      [[-60, one.id], [-30, two.id]].sort(),
    )
    await page.waitForLoadState('networkidle')
    expectNoProblemsButCancelledReads(seen)
  })

  test('deleting one leg of a transfer removes both, and Undo puts both back', async ({ page, signIn, watch }) => {
    const description = `${PREFIX}transfer ${Date.now()}`
    const accounts = await hero.get<Account[]>('/api/v1/accounts')
    const checking = accounts.find((a) => a.accountType === 'checking')
    const savings = accounts.find((a) => a.accountType === 'savings')
    if (checking === undefined || savings === undefined) throw new Error('the seed has no checking and savings accounts')
    await hero.post('/api/v1/transactions/transfer', {
      fromAccountId: checking.id, toAccountId: savings.id, amount: '25.00', transactionDate: today(), description,
    })

    await signIn('hero')
    const seen = watch()
    await page.locator('nav a[href="/transactions"]').first().click()
    const rows = page.getByRole('row', { name: new RegExp(description) })
    await expect(rows).toHaveCount(2)
    await expect(rows.filter({ hasText: '-$25.00' })).toHaveCount(1)

    // The UI lets either leg be deleted, and says that both go.
    let confirmation = ''
    page.once('dialog', (dialog) => { confirmation = dialog.message(); void dialog.accept() })
    await rows.first().getByRole('button', { name: /^Actions for / }).click()
    await page.getByRole('menuitem', { name: 'Delete' }).click()
    await expect(rows).toHaveCount(0)
    expect(confirmation).toContain('Both sides of the transfer will be removed')
    expect(await mine(hero), 'both legs are gone from the ledger').toEqual([])

    await expect(page.getByRole('status').filter({ hasText: 'Both sides were removed' })).toContainText('Undo is available')
    await page.getByRole('button', { name: 'Undo' }).click()
    await expect(page.getByRole('status').filter({ hasText: 'Both sides were put back' })).toBeVisible()

    await expect(rows).toHaveCount(2)
    await expect(rows.filter({ hasText: '-$25.00' })).toHaveCount(1)
    const back = await mine(hero)
    expect(back).toHaveLength(2)
    expect(new Set(back.map((t) => t.transfer_id)).size, 'the two legs are linked again').toBe(1)
    expect(back.map((t) => Number(t.amount)).sort((a, b) => a - b)).toEqual([-25, 25])
    await page.waitForLoadState('networkidle')
    expectNoProblemsButCancelledReads(seen)
  })
})
