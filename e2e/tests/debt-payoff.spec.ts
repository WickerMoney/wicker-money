import { expect, expectNoProblems, test, type ApiClient } from '../fixtures/index.js'

/**
 * Debt payoff: custom order, a lump sum, the what-if, the per-debt page and the estimated balance, each driven
 * through the sandboxed page frame (DEVELOPMENT.md, "End-to-end tests").
 *
 * The seed has no debts, so these specs make their own through the plugin's API, with a marker in every name, and
 * remove them (and their lump sums) afterwards. They use the `second` persona, which no other spec drives, so a
 * leftover row could never reach the smoke specs. Every assertion is relative: to the rows made here, or to the
 * plan as it stood a moment earlier. Nothing depends on the day the seed ran.
 */

const API = '/api/v1/p/wickermoney.debt-payoff'
const NAV = 'nav a[href="/p/wickermoney.debt-payoff/debt-payoff"]'
const LIST_FRAME = 'iframe[title="Debt Payoff · Debt payoff"]'
const DEBT_FRAME = 'iframe[title="Debt Payoff · Debt details"]'
/** Everything this file makes starts with this, so leftovers of a crashed run are found and removed. */
const PREFIX = 'E2E debt '

interface DebtRow { id: string; name: string; balance: string; balanceAsOf: string }
interface LumpRow { id: string; note: string }

async function removeMine(client: ApiClient): Promise<void> {
  const { lumpSums } = await client.get<{ lumpSums: LumpRow[] }>(`${API}/lump-sums`)
  for (const l of lumpSums) if (l.note.startsWith(PREFIX)) await client.delete(`${API}/lump-sums/${l.id}`)
  const { debts } = await client.get<{ debts: DebtRow[] }>(`${API}/debts?includeArchived=true`)
  for (const d of debts) if (d.name.startsWith(PREFIX)) await client.delete(`${API}/debts/${d.id}`)
}

/** `YYYY-MM-DD`, `days` after today in UTC (the zone the seed accounts and the browser use). */
function inDays(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)
}

/** "$1,234.56" as a number of dollars. */
function dollars(text: string): number {
  return Number(text.replace(/[^0-9.]/g, ''))
}

