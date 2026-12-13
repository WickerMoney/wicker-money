// Regenerates the README screenshots in this folder, light and dark.
//
// Needs a running dev stack with seed data (see DEVELOPMENT.md):
//   pnpm --filter @wickermoney/api seed:reset
//   pnpm dev
// then, from any scratch folder outside the repo:
//   npm i playwright@1 && npx playwright install chromium
//   node <repo>/docs/screenshots/capture.mjs
//
// Optional: BASE_URL (default http://localhost:5173), OUT_DIR (default this
// folder), CHROMIUM_PATH (a Chromium or Chrome binary to use instead of the one
// Playwright installed). Shrink the output afterwards with `pngquant --ext .png
// --force --quality 80-95 docs/screenshots/*.png`, as the committed set was.
//
// The seed has no debts for the Debt payoff plugin, so the script adds four
// through the plugin's own API (see addDemoDebts) when `hero` has none, before
// it takes a picture. They are made-up numbers and the only data the script
// writes. `seed:reset` removes them with the rest of the persona. They are
// created today, so their balances are "Estimated from <today>" with no payment
// counted yet: a payment only counts when it is dated after the day the balance
// was set, and the API sets that day to today.
//
// Playwright is deliberately not a workspace dependency: this runs a few times
// a year, and the browser download is not worth adding to every install.

