import { mkdir, rm, stat, writeFile } from 'node:fs/promises'
import type { Page } from '@playwright/test'
import { expect, expectNoProblems, test, type ApiClient } from '../fixtures/index.js'

/**
 * The biggest CSV the importer takes, and the first one it refuses, through Import CSV's staged upload.
 *
 * The limits are in the code, not in the issue's "25 MB": one file may be at most 8,000,000 bytes of UTF-8
 * (plugins/import-csv/src/server/routes/helpers/MAX_CSV_BYTES.ts) and at most IMPORT_MAX_ROWS rows (100,000 by
 * default, apps/api/src/config.ts). So the specs build a file just under 8 MB with just under 100,000 rows, import
 * it and undo the batch, and build one just over 8 MB and expect it refused, in words, before anything is sent.
 *
 * The files are generated into the spec's own output folder and removed afterwards; nothing is committed. The rows
 * go into an account made for the purpose, on the `second` persona that no smoke spec drives, so the seeded ledger of
 * the others is never touched. Every row is gone again by the end of the spec (the import is undone).
 *
 * The account stays. An account that took an import keeps its batch history, and `POST /accounts/:id/delete-with-history`
 * answers 500 for it (a foreign key from plugin_import_csv.import_batches; reported, not worked around), so the spec
 * finds the account again on the next run instead of making a new one each time.
 */

const FRAME = 'iframe[title="CSV Import · Import"]'
const NAV = 'nav a[href="/p/wickermoney.import-csv/import"]'
const PREFIX = 'E2E bulk '
const ACCOUNT_NAME = 'E2E bulk account'
const MAX_BYTES = 8_000_000
const HEADERS = ['E2E Posted', 'E2E Memo', 'E2E Value', 'E2E Extra']

interface Account { id: string; name: string }

/**
 * A CSV of `rows` rows whose every line is `lineBytes` long (ASCII, so bytes are characters), a header first.
 * Every description is unique, so no row is a duplicate of another or of anything already in the ledger.
 */
function buildCsv(marker: string, rows: number, lineBytes: number): string {
  // Header names no saved mapping has (the seed saves some for common bank headers), so nothing is
  // pre-filled and no saved source is changed by the import.
  const lines: string[] = [`${HEADERS.join(',')}`]
  const start = Date.UTC(2024, 0, 1)
  for (let n = 0; n < rows; n++) {
    const date = new Date(start + (n % 365) * 86_400_000).toISOString().slice(0, 10)
    const amount = ((n % 9000) + 1) / 100
    const head = `${date},${PREFIX}${marker} ${String(n).padStart(6, '0')},-${amount.toFixed(2)},`
    lines.push(head + 'x'.repeat(lineBytes - head.length - 1))
  }
  return lines.join('\n') + '\n'
}

async function pickColumns(frame: ReturnType<Page['frameLocator']>): Promise<void> {
  await frame.getByLabel('Date *', { exact: true }).selectOption({ label: HEADERS[0] ?? '' })
  await frame.getByLabel('Description *', { exact: true }).selectOption({ label: HEADERS[1] ?? '' })
  await frame.getByLabel('Amount *', { exact: true }).selectOption({ label: HEADERS[2] ?? '' })
  await frame.getByLabel('Date format *').selectOption({ label: 'YYYY-MM-DD' })
}

