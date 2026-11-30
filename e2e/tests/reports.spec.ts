import { expect, expectNoProblems, test, type ApiClient } from '../fixtures/index.js'

/**
 * Reports: switch the period, read a Summary, add a merchant alias, and open Share (the default card holds no
 * dollar sign and no account name, and Save image downloads a 1080 by 1920 PNG). Everything runs through the
 * sandboxed page frame, as `hero`, whose history gives every period something to say.
 *
 * The seed anchors its dates to the day it ran, so nothing here names a month or an amount: the period is
 * whatever the page starts on, and the alias is made for a merchant read off the page. The alias is made under
 * a marker and removed again in the spec and, if it fails half way, afterwards.
 */

const API = '/api/v1/p/wickermoney.reports'
const NAV = 'nav a[href="/p/wickermoney.reports/reports"]'
const FRAME = 'iframe[title="Reports · Reports"]'
const PREFIX = 'E2E alias '

interface AliasRow { id: string; canonical: string }

async function removeAliases(client: ApiClient): Promise<void> {
  const { aliases } = await client.get<{ aliases: AliasRow[] }>(`${API}/aliases`)
  for (const a of aliases) if (a.canonical.startsWith(PREFIX)) await client.delete(`${API}/aliases/${a.id}`)
}

/** The first eight bytes of every PNG. */
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

test.describe('reports', () => {
  test.afterEach(async ({ api }) => {
    await removeAliases(await api('hero'))
  })

  test('the period changes the summary, merchants take an alias, and the share card is redacted and saves a PNG', async ({ page, signIn, api, watch }) => {
    const hero = await api('hero')
    await removeAliases(hero)
    const accounts = await hero.get<{ name: string }[]>('/api/v1/accounts')
    expect(accounts.length).toBeGreaterThan(0)

    await signIn('hero')
    const seen = watch()
    await page.locator(NAV).first().click()
    const frame = page.frameLocator(FRAME)
    await expect(frame.getByRole('heading', { level: 1, name: 'Reports' })).toBeVisible()

    // Summary, for the period it starts on (last month): the five figures are there.
    const periodHeading = frame.getByRole('heading', { level: 2 }).first()
    await expect(periodHeading).toContainText(/, \d+ days$/)
    for (const figure of ['Income', 'Spending', 'Left over']) await expect(frame.getByText(figure, { exact: true }).first()).toBeVisible()
    const firstPeriod = await periodHeading.innerText()

    // Another period gives another report.
    await frame.getByLabel('Period').selectOption({ label: 'Last year' })
    await expect(periodHeading).not.toHaveText(firstPeriod)
    await expect(frame.getByText('Income', { exact: true }).first()).toBeVisible()
    await frame.getByLabel('Period').selectOption({ label: 'Last month' })
    await expect(periodHeading).toHaveText(firstPeriod)

    // Merchants: pick a merchant the page shows, and fold it under an alias made in Setup.
    await frame.getByRole('button', { name: 'Merchants', exact: true }).click()
    const merchantRows = frame.getByRole('table', { name: /^Spending by merchant/ }).locator('tbody tr')
    await expect(merchantRows.first()).toBeVisible()
    const lastRow = merchantRows.last()
    const merchant = ((await lastRow.locator('td').first().innerText()).split(/ includes | \(grouped/)[0] ?? '').trim()
    expect(merchant, 'a merchant name read from the table').not.toBe('')

    const shownAs = `${PREFIX}${Date.now()}`
    await frame.getByRole('button', { name: 'Setup', exact: true }).click()
    await frame.getByLabel('When the name').fill(merchant)
    await frame.getByLabel('Show it as').fill(shownAs)
    await frame.getByRole('button', { name: 'Add alias' }).click()
    await expect(frame.getByRole('cell', { name: shownAs, exact: true })).toBeVisible()

    await frame.getByRole('button', { name: 'Merchants', exact: true }).click()
    const grouped = merchantRows.filter({ hasText: shownAs })
    await expect(grouped).toHaveCount(1)
    await expect(grouped).toContainText('grouped by your alias')

    // Take it away again, in the UI, so the persona's reports are as the next run finds them.
    await frame.getByRole('button', { name: 'Setup', exact: true }).click()
    await frame.getByRole('button', { name: `Remove alias for ${shownAs}` }).click()
    await expect(frame.getByRole('cell', { name: shownAs, exact: true })).toHaveCount(0)

    // Share: the default card shows percentages and words, never a dollar figure or an account name.
    await frame.getByRole('button', { name: 'Share', exact: true }).click()
    const card = frame.getByRole('group', { name: 'Card preview' })
    await expect(card).toBeVisible()
    await expect(card).toContainText('Made with Wicker Money')
    const cardText = await card.innerText()
    expect(cardText, 'the default card holds a dollar sign').not.toContain('$')
    for (const { name } of accounts) expect(cardText, `the default card names the account ${name}`).not.toContain(name)
    // The text a screen reader gets (and the alt text) follows the same rules.
    const description = await frame.locator('details.rp-note').textContent()
    expect(description ?? '').not.toContain('$')

    // Save image: the host's download, a PNG of the card's size.
    await expect(frame.getByText('The image is ready to save.')).toBeVisible()
    const downloading = page.waitForEvent('download')
    await frame.getByRole('button', { name: 'Save image' }).click()
    const download = await downloading
    expect(download.suggestedFilename()).toMatch(/^wicker-money-.*\.png$/)
    const path = await download.path()
    const { readFile } = await import('node:fs/promises')
    const bytes = await readFile(path)
    expect(bytes.subarray(0, 8).equals(PNG_SIGNATURE), 'the saved file starts with the PNG signature').toBe(true)
    // IHDR: width and height are the two big-endian 32-bit numbers at bytes 16 and 20.
    expect({ width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) }).toEqual({ width: 1080, height: 1920 })
    await expect(frame.getByRole('status').filter({ hasText: /^Saved .*\.$/ })).toBeVisible()

    await page.waitForLoadState('networkidle')
    expectNoProblems(seen)
  })
})