test.describe('debt payoff flows', () => {
  let client: ApiClient
  let marker: string
  /** Three debts in list order; the rates are chosen so the avalanche order differs from it. */
  let names: { alpha: string; bravo: string; charlie: string }
  let ids: { alpha: string; bravo: string; charlie: string }

  test.beforeEach(async ({ api }) => {
    client = await api('second')
    await removeMine(client)
    marker = String(Date.now())
    names = { alpha: `${PREFIX}${marker} Alpha`, bravo: `${PREFIX}${marker} Bravo`, charlie: `${PREFIX}${marker} Charlie` }
    const make = async (name: string, balance: string, apr: string, minimumPayment: string) =>
      (await client.post<DebtRow>(`${API}/debts`, { name, balance, apr, minimumPayment })).id
    ids = {
      alpha: await make(names.alpha, '4000.00', '5.5', '120.00'),
      bravo: await make(names.bravo, '2500.00', '12.5', '80.00'),
      charlie: await make(names.charlie, '9000.00', '21.9', '260.00'),
    }
  })

  test.afterEach(async () => {
    await removeMine(client)
  })

  test('custom order: the move buttons reorder the list and the order survives a reload', async ({ page, signIn, watch }) => {
    await signIn('second')
    const seen = watch()
    await page.locator(NAV).first().click()
    const frame = page.frameLocator(LIST_FRAME)
    await expect(frame.getByRole('heading', { level: 1, name: 'Debt payoff' })).toBeVisible()

    await frame.getByRole('button', { name: 'Custom order' }).click()
    const rows = frame.locator('.dp-custom__row')
    await expect(rows).toHaveCount(3)
    await expect(rows).toHaveText([new RegExp(names.alpha), new RegExp(names.bravo), new RegExp(names.charlie)])

    // Buttons, not drag. The last debt moves up twice: it ends first in line.
    await frame.getByRole('button', { name: `Move up ${names.charlie}` }).click()
    await expect(rows).toHaveText([new RegExp(names.alpha), new RegExp(names.charlie), new RegExp(names.bravo)])
    await frame.getByRole('button', { name: `Move up ${names.charlie}` }).click()
    await expect(rows).toHaveText([new RegExp(names.charlie), new RegExp(names.alpha), new RegExp(names.bravo)])
    // The first debt's up button and the last one's down button do nothing and say so.
    await expect(frame.getByRole('button', { name: `Move up ${names.charlie}` })).toHaveAttribute('aria-disabled', 'true')

    // The plan's "Order of payoff" follows the list, and the order is on the server.
    await expect(frame.locator('table').filter({ hasText: 'Starts at' }).locator('tbody tr')).toHaveText([
      new RegExp(names.charlie), new RegExp(names.alpha), new RegExp(names.bravo),
    ])
    const saved = await client.get<{ debts: DebtRow[] }>(`${API}/debts`)
    expect(saved.debts.filter((d) => d.name.startsWith(PREFIX)).map((d) => d.id)).toEqual([ids.charlie, ids.alpha, ids.bravo])

    await page.reload()
    const again = page.frameLocator(LIST_FRAME)
    await expect(again.getByRole('heading', { level: 1, name: 'Debt payoff' })).toBeVisible()
    await expect(again.getByRole('button', { name: 'Custom order' })).toHaveAttribute('aria-pressed', 'true')
    await expect(again.locator('.dp-custom__row')).toHaveText([new RegExp(names.charlie), new RegExp(names.alpha), new RegExp(names.bravo)])

    // Put the strategy back, so the persona's plan is as the next run finds it.
    await again.getByRole('button', { name: 'Avalanche' }).click()
    await expect(again.getByRole('button', { name: 'Avalanche' })).toHaveAttribute('aria-pressed', 'true')
    await page.waitForLoadState('networkidle')
    expectNoProblems(seen)
  })

  test('a lump sum is added, shown with its effect on the plan, and removed; the what-if previews without saving', async ({ page, signIn, watch }) => {
    await signIn('second')
    const seen = watch()
    await page.locator(NAV).first().click()
    const frame = page.frameLocator(LIST_FRAME)
    await expect(frame.getByRole('heading', { level: 1, name: 'Debt payoff' })).toBeVisible()
    const totals = frame.locator('.dp-totals').first()
    const interest = async () => {
      const text = await totals.innerText()
      const match = /Interest you pay\s*\$([\d,.]+)/.exec(text)
      if (match === null) throw new Error(`no "Interest you pay" in: ${text}`)
      return dollars(match[1] ?? '')
    }
    await expect(totals).toContainText('Interest you pay')
    const before = await interest()

    // What if: a preview says what it would change, and nothing is saved.
    const whatIf = frame.getByRole('form', { name: 'What if' })
    await whatIf.getByLabel('Date paid').fill(inDays(40))
    await whatIf.getByLabel('Amount').fill('1500')
    await whatIf.getByRole('button', { name: 'Show what it changes' }).click()
    const answer = frame.getByTestId('what-if-result')
    await expect(answer).toContainText(/debt free on/i)
    expect((await client.get<{ lumpSums: LumpRow[] }>(`${API}/lump-sums`)).lumpSums.filter((l) => l.note.startsWith(PREFIX))).toEqual([])
    await expect(frame.getByText('No lump sums')).toBeVisible()
    expect(await interest(), 'the plan is untouched by a preview').toBe(before)

    // A real lump sum, through the dialog.
    const note = `${PREFIX}${marker} bonus`
    await frame.getByRole('button', { name: 'Add a lump sum' }).click()
    const dialog = frame.getByRole('dialog')
    await dialog.getByLabel('Date paid').fill(inDays(40))
    await dialog.getByLabel('Amount').fill('1500')
    await dialog.getByLabel('Note (optional)').fill(note)
    await dialog.getByRole('button', { name: 'Add lump sum' }).click()
    await expect(dialog).toHaveCount(0)

    const row = frame.getByRole('row').filter({ hasText: note })
    await expect(row).toBeVisible()
    await expect(row).toContainText('$1,500.00')
    // Its effect: the plan used it, and the interest the plan costs fell.
    await expect(row).toContainText(/Paid on .* in the plan/)
    await expect.poll(interest).toBeLessThan(before)

    // Removing it puts the plan back.
    await row.getByRole('button', { name: /^Edit the lump sum/ }).click()
    await dialog.getByRole('button', { name: 'Remove this lump sum' }).click()
    await dialog.getByRole('button', { name: 'Yes, remove it' }).click()
    await expect(dialog).toHaveCount(0)
    await expect(frame.getByText('No lump sums')).toBeVisible()
    await expect.poll(interest).toBe(before)
    await page.waitForLoadState('networkidle')
    expectNoProblems(seen)
  })

  test('the per-debt page opens from the list, answers "Put $X here" without saving, and steps Previous and Next', async ({ page, signIn, watch }) => {
    await signIn('second')
    const seen = watch()
    await page.locator(NAV).first().click()
    const list = page.frameLocator(LIST_FRAME)
    await expect(list.getByRole('heading', { level: 1, name: 'Debt payoff' })).toBeVisible()

    await list.getByRole('button', { name: `Open ${names.bravo}` }).click()
    const frame = page.frameLocator(DEBT_FRAME)
    await expect(frame.getByRole('heading', { level: 1 })).toContainText(names.bravo)
    await expect(frame.getByTestId('debt-balance')).toHaveText('$2,500.00')

    // "Put $X here": a sentence about the debt-free date and the interest, and the debt is as it was.
    const form = frame.getByRole('form', { name: `Put money on ${names.bravo}` })
    await form.getByLabel('Extra each month').fill('150')
    await form.getByRole('button', { name: 'Show what it changes' }).click()
    await expect(frame.getByTestId('put-here-result')).toContainText(/\$150\.00/)
    await expect(frame.getByTestId('put-here-result')).toContainText(/interest/i)
    const bravo = await client.get<DebtRow & { extraPayment: string }>(`${API}/debts/${ids.bravo}`)
    expect(Number(bravo.extraPayment), 'a question saves no extra payment').toBe(0)

    // Previous and Next walk the list; Bravo is in the middle of the three, so it has both.
    const previous = frame.getByRole('button', { name: /^Previous debt: / })
    const next = frame.getByRole('button', { name: /^Next debt: / })
    await expect(previous).toBeVisible()
    await expect(next).toBeVisible()
    const nextName = ((await next.getAttribute('aria-label')) ?? '').replace('Next debt: ', '')
    expect(nextName.startsWith(PREFIX), 'the neighbour is one of the rows made here').toBe(true)
    await next.click()
    await expect(frame.getByRole('heading', { level: 1 })).toContainText(nextName)
    await expect(frame.getByRole('heading', { level: 1 })).not.toContainText(names.bravo)
    await frame.getByRole('button', { name: /^Previous debt: / }).click()
    await expect(frame.getByRole('heading', { level: 1 })).toContainText(names.bravo)

    await frame.getByRole('button', { name: 'Back to Debt payoff' }).click()
    await expect(page.frameLocator(LIST_FRAME).getByRole('heading', { level: 1, name: 'Debt payoff' })).toBeVisible()
    await page.waitForLoadState('networkidle')
    expectNoProblems(seen)
  })

  test('a payment source makes the balance an estimate, and Reconcile replaces it', async ({ page, signIn, watch }) => {
    // Any ordinary spending category will do as the source; none has payments yet, which is a real first state.
    const options = await client.get<{ categories: { id: string; name: string }[] }>(`${API}/payment-sources`)
    const category = options.categories[0]
    if (category === undefined) throw new Error('the persona has no category to count payments from')

    await signIn('second')
    const seen = watch()
    await page.locator(NAV).first().click()
    const list = page.frameLocator(LIST_FRAME)
    await list.getByRole('button', { name: `Open ${names.alpha}` }).click()
    const frame = page.frameLocator(DEBT_FRAME)
    await expect(frame.getByRole('heading', { level: 1 })).toContainText(names.alpha)

    // Typed balance: no tag, no date.
    await expect(frame.getByTestId('balance-plain')).toBeVisible()
    await expect(frame.getByTestId('estimated-chip')).toHaveCount(0)

    const source = frame.getByRole('form', { name: `Where ${names.alpha} counts payments from` })
    await source.getByLabel('Count payments from').selectOption('category')
    await source.getByLabel('Category', { exact: true }).selectOption(category.id)
    await source.getByRole('button', { name: 'Save payment source' }).click()
    await expect(frame.getByTestId('estimated-chip')).toHaveText(/^Estimated from \S+/)
    await expect(frame.getByTestId('balance-how')).toContainText('estimate')
    const saved = await client.get<DebtRow & { paymentSource: string }>(`${API}/debts/${ids.alpha}`)
    expect(saved.paymentSource).toBe('category')

    // Reconcile: the statement's figure replaces the estimate, as of today.
    const reconcile = frame.getByRole('form', { name: `Reconcile ${names.alpha}` })
    await reconcile.getByLabel('Balance on your statement').fill('3210.55')
    await reconcile.getByRole('button', { name: 'Reconcile' }).click()
    await expect(frame.getByTestId('debt-balance')).toHaveText('$3,210.55')
    await expect(frame.getByTestId('estimated-chip')).toHaveText(/^Estimated from \S+/)
    const reconciled = await client.get<DebtRow>(`${API}/debts/${ids.alpha}`)
    expect(Number(reconciled.balance)).toBe(3210.55)
    expect(reconciled.balanceAsOf >= saved.balanceAsOf, 'reconciled as of a day on or after the first anchor').toBe(true)

    // And the list shows the tag beside the figure.
    await frame.getByRole('button', { name: 'Back to Debt payoff' }).click()
    const listRow = page.frameLocator(LIST_FRAME).getByRole('row').filter({ hasText: names.alpha })
    await expect(listRow.getByTestId('estimated-chip')).toHaveText(/^Estimated from \S+/)
    await page.waitForLoadState('networkidle')
    expectNoProblems(seen)
  })
})