test.describe('large csv import', () => {
  let client: ApiClient
  let account: Account
  let marker: string
  let dir: string

  test.beforeEach(async ({ api }, testInfo) => {
    client = await api('second')
    marker = String(Date.now())
    dir = testInfo.outputPath('csv')
    await mkdir(dir, { recursive: true })
    // One account, kept between runs: an account that took an import keeps its batch history and cannot be deleted
    // (see the note above), so the spec finds it again instead of making a new one every time.
    const accounts = await client.get<Account[]>('/api/v1/accounts')
    account = accounts.find((a) => a.name === ACCOUNT_NAME)
      ?? await client.post<Account>('/api/v1/accounts', { name: ACCOUNT_NAME, accountType: 'savings' })
  })

  test.afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
    // Whatever a failed run left in the account goes (the account itself stays).
    const { items } = await client.get<{ items: { id: string }[] }>(`/api/v1/transactions?accountId=${account.id}&limit=200`)
    for (const t of items) await client.delete(`/api/v1/transactions/${t.id}`)
  })

  test('a file just under the 8 MB limit imports, and its batch can be undone', async ({ page, signIn, watch }) => {
    test.setTimeout(300_000)
    const rows = 99_000
    const csv = buildCsv(marker, rows, 80)
    const fileName = `e2e-bulk-${marker}.csv`
    const path = `${dir}/${fileName}`
    await writeFile(path, csv)
    const bytes = (await stat(path)).size
    expect(bytes, 'just under the limit').toBeLessThan(MAX_BYTES)
    expect(bytes, 'but close to it').toBeGreaterThan(MAX_BYTES - 200_000)

    await signIn('second')
    const seen = watch()
    await page.locator(NAV).first().click()
    const frame = page.frameLocator(FRAME)
    await expect(frame.getByRole('heading', { level: 1, name: 'Import transactions' })).toBeVisible()

    await frame.getByLabel('Import into').selectOption({ label: account.name })
    await frame.locator('#imp-file').setInputFiles(path)
    // Staged upload: the file goes to the server in pieces, and the page says when it has all arrived.
    await expect(frame.getByText('Your file is on the server.')).toBeVisible({ timeout: 120_000 })
    await pickColumns(frame)
    await expect(frame.getByText(new RegExp(`Preview .*of ${rows} readable rows`))).toBeVisible()

    await frame.getByRole('button', { name: 'Check for duplicates' }).click()
    const importButton = frame.getByRole('button', { name: `Import ${rows} transactions` })
    await expect(importButton).toBeVisible({ timeout: 120_000 })
    await importButton.click()
    await expect(frame.getByRole('status').filter({ hasText: `${rows} transactions imported` })).toBeVisible({ timeout: 240_000 })

    const imported = await client.get<{ total: number }>(`/api/v1/transactions?accountId=${account.id}&limit=1&withTotal=true`)
    expect(imported.total, 'every row is in the ledger').toBe(rows)

    // The batch is in the history under the file's name, and Undo takes all of it back out.
    const batch = frame.getByRole('row').filter({ hasText: fileName })
    await expect(batch).toContainText(String(rows))
    await batch.getByRole('button', { name: 'Undo' }).click()
    await expect(batch).toContainText('Undone', { timeout: 240_000 })
    const after = await client.get<{ total: number }>(`/api/v1/transactions?accountId=${account.id}&limit=1&withTotal=true`)
    expect(after.total, 'the undo removed every row').toBe(0)

    await page.waitForLoadState('networkidle')
    expectNoProblems(seen)
  })

  test('a file just over the limit is refused in words and sends nothing', async ({ page, signIn, watch }) => {
    const csv = buildCsv(marker, 99_000, 82)
    const fileName = `e2e-toobig-${marker}.csv`
    const path = `${dir}/${fileName}`
    await writeFile(path, csv)
    expect((await stat(path)).size, 'just over the limit').toBeGreaterThan(MAX_BYTES)
    expect((await stat(path)).size, 'but not by much').toBeLessThan(MAX_BYTES + 200_000)

    await signIn('second')
    const seen = watch()
    await page.locator(NAV).first().click()
    const frame = page.frameLocator(FRAME)
    await expect(frame.getByRole('heading', { level: 1, name: 'Import transactions' })).toBeVisible()
    await frame.getByLabel('Import into').selectOption({ label: account.name })

    let uploads = 0
    page.on('request', (request) => { if (/upload/i.test(request.url())) uploads++ })
    await frame.locator('#imp-file').setInputFiles(path)
    await expect(frame.getByText('That file is larger than 8 MB. Split it and import in parts.')).toBeVisible()
    await expect(frame.getByText('Your file is on the server.')).toHaveCount(0)
    await expect(frame.getByRole('button', { name: 'Check for duplicates' })).toHaveCount(0)
    expect(uploads, 'requests to an upload route').toBe(0)
    const none = await client.get<{ total: number }>(`/api/v1/transactions?accountId=${account.id}&limit=1&withTotal=true`)
    expect(none.total).toBe(0)

    await page.waitForLoadState('networkidle')
    // The refusal is a message the page shows, not a console error or a failed request.
    expectNoProblems(seen)
  })

  test('a file under 8 MB with more rows than the row limit is refused in words, and nothing is imported', async ({ page, signIn, watch }) => {
    test.setTimeout(180_000)
    const limit = 100_000
    // Short lines: 100,001 of them are about 6 MB, well under the byte limit, so only the row limit can refuse it.
    const csv = buildCsv(marker, limit + 1, 60)
    const path = `${dir}/e2e-rows-${marker}.csv`
    await writeFile(path, csv)
    expect((await stat(path)).size).toBeLessThan(MAX_BYTES)

    await signIn('second')
    const seen = watch()
    await page.locator(NAV).first().click()
    const frame = page.frameLocator(FRAME)
    await expect(frame.getByRole('heading', { level: 1, name: 'Import transactions' })).toBeVisible()
    await frame.getByLabel('Import into').selectOption({ label: account.name })
    await frame.locator('#imp-file').setInputFiles(path)
    await expect(frame.getByText('Your file is on the server.')).toBeVisible({ timeout: 120_000 })
    await pickColumns(frame)
    await frame.getByRole('button', { name: 'Check for duplicates' }).click()
    await expect(frame.getByRole('alert').filter({ hasText: /100,?000/ })).toBeVisible({ timeout: 120_000 })
    await expect(frame.getByRole('button', { name: /^Import \d+ transactions?$/ })).toHaveCount(0)
    const none = await client.get<{ total: number }>(`/api/v1/transactions?accountId=${account.id}&limit=1&withTotal=true`)
    expect(none.total).toBe(0)
    await page.waitForLoadState('networkidle')
    // The server's refusal is one HTTP 400 on /analyze, which the page turns into the sentence above; the watcher
    // sees it twice (the response and the browser's own console line). Anything else is a problem.
    const expected = (p: string) => /HTTP 400: POST .*\/wickermoney\.import-csv\/analyze$/.test(p) || /status of 400 .*\/wickermoney\.import-csv\/analyze\)$/.test(p)
    expect(seen.problems.filter((p) => !expected(p)), seen.problems.join('\n')).toEqual([])
  })
})