import { createRequire } from 'node:module'
import { dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

// Resolve playwright from the current folder, so it can be installed in a
// scratch folder instead of the workspace.
async function loadPlaywright() {
  try {
    return await import('playwright')
  } catch {
    const require = createRequire(pathToFileURL(`${process.cwd()}/`).href)
    return import(pathToFileURL(require.resolve('playwright')).href)
  }
}
const playwright = await loadPlaywright()
const chromium = playwright.chromium ?? playwright.default.chromium

const BASE_URL = process.env.BASE_URL ?? 'http://localhost:5173'
const API = `${BASE_URL}/api/v1`
const DEBT_API = `${API}/p/wickermoney.debt-payoff`
const OUT_DIR = process.env.OUT_DIR ?? dirname(fileURLToPath(import.meta.url))
// Wide enough that the Transactions table does not wrap its row actions.
const VIEWPORT = { width: 1680, height: 1000 }

// The Debt payoff and Reports pages run in sandboxed frames titled
// "<plugin name> · <page title>" (the plugin name has its own capitals), so their controls are reached through the frame.
const frameOf = (page, title) => page.frameLocator(`iframe[title^="${title}"]`)

// Logins from apps/api/src/db/seed/seedPersonas.ts. `hero` has the longest
// history; `household` has matching and a livelier forecast. A shot is either
// a `href` to click in the navigation, or an `act` that works from where the
// previous shot left the page (the per-debt page and the Share view).
const SHOTS = [
  { persona: 'hero', password: 'SeedHero!2026', setup: addDemoDebts, pages: [
    { name: 'dashboard', href: '/' },
    { name: 'insights', href: '/', scrollTo: 'Charts', scrollToRole: 'tablist' },
    { name: 'recurring', href: '/recurring' },
    { name: 'budgets', href: '/p/wickermoney.budgets/budgets' },
    { name: 'debt-payoff', href: '/p/wickermoney.debt-payoff/debt-payoff' },
    // Taller than the rest, to hold the lump sums and the answer to a what-if.
    { name: 'lump-sums', href: '/p/wickermoney.debt-payoff/debt-payoff', height: 1300, scrollInFrame: { title: 'Debt Payoff', heading: 'Lump sums' }, after: async page => {
      // The what-if is folded under "Try a what-if" until it is opened.
      await frameOf(page, 'Debt Payoff').getByText('Try a what-if', { exact: true }).click()
      const form = frameOf(page, 'Debt Payoff').getByRole('form', { name: 'What if' })
      await form.getByLabel('Date paid').fill(isoDay(20))
      await form.getByLabel('Amount').fill('800.00')
      await form.getByRole('button', { name: 'Show what it changes' }).click()
      await form.locator('.dp-whatif__result').waitFor()
    } },
    { name: 'debt', act: async page => {
      // The first debt in the list, which has a payment source (a category).
      await frameOf(page, 'Debt Payoff').getByRole('button', { name: `Open ${DEMO_DEBTS[0].name}` }).click()
      await frameOf(page, 'Debt Payoff').getByRole('heading', { level: 1, name: DEMO_DEBTS[0].name }).waitFor()
    } },
    { name: 'put-here', act: async page => {
      const form = frameOf(page, 'Debt Payoff').getByRole('form', { name: `Put money on ${DEMO_DEBTS[0].name}` })
      await form.getByLabel('Extra each month').fill('100.00')
      await form.getByRole('button', { name: 'Show what it changes' }).click()
      await form.getByTestId('put-here-result').waitFor()
    }, scrollInFrame: { title: 'Debt Payoff', heading: 'Put money here' } },
    { name: 'reports', href: '/p/wickermoney.reports/reports' },
    // Taller than the rest, to hold the whole card.
    { name: 'reports-share', height: 1500, act: async page => {
      await frameOf(page, 'Reports').getByRole('button', { name: 'Share', exact: true }).click()
      await frameOf(page, 'Reports').getByRole('button', { name: /save image/i }).waitFor()
    } },
    { name: 'plugins', href: '/settings', after: async page => { await page.getByRole('tab', { name: 'Plugins' }).click() } },
  ] },
  { persona: 'household', password: 'SeedHousehold!2026', pages: [
    { name: 'transactions', href: '/transactions' },
    { name: 'forecast', href: '/p/wickermoney.forecast/forecast' },
  ] },
]

// Four made-up debts for `hero`, who has none in the seed. The first two name a
// payment source (a category the seed already has), the others are typed
// balances. The same debts and lump sums appear in every picture of them.
const DEMO_DEBTS = [
  { name: 'Rewards Credit Card', balance: '3850.00', apr: '21.99', minimumPayment: '95.00', category: 'Credit card debt' },
  { name: 'Student loan', balance: '8400.00', apr: '5.05', minimumPayment: '110.00', category: 'Student loan debt' },
  { name: 'Auto loan', balance: '11200.00', apr: '6.40', minimumPayment: '425.00' },
  { name: 'Dental bill', balance: '1300.00', apr: '0.00', minimumPayment: '60.00' },
]

function isoDay(offsetDays) {
  const d = new Date()
  d.setUTCDate(d.getUTCDate() + offsetDays)
  return d.toISOString().slice(0, 10)
}

// Adds the demo debts, an extra payment and two lump sums, once: it does
// nothing when the persona already has a debt. Called with a signed-in `call`.
async function addDemoDebts(call) {
  const { debts } = await call('GET', `${DEBT_API}/debts`)
  if (debts.length > 0) return
  const { categories } = await call('GET', `${DEBT_API}/payment-sources`)
  const created = []
  for (const [i, debt] of DEMO_DEBTS.entries()) {
    const { category, ...fields } = debt
    const body = { ...fields, sortOrder: i, tz: 'UTC' }
    if (category) {
      const found = categories.find(c => c.name === category)
      if (!found) throw new Error(`The seed has no "${category}" category.`)
      Object.assign(body, { paymentSource: 'category', paymentCategoryId: found.id })
    }
    created.push(await call('POST', `${DEBT_API}/debts`, body))
  }
  await call('PUT', `${DEBT_API}/settings`, { extraPayment: '150.00', strategy: 'avalanche' })
  const card = created[0].debt?.id ?? created[0].id
  await call('POST', `${DEBT_API}/lump-sums`, {
    onDate: isoDay(40), amount: '1400.00', note: 'Tax refund', allocations: [{ debtId: card, amount: '600.00' }],
  })
  await call('POST', `${DEBT_API}/lump-sums`, { onDate: isoDay(75), amount: '2000.00', note: 'Year-end bonus' })
}

// Runs `setup` with a function that calls the API as the persona. It signs in
// once more (the auth limit allows 10 a minute, and the picture runs use 2).
async function runSetup(persona, password, setup) {
  const login = await globalThis.fetch(`${API}/auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: `${persona}@seed.wickermoney.test`, password }),
  })
  if (!login.ok) throw new Error(`Sign-in for ${persona} failed: ${login.status}`)
  const { accessToken } = await login.json()
  await setup(async (method, url, body) => {
    const res = await globalThis.fetch(url, {
      method, headers: { authorization: `Bearer ${accessToken}`, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    })
    if (!res.ok) throw new Error(`${method} ${url}: ${res.status} ${await res.text()}`)
    return res.status === 204 ? null : res.json()
  })
}

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {})
try {
  for (const { persona, password, pages, setup } of SHOTS) {
    if (setup) await runSetup(persona, password, setup)
    for (const theme of ['light', 'dark']) {
      // UTC matches the seed accounts' time zone, so Settings shows no
      // "your browser is in another zone" banner.
      const context = await browser.newContext({ viewport: VIEWPORT, colorScheme: theme, timezoneId: 'UTC' })
      await context.addInitScript(t => {
        try { globalThis.localStorage.setItem('wickermoney.theme', t) } catch { /* private mode */ }
      }, theme)
      const page = await context.newPage()
      await page.goto(BASE_URL)
      await page.getByLabel(/email/i).fill(`${persona}@seed.wickermoney.test`)
      await page.getByLabel(/password/i).first().fill(password)
      await page.getByRole('button', { name: /sign in/i }).first().click()
      await page.locator('nav a[href="/"]').first().waitFor()

      for (const shot of pages) {
        // Navigate in-app: a full page load would spend a refresh-token
        // request per shot and run into the auth rate limit.
        await page.setViewportSize({ width: VIEWPORT.width, height: shot.height ?? VIEWPORT.height })
        if (shot.href) await page.locator(`nav a[href="${shot.href}"], aside a[href="${shot.href}"]`).first().click()
        else await shot.act(page)
        await page.waitForLoadState('networkidle')
        await page.waitForTimeout(2000) // chart and widget mounts
        if (shot.after) await shot.after(page)
        if (shot.scrollTo) {
          const target = shot.scrollToRole === 'tablist'
            ? page.getByRole('tablist', { name: shot.scrollTo }).first()
            : page.getByRole('heading', { name: shot.scrollTo, exact: true }).first()
          await target.scrollIntoViewIfNeeded()
          await target.evaluate(el => {
            const card = el.closest('section') ?? el
            globalThis.scrollBy(0, card.getBoundingClientRect().top - 24)
          })
          await page.waitForTimeout(500)
        } else if (shot.scrollInFrame) {
          // A heading inside a plugin frame: bring it to the top of the window.
          const heading = frameOf(page, shot.scrollInFrame.title).getByRole('heading', { name: shot.scrollInFrame.heading, exact: true }).first()
          await heading.scrollIntoViewIfNeeded()
          const box = await heading.boundingBox()
          await page.evaluate(top => globalThis.scrollBy(0, top - 24), box.y)
          await page.waitForTimeout(500)
        } else {
          await page.evaluate(() => globalThis.scrollTo(0, 0))
        }
        await page.mouse.move(0, 5)
        const file = `${OUT_DIR}/${shot.name}-${theme}.png`
        await page.screenshot({ path: file })
        console.log(file)
      }
      await context.close()
    }
  }
} finally {
  await browser.close()
}
