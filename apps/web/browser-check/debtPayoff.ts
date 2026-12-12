/**
 * Browser check and measurements for the Debt payoff plugin in sandboxed frames: its page (forms, a dialog that has
 * to fill the real window) and its "Debt-free date" widget, against the in-realm page the plugin shipped as.
 *
 * Starts the real API (built web app, frame document route, broker) against a seeded development database, once per
 * runtime, by putting the plugin's id in or out of `IN_REALM_PLUGIN_IDS` for the run, so both come from one build. It
 * signs in as the seeded `household` persona, gives it a list of debts (and removes them again), and drives Chromium
 * through the real shell.
 *
 * Groups (`ONLY=load,dialog,...` runs some):
 *  - load:    page and widget render in frames, titled and sandboxed, no console error or CSP violation
 *  - writes:  every write the page makes goes through the broker and works: create, update with `extraPayment`, the
 *             "In plan" toggle, archive, delete, the extra for all debts, validation errors on the field; the size of
 *             the largest body
 *  - dialog:  the debt dialog in a tall page frame (where it opens, what it covers, focus, Escape, scroll lock,
 *             phone, theme, a hostile frame's use of the channel)
 *  - custom:  Custom order: choose it, reorder by keyboard (Move up / Move down, one request per move, focus kept on
 *             the pressed button, the position announced), the plan and totals change, the order survives a reload,
 *             the frame is as tall as its content, axe in light and dark, phone widths with no horizontal overflow
 *  - lump:    Lump sums and the what-if: add, edit and remove (with field errors, the part for one debt, a past-dated one
 *             that the plan ignores and the page says so), the what-if (busy with focus kept, the result in the live
 *             region, nothing saved, "Save as a lump sum"), a keyboard-only add, axe in light and dark (list, what-if
 *             answer, field errors, dialog), phone widths with no horizontal overflow, frame height follows content
 *  - perdebt: the per-debt page, the plugin's second page in a frame: deep link and bad addresses, arrival from the list
 *             (address, tab title, focus), the page's Back button, browser back and forward (a fresh frame, state lost,
 *             the address kept), previous and next (the same frame document, nothing loaded again), the "put money here"
 *             calculator (every month and once, busy with focus kept, announced, past and beyond-limit dates, agreement with
 *             what saving it gives), a debt left out of the plan, archived, deferred, at zero or deleted, the edit dialog on
 *             the second page, Tab order, axe in light and dark, phone widths
 *  - estimate: a debt's balance worked out from payments in the ledger: the "Estimated from <date>" tag, the disclosure of
 *             counted payments (opens from the keyboard, frame height follows), Reconcile (busy with focus kept, announced),
 *             the source picker (keyboard only, a category with a merchant, none), overlap warnings, the table's estimated
 *             balance, a rename that does not reconcile, a category in use refusing deletion, axe in light and dark, phone widths
 *  - a11y:    landmarks, headings, Tab order, axe on the host and on the page and widget frames
 *  - measure: time to the page's chart, memory and bytes, in-realm against isolated, alternating
 *
 * Needs: `pnpm build` done (apps/web/dist, or `WEB_DIST_DIR`), a migrated and seeded dev database (`pnpm migrate`,
 * `pnpm --filter @wickermoney/api seed`), Chromium (`CHROMIUM_PATH`), playwright-core (`PLAYWRIGHT_CORE`) and an
 * axe-core build (`AXE_PATH`, the path of `axe.min.js`). Run from apps/api so its dependencies resolve, with the repo
 * `.env` loaded:
 *
 *   cd apps/api && npx tsx --env-file=../../.env ../web/browser-check/debtPayoff.ts
 *
 * `BROWSER_CHECK_PORT=n` serves on n and the nine ports after it in turn (default: any free port), `BROWSER_CHECK_OUT=file.json` keeps the report, `SHOTS_DIR=dir` keeps screenshots, `SAMPLES=n` sets the number of
 * timing samples (default 7), `WEB_DIST_DIR` points at another build (to measure an earlier one), `MODES=in-realm`
 * measures one runtime only.
 */
import { execSync } from 'node:child_process'
import { gzipSync } from 'node:zlib'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { AddressInfo } from 'node:net'
import type * as Playwright from 'playwright-core'
import type { PluginManifest } from '@wickermoney/plugin-sdk'
import { buildApp } from '../../api/src/app.js'
import { loadConfig } from '../../api/src/config.js'
import { KyselyUnitOfWork } from '../../api/src/data/KyselyUnitOfWork.js'
import { configureTenantContext } from '../../api/src/db/configureTenantContext.js'
import { asPlugin, createDb } from '../../api/src/db/client.js'
import { BUNDLED_PLUGINS, IN_REALM_PLUGIN_IDS } from '../../api/src/plugins/bundled.js'
import { PluginService } from '../../api/src/plugins/service/PluginService.js'

const here = dirname(fileURLToPath(import.meta.url))
const dist = process.env['WEB_DIST_DIR'] ?? join(here, '..', 'dist')
const CHROMIUM = process.env['CHROMIUM_PATH'] ?? '/opt/pw-browsers/chromium'
const AXE = readFileSync(process.env['AXE_PATH'] ?? 'axe.min.js', 'utf8')
const SAMPLES = Number(process.env['SAMPLES'] ?? 7)
const SHOTS = process.env['SHOTS_DIR']
if (SHOTS !== undefined) mkdirSync(SHOTS, { recursive: true })
const ONLY = (process.env['ONLY'] ?? '').split(',').filter((s) => s !== '')
const wants = (group: string): boolean => ONLY.length === 0 || ONLY.includes(group)
const MODES = (process.env['MODES'] ?? 'in-realm,isolated').split(',')

const DEBT = 'wickermoney.debt-payoff'
const PAGE_PATH = `/p/${DEBT}/debt-payoff`
const API_BASE = `/api/v1/p/${DEBT}`
const PAGE_TITLE = 'Debt Payoff · Debt payoff'
const PERSONA = { email: 'household@seed.wickermoney.test', password: 'SeedHousehold!2026' }
/** Debts given to the persona, enough that the page frame is much taller than the window. */
const DEBT_COUNT = 14

type Mode = 'in-realm' | 'isolated'
interface Check { readonly name: string; readonly pass: boolean; readonly detail?: unknown }
const checks: Check[] = []
const check = (name: string, pass: boolean, detail?: unknown): void => {
  checks.push({ name, pass, ...(detail !== undefined ? { detail } : {}) })
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${pass || detail === undefined ? '' : `  ${JSON.stringify(detail)}`}`)
}
const note = (name: string, value: unknown): void => { console.log(`INFO  ${name}: ${JSON.stringify(value)}`) }
const report: Record<string, unknown> = {}
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const median = (xs: number[]): number => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? NaN

/** The bundled manifests, with Debt payoff in the page or in a frame. The allowlist is the host's, not the manifest's. */
function manifests(mode: Mode): PluginManifest[] {
  const set = IN_REALM_PLUGIN_IDS as Set<string>
  if (mode === 'in-realm') set.add(DEBT)
  else set.delete(DEBT)
  return [...BUNDLED_PLUGINS]
}

/** The next port to serve on: `BROWSER_CHECK_PORT` and the ones after it in turn (the check starts several servers, one after another), or any free port. */
let servers = 0
function nextPort(): number {
  const base = Number(process.env['BROWSER_CHECK_PORT'] ?? 0)
  return base === 0 ? 0 : base + (servers++ % 10)
}

async function startServer(mode: Mode) {
  const bundled = manifests(mode)
  const config = loadConfig({
    ...process.env, NODE_ENV: 'test', WEB_DIST_DIR: dist, LOG_LEVEL: 'silent',
    AUTH_RATE_LIMIT_MAX: '100000', AUTH_EMAIL_RATE_LIMIT_MAX: '100000',
  } as NodeJS.ProcessEnv)
  configureTenantContext(config.AUTH_SECRET)
  const db = createDb(config.DATABASE_URL, { max: config.DB_POOL_MAX, statementTimeoutMillis: config.DB_STATEMENT_TIMEOUT })
  const app = buildApp({ db, config, pluginOptions: { bundled } })
  await app.ready()
  await new PluginService(new KyselyUnitOfWork(db), { bundled }).seedBundled()
  await app.listen({ port: nextPort(), host: 'localhost' })
  const port = (app.server.address() as AddressInfo).port
  return { base: `http://localhost:${port}`, close: async () => { await app.close(); await db.destroy() } }
}

interface Session { readonly refresh: string; readonly access: string }

async function login(base: string, who: { email: string; password: string } = PERSONA): Promise<Session> {
  const res = await fetch(`${base}/api/v1/auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(who),
  })
  if (res.status !== 200) throw new Error(`login failed: ${res.status} ${await res.text()}`)
  const cookie = res.headers.getSetCookie().find((c) => c.startsWith('wickermoney_refresh='))
  if (cookie === undefined) throw new Error('no refresh cookie')
  const body = (await res.json()) as { accessToken?: string }
  return { refresh: cookie.split(';')[0]!.split('=')[1]!, access: body.accessToken ?? '' }
}

/** Calls the plugin's own routes as the person, the way the broker does for the frame. */
async function plugin(base: string, session: Session, method: string, path: string, body?: unknown): Promise<{ status: number; json: unknown }> {
  const res = await fetch(`${base}${API_BASE}${path}`, {
    method,
    headers: { authorization: `Bearer ${session.access}`, 'x-wickermoney-plugin': DEBT, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  })
  return { status: res.status, json: await res.json().catch(() => null) }
}

/** Removes every debt and lump sum of the persona (archived debts too), so a run starts and ends clean. */
async function clearDebts(base: string): Promise<void> {
  const s = await login(base)
  const list = (await plugin(base, s, 'GET', '/debts?includeArchived=true')).json as { debts?: Array<{ id: string }> } | null
  for (const d of list?.debts ?? []) await plugin(base, s, 'DELETE', `/debts/${d.id}`)
  const lumps = (await plugin(base, s, 'GET', '/lump-sums')).json as { lumpSums?: Array<{ id: string }> } | null
  for (const l of lumps?.lumpSums ?? []) await plugin(base, s, 'DELETE', `/lump-sums/${l.id}`)
  await plugin(base, s, 'PUT', '/settings', { extraPayment: '0', strategy: 'avalanche' })
}

async function seedDebts(base: string, count: number): Promise<void> {
  await clearDebts(base)
  const s = await login(base)
  for (let i = 0; i < count; i++) {
    const res = await plugin(base, s, 'POST', '/debts', {
      name: `Debt ${String(i + 1).padStart(2, '0')}`, balance: String(1200 + i * 350), apr: String(6 + (i % 9) * 2.5),
      minimumPayment: String(40 + i * 5),
    })
    if (res.status !== 200 && res.status !== 201) throw new Error(`seeding debt ${i}: ${res.status} ${JSON.stringify(res.json)}`)
  }
  await plugin(base, s, 'PUT', '/settings', { extraPayment: '150', strategy: 'avalanche' })
}

/** Every `securitypolicyviolation`, in the page and every frame, reported as a console message (the one channel out of an opaque frame). */
const RECORD = `(() => {
  document.addEventListener('securitypolicyviolation', (e) => {
    console.debug('__wm_csp__' + JSON.stringify({ directive: e.effectiveDirective, blocked: e.blockedURI, doc: location.pathname }))
  })
})()`

interface Opened {
  readonly browser: Playwright.Browser
  readonly ctx: Playwright.BrowserContext
  readonly page: Playwright.Page
  readonly problems: string[]
}

interface OpenOptions { width: number; height: number; scheme?: 'light' | 'dark'; who?: { email: string; password: string }; reducedMotion?: boolean }

async function open(pw: typeof Playwright, base: string, o: OpenOptions): Promise<Opened> {
  const browser = await pw.chromium.launch({ executablePath: CHROMIUM, args: ['--no-sandbox'] })
  const ctx = await browser.newContext({
    viewport: { width: o.width, height: o.height }, colorScheme: o.scheme ?? 'light',
    ...(o.reducedMotion === true ? { reducedMotion: 'reduce' as const } : {}),
  })
  // A refresh cookie is single-use (it rotates), so every context signs in itself.
  await ctx.addCookies([{ name: 'wickermoney_refresh', value: (await login(base, o.who)).refresh, url: base }])
  await ctx.addInitScript(RECORD)
  const page = await ctx.newPage()
  const problems: string[] = []
  page.on('console', (m) => {
    const text = m.text()
    if (m.type() === 'debug' && text.startsWith('__wm_csp__')) problems.push(`csp ${text.slice(10)}`)
    else if (m.type() === 'error') problems.push(`console.error ${text.slice(0, 200)}`)
  })
  page.on('pageerror', (e) => { problems.push(`pageerror ${e.message.slice(0, 200)}`) })
  // A request the browser cancelled because the person left the page it was for is not a failure.
  page.on('requestfailed', (r) => { if (r.failure()?.errorText !== 'net::ERR_ABORTED') problems.push(`requestfailed ${r.url()} ${r.failure()?.errorText ?? ''}`) })
  return { browser, ctx, page, problems }
}

/** The frame document of the page frame, once it exists. */
function pageFrame(page: Playwright.Page): Playwright.Frame | undefined {
  return page.frames().find((f) => f !== page.mainFrame() && f.url().includes('/plugin-frame') && f.url().includes('kind=page'))
}

/**
 * Waits until the page has loaded its debts, in the page (in-realm) or in the frame, and returns the frame that holds
 * it. With `chart`, until the payoff chart is drawn too (the page has debts in the plan).
 */
async function waitForPage(page: Playwright.Page, mode: Mode, chart = true, timeout = 30_000): Promise<Playwright.Frame> {
  const t0 = Date.now()
  for (;;) {
    const f = mode === 'isolated' ? pageFrame(page) : page.mainFrame()
    if (f !== undefined && (await f.evaluate((withChart) => {
      const root = document.querySelector('.dp')
      if (root === null || root.textContent?.includes('Loading your debts') === true || root.textContent?.includes('Working out the plan') === true) return false
      return !withChart || document.querySelector('.dp-chart svg') !== null
    }, chart).catch(() => false))) return f
    if (Date.now() - t0 > timeout) throw new Error(`the Debt payoff page did not load (${mode})`)
    await sleep(30)
  }
}

async function dismissWizard(page: Playwright.Page): Promise<void> {
  await page.waitForSelector('.wiz', { timeout: 1500 }).then(() => page.keyboard.press('Escape')).catch(() => undefined)
}

async function gotoPage(opened: Opened, base: string, mode: Mode, chart = true, path = PAGE_PATH): Promise<Playwright.Frame> {
  await opened.page.goto(`${base}${path}`)
  await dismissWizard(opened.page)
  return waitForPage(opened.page, mode, chart)
}

const shot = async (page: Playwright.Page, name: string): Promise<void> => {
  if (SHOTS !== undefined) await page.screenshot({ path: join(SHOTS, `${name}.png`), fullPage: false }).catch(() => undefined)
}

// ---------------------------------------------------------------------------
// helpers shared by the groups
// ---------------------------------------------------------------------------

/** One request the broker made for the frame, as the browser saw it. */
interface Call { readonly method: string; readonly path: string; readonly bytes: number; status: number; readonly body: unknown }

/** Records the plugin's own API calls (`/api/v1/p/<id>/...`): the frame's, since only the host's broker can make them. */
function trackCalls(page: Playwright.Page): Call[] {
  const calls: Call[] = []
  const byRequest = new Map<Playwright.Request, Call>()
  page.on('request', (r) => {
    const u = new URL(r.url())
    if (!u.pathname.startsWith(API_BASE)) return
    const text = r.postData()
    let body: unknown = text
    try { if (text !== null) body = JSON.parse(text) } catch { /* not JSON: keep the text */ }
    const call: Call = { method: r.method(), path: `${u.pathname.slice(API_BASE.length)}${u.search}`, bytes: text === null ? 0 : Buffer.byteLength(text), status: 0, body }
    calls.push(call)
    byRequest.set(r, call)
  })
  page.on('response', (res) => { const c = byRequest.get(res.request()); if (c !== undefined) c.status = res.status() })
  return calls
}
const writes = (calls: Call[]): Call[] => calls.filter((c) => c.method !== 'GET')
const lastWrite = (calls: Call[]): Call | undefined => writes(calls).at(-1)
/** Waits until the newest write has been answered. */
const landed = async (calls: Call[]): Promise<void> => { const t0 = Date.now(); while (Date.now() - t0 < 6000 && (lastWrite(calls)?.status ?? 1) === 0) await sleep(40) }

async function eventually<T>(read: () => Promise<T>, ok: (v: T) => boolean, ms = 6000): Promise<T> {
  const t0 = Date.now()
  let v = await read()
  while (!ok(v) && Date.now() - t0 < ms) { await sleep(60); v = await read() }
  return v
}

/** A loan and a credit card account for the persona to link debts to, made once and found again by name. */
async function ensureAccounts(base: string): Promise<{ loan: string; card: string; loanName: string; cardName: string }> {
  const s = await login(base)
  const headers = { authorization: `Bearer ${s.access}`, 'content-type': 'application/json' }
  const list = (await (await fetch(`${base}/api/v1/accounts`, { headers })).json()) as Array<{ id: string; name: string }>
  const find = async (name: string, accountType: string): Promise<string> => {
    const found = list.find((a) => a.name === name)
    if (found !== undefined) return found.id
    const res = await fetch(`${base}/api/v1/accounts`, { method: 'POST', headers, body: JSON.stringify({ name, accountType, initialBalance: '0.00' }) })
    if (res.status !== 201) throw new Error(`account ${name}: ${res.status} ${await res.text()}`)
    return ((await res.json()) as { id: string }).id
  }
  const loanName = 'P3c check loan'
  const cardName = 'P3c check card'
  return { loan: await find(loanName, 'loan'), card: await find(cardName, 'credit_card'), loanName, cardName }
}

/** Fills the debt dialog's text fields; a field left out is not touched. */
async function fillDebt(dialog: Playwright.Locator, v: { name?: string; balance?: string; apr?: string; minimum?: string; extra?: string }): Promise<void> {
  if (v.name !== undefined) await dialog.getByLabel('Name', { exact: true }).fill(v.name)
  if (v.balance !== undefined) await dialog.getByLabel('Balance', { exact: true }).fill(v.balance)
  if (v.apr !== undefined) await dialog.getByLabel('Interest rate', { exact: false }).fill(v.apr)
  if (v.minimum !== undefined) await dialog.getByLabel('Minimum payment', { exact: false }).fill(v.minimum)
  if (v.extra !== undefined) await dialog.getByLabel('Extra each month toward this debt', { exact: false }).fill(v.extra)
}

// ---------------------------------------------------------------------------
// load
// ---------------------------------------------------------------------------

/** The widget's frame, once it exists. */
function widgetFrame(page: Playwright.Page): Playwright.Frame | undefined {
  return page.frames().find((f) => f !== page.mainFrame() && f.url().includes('kind=widget') && f.url().includes('DebtFreeWidget'))
}

async function loadChecks(pw: typeof Playwright, base: string): Promise<void> {
  await seedDebts(base, 3)
  const o = await open(pw, base, { width: 1280, height: 900 })
  try {
    const calls = trackCalls(o.page)
    const frame = await gotoPage(o, base, 'isolated')
    const iframes = await o.page.locator('iframe').count()
    check('load: one iframe on the page, for the page', iframes === 1, iframes)
    const el = o.page.locator(`iframe[title="${PAGE_TITLE}"]`)
    check('load: the iframe is titled "<plugin name> · <page title>"', (await el.count()) === 1)
    check('load: sandbox is exactly allow-scripts', (await el.getAttribute('sandbox')) === 'allow-scripts', await el.getAttribute('sandbox'))
    check('load: the frame document is the plugin frame, kind=page, module DebtPayoffPage', frame.url().includes('/plugin-frame#') && frame.url().includes('kind=page') && frame.url().includes('module=.%2FDebtPayoffPage'), frame.url())
    check('load: the frame document has an opaque origin', (await frame.evaluate(() => location.origin === 'null' || window.origin === 'null')) === true)
    check('load: the page heading is in the frame', (await frame.locator('h1').allTextContents()).join() === 'Debt payoff')
    check('load: the host shows the frame (visible) and no spinner or alert is left', (await el.evaluate((e) => (e as HTMLElement).style.visibility)) === 'visible' && (await o.page.locator('.plugin-frame__status').count()) === 0)
    check('load: the plugin\'s styles reached the frame (a swatch is drawn)', (await frame.evaluate(() => { const s = document.querySelector('.dp-swatch'); return s !== null && getComputedStyle(s).width === '10px' })) === true)
    await sleep(800)
    check('load: no console error, failed request or CSP violation', o.problems.length === 0, o.problems)
    const reads = calls.filter((c) => c.method === 'GET').map((c) => c.path.replace(/\?.*/, ''))
    note('requests the broker made for the page at load', calls.map((c) => `${c.method} ${c.path} ${c.status}`))
    check('load: the page reads settings, debts, suggestions, lump sums and the plan, and nothing else', JSON.stringify([...new Set(reads)].sort()) === JSON.stringify(['/account-suggestions', '/debts', '/lump-sums', '/plan', '/settings']), reads)
    check('load: every one of them answered 200', calls.every((c) => c.status === 200), calls)
    await shot(o.page, 'load-desktop')
  } finally { await o.browser.close() }

  // The widget on the dashboard.
  const w = await open(pw, base, { width: 1280, height: 2400 })
  try {
    await w.page.goto(`${base}/`)
    await dismissWizard(w.page)
    const f = await (async () => { for (let i = 0; i < 300; i++) { const x = widgetFrame(w.page); if (x !== undefined && (await x.evaluate(() => document.querySelector('.dpw') !== null).catch(() => false))) return x; await sleep(50) } return undefined })()
    check('load: the Debt-free date widget runs in a widget frame and draws', f !== undefined)
    if (f !== undefined) {
      const iframe = w.page.locator('iframe[title="Debt Payoff · Debt-free date"]')
      check('load: widget frame is titled and sandboxed', (await iframe.count()) === 1 && (await iframe.getAttribute('sandbox')) === 'allow-scripts')
      const text = await f.locator('.dpw').innerText()
      note('widget text', text.replace(/\s+/g, ' ').slice(0, 160))
      check('load: the widget shows the debt-free date (once, under the host\'s title) and the next debt', /\d{2}-\d{2}-\d{4}/.test(text) && !/Debt-free date/.test(text) && /Next in line/.test(text) && /Debt 0\d/.test(text), text)
      await f.getByRole('button', { name: 'Open debt payoff' }).click()
      await w.page.waitForURL(`**${PAGE_PATH}`)
      check('load: "Open debt payoff" in the widget moves the host to the page (ctx.navigate)', new URL(w.page.url()).pathname === PAGE_PATH)
      const page = await waitForPage(w.page, 'isolated')
      check('load: and the page frame is there', (await page.locator('h1').allTextContents()).join() === 'Debt payoff')
    }
    await sleep(500)
    check('load: no console error, failed request or CSP violation on the dashboard and after', w.problems.length === 0, w.problems)
  } finally { await w.browser.close() }
}

// ---------------------------------------------------------------------------
// writes
// ---------------------------------------------------------------------------

async function writeChecks(pw: typeof Playwright, base: string): Promise<void> {
  const accounts = await ensureAccounts(base)
  await clearDebts(base)
  const o = await open(pw, base, { width: 1280, height: 900 })
  try {
    const calls = trackCalls(o.page)
    const frame = await gotoPage(o, base, 'isolated', false)
    const dialog = frame.getByRole('dialog')
    const row = (name: string): Playwright.Locator => frame.locator('.dp-debts tbody tr').filter({ hasText: name })
    const closed = async (): Promise<boolean> => (await frame.getByRole('dialog').count()) === 0

    // 1. Create, from an account, with an extra for this debt.
    check('writes: with no debts the page says so and offers the linked accounts', (await frame.getByText('No debts yet').count()) === 1 && (await frame.getByRole('button', { name: `Add ${accounts.loanName}` }).count()) === 1)
    await frame.getByRole('button', { name: `Add ${accounts.loanName}` }).click()
    await dialog.waitFor()
    check('writes: the dialog starts from the account (name filled, account chosen)', (await dialog.getByLabel('Name', { exact: true }).inputValue()) === accounts.loanName && (await dialog.getByLabel('Linked account', { exact: false }).inputValue()) === accounts.loan)
    await fillDebt(dialog, { balance: '12000', apr: '6.5', minimum: '250', extra: '100' })
    await dialog.getByRole('button', { name: 'Add debt' }).click()
    await eventually(async () => closed(), (v) => v)
    const created = calls.find((c) => c.method === 'POST' && c.path === '/debts')
    check('writes: create (POST /debts) with accountId and extraPayment went through the broker and answered 200', created !== undefined && created.status === 200 && (created.body as Record<string, unknown>)['extraPayment'] === '100' && (created.body as Record<string, unknown>)['accountId'] === accounts.loan, created)
    check('writes: the dialog closed and the debt is in the list with its extra', (await row(accounts.loanName).count()) === 1 && /100/.test(await row(accounts.loanName).innerText()), { rows: await row(accounts.loanName).count(), text: await row(accounts.loanName).first().innerText().catch(() => null) })
    await waitForPage(o.page, 'isolated')

    // 2. Create a second debt, no extra (sent as "0").
    await frame.getByRole('button', { name: 'Add a debt' }).click()
    await dialog.waitFor()
    await fillDebt(dialog, { name: 'Card B', balance: '3000', apr: '24.99', minimum: '90' })
    await dialog.getByRole('button', { name: 'Add debt' }).click()
    await eventually(async () => closed(), (v) => v)
    const second = calls.filter((c) => c.method === 'POST' && c.path === '/debts').at(-1)
    check('writes: a blank extra is sent as "0"', (second?.body as Record<string, unknown>)['extraPayment'] === '0' && second?.status === 200, second)
    await eventually(async () => row('Card B').count(), (n) => n === 1)

    // 3. The form checks first: nothing is sent for a bad amount, and the problem is on its field.
    const before = calls.length
    await frame.getByRole('button', { name: 'Add a debt' }).click()
    await dialog.waitFor()
    await fillDebt(dialog, { name: 'Bad', balance: 'abc', apr: '5', minimum: '10', extra: '1,00' })
    await dialog.getByRole('button', { name: 'Add debt' }).click()
    await sleep(300)
    check('writes: a bad amount is refused on its field before any request (balance and extra)', (await dialog.locator('.wm-field__error').allTextContents()).length === 2 && calls.length === before, { errors: await dialog.locator('.wm-field__error').allTextContents(), sent: calls.slice(before) })
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await eventually(async () => closed(), (v) => v)

    // 4. Update with extraPayment.
    await row('Card B').getByRole('button', { name: 'Actions for Card B' }).click()
    await frame.getByRole('menuitem', { name: 'Edit' }).click()
    await dialog.waitFor()
    await fillDebt(dialog, { extra: '60' })
    await dialog.getByRole('button', { name: 'Save changes' }).click()
    await eventually(async () => closed(), (v) => v)
    const upd = lastWrite(calls)
    check('writes: update (PUT /debts/:id) with extraPayment went through the broker', upd?.method === 'PUT' && /^\/debts\/[0-9a-f-]{36}$/.test(upd.path) && (upd.body as Record<string, unknown>)['extraPayment'] === '60' && upd.status === 200, upd)
    check('writes: the list shows the new extra', /60/.test(await eventually(async () => row('Card B').innerText(), (t) => /60/.test(t))))

    // 5. The "In plan" switch, saved at once.
    const sw = row('Card B').getByRole('switch', { name: /Include Card B in the payoff plan/ })
    await sw.click()
    await eventually(async () => lastWrite(calls)?.body, (b) => JSON.stringify(b) === '{"included":false}')
    await landed(calls)
    const off = lastWrite(calls)
    check('writes: the toggle sends {"included":false} (PUT) and nothing else', off?.method === 'PUT' && JSON.stringify(off.body) === '{"included":false}' && off.status === 200, off)
    check('writes: the row says Not in plan, and the page says so', /Not in plan/.test(await eventually(async () => row('Card B').innerText(), (t) => /Not in plan/.test(t))))
    await sw.click()
    await eventually(async () => JSON.stringify(lastWrite(calls)?.body), (b) => b === '{"included":true}')
    await landed(calls)
    check('writes: and back: {"included":true}', JSON.stringify(lastWrite(calls)?.body) === '{"included":true}' && lastWrite(calls)?.status === 200)
    const toggleBytes = off?.bytes ?? 0

    // 6. Strategy and the extra for all debts (the settings), and the field problem there.
    // The PUT is held open while the toggle is read: the pressed button keeps focus (`aria-disabled`, not `disabled`,
    // which would drop focus to <body> inside the frame), its sibling is busy the same way and ignores a click, and
    // the request is sent once.
    let releaseSettings: () => void = () => undefined
    const settingsHeld = new Promise<void>((resolve) => { releaseSettings = resolve })
    let settingsPuts = 0
    const settingsUrl = `**${API_BASE}/settings`
    await o.page.route(settingsUrl, async (route) => {
      if (route.request().method() === 'PUT') { settingsPuts += 1; await settingsHeld }
      await route.continue().catch(() => undefined)
    })
    await frame.getByRole('button', { name: 'Snowball' }).click()
    await eventually(async () => settingsPuts, (n) => n === 1)
    const held = await frame.evaluate(() => {
      const a = document.activeElement as HTMLButtonElement | null
      return { label: a?.textContent ?? '', aria: a?.getAttribute('aria-disabled') ?? null, disabled: a?.disabled ?? null, all: [...document.querySelectorAll<HTMLButtonElement>('.dp-seg__btn')].map((b) => ({ aria: b.getAttribute('aria-disabled'), disabled: b.disabled })) }
    })
    check('busy: while the strategy request runs, focus stays on the Snowball button in the frame', held.label.trim() === 'Snowball', held)
    check('busy: all three strategy buttons (Avalanche, Snowball, Custom order) are aria-disabled and none is disabled', held.all.length === 3 && held.all.every((b) => b.aria === 'true' && b.disabled === false), held)
    await frame.getByRole('button', { name: 'Avalanche' }).click({ force: true })
    await sleep(250)
    check('busy: a click on the other strategy meanwhile sends nothing', settingsPuts === 1, settingsPuts)
    releaseSettings()
    await eventually(async () => lastWrite(calls)?.path, (p) => p === '/settings')
    await landed(calls)
    await o.page.unroute(settingsUrl)
    // (The forced click on Avalanche moved focus there, as any press on a button does; what matters is that focus is still
    // on a strategy button, not on <body>.)
    check('busy: when it is over the buttons are usable again and focus is still on a strategy button', await frame.evaluate(() => { const a = document.activeElement; return a?.classList.contains('dp-seg__btn') === true && [...document.querySelectorAll('.dp-seg__btn')].every((b) => !b.hasAttribute('aria-disabled')) }))
    check('writes: choosing Snowball is PUT /settings {"strategy":"snowball"}', lastWrite(calls)?.path === '/settings' && JSON.stringify(lastWrite(calls)?.body) === '{"strategy":"snowball"}' && lastWrite(calls)?.status === 200, lastWrite(calls))
    const extraField = frame.getByLabel('Extra each month, all debts')
    check('writes: the shared extra is labelled "Extra each month, all debts"', (await extraField.count()) === 1)
    await extraField.fill('75')
    await frame.getByRole('button', { name: 'Update plan' }).click()
    await eventually(async () => JSON.stringify(lastWrite(calls)?.body), (b) => b === '{"extraPayment":"75"}')
    await landed(calls)
    check('writes: Update plan is PUT /settings {"extraPayment":"75"}', JSON.stringify(lastWrite(calls)?.body) === '{"extraPayment":"75"}' && lastWrite(calls)?.status === 200, lastWrite(calls))
    await sleep(400)
    const n = calls.length
    await extraField.fill('seventy')
    await frame.getByRole('button', { name: 'Update plan' }).click()
    await sleep(300)
    check('writes: a bad shared extra is refused on its field and nothing is sent', (await frame.locator('.dp-extra .wm-field__error').count()) === 1 && calls.length === n, await frame.locator('.dp-extra .wm-field__error').allTextContents())
    await extraField.fill('75')

    // 7. A problem only the server can see, on its field, through the broker: the account was linked by someone else
    //    after the dialog read the suggestions.
    await frame.getByRole('button', { name: 'Add a debt' }).click()
    await dialog.waitFor()
    const s = await login(base)
    const raced = await plugin(base, s, 'POST', '/debts', { name: 'Raced', balance: '500', apr: '10', minimumPayment: '25', accountId: accounts.card })
    check('writes: (setup) the other writer linked the card account', raced.status === 200 || raced.status === 201, raced)
    // The select was filled from suggestions read before; add the stale option the way the page would have had it.
    await dialog.getByLabel('Linked account', { exact: false }).evaluate((sel, id) => { const opt = document.createElement('option'); opt.value = id as string; opt.textContent = 'Stale card'; (sel as HTMLSelectElement).append(opt) }, accounts.card)
    await fillDebt(dialog, { name: 'Late', balance: '800', apr: '9', minimum: '30' })
    await dialog.getByLabel('Linked account', { exact: false }).selectOption(accounts.card)
    await dialog.getByRole('button', { name: 'Add debt' }).click()
    const fieldErr = await eventually(async () => dialog.locator('.wm-field__error').allTextContents(), (t) => t.length > 0)
    const conflict = lastWrite(calls)
    check('writes: the server\'s 409 reaches the field it is about (accountId), with its own words', conflict?.status === 409 && fieldErr.join('|') === 'That account already has a debt.', { conflict, fieldErr })
    check('writes: and the dialog stays open, with focus on that field', (await dialog.count()) === 1 && (await frame.evaluate(() => document.activeElement?.tagName)) === 'SELECT')
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await eventually(async () => closed(), (v) => v)

    // 8. Archive.
    await row('Card B').getByRole('button', { name: 'Actions for Card B' }).click()
    await frame.getByRole('menuitem', { name: 'Edit' }).click()
    await dialog.waitFor()
    await dialog.getByRole('checkbox', { name: /Archive this debt/ }).check()
    await dialog.getByRole('button', { name: 'Save changes' }).click()
    await eventually(async () => closed(), (v) => v)
    const arch = lastWrite(calls)
    check('writes: archive is PUT /debts/:id with archived:true', arch?.method === 'PUT' && (arch.body as Record<string, unknown>)['archived'] === true && arch.status === 200, arch)
    check('writes: the archived debt leaves the list', (await eventually(async () => row('Card B').count(), (c) => c === 0)) === 0)
    await frame.getByRole('checkbox', { name: 'Show archived' }).check()
    check('writes: and "Show archived" brings it back (GET /debts?includeArchived=true)', (await eventually(async () => row('Card B').count(), (c) => c === 1)) === 1 && calls.some((c) => c.path.startsWith('/debts?includeArchived=true') && c.status === 200))
    await frame.getByRole('checkbox', { name: 'Show archived' }).uncheck()

    // 9. Delete, with the confirmation inside the dialog.
    await row(accounts.loanName).waitFor()
    await sleep(400)
    await row(accounts.loanName).getByRole('button', { name: `Actions for ${accounts.loanName}` }).click()
    await frame.getByRole('menuitem', { name: 'Edit' }).click()
    await dialog.waitFor()
    await dialog.getByRole('button', { name: 'Remove this debt' }).click()
    check('writes: removing asks first (nothing sent yet)', (await dialog.getByRole('button', { name: 'Yes, remove it' }).count()) === 1 && lastWrite(calls)?.method !== 'DELETE')
    await dialog.getByRole('button', { name: 'Yes, remove it' }).click()
    await eventually(async () => closed(), (v) => v)
    const del = lastWrite(calls)
    check('writes: delete is DELETE /debts/:id through the broker', del?.method === 'DELETE' && /^\/debts\/[0-9a-f-]{36}$/.test(del.path) && del.status === 200 || del?.status === 204, del)
    check('writes: and the debt is gone', (await eventually(async () => row(accounts.loanName).count(), (c) => c === 0)) === 0)

    // 10. A problem with no field: the limit of 50 debts (409 too_many_debts), shown on the form.
    const filler = (await plugin(base, s, 'GET', '/debts')).json as { debts: Array<{ id: string; archived: boolean }> }
    const active = filler.debts.filter((d) => !d.archived).length
    for (let i = active; i < 50; i++) await plugin(base, s, 'POST', '/debts', { name: `Filler ${i}`, balance: '10', apr: '1', minimumPayment: '1' })
    await o.page.reload()
    await dismissWizard(o.page)
    const f2 = await waitForPage(o.page, 'isolated', false)
    await f2.getByRole('button', { name: 'Add a debt' }).click()
    const d2 = f2.getByRole('dialog')
    await d2.waitFor()
    await fillDebt(d2, { name: 'One too many', balance: '10', apr: '1', minimum: '1' })
    await d2.getByRole('button', { name: 'Add debt' }).click()
    const formErr = await eventually(async () => d2.locator('.wm-form-error, [role="alert"]').allTextContents(), (t) => t.some((x) => /up to 50 debts/.test(x)))
    check('writes: the limit (409 too_many_debts) shows its own message on the form, through the broker', formErr.some((x) => /up to 50 debts/.test(x)) && calls.filter((c) => c.method === 'POST' && c.path === '/debts').at(-1)?.status === 409, formErr)

    const all = writes(calls)
    note('writes made through the broker', all.map((c) => `${c.method} ${c.path} ${c.bytes}B -> ${c.status}`))
    const max = Math.max(...all.map((c) => c.bytes))
    report['writes'] = { count: all.length, methods: [...new Set(all.map((c) => c.method))], maxBodyBytes: max, toggleBytes }
    check('writes: every write was a plain POST, PUT or DELETE under the plugin\'s own path', all.every((c) => ['POST', 'PUT', 'DELETE'].includes(c.method)) && calls.every((c) => c.path.startsWith('/')))
    check(`writes: the largest body is ${max} bytes, far below the broker's 256 KiB cap (262 144)`, max < 4096, max)
    check('writes: no console error or CSP violation through all of it', o.problems.filter((p) => !/409/.test(p)).length === 0, o.problems)
  } finally { await o.browser.close(); await clearDebts(base) }
}

// ---------------------------------------------------------------------------
// dialog
// ---------------------------------------------------------------------------

interface Geometry { readonly iframeTop: number; readonly iframeLeft: number; readonly iframeW: number; readonly iframeH: number; readonly scrollY: number }

/** Where an element of the page is, in window coordinates, whether the frame is in the flow or lifted. */
async function windowRect(page: Playwright.Page, frame: Playwright.Frame, selector: string, nth = 0): Promise<{ top: number; left: number; width: number; height: number }> {
  const inner = await frame.locator(selector).nth(nth).evaluate((e) => { const r = e.getBoundingClientRect(); return { top: r.top, left: r.left, width: r.width, height: r.height } })
  const box = await page.locator('iframe').evaluate((e) => { const r = e.getBoundingClientRect(); return { top: r.top, left: r.left } })
  return { top: Math.round((box.top + inner.top) * 10) / 10, left: Math.round((box.left + inner.left) * 10) / 10, width: inner.width, height: inner.height }
}

async function hostGeometry(page: Playwright.Page): Promise<Geometry> {
  return page.evaluate(() => { const r = document.querySelector('iframe')!.getBoundingClientRect(); return { iframeTop: r.top, iframeLeft: r.left, iframeW: r.width, iframeH: r.height, scrollY: window.scrollY } })
}

/** What is at a point of the window: 'iframe', or the host element's class or tag. */
async function atPoint(page: Playwright.Page, x: number, y: number): Promise<string> {
  return page.evaluate(([px, py]) => { const el = document.elementFromPoint(px as number, py as number); return el === null ? 'none' : el.tagName === 'IFRAME' ? 'iframe' : `${el.tagName.toLowerCase()}.${el.className}` }, [x, y] as const)
}

async function dialogChecks(pw: typeof Playwright, base: string): Promise<void> {
  await seedDebts(base, DEBT_COUNT)
  const o = await open(pw, base, { width: 1280, height: 700 })
  try {
    const frame = await gotoPage(o, base, 'isolated')
    await sleep(500)
    const page = o.page
    const rows: Record<string, unknown> = {}

    // The problem, reproduced and measured before anything is opened: the frame is taller than the window.
    const g0 = await hostGeometry(page)
    check('dialog: the page frame is much taller than the window (so the reproduction is meaningful)', g0.iframeH > 2 * 700, g0)
    const fixedInFrame = await frame.evaluate(() => { const d = document.createElement('div'); d.style.cssText = 'position:fixed;top:50%;left:50%;width:10px;height:10px'; document.body.append(d); const t = d.getBoundingClientRect().top; d.remove(); return Math.round(t) })
    note('a position:fixed, top:50% element in this frame is at frame y', fixedInFrame)
    rows['fixedTop50InFrame'] = fixedInFrame

    // Open the dialog for the last debt, with the window scrolled to it.
    const edit = frame.getByRole('button', { name: 'Actions for Debt 14' })
    await edit.scrollIntoViewIfNeeded()
    await sleep(300)
    const opener = await windowRect(page, frame, 'button[aria-label="Actions for Debt 14"]')
    const swatch = await windowRect(page, frame, '.dp-debts tbody tr', 3)
    const before = await hostGeometry(page)
    check('dialog: the window is scrolled well down the page when it opens (the case that was broken)', before.scrollY > 300, before)
    await edit.click()
    await frame.getByRole('menuitem', { name: 'Edit' }).click()
    const dlg = frame.getByRole('dialog')
    await dlg.waitFor()
    await eventually(async () => page.locator('.plugin-frame').getAttribute('data-lifted'), (v) => v === 'true')
    await sleep(200)
    const open = await hostGeometry(page)
    const dr = await windowRect(page, frame, 'dialog')
    const win = await page.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight }))
    rows['open'] = { before, open, dialog: dr, win }
    note('window and iframe before / while open, and the dialog in window coordinates', { before, open, dialog: dr, win })
    check('dialog: opening it does not move the window (scroll position kept)', open.scrollY === before.scrollY, { before: before.scrollY, open: open.scrollY })
    check('dialog: the dialog fills the window\'s height, from its top to its bottom', Math.abs(dr.top - 0) <= 1 && Math.abs(dr.height - win.h) <= 1, dr)
    check('dialog: and sits at the window\'s right edge (a drawer, as for the app\'s own dialogs)', Math.abs(dr.left + dr.width - win.w) <= 1, dr)
    check('dialog: the lifted frame does not cover the sidebar (starts at the sidebar\'s edge)', Math.abs(open.iframeLeft - 208) <= 1 && open.iframeTop === 0, open)
    const swatchOpen = await windowRect(page, frame, '.dp-debts tbody tr', 3)
    check('dialog: the page behind stays where it was on screen (a row moves by at most 1 px)', Math.abs(swatchOpen.top - swatch.top) <= 1 && Math.abs(swatchOpen.left - swatch.left) <= 1 && Math.abs(swatchOpen.width - swatch.width) <= 1, { before: swatch, open: swatchOpen })
    const openerOpen = await windowRect(page, frame, 'button[aria-label="Actions for Debt 14"]')
    check('dialog: the button that opened it is where it was', Math.abs(openerOpen.top - opener.top) <= 1 && Math.abs(openerOpen.left - opener.left) <= 1, { before: opener, open: openerOpen })
    check('dialog: the first field has focus', (await frame.evaluate(() => document.activeElement?.closest('dialog') !== null && document.activeElement?.tagName === 'INPUT')) === true)

    // What the lifted layer covers.
    const navLink = await page.locator('nav a[href="/accounts"]').first().evaluate((e) => { const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })
    check('dialog: the navigation link still receives its own clicks while the dialog is open', (await atPoint(page, navLink.x, navLink.y)).startsWith('a.'), await atPoint(page, navLink.x, navLink.y))
    check('dialog: the lifted frame covers the content area (a point in it is the frame)', (await atPoint(page, 600, 300)) === 'iframe')
    // Scroll lock: wheel over the dialog and over the dimmed page.
    await page.mouse.move(1000, 300)
    await page.mouse.wheel(0, 600)
    await sleep(200)
    await page.mouse.move(500, 300)
    await page.mouse.wheel(0, 600)
    await sleep(200)
    const afterWheel = await hostGeometry(page)
    check('dialog: the window does not scroll while the dialog is open (wheel over the drawer and over the page behind)', afterWheel.scrollY === before.scrollY, afterWheel)
    const bodyScroll = await dlg.locator('.wm-dialog__body').evaluate((e) => ({ top: e.scrollTop, can: e.scrollHeight > e.clientHeight }))
    note('the dialog body scrolls on its own', bodyScroll)
    await shot(page, 'dialog-open-desktop')

    // Keyboard: Tab stays inside, Shift+Tab stays inside, a long run of Tabs.
    const seen: string[] = []
    const where = async (): Promise<string> => {
      const host = await page.evaluate(() => { const a = document.activeElement; return a === null || a === document.body ? 'body' : a.tagName === 'IFRAME' ? 'iframe' : `host:${a.tagName.toLowerCase()}` })
      if (host !== 'iframe') return host
      return frame.evaluate(() => { const a = document.activeElement; if (a === null || a === document.body) return 'frame:body'; return a.closest('dialog') === null ? `frame-outside:${a.tagName}` : `dialog:${a.tagName}${a.getAttribute('aria-label') ? `[${a.getAttribute('aria-label')}]` : ''}` })
    }
    for (let i = 0; i < 24; i++) { await page.keyboard.press('Tab'); await sleep(40); seen.push(await where()) }
    const escaped = seen.filter((s) => !s.startsWith('dialog:'))
    note('24 Tab presses from the first field: where focus was', seen)
    rows['tabInDialog'] = seen
    check('dialog: Tab keeps focus inside the dialog (24 presses)', escaped.length === 0, escaped)
    const back: string[] = []
    for (let i = 0; i < 24; i++) { await page.keyboard.press('Shift+Tab'); await sleep(40); back.push(await where()) }
    check('dialog: Shift+Tab keeps focus inside the dialog (24 presses)', back.every((s) => s.startsWith('dialog:')), back.filter((s) => !s.startsWith('dialog:')))

    // Escape: closes, the frame is put back, scroll position and focus return.
    await page.keyboard.press('Escape')
    await eventually(async () => page.locator('.plugin-frame').getAttribute('data-lifted'), (v) => v === null)
    await sleep(300)
    const after = await hostGeometry(page)
    const afterOpener = await windowRect(page, frame, 'button[aria-label="Actions for Debt 14"]')
    const lock = await page.evaluate(() => document.documentElement.hasAttribute('data-wm-frame-modal'))
    check('dialog: Escape closes it and the frame goes back into the flow, as tall and as far down as before', (await frame.getByRole('dialog').count()) === 0 && Math.abs(after.iframeTop - before.iframeTop) <= 1 && Math.abs(after.iframeH - before.iframeH) <= 1 && Math.abs(after.iframeLeft - before.iframeLeft) <= 1, { before, after })
    check('dialog: the window is where the person left it, and scrolling works again', after.scrollY === before.scrollY && !lock, { after, lock })
    check('dialog: the page did not move on close (the button is where it was)', Math.abs(afterOpener.top - opener.top) <= 1 && Math.abs(afterOpener.left - opener.left) <= 1, { before: opener, after: afterOpener })
    check('dialog: focus went back to the button that opened it', (await frame.evaluate(() => document.activeElement?.getAttribute('aria-label'))) === 'Actions for Debt 14')
    await page.mouse.move(600, 300)
    // Up, not down: with the what-if folded the page may already be at its end.
    await page.mouse.wheel(0, -200)
    await sleep(200)
    check('dialog: the window scrolls again after it closes', (await hostGeometry(page)).scrollY !== before.scrollY)
    await page.evaluate((y) => window.scrollTo(0, y), before.scrollY)

    // Click outside the drawer (on the dimmed page) closes it; the close button closes it.
    await edit.click()
    await frame.getByRole('menuitem', { name: 'Edit' }).click()
    await dlg.waitFor()
    await eventually(async () => page.locator('.plugin-frame').getAttribute('data-lifted'), (v) => v === 'true')
    await sleep(450)
    await page.mouse.click(500, 300)
    await eventually(async () => frame.getByRole('dialog').count(), (c) => c === 0)
    await eventually(async () => page.locator('.plugin-frame').getAttribute('data-lifted'), (v) => v === null)
    check('dialog: a click on the dimmed page behind the drawer closes it', (await frame.getByRole('dialog').count()) === 0 && (await page.locator('.plugin-frame').getAttribute('data-lifted')) === null)
    await edit.click()
    await frame.getByRole('menuitem', { name: 'Edit' }).click()
    await dlg.waitFor()
    await dlg.getByRole('button', { name: 'Close' }).click()
    await eventually(async () => page.locator('.plugin-frame').getAttribute('data-lifted'), (v) => v === null)
    check('dialog: the Close button closes it and puts the frame back', (await page.locator('.plugin-frame').getAttribute('data-lifted')) === null)

    // The in-dialog confirmation, then a real delete from the lifted frame, through to the list.
    await edit.click()
    await frame.getByRole('menuitem', { name: 'Edit' }).click()
    await dlg.waitFor()
    await dlg.getByRole('button', { name: 'Remove this debt' }).click()
    const confirmFocus = await eventually(async () => frame.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? ''), (l) => l.startsWith('Remove '))
    check('dialog: the remove confirmation takes focus inside the dialog', confirmFocus === 'Remove Debt 14', confirmFocus)
    await dlg.getByRole('button', { name: 'Keep it' }).click()
    check('dialog: "Keep it" puts focus back on "Remove this debt"', (await eventually(async () => frame.evaluate(() => document.activeElement?.textContent ?? ''), (t) => t === 'Remove this debt')) === 'Remove this debt')
    await page.keyboard.press('Escape')
    await eventually(async () => page.locator('.plugin-frame').getAttribute('data-lifted'), (v) => v === null)

    // The theme, switched from the host's own control while the dialog is open.
    await edit.click()
    await frame.getByRole('menuitem', { name: 'Edit' }).click()
    await dlg.waitFor()
    await eventually(async () => page.locator('.plugin-frame').getAttribute('data-lifted'), (v) => v === 'true')
    const dlgBg = async (): Promise<string> => frame.evaluate(() => getComputedStyle(document.querySelector('dialog')!).backgroundColor)
    const lightBg = await dlgBg()
    await page.locator('.account__trigger').click()
    await page.getByRole('button', { name: 'Dark' }).click()
    await page.keyboard.press('Escape')
    await sleep(500)
    const darkBg = await dlgBg()
    check('dialog: the theme switch reaches the open dialog (account menu stays usable beside it)', lightBg !== darkBg && darkBg === 'rgb(24, 28, 34)' || (lightBg !== darkBg && /^rgb\((\d+), (\d+), (\d+)\)$/.test(darkBg) && Number(/\d+/.exec(darkBg)![0]) < 80), { lightBg, darkBg })
    check('dialog: it is still open, still lifted, after the menu', (await frame.getByRole('dialog').count()) === 1 && (await page.locator('.plugin-frame').getAttribute('data-lifted')) === 'true')
    await shot(page, 'dialog-open-dark')
    await page.locator('.account__trigger').click()
    await page.getByRole('button', { name: 'Light' }).click()
    await page.keyboard.press('Escape')
    await sleep(300)

    // Resize the window while it is open: the dialog follows, the page behind keeps its place relative to the window's left.
    await page.setViewportSize({ width: 1100, height: 600 })
    await sleep(500)
    const dr2 = await windowRect(page, frame, 'dialog')
    check('dialog: resizing the window while open: the dialog fills the new height and edge', Math.abs(dr2.height - 600) <= 1 && Math.abs(dr2.left + dr2.width - 1100) <= 1 && dr2.top === 0, dr2)
    await page.setViewportSize({ width: 1280, height: 700 })
    await sleep(300)

    // Leaving with the dialog open: the frame goes, the lock goes.
    await page.locator('nav a[href="/accounts"]').first().click()
    await page.waitForURL('**/accounts')
    await sleep(300)
    const gone = await page.evaluate(() => ({ lock: document.documentElement.hasAttribute('data-wm-frame-modal'), frames: document.querySelectorAll('iframe').length, lifted: document.querySelectorAll('[data-lifted]').length }))
    check('dialog: following a link in the sidebar with the dialog open leaves cleanly (no frame, no scroll lock, nothing lifted)', !gone.lock && gone.frames === 0 && gone.lifted === 0, gone)
    await page.goBack()
    await waitForPage(page, 'isolated')
    const back2 = await page.evaluate(() => ({ lock: document.documentElement.hasAttribute('data-wm-frame-modal'), lifted: document.querySelectorAll('[data-lifted]').length }))
    check('dialog: back to the page: a fresh frame, not lifted, not locked', !back2.lock && back2.lifted === 0, back2)

    // find-in-page: indicative only (window.find is not the browser's find bar).
    const found = await page.evaluate(() => (window as unknown as { find: (t: string) => boolean }).find('Debt 03'))
    note('window.find("Debt 03") on the host document with the page frame (indicative; the browser\'s find bar was not driven)', found)
    report['dialog'] = rows
    check('dialog: no console error, failed request or CSP violation through all of it', o.problems.length === 0, o.problems)
  } finally { await o.browser.close() }

  // Phone.
  const ph = await open(pw, base, { width: 390, height: 844 })
  try {
    const frame = await gotoPage(ph, base, 'isolated')
    await sleep(500)
    const page = ph.page
    const edit = frame.getByRole('button', { name: 'Actions for Debt 14' }).first()
    // The phone shows cards, not a table: the edit button is still named for the debt.
    await edit.scrollIntoViewIfNeeded()
    await sleep(300)
    const bar = await page.evaluate(() => document.querySelector('.shell__bar')!.getBoundingClientRect().bottom)
    const opener = await windowRect(page, frame, 'button[aria-label="Actions for Debt 14"]')
    const before = await hostGeometry(page)
    await edit.click()
    await frame.getByRole('menuitem', { name: 'Edit' }).click()
    const dlg = frame.getByRole('dialog')
    await dlg.waitFor()
    await eventually(async () => page.locator('.plugin-frame').getAttribute('data-lifted'), (v) => v === 'true')
    await sleep(300)
    const open = await hostGeometry(page)
    const dr = await windowRect(page, frame, 'dialog')
    note('phone: bar bottom, window scroll before/while, the iframe, the dialog', { bar, before: before.scrollY, open, dialog: dr })
    check('phone: the dialog is a sheet filling the window below the top bar (full width, from the bar to the bottom)', Math.abs(dr.top - bar) <= 1 && Math.abs(dr.height - (844 - bar)) <= 1 && Math.abs(dr.left) <= 1 && Math.abs(dr.width - 390) <= 1, { dr, bar })
    check('phone: the top bar and its menu button are not covered', (await atPoint(page, 40, 20)).includes('shell__bar') || (await atPoint(page, 40, 20)).includes('shell__menu-btn') || (await atPoint(page, 40, 20)).startsWith('svg') || (await atPoint(page, 40, 20)).startsWith('path'), await atPoint(page, 40, 20))
    check('phone: the window did not move', open.scrollY === before.scrollY, { before: before.scrollY, open: open.scrollY })
    const openerOpen = await windowRect(page, frame, 'button[aria-label="Actions for Debt 14"]')
    check('phone: the page behind stays where it was', Math.abs(openerOpen.top - opener.top) <= 1 && Math.abs(openerOpen.left - opener.left) <= 1, { opener, openerOpen })
    await shot(page, 'dialog-open-phone')
    const overflow = await frame.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }))
    check('phone: no horizontal overflow in the lifted frame', overflow.sw <= overflow.cw, overflow)
    await page.keyboard.press('Escape')
    await eventually(async () => page.locator('.plugin-frame').getAttribute('data-lifted'), (v) => v === null)
    const after = await hostGeometry(page)
    check('phone: Escape closes it; the frame, the scroll and the focus are back', Math.abs(after.iframeTop - before.iframeTop) <= 1 && after.scrollY === before.scrollY && (await frame.evaluate(() => document.activeElement?.getAttribute('aria-label'))) === 'Actions for Debt 14', { before, after })
    check('phone: no console error or CSP violation', ph.problems.length === 0, ph.problems)
  } finally { await ph.browser.close() }
}


// ---------------------------------------------------------------------------
// custom (Custom order)
// ---------------------------------------------------------------------------

/** The names in the Custom order list, top to bottom. */
const customNames = (frame: Playwright.Frame): Promise<string[]> =>
  frame.evaluate(() => [...document.querySelectorAll('.dp-custom__row')].map((li) => li.querySelector('.dp-custom__name > span:last-child')?.firstChild?.textContent ?? ''))

/** The accessible text of the focused element in the frame. */
const focusedIn = (frame: Playwright.Frame): Promise<string> =>
  frame.evaluate(() => { const el = document.activeElement; return el === null || el === document.body ? 'body' : (el.textContent ?? '').trim().replace(/\s+/g, ' ') })

/** The first column of the "Order of payoff" table, top to bottom. */
const payoffOrder = (frame: Playwright.Frame): Promise<string[]> =>
  frame.evaluate(() => [...document.querySelectorAll('.dp-order tbody tr')].map((tr) => (tr.querySelectorAll('td')[1]?.textContent ?? '').trim()))

const openCorrection = (frame: Playwright.Frame): Promise<void> => frame.evaluate(() => { document.querySelectorAll('details').forEach((d) => { if (d.querySelector('summary')?.textContent?.startsWith('Correct the balance')) d.open = true }) })
const totalsText = (frame: Playwright.Frame): Promise<string> => frame.evaluate(() => (document.querySelector('.dp-totals')?.textContent ?? '') + '|' + (document.querySelector('.dp-headline')?.textContent ?? ''))

/** How far the iframe's box is from its document's content height, the host's job to keep at zero. */
async function frameFit(page: Playwright.Page, frame: Playwright.Frame): Promise<{ box: number; content: number }> {
  const content = await frame.evaluate(() => document.documentElement.scrollHeight)
  const box = await page.locator(`iframe[title="${PAGE_TITLE}"]`).evaluate((e) => Math.round(e.getBoundingClientRect().height))
  return { box, content }
}

async function customChecks(pw: typeof Playwright, base: string): Promise<void> {
  const avalanche = { order: [] as string[], totals: '' }
  await seedDebts(base, 5)
  const o = await open(pw, base, { width: 1280, height: 900 })
  try {
    const calls = trackCalls(o.page)
    const frame = await gotoPage(o, base, 'isolated')
    check('custom: the page opens on avalanche, with no reorder list', (await frame.getByRole('button', { name: 'Avalanche' }).getAttribute('aria-pressed')) === 'true' && (await frame.locator('.dp-custom').count()) === 0)
    const avalancheTotals = await totalsText(frame)
    const avalancheOrder = await payoffOrder(frame)
    avalanche.order = avalancheOrder
    avalanche.totals = avalancheTotals
    const fitBefore = await frameFit(o.page, frame)
    check('custom: the frame is as tall as its content before choosing it', Math.abs(fitBefore.box - fitBefore.content) <= 2, fitBefore)

    // Choose it.
    await frame.getByRole('button', { name: 'Custom order' }).click()
    await frame.getByRole('heading', { name: 'Your payoff order' }).waitFor()
    await eventually(async () => lastWrite(calls)?.status ?? 0, (v) => v !== 0)
    check('custom: choosing it saves the strategy as custom', JSON.stringify(lastWrite(calls)?.body) === '{"strategy":"custom"}' && lastWrite(calls)?.status === 200, lastWrite(calls))
    check('custom: Custom order is pressed and the list shows every debt in the saved order', (await frame.getByRole('button', { name: 'Custom order' }).getAttribute('aria-pressed')) === 'true' && JSON.stringify(await customNames(frame)) === JSON.stringify(['Debt 01', 'Debt 02', 'Debt 03', 'Debt 04', 'Debt 05']), await customNames(frame))
    await eventually(() => payoffOrder(frame), (v) => v[0]?.includes('Debt 01') === true)
    const customOrder1 = await payoffOrder(frame)
    check('custom: the plan pays in the list order', customOrder1.map((n) => n.replace(/\s+/g, ' ').trim().slice(0, 7)).join() === 'Debt 01,Debt 02,Debt 03,Debt 04,Debt 05', customOrder1)
    check('custom: that is not the avalanche order (the strategy is doing something)', JSON.stringify(customOrder1) !== JSON.stringify(avalancheOrder), { avalancheOrder, customOrder1 })
    await sleep(300)
    const fitAfter = await frameFit(o.page, frame)
    check('custom: the frame grows with the list and is as tall as its content', fitAfter.content > fitBefore.content && Math.abs(fitAfter.box - fitAfter.content) <= 2, { fitBefore, fitAfter })
    await shot(o.page, 'custom-desktop')

    // Two buttons on every row, named by the debt; the ends are inert but still in the tab order.
    const buttons = await frame.locator('.dp-custom__row button').evaluateAll((bs) => bs.map((b) => ({ name: (b.textContent ?? '').replace(/\s+/g, ' ').trim(), disabled: (b as HTMLButtonElement).disabled, ariaDisabled: b.getAttribute('aria-disabled'), tab: (b as HTMLButtonElement).tabIndex })))
    check('custom: ten buttons, Move up and Move down named by their debt, none `disabled`', buttons.length === 10 && buttons.every((b) => !b.disabled && b.tab === 0) && buttons[0]?.name === 'Move up Debt 01' && buttons[1]?.name === 'Move down Debt 01', buttons)
    check('custom: only the first Move up and the last Move down are aria-disabled', buttons.filter((b) => b.ariaDisabled === 'true').map((b) => b.name).join() === 'Move up Debt 01,Move down Debt 05', buttons.filter((b) => b.ariaDisabled === 'true'))

    // By keyboard: focus a Move up, press Enter, press Space; each press is one request and focus stays on the button.
    await frame.evaluate(() => { (window as unknown as { __seen: string[] }).__seen = []; new MutationObserver(() => { for (const e of document.querySelectorAll('[role="status"]')) { const t = (e.textContent ?? '').trim(); if (t !== '') (window as unknown as { __seen: string[] }).__seen.push(t) } }).observe(document.body, { subtree: true, childList: true, characterData: true }) })
    const putsBefore = calls.filter((c) => c.method === 'PUT' && c.path === '/debts/order').length
    await frame.getByRole('button', { name: 'Move up Debt 05' }).focus()
    await o.page.keyboard.press('Enter')
    await eventually(() => customNames(frame), (v) => v[3] === 'Debt 05')
    check('custom: Enter on Move up moves the debt up one place', JSON.stringify(await customNames(frame)) === JSON.stringify(['Debt 01', 'Debt 02', 'Debt 03', 'Debt 05', 'Debt 04']), await customNames(frame))
    await sleep(250)
    check('custom: focus is on the moved row\'s Move up button, not lost to the page', (await focusedIn(frame)).startsWith('Move up Debt 05'), await focusedIn(frame))
    await o.page.keyboard.press('Space')
    await eventually(() => customNames(frame), (v) => v[2] === 'Debt 05')
    await sleep(250)
    check('custom: Space moves it again, and focus is still on it', JSON.stringify(await customNames(frame)) === JSON.stringify(['Debt 01', 'Debt 02', 'Debt 05', 'Debt 03', 'Debt 04']) && (await focusedIn(frame)).startsWith('Move up Debt 05'), { names: await customNames(frame), focus: await focusedIn(frame) })
    await frame.getByRole('button', { name: 'Move down Debt 01' }).focus()
    await o.page.keyboard.press('Enter')
    await eventually(() => customNames(frame), (v) => v[1] === 'Debt 01')
    await sleep(250)
    check('custom: Move down by keyboard works and keeps focus on Move down', JSON.stringify(await customNames(frame)) === JSON.stringify(['Debt 02', 'Debt 01', 'Debt 05', 'Debt 03', 'Debt 04']) && (await focusedIn(frame)).startsWith('Move down Debt 01'), { names: await customNames(frame), focus: await focusedIn(frame) })
    const puts = calls.filter((c) => c.method === 'PUT' && c.path === '/debts/order')
    check('custom: three moves are three requests, each the whole list in one body', puts.length - putsBefore === 3 && puts.slice(-3).every((c) => (c.body as { ids?: string[] }).ids?.length === 5 && c.status === 200), puts.slice(-3))
    const seen = await frame.evaluate(() => [...new Set((window as unknown as { __seen: string[] }).__seen)])
    note('status texts after the moves', seen)
    check('custom: the new position is announced in the polite live region', seen.some((t) => /^Debt 05 moved up\. It is now number 4 of 5\./.test(t)) && seen.some((t) => /^Debt 01 moved down\. It is now number 2 of 5\./.test(t)), seen)
    const liveOk = await frame.evaluate(() => { const r = document.querySelector('.dp > [role="status"][aria-live="polite"]'); return r !== null && r.getAttribute('aria-atomic') === 'true' })
    check('custom: that region is polite, atomic and mounted from the start', liveOk)

    // The plan and the date follow.
    await eventually(() => payoffOrder(frame), (v) => v[0]?.includes('Debt 02') === true)
    const customOrder2 = await payoffOrder(frame)
    check('custom: the plan\'s order of payoff follows the new list', customOrder2.map((n) => n.slice(0, 7)).join() === 'Debt 02,Debt 01,Debt 05,Debt 03,Debt 04', customOrder2)
    const customTotals2 = await totalsText(frame)
    check('custom: the totals and the debt-free line changed with the order', customTotals2 !== avalancheTotals, { avalancheTotals, customTotals2 })
    note('totals (avalanche, then after reordering)', [avalancheTotals, customTotals2])

    // A phone press is a click: the same path, one request.
    await frame.getByRole('button', { name: 'Move up Debt 04' }).click()
    await eventually(() => customNames(frame), (v) => v[3] === 'Debt 04')
    check('custom: a click does the same', (await customNames(frame))[3] === 'Debt 04')
    await sleep(500)
    check('custom: no console error, failed request or CSP violation while reordering', o.problems.length === 0, o.problems)
    check('custom: every write was answered 200', writes(calls).every((c) => c.status === 200), writes(calls).filter((c) => c.status !== 200))
  } finally { await o.browser.close() }

  // Reload: the choice and the order are kept.
  const r = await open(pw, base, { width: 1280, height: 900 })
  try {
    const frame = await gotoPage(r, base, 'isolated')
    await frame.getByRole('heading', { name: 'Your payoff order' }).waitFor()
    const names = await customNames(frame)
    check('custom: after a reload Custom order is still chosen and the order is kept', (await frame.getByRole('button', { name: 'Custom order' }).getAttribute('aria-pressed')) === 'true' && names.join() === 'Debt 02,Debt 01,Debt 05,Debt 04,Debt 03', names)
    const table = await frame.evaluate(() => [...document.querySelectorAll('.dp-debts tbody tr')].map((tr) => (tr.querySelector('td')?.textContent ?? '').slice(0, 7)))
    check('custom: "Your debts" lists them in the same order', table.join() === 'Debt 02,Debt 01,Debt 05,Debt 04,Debt 03', table)
    // Switching back is the old behaviour, unchanged.
    await frame.getByRole('button', { name: 'Avalanche' }).click()
    await eventually(() => frame.locator('.dp-custom').count(), (n) => n === 0)
    await eventually(() => payoffOrder(frame), (v) => JSON.stringify(v) === JSON.stringify(avalanche.order))
    check('custom: switching back to avalanche hides the list, and the plan is the avalanche plan it was, whatever the list order', (await frame.locator('.dp-custom').count()) === 0 && (await frame.getByRole('button', { name: 'Avalanche' }).getAttribute('aria-pressed')) === 'true' && JSON.stringify(await payoffOrder(frame)) === JSON.stringify(avalanche.order) && (await totalsText(frame)) === avalanche.totals, { now: await totalsText(frame), was: avalanche.totals })
    check('custom: no console error after reloading and switching back', r.problems.length === 0, r.problems)
  } finally { await r.browser.close() }

  // Axe, light and dark, with the list on screen.
  const sp = await open(pw, base, { width: 1280, height: 900 })
  try {
    // Put it back to custom for the accessibility runs.
    const s = await login(base)
    await plugin(base, s, 'PUT', '/settings', { strategy: 'custom' })
  } finally { await sp.browser.close() }
  for (const scheme of ['light', 'dark'] as const) {
    const a = await open(pw, base, { width: 1280, height: 900, scheme })
    try {
      const frame = await gotoPage(a, base, 'isolated')
      await frame.getByRole('heading', { name: 'Your payoff order' }).waitFor()
      await sleep(500)
      const inFrame = await axeRun(frame, FRAME_EXCLUDED_RULES)
      check(`custom a11y ${scheme}: axe in the page frame with the reorder list: 0 violations`, inFrame.length === 0, inFrame)
      const host = await axeRun(a.page.mainFrame(), ['page-has-heading-one'])
      check(`custom a11y ${scheme}: axe on the host with the page frame: 0 violations`, host.length === 0, host)
      // After a move, too (the list is re-rendered and the live region has spoken).
      await frame.getByRole('button', { name: 'Move down Debt 02' }).click()
      await eventually(() => customNames(frame), (v) => v[1] === 'Debt 02')
      await sleep(400)
      const moved = await axeRun(frame, FRAME_EXCLUDED_RULES)
      check(`custom a11y ${scheme}: axe in the page frame after a move: 0 violations`, moved.length === 0, moved)
      const contrast = await frame.evaluate(() => { const b = document.querySelector('.dp-custom__row .wm-btn[aria-disabled="true"]'); return b === null ? null : getComputedStyle(b).opacity })
      note(`custom a11y ${scheme}: opacity of an inert end button (the ui-kit's aria-disabled style)`, contrast)
      await shot(a.page, `custom-${scheme}`)
    } finally { await a.browser.close() }
  }

  // Phone widths: no horizontal overflow, targets big enough, the frame is as tall as its content.
  for (const width of [390, 320]) {
    const ph = await open(pw, base, { width, height: 844 })
    try {
      const frame = await gotoPage(ph, base, 'isolated')
      await frame.getByRole('heading', { name: 'Your payoff order' }).waitFor()
      await sleep(600)
      const m = await frame.evaluate(() => {
        const rows = [...document.querySelectorAll('.dp-custom__row')]
        const btn = document.querySelector('.dp-custom__row .wm-btn')?.getBoundingClientRect()
        const seg = document.querySelector('.dp-seg')?.getBoundingClientRect()
        const wide = rows.filter((r) => r.scrollWidth > r.clientWidth + 1).length
        return { scrollW: document.documentElement.scrollWidth, clientW: document.documentElement.clientWidth, buttonH: btn === undefined ? 0 : Math.round(btn.height), buttonW: btn === undefined ? 0 : Math.round(btn.width), segRight: seg === undefined ? 0 : Math.round(seg.right), wide }
      })
      check(`custom phone ${width}: no horizontal overflow in the frame or on the host`, m.scrollW <= m.clientW && (await ph.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)) && m.wide === 0 && m.segRight <= m.clientW, m)
      check(`custom phone ${width}: Move up and Move down are at least 44 px tall`, m.buttonH >= 44, m)
      const fit = await frameFit(ph.page, frame)
      check(`custom phone ${width}: the frame is as tall as its content`, Math.abs(fit.box - fit.content) <= 2, fit)
      // Move one by touch-sized click and watch the height follow.
      await frame.locator('.dp-custom__row').nth(2).getByRole('button', { name: /^Move up/ }).click()
      await sleep(900)
      const fit2 = await frameFit(ph.page, frame)
      check(`custom phone ${width}: still as tall as its content after a move`, Math.abs(fit2.box - fit2.content) <= 2, fit2)
      await shot(ph.page, `custom-phone-${width}`)
      check(`custom phone ${width}: no console error or CSP violation`, ph.problems.length === 0, ph.problems)
    } finally { await ph.browser.close() }
  }
}

// ---------------------------------------------------------------------------
// lump (lump sums and the what-if)
// ---------------------------------------------------------------------------

/** A date `days` from today (UTC), `YYYY-MM-DD`. */
const dayFromNow = (days: number): string => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)
/** What to type into an `en-US` date input for an ISO date: `MMDDYYYY`. */
const typedDate = (iso: string): string => `${iso.slice(5, 7)}${iso.slice(8, 10)}${iso.slice(0, 4)}`

/** The rows of the lump sums table: date, amount and the text of the "Goes to" cell, top to bottom. */
const lumpRows = (frame: Playwright.Frame): Promise<Array<{ date: string; amount: string; what: string }>> =>
  frame.evaluate(() => [...document.querySelectorAll('tr')].filter((tr) => tr.querySelector('td[data-col="what"]') !== null).map((tr) => ({
    date: (tr.querySelector('td[data-col="date"]')?.textContent ?? '').trim(),
    amount: (tr.querySelector('td[data-col="amount"]')?.textContent ?? '').trim(),
    what: (tr.querySelector('td[data-col="what"]')?.textContent ?? '').trim(),
  })))

/** The polite live region's text. */
const statusText = (frame: Playwright.Frame): Promise<string> =>
  frame.evaluate(() => (document.querySelector('.dp > [role="status"][aria-live="polite"]')?.textContent ?? '').trim())

/** Opens the folded what-if, when it is shut. */
async function openWhatIf(frame: Playwright.Frame): Promise<void> {
  if ((await frame.getByRole('form', { name: 'What if' }).count()) === 0) await frame.getByText('Try a what-if').click()
  await frame.getByRole('form', { name: 'What if' }).waitFor()
}

async function lumpChecks(pw: typeof Playwright, base: string): Promise<void> {
  await seedDebts(base, 5)
  const future = dayFromNow(120)
  const past = dayFromNow(-40)

  // Add, edit, remove, by pointer, at desktop width.
  const o = await open(pw, base, { width: 1280, height: 900 })
  try {
    const calls = trackCalls(o.page)
    const frame = await gotoPage(o, base, 'isolated')
    await frame.getByRole('heading', { name: 'Lump sums' }).waitFor()
    check('lump: the section starts empty, with the what-if form on the page', (await frame.getByText('No lump sums').count()) === 1 && (await frame.getByText('Try a what-if').count()) === 1)
    const headlineBefore = (await frame.locator('.dp-headline').textContent()) ?? ''
    const fit0 = await frameFit(o.page, frame)
    check('lump: the frame is as tall as its content with the new section', Math.abs(fit0.box - fit0.content) <= 2, fit0)

    // An empty form is refused on its fields; nothing is sent.
    await frame.getByRole('button', { name: 'Add a lump sum' }).click()
    const dialog = frame.getByRole('dialog', { name: 'Add a lump sum' })
    await dialog.waitFor()
    const writesBefore = writes(calls).length
    await dialog.getByRole('button', { name: 'Add lump sum' }).click()
    await sleep(200)
    const invalid = await dialog.locator('[aria-invalid="true"]').evaluateAll((els) => els.map((e) => (e.closest('.wm-field')?.querySelector('label')?.textContent ?? '').trim()))
    check('lump: an empty form marks the date and the amount invalid, and sends nothing', invalid.join() === 'Date paid,Amount' && writes(calls).length === writesBefore, { invalid, writes: writes(calls).length - writesBefore })
    check('lump: focus moves to the first invalid field', (await frame.evaluate(() => document.activeElement?.closest('.wm-field')?.querySelector('label')?.textContent ?? '')) === 'Date paid')
    await dialog.getByLabel('Date paid').fill(future)
    await dialog.getByLabel('Amount').fill('1500')
    await dialog.getByLabel('To Debt 01').fill('1000')
    await dialog.getByLabel('To Debt 02').fill('600')
    await dialog.getByRole('button', { name: 'Add lump sum' }).click()
    await sleep(200)
    check('lump: parts that add up to more than the whole are refused with a message, nothing sent', (await dialog.getByText(/add up to more than the lump sum/).count()) === 1 && writes(calls).length === writesBefore)

    // A good one.
    await dialog.getByLabel('To Debt 02').fill('')
    await dialog.getByLabel('Note (optional)').fill('Tax refund')
    await dialog.getByRole('button', { name: 'Add lump sum' }).click()
    await dialog.waitFor({ state: 'detached' })
    await landed(calls)
    const created = lastWrite(calls)
    check('lump: adding sends the date, amount, note and the part for one debt, and is answered 2xx', created?.method === 'POST' && created.path === '/lump-sums' && created.status >= 200 && created.status < 300 && JSON.stringify(created.body).includes('"amount":"1500"') && JSON.stringify(created.body).includes('"note":"Tax refund"') && ((created.body as { allocations?: unknown[] }).allocations?.length === 1), created)
    const rows = await eventually(() => lumpRows(frame), (v) => v.length === 1)
    check('lump: it is listed with its date, amount and part, and says the plan pays it', rows.length === 1 && /1,?500/.test(rows[0]?.amount ?? '') && rows[0].what.includes('Tax refund') && rows[0].what.includes('to Debt 01') && /Paid on/.test(rows[0].what), rows)
    const status1 = await statusText(frame)
    check('lump: the live region says it was added', /^Lump sum of 1500\S* on \S+ added\. Updating the plan\.$/.test(status1) || /added\. Updating the plan\./.test(status1), status1)
    await eventually(async () => (await frame.locator('.dp-headline').textContent()) ?? '', (v) => v !== headlineBefore)
    const headlineAfter = (await frame.locator('.dp-headline').textContent()) ?? ''
    check('lump: the debt-free line changed with the lump sum', headlineAfter !== headlineBefore, { headlineBefore, headlineAfter })
    note('headline before and after a 1500 lump sum', [headlineBefore, headlineAfter])
    await sleep(300)
    const fit1 = await frameFit(o.page, frame)
    check('lump: the frame grew with the list and is as tall as its content', fit1.content !== fit0.content && Math.abs(fit1.box - fit1.content) <= 2, { fit0, fit1 })
    await shot(o.page, 'lump-desktop')

    // Edit.
    await frame.getByRole('button', { name: /^Edit the lump sum of/ }).click()
    const edit = frame.getByRole('dialog', { name: 'Edit lump sum' })
    await edit.waitFor()
    check('lump: editing starts from the saved values', (await edit.getByLabel('Amount').inputValue()) === '1500.00' && (await edit.getByLabel('Note (optional)').inputValue()) === 'Tax refund' && (await edit.getByLabel('To Debt 01').inputValue()) === '1000.00' && (await edit.getByLabel('Date paid').inputValue()) === future)
    await edit.getByLabel('Amount').fill('2500')
    await edit.getByRole('button', { name: 'Save changes' }).click()
    await edit.waitFor({ state: 'detached' })
    await landed(calls)
    check('lump: saving an edit is a PUT of the whole lump sum, answered 200', lastWrite(calls)?.method === 'PUT' && /^\/lump-sums\//.test(lastWrite(calls)?.path ?? '') && lastWrite(calls)?.status === 200, lastWrite(calls))
    await eventually(() => lumpRows(frame), (v) => /2,?500/.test(v[0]?.amount ?? ''))
    check('lump: the list shows the new amount', /2,?500/.test((await lumpRows(frame))[0]?.amount ?? ''), await lumpRows(frame))

    // A server refusal on a debt's field: a part for a debt that is not the person's.
    const s = await login(base)
    const refused = await plugin(base, s, 'POST', '/lump-sums', { onDate: future, amount: '100', allocations: [{ debtId: '00000000-0000-4000-8000-000000000000', amount: '50' }] })
    check('lump: the API refuses a part for a debt that is not the person\'s (400, unknown_debt)', refused.status === 400 && JSON.stringify(refused.json).includes('unknown_debt'), refused)

    // Past: made through the API, as an old one would be; the page says so and offers to remove it.
    const pastMade = await plugin(base, s, 'POST', '/lump-sums', { onDate: past, amount: '300', note: 'Already paid' })
    check('lump: a past-dated lump sum is accepted by the API (the plan ignores it)', pastMade.status >= 200 && pastMade.status < 300, pastMade)
    await o.page.reload()
    await dismissWizard(o.page)
    const frame2 = await waitForPage(o.page, 'isolated')
    await frame2.getByRole('heading', { name: 'Lump sums' }).waitFor()
    await eventually(() => lumpRows(frame2), (v) => v.length === 2)
    const noticeText = (await frame2.locator('.dp-lump-past').first().textContent()) ?? ''
    check('lump: the page notes that a lump sum with a passed date is ignored', /One lump sum has a date that has passed/.test(noticeText) && /ignores it/.test(noticeText), noticeText)
    const pastRow = (await lumpRows(frame2)).find((r) => r.what.includes('Already paid'))
    check('lump: that row says the plan ignores it', /The date has passed, so the plan ignores it/.test(pastRow?.what ?? ''), pastRow)
    check('lump: only the past one has a Remove button in the list', (await frame2.getByRole('button', { name: /^Remove the lump sum/ }).count()) === 1)
    const headlineWithPast = (await frame2.locator('.dp-headline').textContent()) ?? ''
    await frame2.getByRole('button', { name: /^Remove the lump sum of .*300/ }).click()
    await eventually(() => lumpRows(frame2), (v) => v.length === 1)
    await landed(calls)
    check('lump: removing it is a DELETE answered 2xx, and it leaves the list', lastWrite(calls)?.method === 'DELETE' && (lastWrite(calls)?.status ?? 0) >= 200 && (lastWrite(calls)?.status ?? 0) < 300 && (await lumpRows(frame2)).length === 1, lastWrite(calls))
    check('lump: the plan is the same with or without the ignored lump sum', ((await frame2.locator('.dp-headline').textContent()) ?? '') === headlineWithPast)
    check('lump: the live region says it was removed', /removed\. Updating the plan\./.test(await statusText(frame2)), await statusText(frame2))

    // Remove through the dialog, with its question.
    await frame2.getByRole('button', { name: /^Edit the lump sum of/ }).click()
    const dlg3 = frame2.getByRole('dialog', { name: 'Edit lump sum' })
    await dlg3.getByRole('button', { name: 'Remove this lump sum' }).click()
    check('lump: removing in the dialog asks first', (await dlg3.getByRole('group', { name: 'Remove this lump sum' }).count()) === 1)
    await dlg3.getByRole('button', { name: 'Keep it' }).click()
    check('lump: "Keep it" keeps it', (await lumpRows(frame2)).length === 1 && (await dlg3.getByRole('button', { name: 'Remove this lump sum' }).count()) === 1)
    await dlg3.getByRole('button', { name: 'Remove this lump sum' }).click()
    await dlg3.getByRole('button', { name: 'Yes, remove it' }).click()
    await dlg3.waitFor({ state: 'detached' })
    await eventually(() => lumpRows(frame2), (v) => v.length === 0)
    check('lump: confirming removes it and the section is empty again', (await lumpRows(frame2)).length === 0 && (await frame2.getByText('No lump sums').count()) === 1)

    await sleep(400)
    check('lump: no console error, failed request or CSP violation', o.problems.length === 0, o.problems)
    const bad = writes(calls).filter((c) => c.status < 200 || c.status >= 300)
    check('lump: every write the page made was answered 2xx', bad.length === 0, bad)
  } finally { await o.browser.close() }

  // The what-if: nothing saved, busy while it works, focus kept, the result announced.
  const w = await open(pw, base, { width: 1280, height: 900 })
  try {
    const calls = trackCalls(w.page)
    const frame = await gotoPage(w, base, 'isolated')
    await frame.getByRole('heading', { name: 'Lump sums' }).waitFor()
    await openWhatIf(frame)
    const form = frame.getByRole('form', { name: 'What if' })
    await form.getByLabel('Date paid').fill(future)
    await form.getByLabel('Amount').fill('3000')
    // Hold the answer back so the busy state can be seen.
    await w.page.route('**/plan/what-if', async (route) => { await sleep(700); await route.continue() })
    const button = form.getByRole('button', { name: 'Show what it changes' })
    await button.focus()
    await w.page.keyboard.press('Enter')
    await eventually(() => button.getAttribute('aria-disabled'), (v) => v === 'true', 2000)
    const during = await frame.evaluate(() => ({ busy: document.activeElement?.getAttribute('aria-disabled'), label: (document.activeElement?.textContent ?? '').trim(), tag: document.activeElement?.tagName }))
    check('lump what-if: while it works the button is aria-disabled and still has focus', during.busy === 'true' && during.label === 'Show what it changes', during)
    const result = frame.getByTestId('what-if-result')
    await result.waitFor()
    await sleep(200)
    const text = ((await result.textContent()) ?? '').trim()
    check('lump what-if: it says the debt-free date, how much sooner, and the interest saved', /you would be debt free on \S+, .* from now: .*(sooner|the same date), saving \S+ in interest\./.test(text), text)
    check('lump what-if: the live region announces the same sentence', (await statusText(frame)) === text, { live: await statusText(frame), text })
    check('lump what-if: after the answer the button is enabled again and focus has not moved', (await button.getAttribute('aria-disabled')) !== 'true' && (await frame.evaluate(() => (document.activeElement?.textContent ?? '').trim())) === 'Show what it changes')
    const request = calls.find((c) => c.path === '/plan/what-if')
    check('lump what-if: it is one POST to /plan/what-if with the strategy and extra, answered 200', request?.method === 'POST' && request.status === 200 && (request.body as { strategy?: string }).strategy === 'avalanche' && (request.body as { extra?: string }).extra === '150.0000', request)
    check('lump what-if: it saved nothing (no write but the what-if, and no lump sum listed)', writes(calls).every((c) => c.path === '/plan/what-if') && (await lumpRows(frame)).length === 0, writes(calls))
    note('what-if sentence', text)
    await form.getByLabel('Amount').fill('3001')
    check('lump what-if: changing a number marks the answer out of date and hides Save', /^Out of date/.test(((await result.textContent()) ?? '').trim()) && (await form.getByRole('button', { name: 'Save as a lump sum' }).count()) === 0)
    await button.click()
    await eventually(async () => ((await result.textContent()) ?? '').trim(), (v) => !v.startsWith('Out of date'))
    await form.getByRole('button', { name: 'Save as a lump sum' }).click()
    await eventually(() => lumpRows(frame), (v) => v.length === 1)
    check('lump what-if: "Save as a lump sum" saves it for real and clears the form', (await lumpRows(frame)).length === 1 && (await form.getByLabel('Amount').inputValue()) === '' && lastWrite(calls)?.path === '/lump-sums')
    // A past date changes nothing, and says so.
    await form.getByLabel('Date paid').fill(past)
    await form.getByLabel('Amount').fill('500')
    await button.click()
    await eventually(async () => ((await result.textContent()) ?? '').trim(), (v) => /has passed/.test(v))
    check('lump what-if: a date that has passed is reported as changing nothing', /nothing would change/.test(((await result.textContent()) ?? '').trim()))
    // A field problem is shown on the field and focused; nothing is sent.
    const n = calls.length
    await form.getByLabel('Amount').fill('0')
    await button.click()
    await sleep(250)
    check('lump what-if: a zero amount is refused on its field, focused, with no request', (await form.getByLabel('Amount').getAttribute('aria-invalid')) === 'true' && (await frame.evaluate(() => document.activeElement?.closest('.wm-field')?.querySelector('label')?.textContent ?? '')) === 'Amount' && calls.length === n)
    check('lump what-if: no console error or CSP violation', w.problems.length === 0, w.problems)
  } finally { await w.browser.close() }
  await clearDebts(base)

  // Keyboard only: open the dialog from its button, fill it with Tab and typing, submit with Enter, end back on the button.
  await seedDebts(base, 5)
  const k = await open(pw, base, { width: 1280, height: 900 })
  try {
    const calls = trackCalls(k.page)
    const frame = await gotoPage(k, base, 'isolated')
    await frame.getByRole('heading', { name: 'Lump sums' }).waitFor()
    const keyboard = k.page.keyboard
    await frame.getByRole('button', { name: 'Add a lump sum' }).focus()
    await keyboard.press('Enter')
    await frame.getByRole('dialog', { name: 'Add a lump sum' }).waitFor()
    check('lump keyboard: opening the dialog puts focus on its first field', (await frame.evaluate(() => document.activeElement?.closest('.wm-field')?.querySelector('label')?.textContent ?? '')) === 'Date paid')
    await keyboard.type(typedDate(future))
    await keyboard.press('Tab')
    // Tabbing out of a date input goes to the next segment or field; walk to Amount by label.
    const focusLabel = (): Promise<string> => frame.evaluate(() => document.activeElement?.closest('.wm-field')?.querySelector('label')?.textContent ?? document.activeElement?.getAttribute('aria-label') ?? '')
    for (let i = 0; i < 6 && (await focusLabel()) !== 'Amount'; i++) await keyboard.press('Tab')
    check('lump keyboard: Tab reaches Amount', (await focusLabel()) === 'Amount')
    await keyboard.type('800')
    await keyboard.press('Tab')
    await keyboard.type('Gift')
    await keyboard.press('Enter')
    await frame.getByRole('dialog').waitFor({ state: 'detached' })
    await landed(calls)
    check('lump keyboard: Enter in a field submits the form', lastWrite(calls)?.method === 'POST' && lastWrite(calls)?.path === '/lump-sums' && (lastWrite(calls)?.status ?? 0) >= 200 && (lastWrite(calls)?.status ?? 0) < 300 && (lastWrite(calls)?.body as { onDate?: string }).onDate === future, lastWrite(calls))
    await sleep(250)
    check('lump keyboard: focus goes back to the button that opened it', (await frame.evaluate(() => (document.activeElement?.textContent ?? '').trim())) === 'Add a lump sum')
    const edit = frame.getByRole('button', { name: /^Edit the lump sum of/ })
    await eventually(() => edit.count(), (c) => c === 1)
    await edit.focus()
    await keyboard.press('Space')
    await frame.getByRole('dialog', { name: 'Edit lump sum' }).waitFor()
    await keyboard.press('Escape')
    await frame.getByRole('dialog').waitFor({ state: 'detached' })
    await sleep(150)
    check('lump keyboard: Escape closes the dialog and focus returns to Edit', (await frame.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? '')).startsWith('Edit the lump sum'))
    check('lump keyboard: no console error or CSP violation', k.problems.length === 0, k.problems)
  } finally { await k.browser.close() }

  // Axe in light and dark: list, what-if answer, and the dialog open.
  for (const scheme of ['light', 'dark'] as const) {
    const a = await open(pw, base, { width: 1280, height: 900, scheme })
    try {
      const frame = await gotoPage(a, base, 'isolated')
      await frame.getByRole('heading', { name: 'Lump sums' }).waitFor()
      await openWhatIf(frame)
    const form = frame.getByRole('form', { name: 'What if' })
      await form.getByLabel('Date paid').fill(future)
      await form.getByLabel('Amount').fill('900')
      await form.getByRole('button', { name: 'Show what it changes' }).click()
      await frame.getByTestId('what-if-result').waitFor()
      await sleep(300)
      const list = await axeRun(frame, FRAME_EXCLUDED_RULES)
      check(`lump a11y ${scheme}: axe in the page frame with lump sums and a what-if answer: 0 violations`, list.length === 0, list)
      await form.getByLabel('Amount').fill('0')
      await form.getByRole('button', { name: 'Show what it changes' }).click()
      await sleep(250)
      const errors = await axeRun(frame, FRAME_EXCLUDED_RULES)
      check(`lump a11y ${scheme}: axe with a field error showing: 0 violations`, errors.length === 0, errors)
      await frame.getByRole('button', { name: 'Add a lump sum' }).click()
      await frame.getByRole('dialog', { name: 'Add a lump sum' }).waitFor()
      await frame.getByRole('dialog').getByRole('button', { name: 'Add lump sum' }).click()
      await sleep(250)
      const dlg = await axeRun(frame, FRAME_EXCLUDED_RULES)
      check(`lump a11y ${scheme}: axe in the lump sum dialog with field errors: 0 violations`, dlg.length === 0, dlg)
      const host = await axeRun(a.page.mainFrame(), ['page-has-heading-one'])
      check(`lump a11y ${scheme}: axe on the host with the dialog open: 0 violations`, host.length === 0, host)
      await shot(a.page, `lump-dialog-${scheme}`)
    } finally { await a.browser.close() }
  }

  // Phone widths.
  for (const width of [390, 320]) {
    const ph = await open(pw, base, { width, height: 844 })
    try {
      const frame = await gotoPage(ph, base, 'isolated')
      await frame.getByRole('heading', { name: 'Lump sums' }).waitFor()
      await openWhatIf(frame)
    const form = frame.getByRole('form', { name: 'What if' })
      await form.getByLabel('Date paid').fill(future)
      await form.getByLabel('Amount').fill('900')
      await form.getByRole('button', { name: 'Show what it changes' }).click()
      await frame.getByTestId('what-if-result').waitFor()
      await sleep(600)
      const m = await frame.evaluate(() => {
        const cw = document.documentElement.clientWidth
        const wideEls = [...document.querySelectorAll('.dp *')].filter((e) => !e.closest('svg') && e.getBoundingClientRect().width > 0 && (e.getBoundingClientRect().right > cw + 1 || e.getBoundingClientRect().left < -1))
        const wide = wideEls.length
        const btn = [...document.querySelectorAll('.dp-lump-actions .wm-btn, .dp-whatif .wm-btn')].map((b) => Math.round(b.getBoundingClientRect().height))
        return { scrollW: document.documentElement.scrollWidth, clientW: document.documentElement.clientWidth, wide, wideWhich: wideEls.map((e) => `${e.className}:${e.scrollWidth}>${e.clientWidth}`), minButtonH: btn.length === 0 ? 0 : Math.min(...btn) }
      })
      check(`lump phone ${width}: no horizontal overflow in the frame or on the host`, m.scrollW <= m.clientW && m.wide === 0 && (await ph.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)), m)
      check(`lump phone ${width}: its buttons are at least 44 px tall`, m.minButtonH >= 44, m)
      const fit = await frameFit(ph.page, frame)
      check(`lump phone ${width}: the frame is as tall as its content`, Math.abs(fit.box - fit.content) <= 2, fit)
      await frame.getByRole('button', { name: 'Add a lump sum' }).click()
      const dialog = frame.getByRole('dialog', { name: 'Add a lump sum' })
      await dialog.waitFor()
      await sleep(300)
      const dm = await frame.evaluate(() => { const d = document.querySelector('dialog'); return d === null ? null : { sw: d.scrollWidth, cw: d.clientWidth } })
      check(`lump phone ${width}: the dialog has no horizontal overflow`, dm !== null && dm.sw <= dm.cw, dm)
      await shot(ph.page, `lump-phone-${width}`)
      check(`lump phone ${width}: no console error or CSP violation`, ph.problems.length === 0, ph.problems)
    } finally { await ph.browser.close() }
  }
  await clearDebts(base)
}

// ---------------------------------------------------------------------------
// perdebt (the per-debt page: the plugin's second page in a frame, and its calculator)
// ---------------------------------------------------------------------------

const DEBT_PAGE = `${PAGE_PATH}/debt`
const DEBT_PAGE_TITLE = 'Debt Payoff · Debt details'

/** The debts of the persona by name, with their ids. */
async function debtsByName(base: string): Promise<Record<string, string>> {
  const s = await login(base)
  const list = (await plugin(base, s, 'GET', '/debts?includeArchived=true')).json as { debts: Array<{ id: string; name: string }> }
  return Object.fromEntries(list.debts.map((d) => [d.name, d.id]))
}

/** The page frame of the per-debt page (its module is `DebtPage`; the list page's is `DebtPayoffPage`). */
function debtFrame(page: Playwright.Page): Playwright.Frame | undefined {
  return page.frames().find((f) => f !== page.mainFrame() && f.url().includes('kind=page') && f.url().includes('module=.%2FDebtPage'))
}

/** Waits until the per-debt page has loaded a debt (its facts are drawn and the plan is in) and returns its frame. */
async function waitForDebt(page: Playwright.Page, name?: string, timeout = 30_000): Promise<Playwright.Frame> {
  const t0 = Date.now()
  for (;;) {
    const f = debtFrame(page)
    if (f !== undefined && (await f.evaluate((want) => {
      const h1 = document.querySelector('h1')?.textContent ?? ''
      const text = document.querySelector('.dp')?.textContent ?? ''
      if (text.includes('Loading this debt') || text.includes('Working out the plan') || text.includes('Loading your lump sums')) return false
      return want === undefined ? h1 !== '' && h1 !== 'Debt' : h1.startsWith(want)
    }, name).catch(() => false))) return f
    if (Date.now() - t0 > timeout) throw new Error(`the per-debt page did not load (${name ?? 'any debt'}) at ${page.url()}`)
    await sleep(30)
  }
}

/** How far the (only) iframe's box is from its document's content height. */
async function debtFit(page: Playwright.Page, frame: Playwright.Frame): Promise<{ box: number; content: number }> {
  const content = await frame.evaluate(() => document.documentElement.scrollHeight)
  const box = await page.locator('iframe').first().evaluate((e) => Math.round(e.getBoundingClientRect().height))
  return { box, content }
}

/** Waits for the list page's own frame (module `DebtPayoffPage`) to have loaded: the per-debt page's frame also has a `.dp` root, so `waitForPage` alone can return the old frame while it is still going. */
async function waitForList(page: Playwright.Page, timeout = 30_000): Promise<Playwright.Frame> {
  const t0 = Date.now()
  for (;;) {
    const f = pageFrame(page)
    if (f !== undefined && f.url().includes('module=.%2FDebtPayoffPage')) return waitForPage(page, 'isolated', false, Math.max(1000, timeout - (Date.now() - t0)))
    if (Date.now() - t0 > timeout) throw new Error(`the list page did not load at ${page.url()}`)
    await sleep(30)
  }
}

const hostPath = (page: Playwright.Page): string => new URL(page.url()).pathname

/** A short description of what has focus, for a note. */
const focusNow = (page: Playwright.Page): Promise<string> => describeFocus(page)

async function perDebtChecks(pw: typeof Playwright, base: string): Promise<void> {
  await seedDebts(base, 5)
  const s = await login(base)
  const ids = await debtsByName(base)
  const d1 = ids['Debt 01']!
  const d3 = ids['Debt 03']!
  const d4 = ids['Debt 04']!
  const future = dayFromNow(120)
  // A lump sum aimed at Debt 03 and one the strategy places.
  await plugin(base, s, 'POST', '/lump-sums', { onDate: future, amount: '800', note: 'Tax refund', allocations: [{ debtId: d3, amount: '300' }] })
  await plugin(base, s, 'POST', '/lump-sums', { onDate: dayFromNow(150), amount: '100' })

  // ---- deep link: a fresh load of the address, no history behind it ----
  const o = await open(pw, base, { width: 1280, height: 900 })
  try {
    const calls = trackCalls(o.page)
    await o.page.goto(`${base}${DEBT_PAGE}/${d3}`)
    await dismissWizard(o.page)
    const frame = await waitForDebt(o.page, 'Debt 03')
    await sleep(500)
    check('perdebt deep link: one iframe, for the per-debt page', (await o.page.locator('iframe').count()) === 1)
    check('perdebt deep link: the iframe is titled "<plugin name> · <page title>"', (await o.page.locator(`iframe[title="${DEBT_PAGE_TITLE}"]`).count()) === 1)
    check('perdebt deep link: sandbox is exactly allow-scripts', (await o.page.locator('iframe').getAttribute('sandbox')) === 'allow-scripts')
    check('perdebt deep link: the frame document is the plugin frame, kind=page, module DebtPage', frame.url().includes('/plugin-frame#') && frame.url().includes('kind=page') && frame.url().includes('module=.%2FDebtPage'), frame.url())
    check('perdebt deep link: the frame was told the debt (its heading is the debt\'s name)', (await frame.locator('h1').allTextContents()).join() === 'Debt 03')
    check('perdebt deep link: the tab title is the manifest page title, not the debt\'s name', (await o.page.title()) === 'Debt details - Wicker Money', await o.page.title())
    const nav = await o.page.evaluate(() => ({
      links: [...document.querySelectorAll('nav a')].map((a) => (a.textContent ?? '').trim()),
      current: [...document.querySelectorAll('nav a[aria-current="page"]')].map((a) => (a.textContent ?? '').trim()),
    }))
    check('perdebt deep link: the page is not in the navigation', !nav.links.includes('Debt details') && nav.links.includes('Debt payoff'), nav.links)
    note('the sidebar link marked as the current page on the per-debt address', nav.current)
    check('perdebt deep link: the sidebar still marks "Debt payoff" as current (the address is under it)', nav.current.includes('Debt payoff'), nav.current)
    const lm = await o.page.evaluate(() => ({ main: document.querySelectorAll('main, [role="main"]').length, h1: document.querySelectorAll('main h1').length }))
    const fm = await frame.evaluate(() => ({ main: document.querySelectorAll('main, [role="main"]').length, h1: document.querySelectorAll('h1').length, first: document.querySelector('h1,h2,h3')?.tagName, headings: [...document.querySelectorAll('h1,h2,h3')].map((h) => `${h.tagName}:${(h.textContent ?? '').trim().slice(0, 30)}`) }))
    check('perdebt deep link: one main (the host\'s), one h1 (the frame\'s) and it is the first heading', lm.main === 1 && lm.h1 === 0 && fm.main === 0 && fm.h1 === 1 && fm.first === 'H1', { lm, fm })
    note('headings on the per-debt page', fm.headings)
    const reads = calls.filter((c) => c.method === 'GET').map((c) => c.path.replace(/\?.*/, ''))
    note('requests at load of the per-debt page', calls.map((c) => `${c.method} ${c.path} ${c.status}`))
    // The debt's own answer (with the payments behind its estimate) and the sources the picker lists are the two reads this page adds.
    const readKinds = [...new Set(reads.map((r) => r.replace(/^\/debts\/[0-9a-f-]{36}$/, '/debts/:id')))].sort()
    check('perdebt deep link: it reads settings, debts (with archived), the debt itself, suggestions, lump sums, payment sources and the plan, and nothing else', JSON.stringify(readKinds) === JSON.stringify(['/account-suggestions', '/debts', '/debts/:id', '/lump-sums', '/payment-sources', '/plan', '/settings']) && calls.some((c) => c.path.startsWith('/debts?includeArchived=true&tz=')), reads)
    check('perdebt deep link: every request answered 200 and none was a write', calls.every((c) => c.status === 200 && c.method === 'GET'), calls)
    const fit = await debtFit(o.page, frame)
    check('perdebt deep link: the frame is as tall as its content', Math.abs(fit.box - fit.content) <= 2, fit)
    note('frame height at load (desktop)', fit)
    const facts = await frame.evaluate(() => ({
      balance: document.querySelector('[data-testid="debt-balance"]')?.textContent,
      place: document.querySelector('[data-testid="debt-place"]')?.textContent,
      headline: document.querySelector('[data-testid="debt-headline"]')?.textContent,
      rows: document.querySelectorAll('.dp-schedule__table tbody tr').length,
      lumps: [...document.querySelectorAll('table')].filter((t) => (t.querySelector('caption')?.textContent ?? '').includes('aimed at this debt')).map((t) => t.querySelectorAll('tbody tr').length),
      lumpText: (document.querySelector('[data-testid="debt-lumps-none"]')?.textContent) ?? [...document.querySelectorAll('table')].filter((t) => (t.querySelector('caption')?.textContent ?? '').includes('aimed at this debt')).map((t) => t.textContent).join('|'),
    }))
    check('perdebt deep link: it shows the balance, its place, its payoff date and the first 12 months', /1,?900/.test(facts.balance ?? '') && /number \d of \d/.test(facts.place ?? '') && /^Paid off on /.test(facts.headline ?? '') && facts.rows === 12, facts)
    check('perdebt deep link: the lump sum aimed at this debt is listed, with its part', facts.lumps.join() === '1' && /300/.test(facts.lumpText) && /Tax refund/.test(facts.lumpText), facts)
    check('perdebt deep link: no console error, failed request or CSP violation', o.problems.length === 0, o.problems)
    await shot(o.page, 'perdebt-desktop')

    // Bad addresses under the page: the page says so and the way back works; nothing throws.
    const bad: Array<[string, string]> = [
      ['an id that is not one of the person\'s debts', `${DEBT_PAGE}/00000000-0000-4000-8000-000000000000`],
      ['no id', DEBT_PAGE],
      ['an id with a space', `${DEBT_PAGE}/a%20b`],
      ['two segments', `${DEBT_PAGE}/${d3}/extra`],
      ['an id with a query', `${DEBT_PAGE}/${d3}?id=${d1}`],
      ['a path longer than the protocol allows', `${DEBT_PAGE}/${'a'.repeat(3000)}`],
    ]
    for (const [what, path] of bad) {
      await o.page.goto(`${base}${path}`)
      await dismissWizard(o.page)
      const f = await (async () => { for (let i = 0; i < 400; i++) { const x = debtFrame(o.page); if (x !== undefined && (await x.evaluate(() => (document.querySelector('h1')?.textContent ?? '') !== '' && !document.body.textContent?.includes('Loading this debt')).catch(() => false))) return x; await sleep(40) } return undefined })()
      const h1 = f === undefined ? null : await f.locator('h1').first().textContent()
      const expectOk = what === 'an id with a query'
      check(`perdebt address, ${what}: ${expectOk ? 'the query is ignored and the debt shows' : 'the page says the debt was not found'}`, expectOk ? h1 === 'Debt 03' : h1 === 'Debt not found', h1)
    }
    check('perdebt address: no console error, failed request or CSP violation from any of them', o.problems.length === 0, o.problems)
    await o.page.goto(`${base}${DEBT_PAGE}/${d3}`)
    const back = await waitForDebt(o.page, 'Debt 03')
    void back
    // The first page ignores a path it does not know (as Forecast does) and shows itself.
    await o.page.goto(`${base}${PAGE_PATH}/zzz`)
    const list = await waitForList(o.page)
    check('perdebt address: an unknown address under the list page shows the list page (it ignores the path)', (await list.locator('h1').allTextContents()).join() === 'Debt payoff' && (await o.page.title()) === 'Debt payoff - Wicker Money', await o.page.title())
  } finally { await o.browser.close() }

  // ---- reached from the list; back, forward, focus, title, state ----
  const n = await open(pw, base, { width: 1280, height: 900 })
  try {
    const calls = trackCalls(n.page)
    const list = await gotoPage(n, base, 'isolated')
    check('perdebt list: each debt\'s name is a button named "Open <name>"', (await list.getByRole('button', { name: 'Open Debt 03' }).count()) === 1)
    await list.evaluate(() => { (window as unknown as { __marker: string }).__marker = 'list' })
    const t0 = Date.now()
    await list.getByRole('button', { name: 'Open Debt 03' }).click()
    const frame = await waitForDebt(n.page, 'Debt 03')
    const arrival = Date.now() - t0
    note('ms from the click on the list to the per-debt page loaded', arrival)
    check('perdebt arrive: the address is the debt\'s page and the tab title follows', hostPath(n.page) === `${DEBT_PAGE}/${d3}` && (await n.page.title()) === 'Debt details - Wicker Money', { path: hostPath(n.page), title: await n.page.title() })
    check('perdebt arrive: a different frame document was made (the module differs), not the list\'s kept', (await frame.evaluate(() => (window as unknown as { __marker?: string }).__marker ?? null)) === null && (await n.page.locator('iframe').count()) === 1)
    check('perdebt arrive: the list\'s frame document is gone (it was detached with its iframe)', list.isDetached())
    const arrivedFocus = await focusNow(n.page)
    note('where focus is on arrival (host)', arrivedFocus)
    check('perdebt arrive: focus is on the host\'s <main> (the shell\'s rule), not lost to the body', arrivedFocus.includes('main#main'), arrivedFocus)
    const firstTab = await press(n.page, 'Tab', describeFocus)
    check('perdebt arrive: Tab from <main> goes into the frame, to "Back to Debt payoff"', firstTab.includes('Back to Debt payoff'), firstTab)
    await frame.getByRole('button', { name: 'Back to Debt payoff' }).focus()

    // Back to the list through the page's own button (ctx.navigate).
    await frame.getByRole('button', { name: 'Back to Debt payoff' }).click()
    const list2 = await waitForList(n.page)
    check('perdebt back button: it returns to the list page (address and tab title)', hostPath(n.page) === PAGE_PATH && (await n.page.title()) === 'Debt payoff - Wicker Money', { path: hostPath(n.page), title: await n.page.title() })
    const backFocus = await focusNow(n.page)
    note('where focus is after the page\'s Back button (host)', backFocus)
    check('perdebt back button: focus is on the host\'s <main>', backFocus.includes('main#main'), backFocus)
    check('perdebt back button: it is not remembered which debt it came from (focus does not return to its name)', !(await list2.evaluate(() => document.activeElement?.tagName === 'BUTTON' && (document.activeElement?.textContent ?? '').includes('Debt 03'))))

    // Browser history: forward to the debt, back to the list.
    await n.page.goBack()
    const f3 = await waitForDebt(n.page, 'Debt 03')
    check('perdebt history: Back from the list... forward into the debt page loads the same debt', hostPath(n.page) === `${DEBT_PAGE}/${d3}` && (await f3.locator('h1').textContent()) === 'Debt 03', hostPath(n.page))
    await n.page.goBack()
    await waitForList(n.page)
    check('perdebt history: Back returns to the list page and its title', hostPath(n.page) === PAGE_PATH && (await n.page.title()) === 'Debt payoff - Wicker Money', hostPath(n.page))
    await n.page.goForward()
    const f4 = await waitForDebt(n.page, 'Debt 03')
    check('perdebt history: Forward returns to the debt page (a fresh frame, same debt)', hostPath(n.page) === `${DEBT_PAGE}/${d3}` && (await f4.locator('h1').textContent()) === 'Debt 03')

    // State in the frame does not survive history (ADR 0014 section 2), the address does.
    await f4.getByLabel('Extra each month').fill('77')
    await n.page.goBack()
    await waitForList(n.page)
    await n.page.goForward()
    const f5 = await waitForDebt(n.page, 'Debt 03')
    check('perdebt history: what was typed in the calculator is gone after back and forward (the frame is recreated)', (await f5.getByLabel('Extra each month').inputValue()) === '', await f5.getByLabel('Extra each month').inputValue())
    check('perdebt history: no console error, failed request or CSP violation', n.problems.length === 0, n.problems)

    // Previous and next: a path change under the page keeps the same frame document.
    await f5.evaluate(() => { (window as unknown as { __marker: string }).__marker = 'debt'; (window as unknown as { __runs: number }).__runs = 0 })
    await f5.getByLabel('Extra each month').fill('55')
    const readsBefore = calls.filter((c) => c.method === 'GET').length
    const t1 = Date.now()
    await f5.getByRole('button', { name: 'Next debt: Debt 04' }).click()
    const f6 = await waitForDebt(n.page, 'Debt 04')
    note('ms from Next debt to the next debt\'s page', Date.now() - t1)
    check('perdebt next: the address changed and the frame document is the same one (a marker set in it survived)', hostPath(n.page) === `${DEBT_PAGE}/${d4}` && (await f6.evaluate(() => (window as unknown as { __marker?: string }).__marker)) === 'debt')
    // The debts, the plan, the lump sums and the sources are for every debt; only the new debt's own answer is read.
    const readsAfter = (await eventually(async () => calls.filter((c) => c.method === 'GET').length, (n) => n > readsBefore, 3000))
    await sleep(400)
    const stepReads = calls.filter((c) => c.method === 'GET').slice(readsBefore).map((c) => c.path.replace(/\?.*/, ''))
    check('perdebt next: it loaded only the other debt\'s own answer (the rest is for every debt)', stepReads.length === 1 && stepReads[0] === `/debts/${d4}`, { readsBefore, readsAfter, stepReads })
    check('perdebt next: the calculator started afresh for the other debt', (await f6.getByLabel('Extra each month').inputValue()) === '')
    check('perdebt next: the tab title is the same static page title', (await n.page.title()) === 'Debt details - Wicker Money')
    const nextFocus = await focusNow(n.page)
    note('where focus is after Next debt', nextFocus)
    check('perdebt next: the page said which debt it is on (heading changed) and the frame still fits its content', Math.abs((await debtFit(n.page, f6)).box - (await debtFit(n.page, f6)).content) <= 2)
    await n.page.goBack()
    const f7 = await waitForDebt(n.page, 'Debt 03')
    check('perdebt next: browser Back from the next debt returns to the previous one in the same frame document', hostPath(n.page) === `${DEBT_PAGE}/${d3}` && (await f7.evaluate(() => (window as unknown as { __marker?: string }).__marker)) === 'debt')
    check('perdebt next: previous debt button exists at Debt 04 and not on Debt 01', (await f7.getByRole('button', { name: /^Previous debt: Debt 02/ }).count()) === 1)
  } finally { await n.browser.close() }
}

/** What has focus, from the page's point of view, descending into the frame; a control is named by its label when it has one. */
async function describeDebtFocus(page: Playwright.Page): Promise<string> {
  const host = await page.evaluate(() => {
    const el = document.activeElement
    if (el === null || el === document.body) return { kind: 'body' as const }
    if (el.tagName === 'IFRAME') return { kind: 'iframe' as const }
    const text = (el.getAttribute('aria-label') ?? el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 40)
    return { kind: 'el' as const, text: `${el.tagName.toLowerCase()}${el.id === 'main' ? '#main' : ''} "${text}"` }
  })
  if (host.kind === 'body') return 'body'
  if (host.kind === 'el') return host.text
  const f = debtFrame(page) ?? pageFrame(page)
  const inner = await f?.evaluate(() => {
    const el = document.activeElement
    if (el === null || el === document.body) return null
    const labels = (el as HTMLInputElement).labels
    const text = (el.getAttribute('aria-label') ?? (labels !== null && labels !== undefined && labels.length > 0 ? labels[0]?.textContent : null) ?? el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 40)
    return `${el.tagName.toLowerCase()} "${text}"`
  }).catch(() => null)
  return inner === null || inner === undefined ? 'iframe(nothing inside)' : inner
}

/** The text of the page's own polite live region. */
const debtStatus = (frame: Playwright.Frame): Promise<string> =>
  frame.evaluate(() => (document.querySelector('.dp > [role="status"][aria-live="polite"]')?.textContent ?? '').trim())

const resultText = async (frame: Playwright.Frame): Promise<string> => ((await frame.getByTestId('put-here-result').textContent()) ?? '').trim()

/** The debt-free date the list page's headline gives, as written there. */
async function listHeadlineDate(o: Opened, base: string): Promise<string> {
  await o.page.goto(`${base}${PAGE_PATH}`)
  const list = await waitForList(o.page)
  return ((await list.locator('.dp-headline').first().textContent()) ?? '').trim()
}

async function perDebtCalcChecks(pw: typeof Playwright, base: string): Promise<void> {
  await seedDebts(base, 5)
  const s = await login(base)
  const ids = await debtsByName(base)
  const d3 = ids['Debt 03']!
  const o = await open(pw, base, { width: 1280, height: 900 })
  try {
    const calls = trackCalls(o.page)
    await o.page.goto(`${base}${DEBT_PAGE}/${d3}`)
    await dismissWizard(o.page)
    const frame = await waitForDebt(o.page, 'Debt 03')
    const form = frame.getByRole('form', { name: 'Put money on Debt 03' })
    const button = form.getByRole('button', { name: 'Show what it changes' })
    check('perdebt calc: the form starts on "every month" with an empty amount', (await form.getByLabel('How').inputValue()) === 'monthly' && (await form.getByLabel('Extra each month').inputValue()) === '')

    // Refused on the field, with no request.
    const before = calls.length
    await form.getByLabel('Extra each month').fill('1,5')
    await button.click()
    await sleep(200)
    check('perdebt calc: a bad amount is marked invalid on its field, focused, with no request', (await form.getByLabel('Extra each month').getAttribute('aria-invalid')) === 'true' && (await frame.evaluate(() => document.activeElement?.closest('.wm-field')?.querySelector('label')?.textContent ?? '')) === 'Extra each month' && calls.length === before, { calls: calls.length - before })
    await form.getByLabel('Extra each month').fill('0')
    await button.click()
    await sleep(150)
    check('perdebt calc: zero is refused on the field too', (await form.getByText('Enter an amount more than zero.').count()) === 1 && calls.length === before)

    // Every month, busy while it works, focus kept, announced.
    await o.page.route('**/plan/put-here', async (route) => { await sleep(700); await route.continue() })
    await form.getByLabel('Extra each month').fill('100')
    await button.click()
    await sleep(250)
    const during = await frame.evaluate(() => ({ busy: document.querySelector('form button[type="submit"]')?.getAttribute('aria-disabled'), disabled: (document.querySelector('form button[type="submit"]') as HTMLButtonElement | null)?.disabled, focus: (document.activeElement?.textContent ?? '').trim() }))
    check('perdebt calc: while it works the button is aria-disabled (not disabled) and still has focus', during.busy === 'true' && during.disabled === false && during.focus === 'Show what it changes', during)
    // Playwright waits for an aria-disabled button to be enabled before it clicks; force it to press while busy, as a person can.
    await button.click({ force: true })
    await frame.getByTestId('put-here-result').waitFor()
    await o.page.unroute('**/plan/put-here')
    const monthly = await resultText(frame)
    note('answer, 100 a month on Debt 03', monthly)
    check('perdebt calc: every month: it says the debt-free date, how much sooner, the interest saved and when this debt is paid off', /^With \S+ more a month on Debt 03 you would be debt free on \S+, .* from now: .* sooner, saving \S+ in interest\. Debt 03 would be paid off on \S+ instead of \S+\.$/.test(monthly), monthly)
    check('perdebt calc: the live region says the same sentence', (await debtStatus(frame)) === monthly, { live: await debtStatus(frame), monthly })
    check('perdebt calc: after the answer the button is enabled and focus has not moved', (await button.getAttribute('aria-disabled')) !== 'true' && (await frame.evaluate(() => (document.activeElement?.textContent ?? '').trim())) === 'Show what it changes')
    const posts = calls.filter((c) => c.path === '/plan/put-here')
    check('perdebt calc: it was one POST to /plan/put-here (the second press while busy sent nothing), answered 200', posts.length === 1 && posts[0]?.status === 200, posts)
    const body = posts[0]?.body as Record<string, unknown>
    check('perdebt calc: the body is the debt, the mode, the amount as typed, the strategy, the extra and the time zone', body['debtId'] === d3 && body['mode'] === 'monthly' && body['amount'] === '100' && body['strategy'] === 'avalanche' && body['extra'] === '150.0000' && typeof body['tz'] === 'string' && body['onDate'] === undefined, body)
    check('perdebt calc: it saved nothing (no write but the question)', writes(calls).every((c) => c.path === '/plan/put-here'), writes(calls))
    const fit = await debtFit(o.page, frame)
    check('perdebt calc: the frame is as tall as its content with the answer shown', Math.abs(fit.box - fit.content) <= 2, fit)

    // Out of date once a number changes.
    await form.getByLabel('Extra each month').fill('1000')
    check('perdebt calc: changing a number marks the answer out of date', /^Out of date/.test(await resultText(frame)))

    // The answer is what saving it gives: the debt's own extra, read back on the list page.
    const promised = /debt free on (\S+),/.exec(monthly)?.[1]
    const ownPromised = /Debt 03 would be paid off on (\S+) instead/.exec(monthly)?.[1]
    await plugin(base, s, 'PUT', `/debts/${d3}`, { extraPayment: '100' })
    const headline = await listHeadlineDate(o, base)
    const listPaid = await (await waitForList(o.page)).evaluate(() => [...document.querySelectorAll('tr')].find((tr) => (tr.textContent ?? '').includes('Debt 03'))?.querySelector('td[data-col="payoff"]')?.textContent?.trim() ?? '')
    check('perdebt calc: saving it as the debt\'s extra gives the debt-free date the calculator promised', promised !== undefined && headline.includes(`Debt free on ${promised},`), { promised, headline })
    check('perdebt calc: ...and the debt\'s own payoff date on the list', ownPromised !== undefined && listPaid === ownPromised, { ownPromised, listPaid })
    await plugin(base, s, 'PUT', `/debts/${d3}`, { extraPayment: '0' })

    // Once, on a date.
    await o.page.goto(`${base}${DEBT_PAGE}/${d3}`)
    const f2 = await waitForDebt(o.page, 'Debt 03')
    const form2 = f2.getByRole('form', { name: 'Put money on Debt 03' })
    await form2.getByLabel('How').selectOption('once')
    check('perdebt calc: choosing "once" shows the date field and renames the amount', (await form2.getByLabel('Date paid').count()) === 1 && (await form2.getByLabel('Amount').count()) === 1)
    await form2.getByLabel('Amount').fill('500')
    await form2.getByRole('button', { name: 'Show what it changes' }).click()
    await sleep(200)
    check('perdebt calc: once with no date is refused on the date field, with no request', (await form2.getByLabel('Date paid').getAttribute('aria-invalid')) === 'true')
    const onDate = dayFromNow(90)
    await form2.getByLabel('Date paid').fill(onDate)
    await form2.getByRole('button', { name: 'Show what it changes' }).click()
    await f2.getByTestId('put-here-result').waitFor()
    const once = await resultText(f2)
    note('answer, 500 once on a date', once)
    check('perdebt calc: once: it names the amount and date and says the debt-free date and interest saved', /^With \S+ on Debt 03 on \S+ you would be debt free on \S+, .* from now: .*, saving \S+ in interest\./.test(once), once)
    const oncePosts = calls.filter((c) => c.path === '/plan/put-here')
    const onceBody = oncePosts.at(-1)?.body as Record<string, unknown>
    check('perdebt calc: once: the body carries the mode and the date', onceBody['mode'] === 'once' && onceBody['onDate'] === onDate && onceBody['amount'] === '500', onceBody)
    const oncePromise = /debt free on (\S+),/.exec(once)?.[1]
    const lump = await plugin(base, s, 'POST', '/lump-sums', { onDate, amount: '500', allocations: [{ debtId: d3, amount: '500' }] })
    const lumpId = (lump.json as { id: string }).id
    const oh = await listHeadlineDate(o, base)
    check('perdebt calc: once: saving it as a lump sum aimed at the debt gives the date the calculator promised', oncePromise !== undefined && oh.includes(`Debt free on ${oncePromise},`), { oncePromise, oh })
    await plugin(base, s, 'DELETE', `/lump-sums/${lumpId}`)

    // Past and beyond-the-limit dates.
    await o.page.goto(`${base}${DEBT_PAGE}/${d3}`)
    const f3 = await waitForDebt(o.page, 'Debt 03')
    const form3 = f3.getByRole('form', { name: 'Put money on Debt 03' })
    await form3.getByLabel('How').selectOption('once')
    await form3.getByLabel('Amount').fill('900')
    await form3.getByLabel('Date paid').fill(dayFromNow(-30))
    await form3.getByRole('button', { name: 'Show what it changes' }).click()
    await f3.getByTestId('put-here-result').waitFor()
    check('perdebt calc: a date that has passed says it changes nothing', (await resultText(f3)) === 'That date has passed, so the plan would ignore it and nothing would change.', await resultText(f3))
    await form3.getByLabel('Date paid').fill('2099-01-01')
    await form3.getByRole('button', { name: 'Show what it changes' }).click()
    await eventually(() => resultText(f3), (t) => /after the plan ends/.test(t))
    check('perdebt calc: a date after the plan ends says it changes nothing', (await resultText(f3)) === 'That date is after the plan ends, so nothing would change.', await resultText(f3))
    check('perdebt calc: neither saved anything', writes(calls).every((c) => c.path === '/plan/put-here' || c.path === `/debts/${d3}` || c.path === '/lump-sums' || c.path.startsWith('/lump-sums/')), writes(calls).map((c) => `${c.method} ${c.path}`))

    // Enter in the amount field asks (the form shim for a sandboxed frame), by keyboard alone.
    await form3.getByLabel('How').selectOption('monthly')
    await form3.getByLabel('Extra each month').fill('60')
    const n0 = calls.filter((c) => c.path === '/plan/put-here').length
    await form3.getByLabel('Extra each month').press('Enter')
    await eventually(async () => calls.filter((c) => c.path === '/plan/put-here').length, (v) => v > n0)
    check('perdebt calc: Enter in the amount asks the question, with focus kept on the field', calls.filter((c) => c.path === '/plan/put-here').length === n0 + 1 && (await f3.evaluate(() => document.activeElement?.closest('.wm-field')?.querySelector('label')?.textContent ?? '')) === 'Extra each month')
    check('perdebt calc: no console error, failed request or CSP violation', o.problems.length === 0, o.problems)
  } finally { await o.browser.close() }
}

async function perDebtStateChecks(pw: typeof Playwright, base: string): Promise<void> {
  await seedDebts(base, 5)
  const s = await login(base)
  const ids = await debtsByName(base)
  const d2 = ids['Debt 02']!
  const d4 = ids['Debt 04']!
  const d5 = ids['Debt 05']!
  const deferred = (await plugin(base, s, 'POST', '/debts', { name: 'Deferred loan', balance: '3000', apr: '6', minimumPayment: '100', repaymentStartsOn: dayFromNow(200) })).json as { id: string }
  const o = await open(pw, base, { width: 1280, height: 900 })
  try {
    const calls = trackCalls(o.page)

    // Left out of the plan.
    await plugin(base, s, 'PUT', `/debts/${d2}`, { included: false })
    await o.page.goto(`${base}${DEBT_PAGE}/${d2}`)
    await dismissWizard(o.page)
    const f = await waitForDebt(o.page, 'Debt 02')
    check('perdebt states, left out of the plan: the page is found, tagged, and says it has no place', (await f.getByText('Not in plan').count()) === 1 && /left out of the plan/.test((await f.getByTestId('debt-place').textContent()) ?? ''))
    check('perdebt states, left out of the plan: no calculator and no schedule, with the reason and the way back in', (await f.getByRole('form', { name: /Put money on/ }).count()) === 0 && (await f.getByRole('table', { name: /month by month/ }).count()) === 0 && /left out of the plan/.test((await f.getByTestId('put-here-unavailable').textContent()) ?? ''))
    await f.getByRole('button', { name: 'Put it back in the plan' }).click()
    await f.getByRole('form', { name: 'Put money on Debt 02' }).waitFor()
    await eventually(() => f.getByRole('table', { name: /month by month/ }).count(), (c) => c === 1)
    check('perdebt states, left out of the plan: "Put it back in the plan" is one PUT with included:true, and the calculator and schedule appear', writes(calls).length === 1 && writes(calls)[0]?.method === 'PUT' && JSON.stringify(writes(calls)[0]?.body) === '{"included":true}' && (await f.getByRole('table', { name: /month by month/ }).count()) === 1, { writes: writes(calls), tables: await f.getByRole('table').evaluateAll((t) => t.map((x) => x.textContent?.slice(0, 40))) })
    check('perdebt states, left out of the plan: the live region says it is in the plan', /Debt 02 is now in the plan/.test(await debtStatus(f)), await debtStatus(f))
    // A direct request for a left-out debt is refused by the server in its own words (what the page never sends).
    await plugin(base, s, 'PUT', `/debts/${d2}`, { included: false })
    const refused = await plugin(base, s, 'POST', '/plan/put-here', { mode: 'monthly', debtId: d2, amount: '10' })
    check('perdebt states: the server refuses a left-out debt with 409 debt_not_in_plan', refused.status === 409 && (refused.json as { code?: string }).code === 'debt_not_in_plan', refused)
    await plugin(base, s, 'PUT', `/debts/${d2}`, { included: true })

    // Archived: found (the page loads archived debts), no calculator.
    await plugin(base, s, 'PUT', `/debts/${d5}`, { archived: true })
    await o.page.goto(`${base}${DEBT_PAGE}/${d5}`)
    const fa = await waitForDebt(o.page, 'Debt 05')
    check('perdebt states, archived: the page is found and tagged Archived', (await fa.getByText('Archived', { exact: true }).count()) >= 1)
    check('perdebt states, archived: no calculator, no payoff section, and it says why', (await fa.getByRole('form', { name: /Put money on/ }).count()) === 0 && (await fa.getByRole('heading', { name: 'Payoff' }).count()) === 0 && /archived/.test((await fa.getByTestId('put-here-unavailable').textContent()) ?? ''))
    const archivedRefused = await plugin(base, s, 'POST', '/plan/put-here', { mode: 'monthly', debtId: d5, amount: '10' })
    check('perdebt states: the server refuses an archived debt with 409 debt_archived', archivedRefused.status === 409 && (archivedRefused.json as { code?: string }).code === 'debt_archived', archivedRefused)

    // Deferred: the calculator works, and says repayment has not started.
    await o.page.goto(`${base}${DEBT_PAGE}/${deferred.id}`)
    const fd = await waitForDebt(o.page, 'Deferred loan')
    check('perdebt states, deferred: its place says repayment has not started and what can pay it', /Repayment has not started/.test((await fd.getByTestId('debt-place').textContent()) ?? ''))
    const dform = fd.getByRole('form', { name: 'Put money on Deferred loan' })
    await dform.getByLabel('Extra each month').fill('200')
    await dform.getByRole('button', { name: 'Show what it changes' }).click()
    await fd.getByTestId('put-here-result').waitFor()
    const dres = await resultText(fd)
    check('perdebt states, deferred: a monthly amount works (an extra pays a debt before its repayment starts) and saves interest', /^With \S+ more a month on Deferred loan you would be debt free/.test(dres) && /saving \S+ in interest/.test(dres) && !/saving no interest/.test(dres), dres)
    note('answer for a deferred debt, 200 a month', dres)

    // Nothing owed.
    await plugin(base, s, 'PUT', `/debts/${d4}`, { balance: '0' })
    await o.page.goto(`${base}${DEBT_PAGE}/${d4}`)
    const fz = await waitForDebt(o.page, 'Debt 04')
    check('perdebt states, nothing owed: no calculator and no payoff section, and it says so', (await fz.getByRole('form', { name: /Put money on/ }).count()) === 0 && /Nothing is owed/.test((await fz.getByTestId('put-here-unavailable').textContent()) ?? ''))

    // Deleted while the page is open elsewhere: a fresh load says not found.
    await plugin(base, s, 'DELETE', `/debts/${d4}`)
    await o.page.goto(`${base}${DEBT_PAGE}/${d4}`)
    const fx = await (async () => { for (let i = 0; i < 400; i++) { const x = debtFrame(o.page); if (x !== undefined && (await x.evaluate(() => document.querySelector('h1')?.textContent === 'Debt not found').catch(() => false))) return x; await sleep(40) } return undefined })()
    check('perdebt states, deleted: the page says the debt was not found, and Back to Debt payoff goes to the list', fx !== undefined)
    if (fx !== undefined) {
      await fx.getByRole('button', { name: 'Back to Debt payoff' }).click()
      await waitForList(o.page)
      check('perdebt states, deleted: the way back lands on the list page', hostPath(o.page) === PAGE_PATH)
    }
    check('perdebt states: no console error, failed request or CSP violation', o.problems.length === 0, o.problems)
  } finally { await o.browser.close() }
}

async function perDebtDialogChecks(pw: typeof Playwright, base: string): Promise<void> {
  await seedDebts(base, 5)
  const ids = await debtsByName(base)
  const d3 = ids['Debt 03']!
  const o = await open(pw, base, { width: 1280, height: 600 })
  try {
    const calls = trackCalls(o.page)
    await o.page.goto(`${base}${DEBT_PAGE}/${d3}`)
    await dismissWizard(o.page)
    const frame = await waitForDebt(o.page, 'Debt 03')
    await o.page.evaluate(() => window.scrollTo(0, 200))
    // Playwright scrolls a button into view before it clicks it; do that first, so the position read is the one the dialog opens from.
    await frame.getByRole('button', { name: 'Edit this debt' }).scrollIntoViewIfNeeded()
    const y0 = await o.page.evaluate(() => Math.round(window.scrollY))
    await frame.getByRole('button', { name: 'Edit this debt' }).click()
    const dialog = frame.getByRole('dialog', { name: 'Edit Debt 03' })
    await dialog.waitFor()
    const trace: number[] = []
    for (let i = 0; i < 8; i++) { trace.push(await o.page.evaluate(() => Math.round(scrollY))); await sleep(60) }
    note('window scrollY after opening the dialog on the per-debt page (60 ms apart; it was 200)', trace)
    await eventually(() => o.page.locator('.plugin-frame').getAttribute('data-lifted'), (v) => v === 'true')
    await sleep(350)
    const geom = await o.page.evaluate(() => {
      const r = document.querySelector('iframe')!.getBoundingClientRect()
      return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), vw: innerWidth, vh: innerHeight, scrollY: Math.round(scrollY), lock: document.documentElement.hasAttribute('data-wm-frame-modal') }
    })
    check('perdebt dialog: the frame is lifted over the visible window and the window does not scroll under it (the same mechanism as on the list page)', geom.lock && geom.h === geom.vh - Math.max(0, geom.y) && geom.scrollY === y0, { geom, y0, scrollYBefore: y0 })
    const rect = await frame.evaluate(() => { const r = document.querySelector('dialog')!.getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), vh: innerHeight } })
    check('perdebt dialog: the dialog fills the window, not the page frame', rect.top >= 0 && rect.bottom <= rect.vh + 1, rect)
    // Tab stays inside.
    const stops = new Set<string>()
    for (let i = 0; i < 24; i++) { await o.page.keyboard.press('Tab'); stops.add(await frame.evaluate(() => (document.activeElement?.closest('dialog') !== null ? 'in' : 'out'))) }
    check('perdebt dialog: 24 Tab presses stay inside the dialog', [...stops].join() === 'in', [...stops])
    await o.page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'detached' })
    await sleep(350)
    const after = await frame.evaluate(() => (document.activeElement?.textContent ?? '').trim())
    check('perdebt dialog: Escape closes it, the window is where it was, and focus returns to "Edit this debt"', after === 'Edit this debt' && (await o.page.evaluate(() => Math.round(scrollY))) === y0 && !(await o.page.evaluate(() => document.documentElement.hasAttribute('data-wm-frame-modal'))), { after })

    // Save a new balance: one PUT, and the page shows it.
    await frame.getByRole('button', { name: 'Edit this debt' }).click()
    const dlg2 = frame.getByRole('dialog', { name: 'Edit Debt 03' })
    await dlg2.waitFor()
    await sleep(350)
    await dlg2.getByLabel('Balance', { exact: true }).fill('1111')
    await dlg2.getByRole('button', { name: /^Save/ }).click()
    await dlg2.waitFor({ state: 'detached' })
    await eventually(async () => (await frame.getByTestId('debt-balance').textContent()) ?? '', (t) => /1,?111/.test(t))
    const put = writes(calls).at(-1)
    check('perdebt dialog: saving is one PUT to the debt, and the balance on the page changes', put?.method === 'PUT' && put.path === `/debts/${d3}` && put.status === 200 && /1,?111/.test((await frame.getByTestId('debt-balance').textContent()) ?? ''), put)
    check('perdebt dialog: the schedule was worked out again from the new balance (its first month\'s "still owed" is below it)', await frame.evaluate(() => { const t = document.querySelector('.dp-schedule__table tbody tr td[data-col="balance"]')?.textContent ?? ''; return Number(t.replace(/[^0-9.]/g, '')) < 1111 }))

    // Remove it: the page leaves for the list.
    await frame.getByRole('button', { name: 'Edit this debt' }).click()
    const dlg3 = frame.getByRole('dialog', { name: 'Edit Debt 03' })
    await dlg3.waitFor()
    await sleep(350)
    await dlg3.getByRole('button', { name: 'Remove this debt' }).click()
    await dlg3.getByRole('button', { name: /^Yes, remove/ }).click()
    await waitForList(o.page)
    await landed(calls)
    const gone = { path: hostPath(o.page), opens: await (pageFrame(o.page) as Playwright.Frame).getByRole('button', { name: 'Open Debt 03' }).count(), writes: writes(calls).map((c) => `${c.method} ${c.path} ${c.status}`) }
    check('perdebt dialog: removing the debt leaves for the list page, and the debt is gone from it', gone.path === PAGE_PATH && gone.opens === 0, gone)
    check('perdebt dialog: no console error, failed request or CSP violation', o.problems.length === 0, o.problems)
  } finally { await o.browser.close() }
}

async function perDebtA11yChecks(pw: typeof Playwright, base: string): Promise<void> {
  await seedDebts(base, 5)
  const s = await login(base)
  const ids = await debtsByName(base)
  const d3 = ids['Debt 03']!
  await plugin(base, s, 'POST', '/lump-sums', { onDate: dayFromNow(120), amount: '800', note: 'Tax refund', allocations: [{ debtId: d3, amount: '300' }] })
  for (const scheme of ['light', 'dark'] as const) {
    const o = await open(pw, base, { width: 1280, height: 900, scheme })
    try {
      await o.page.goto(`${base}${DEBT_PAGE}/${d3}`)
      await dismissWizard(o.page)
      const frame = await waitForDebt(o.page, 'Debt 03')
      const form = frame.getByRole('form', { name: 'Put money on Debt 03' })
      await form.getByLabel('Extra each month').fill('100')
      await form.getByRole('button', { name: 'Show what it changes' }).click()
      await frame.getByTestId('put-here-result').waitFor()
      await sleep(400)
      const withAll = await axeRun(frame, [])
      note(`axe in the per-debt page frame with no exclusions (${scheme})`, withAll.map((v) => `${v.id}(${v.nodes})`))
      const inFrame = await axeRun(frame, FRAME_EXCLUDED_RULES)
      check(`perdebt a11y ${scheme}: axe in the page frame with an answer shown (WCAG 2 A/AA, 2.1, 2.2 AA, best practice), page-level rules excluded: 0 violations`, inFrame.length === 0, inFrame)
      const hostAxe = await axeRun(o.page.mainFrame(), ['page-has-heading-one'])
      check(`perdebt a11y ${scheme}: axe on the host document with the page frame in it: 0 violations`, hostAxe.length === 0, hostAxe)
      await form.getByLabel('How').selectOption('once')
      await form.getByLabel('Amount').fill('0')
      await form.getByRole('button', { name: 'Show what it changes' }).click()
      await sleep(200)
      const errs = await axeRun(frame, FRAME_EXCLUDED_RULES)
      check(`perdebt a11y ${scheme}: axe with field errors shown: 0 violations`, errs.length === 0, errs)
      await frame.getByRole('button', { name: 'Edit this debt' }).click()
      await frame.getByRole('dialog').waitFor()
      await eventually(() => o.page.locator('.plugin-frame').getAttribute('data-lifted'), (v) => v === 'true')
      await sleep(350)
      const dlgFrame = await axeRun(frame, FRAME_EXCLUDED_RULES)
      const dlgHost = await axeRun(o.page.mainFrame(), ['page-has-heading-one'])
      check(`perdebt a11y ${scheme}: axe with the dialog open, frame and host: 0 violations`, dlgFrame.length === 0 && dlgHost.length === 0, { dlgFrame, dlgHost })
      await o.page.keyboard.press('Escape')
      await sleep(300)
      // A not-found page and a page with a debt left out of the plan.
      await o.page.goto(`${base}${DEBT_PAGE}/00000000-0000-4000-8000-000000000000`)
      const nf = await (async () => { for (let i = 0; i < 400; i++) { const x = debtFrame(o.page); if (x !== undefined && (await x.evaluate(() => document.querySelector('h1')?.textContent === 'Debt not found').catch(() => false))) return x; await sleep(40) } throw new Error('no not-found page') })()
      const nfAxe = await axeRun(nf, FRAME_EXCLUDED_RULES)
      check(`perdebt a11y ${scheme}: axe on the not-found page: 0 violations`, nfAxe.length === 0, nfAxe)
    } finally { await o.browser.close() }
  }

  // Tab order, Shift+Tab, the end of the page, and the live region.
  const o = await open(pw, base, { width: 1280, height: 900 })
  try {
    await o.page.goto(`${base}${DEBT_PAGE}/${d3}`)
    await dismissWizard(o.page)
    const frame = await waitForDebt(o.page, 'Debt 03')
    await sleep(500)
    const total = await frame.evaluate(() => Number(/of (\d+) months/.exec(document.querySelector('.dp-schedule__more')?.textContent ?? '')?.[1]))
    await o.page.evaluate(() => document.getElementById('main')!.focus())
    const stops: string[] = []
    for (let i = 0; i < 14; i++) { stops.push(await press(o.page, 'Tab', describeDebtFocus)); if (stops.at(-1)?.includes('Skip to content') === true || stops.at(-1) === 'body') break }
    note('Tab from <main> on the per-debt page', stops)
    const expected = ['button "Back to Debt payoff"', 'button "Previous debt: Debt 02"', 'button "Next debt: Debt 04"', 'button "Edit this debt"', 'summary "Correct the balance or change where paym"', `button "Show ${Math.min(12, total - 12)} more"`, `button "Show all ${total}"`, 'select "How"', 'input "Extra each month"', 'button "Show what it changes"']
    check('perdebt a11y: Tab from <main> visits these controls in this order: back, previous, next, edit, the disclosure holding the payment source picker, the schedule\'s two buttons, then the calculator', JSON.stringify(stops.slice(0, expected.length)) === JSON.stringify(expected), { stops, expected })
    check('perdebt a11y: after the last control Tab leaves the page (the skip link: the host\'s ring), it is not trapped', stops.at(expected.length)?.includes('Skip to content') === true || stops.at(expected.length) === 'body', stops.slice(expected.length))
    await o.page.evaluate(() => document.getElementById('main')!.focus())
    for (let i = 0; i < expected.length; i++) await press(o.page, 'Tab', describeDebtFocus)
    const backs: string[] = [await describeDebtFocus(o.page)]
    for (let i = 0; i < expected.length - 1; i++) backs.push(await press(o.page, 'Shift+Tab', describeDebtFocus))
    check('perdebt a11y: Shift+Tab from the last control walks back through the same controls in reverse', JSON.stringify(backs) === JSON.stringify([...expected].reverse()), { backs })
    const regions = await frame.evaluate(() => [...document.querySelectorAll('[role="status"],[role="alert"],[aria-live]')].map((e) => ({ live: e.getAttribute('aria-live'), role: e.getAttribute('role') })))
    check('perdebt a11y: the page\'s live region is polite and atomic and mounted from the start', await frame.evaluate(() => { const e = document.querySelector('.dp > [role="status"]'); return e?.getAttribute('aria-live') === 'polite' && e.getAttribute('aria-atomic') === 'true' }), regions)
    // The schedule's "Show 12 more": busy-free, keeps focus on its own place, and the frame follows the height.
    const fit0 = await debtFit(o.page, frame)
    await frame.getByRole('button', { name: 'Show all ' + total }).click()
    await sleep(300)
    const fit1 = await debtFit(o.page, frame)
    check('perdebt a11y: showing the whole schedule makes the frame taller to match its content', fit1.box > fit0.box && Math.abs(fit1.box - fit1.content) <= 2, { fit0, fit1 })
    check('perdebt a11y: no console error, failed request or CSP violation', o.problems.length === 0, o.problems)
  } finally { await o.browser.close() }
}

async function perDebtPhoneChecks(pw: typeof Playwright, base: string): Promise<void> {
  await seedDebts(base, 5)
  const ids = await debtsByName(base)
  const d3 = ids['Debt 03']!
  for (const width of [390, 360]) {
    const o = await open(pw, base, { width, height: 844 })
    try {
      await o.page.goto(`${base}${DEBT_PAGE}/${d3}`)
      await dismissWizard(o.page)
      const frame = await waitForDebt(o.page, 'Debt 03')
      const form = frame.getByRole('form', { name: 'Put money on Debt 03' })
      await form.getByLabel('Extra each month').fill('100')
      await form.getByRole('button', { name: 'Show what it changes' }).click()
      await frame.getByTestId('put-here-result').waitFor()
      await sleep(400)
      const m = await frame.evaluate(() => ({
        sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth,
        small: [...document.querySelectorAll('.dp-debtbar .wm-btn, form .wm-btn, .dp-schedule__more .wm-btn')].map((b) => Math.round(b.getBoundingClientRect().height)).filter((h) => h < 44).length,
        buttons: document.querySelectorAll('.dp-debtbar .wm-btn, form .wm-btn, .dp-schedule__more .wm-btn').length,
      }))
      const host = await o.page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }))
      check(`perdebt phone ${width}: the frame has no horizontal overflow`, m.sw <= m.cw, m)
      check(`perdebt phone ${width}: the host has no horizontal overflow`, host.sw <= host.cw, host)
      check(`perdebt phone ${width}: its buttons are at least 44 px tall`, m.small === 0 && m.buttons >= 4, m)
      const fit = await debtFit(o.page, frame)
      check(`perdebt phone ${width}: the frame is as tall as its content`, Math.abs(fit.box - fit.content) <= 2, fit)
      const tableOverflow = await frame.evaluate(() => [...document.querySelectorAll('table')].filter((t) => t.scrollWidth > (t.parentElement?.clientWidth ?? 0) + 1).length)
      check(`perdebt phone ${width}: no table is wider than its card`, tableOverflow === 0, tableOverflow)
      await frame.getByRole('button', { name: 'Edit this debt' }).click()
      await frame.getByRole('dialog').waitFor()
      await sleep(400)
      const dm = await frame.evaluate(() => { const d = document.querySelector('dialog')!; return { sw: d.scrollWidth, cw: d.clientWidth, top: Math.round(d.getBoundingClientRect().top) } })
      check(`perdebt phone ${width}: the dialog is a sheet with no horizontal overflow`, dm.sw <= dm.cw, dm)
      await o.page.keyboard.press('Escape')
      check(`perdebt phone ${width}: no console error, failed request or CSP violation`, o.problems.length === 0, o.problems)
      await shot(o.page, `perdebt-phone-${width}`)
    } finally { await o.browser.close() }
  }
}

/** `PERDEBT_PARTS=core,calc,states,dialog,a11y,phone` runs some of the group (default: all). */
async function perDebtGroup(pw: typeof Playwright, base: string): Promise<void> {
  const parts = (process.env['PERDEBT_PARTS'] ?? '').split(',').filter((p) => p !== '')
  const part = (name: string): boolean => parts.length === 0 || parts.includes(name)
  if (part('core')) await perDebtChecks(pw, base)
  if (part('calc')) await perDebtCalcChecks(pw, base)
  if (part('states')) await perDebtStateChecks(pw, base)
  if (part('dialog')) await perDebtDialogChecks(pw, base)
  if (part('a11y')) await perDebtA11yChecks(pw, base)
  if (part('phone')) await perDebtPhoneChecks(pw, base)
  await clearDebts(base)
}

// ---------------------------------------------------------------------------
// estimate (a debt's balance worked out from the payments in the ledger)
// ---------------------------------------------------------------------------

/** What the frame shows of a debt's balance. */
async function balanceFacts(frame: Playwright.Frame): Promise<{ balance: string; chip: string[]; summary: string; warnings: string[]; howText: string; open: boolean }> {
  return frame.evaluate(() => ({
    balance: document.querySelector('[data-testid="debt-balance"]')?.textContent ?? '',
    chip: [...document.querySelectorAll('[data-testid="estimated-chip"]')].map((c) => c.textContent ?? ''),
    summary: document.querySelector('[data-testid="payments-disclosure"] summary')?.textContent ?? '',
    warnings: [...document.querySelectorAll('[data-testid="estimate-warnings"] li')].map((li) => li.textContent ?? ''),
    howText: document.querySelector('[data-testid="balance-how"]')?.textContent ?? '',
    open: (document.querySelector('[data-testid="payments-disclosure"]') as HTMLDetailsElement | null)?.open ?? false,
  }))
}

/** Sets the day a debt's balance was true, as the plugin's own database role (the API only ever sets it to today). */
async function anchorDebt(userId: string, debtId: string, day: string): Promise<void> {
  const config = loadConfig({ ...process.env, NODE_ENV: 'test', LOG_LEVEL: 'silent' } as NodeJS.ProcessEnv)
  configureTenantContext(config.AUTH_SECRET)
  const db = createDb(config.DATABASE_URL, { max: 1, statementTimeoutMillis: config.DB_STATEMENT_TIMEOUT })
  interface Update { updateTable(t: string): { set(v: Record<string, unknown>): { where(c: string, op: string, v: unknown): { execute(): Promise<unknown> } } } }
  try {
    const role = `${new URL(config.DATABASE_URL).username}_plugin_debt_payoff`
    await asPlugin(db, role, userId, async (trx) => {
      await (trx.withSchema('plugin_debt_payoff') as unknown as Update).updateTable('debts').set({ balance_as_of: day }).where('id', '=', debtId).execute()
    })
  } finally { await db.destroy() }
}

async function estimateChecks(pw: typeof Playwright, base: string): Promise<void> {
  await clearDebts(base)
  const s = await login(base)
  const userId = (JSON.parse(Buffer.from(s.access.split('.')[1] ?? '', 'base64url').toString()) as { sub: string }).sub
  const accounts = await ensureAccounts(base)
  const coreCall = async (method: string, path: string, body?: unknown): Promise<{ status: number; json: Record<string, unknown> | null }> => {
    const res = await fetch(`${base}/api/v1${path}`, {
      method, headers: { authorization: `Bearer ${s.access}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    return { status: res.status, json: (await res.json().catch(() => null)) as Record<string, unknown> | null }
  }
  const stamp = String(Date.now())
  const payCat = (await coreCall('POST', '/categories', { name: `Est pay ${stamp}`, slug: `est-pay-${stamp}`, kind: 'expense' })).json?.['id'] as string
  const otherCat = (await coreCall('POST', '/categories', { name: `Est other ${stamp}`, slug: `est-other-${stamp}`, kind: 'expense' })).json?.['id'] as string
  const txIds: string[] = []
  const tx = async (amount: string, day: string, merchant: string, categoryId: string): Promise<void> => {
    const r = await coreCall('POST', '/transactions', { accountId: accounts.card, amount, merchant, transactionDate: day, categoryId })
    if (r.status !== 201) throw new Error(`transaction: ${r.status} ${JSON.stringify(r.json)}`)
    txIds.push(r.json?.['id'] as string)
  }
  const anchorDay = dayFromNow(-20)
  await tx('-999.00', dayFromNow(-40), 'Before the anchor', payCat)
  await tx('-400.00', dayFromNow(-10), 'Est lender', payCat)
  await tx('-300.00', dayFromNow(-4), 'Est lender', payCat)
  await tx('-50.00', dayFromNow(-3), 'Est groceries', otherCat)

  const made = await plugin(base, s, 'POST', '/debts', { name: 'Est card', balance: '2000', apr: '0', minimumPayment: '50', paymentSource: 'category', paymentCategoryId: payCat, tz: 'UTC' })
  check('estimate: a debt with a payment category is created', made.status === 200, made)
  const estId = (made.json as { id: string }).id
  await anchorDebt(userId, estId, anchorDay)
  const plain = await plugin(base, s, 'POST', '/debts', { name: 'Est plain', balance: '900', apr: '0', minimumPayment: '30' })
  check('estimate: a debt with no source is created', plain.status === 200, plain)

  try {
    const o = await open(pw, base, { width: 1280, height: 900 })
    try {
      const calls = trackCalls(o.page)
      await o.page.goto(`${base}${DEBT_PAGE}/${estId}`)
      await dismissWizard(o.page)
      const frame = await waitForDebt(o.page, 'Est card')
      await eventually(async () => (await balanceFacts(frame)).summary, (v) => v !== '')
      const f = await balanceFacts(frame)
      note('balance facts at load', f)
      check('estimate: the page shows what the debt is estimated to owe (2000 less 700), not the balance that was set', /1,?300/.test(f.balance) && !/2,?000/.test(f.balance), f)
      check('estimate: the balance carries no "Estimated from" chip (the date is said once, in the how-it-was-worked-out text)', f.chip.length === 0 && /you set on /.test(f.howText), { chip: f.chip, howText: f.howText })
      check('estimate: the disclosure says how many payments and their total, and starts closed', /^2 payments since .*: .*700/.test(f.summary) && !f.open, f)
      check('estimate: it says how the figure was worked out, from the balance that was set', /balance of .*2,?000.* you set on /.test(f.howText), f.howText)
      check('estimate: every request answered 200, reading the debt itself and the payment sources, and writing nothing', calls.every((c) => c.status === 200 && c.method === 'GET') && calls.some((c) => /^\/debts\/[0-9a-f-]{36}\?tz=/.test(c.path)) && calls.some((c) => c.path === '/payment-sources'), calls.map((c) => `${c.method} ${c.path} ${c.status}`))

      // The disclosure opens from the keyboard, and the frame follows the height.
      const fit0 = await debtFit(o.page, frame)
      await frame.locator('[data-testid="payments-disclosure"] summary').focus()
      await o.page.keyboard.press('Enter')
      await sleep(300)
      const opened = await balanceFacts(frame)
      const rows = await frame.locator('[data-testid="payments-disclosure"] ul[aria-label="Payments counted"] li').allTextContents()
      const fit1 = await debtFit(o.page, frame)
      check('estimate: Enter on the summary opens the list of counted payments (the 400 and the 300, not the one before the anchor or the other category)', opened.open && rows.length === 2 && /400/.test(rows[0] ?? '') && /300/.test(rows[1] ?? ''), { opened: opened.open, rows })
      check('estimate: opening it makes the frame taller to match its content', fit1.box > fit0.box && Math.abs(fit1.box - fit1.content) <= 2, { fit0, fit1 })
      await shot(o.page, 'estimate-desktop')

      // Reconcile: Enter in the field, busy with focus kept, announced, and the estimate restarts.
      await openCorrection(frame)
      const rform = frame.getByRole('form', { name: 'Reconcile Est card' })
      const field = rform.getByLabel('Balance on your statement')
      await field.fill('lots')
      await field.press('Enter')
      check('estimate: a balance that is not an amount is marked invalid on its field, with no request', (await field.getAttribute('aria-invalid')) === 'true' && writes(calls).length === 0, writes(calls))
      await field.fill('1250.00')
      const writesBefore = writes(calls).length
      await field.press('Enter')
      const during = await frame.evaluate(() => { const b = document.querySelector('form[aria-label="Reconcile Est card"] button') as HTMLButtonElement; return { busy: b.getAttribute('aria-disabled'), disabled: b.disabled } })
      note('the Reconcile button while it works', during)
      await landed(calls)
      await eventually(async () => debtStatus(frame), (v) => /reconciled/.test(v))
      const put = writes(calls).slice(writesBefore)
      check('estimate: Reconcile is one PUT with the balance as typed and the time zone, answered 200', put.length === 1 && put[0]?.method === 'PUT' && put[0].path === `/debts/${estId}` && put[0].status === 200 && (put[0].body as Record<string, unknown>)['balance'] === '1250.00' && typeof (put[0].body as Record<string, unknown>)['tz'] === 'string' && Object.keys(put[0].body as object).length === 2, put)
      check('estimate: the live region says what was reconciled', /^Est card reconciled: .*1,?250.* as of .*Updating the plan\.$/.test(await debtStatus(frame)), await debtStatus(frame))
      await eventually(async () => (await balanceFacts(frame)).summary, (v) => /^No payments counted since/.test(v))
      const after = await balanceFacts(frame)
      check('estimate: after Reconcile the balance is the figure typed, with no payments counted yet', /1,?250/.test(after.balance) && after.chip.length === 0 && /^No payments counted since/.test(after.summary), after)
      check('estimate: focus stayed on the Reconcile field', (await frame.evaluate(() => document.activeElement?.closest('.wm-field')?.querySelector('label')?.textContent ?? '')) === 'Balance on your statement')

      // Source picker: keyboard only, busy with focus kept.
      const picker = frame.getByRole('form', { name: 'Where Est card counts payments from' })
      const kind = picker.getByLabel('Count payments from')
      await kind.focus()
      await o.page.keyboard.press('ArrowUp')
      const chosen = await kind.inputValue()
      // With "Nowhere" chosen the category and merchant fields are gone, so the next stop is the button.
      await o.page.keyboard.press('Tab')
      const focusedSave = await frame.evaluate(() => (document.activeElement?.textContent ?? '').trim())
      check('estimate: ArrowUp in the source list chooses "Nowhere" and one Tab reaches Save payment source', chosen === 'none' && focusedSave === 'Save payment source', { chosen, focusedSave })
      const w2 = writes(calls).length
      await o.page.keyboard.press('Enter')
      await landed(calls)
      await eventually(async () => (await balanceFacts(frame)).summary, (v) => v === '')
      const stopped = await balanceFacts(frame)
      const put2 = writes(calls).slice(w2)
      check('estimate: choosing Nowhere is one PUT of just the source and the time zone', put2.length === 1 && JSON.stringify(Object.keys(put2[0]?.body as object).sort()) === JSON.stringify(['paymentSource', 'tz']) && (put2[0]?.body as Record<string, unknown>)['paymentSource'] === 'none', put2)
      check('estimate: the debt is then plain: the balance that was set, no tag, no disclosure', /1,?250/.test(stopped.balance) && stopped.chip.length === 0 && stopped.summary === '', stopped)
      check('estimate: the live region says it no longer counts payments', /^Est card no longer counts payments/.test(await debtStatus(frame)), await debtStatus(frame))
      check('estimate: focus stayed on the Save button after the change', (await frame.evaluate(() => (document.activeElement?.textContent ?? '').trim())) === 'Save payment source')

      // Back to the category through the picker: lists categories, names who else counts one.
      await kind.selectOption('category')
      const cats = await picker.getByLabel('Category').locator('option').allTextContents()
      check('estimate: the category list has the person\'s categories, with the first option a prompt', cats[0] === 'Choose a category' && cats.some((c) => c.startsWith(`Est pay ${stamp}`)) && cats.length > 3, cats.slice(0, 6))
      await picker.getByRole('button', { name: 'Save payment source' }).click()
      check('estimate: saving a category with none chosen is refused on the field, with no request', (await picker.getByLabel('Category').getAttribute('aria-invalid')) === 'true' && (await picker.getByText('Choose the category your payments are in.').count()) === 1)
      await picker.getByLabel('Category').selectOption(payCat)
      await picker.getByLabel('Merchant contains (optional)').fill('lender')
      const w3 = writes(calls).length
      await picker.getByRole('button', { name: 'Save payment source' }).click()
      await landed(calls)
      await eventually(async () => (await balanceFacts(frame)).summary, (v) => v !== '')
      const put3 = writes(calls).slice(w3)[0]
      check('estimate: the category with its merchant is one PUT', (put3?.body as Record<string, unknown>)['paymentCategoryId'] === payCat && (put3?.body as Record<string, unknown>)['paymentMerchantContains'] === 'lender' && put3?.status === 200, put3)
      const resumed = await balanceFacts(frame)
      check('estimate: counting resumes from the reconcile date: nothing to count since today, the balance as reconciled', /1,?250/.test(resumed.balance) && /^No payments counted since/.test(resumed.summary), resumed)
      check('estimate: copy says cards are payoff-only, and that escrow and extra principal outside the source are for Reconcile', await frame.evaluate(() => { const t = document.querySelector('.dp-source__copy')?.textContent ?? ''; return /new charge coded to the payment category/.test(t) && /escrow/.test(t) && /Reconcile/.test(t) }))
      check('estimate: no console error, failed request or CSP violation', o.problems.length === 0, o.problems)
    } finally { await o.browser.close() }

    // Put the anchor back where the ledger has payments, add a second debt on the same category, and look at the list and warnings.
    await plugin(base, s, 'PUT', `/debts/${estId}`, { balance: '2000', tz: 'UTC' })
    await anchorDebt(userId, estId, anchorDay)
    const twin = await plugin(base, s, 'POST', '/debts', { name: 'Est twin', balance: '1500', apr: '0', minimumPayment: '50', paymentSource: 'category', paymentCategoryId: payCat, tz: 'UTC' })
    const twinId = (twin.json as { id: string }).id
    await anchorDebt(userId, twinId, anchorDay)
    await plugin(base, s, 'PUT', `/debts/${estId}`, { paymentSource: 'category', paymentCategoryId: payCat, paymentMerchantContains: null, tz: 'UTC' })
    await anchorDebt(userId, estId, anchorDay)

    for (const scheme of ['light', 'dark'] as const) {
      const a = await open(pw, base, { width: 1280, height: 900, scheme })
      try {
        await a.page.goto(`${base}${PAGE_PATH}`)
        await dismissWizard(a.page)
        const list = await waitForList(a.page)
        await eventually(async () => list.getByRole('button', { name: 'Open Est card' }).count(), (n) => n >= 1)
        const row = async (name: string) => list.locator('tr', { has: list.getByRole('button', { name: `Open ${name}` }) }).first().textContent()
        const estRow = (await row('Est card')) ?? ''
        const plainRow = (await row('Est plain')) ?? ''
        check(`estimate list ${scheme}: the table shows the estimated balance, with no per-row tag, and says once that some balances are estimates`, /1,?300/.test(estRow) && !/Estimated/.test(estRow) && !/2,?000/.test(estRow) && /are estimates/.test((await list.locator('body').textContent()) ?? ''), estRow)
        check(`estimate list ${scheme}: a debt with no source shows its balance and no tag`, /900/.test(plainRow) && !/Estimated/.test(plainRow), plainRow)
        const fit = await debtFit(a.page, list)
        check(`estimate list ${scheme}: the frame is as tall as its content`, Math.abs(fit.box - fit.content) <= 2, fit)
        const inList = await axeRun(list, FRAME_EXCLUDED_RULES)
        check(`estimate list ${scheme}: axe on the list with estimated balances: 0 violations`, inList.length === 0, inList)

        await a.page.goto(`${base}${DEBT_PAGE}/${estId}`)
        await dismissWizard(a.page)
        const frame = await waitForDebt(a.page, 'Est card')
        await eventually(async () => (await balanceFacts(frame)).warnings.length, (n) => n > 0)
        const f = await balanceFacts(frame)
        check(`estimate warnings ${scheme}: the overlap is in words, and the payments are counted once between the two debts`, f.warnings.some((w) => /also match|also matches/.test(w)) && /^(2 payments|No payments)/.test(f.summary), f)
        await openCorrection(frame)
        const cats = await frame.getByRole('form', { name: 'Where Est card counts payments from' }).getByLabel('Category').locator('option').allTextContents()
        check(`estimate warnings ${scheme}: the picker names the other debt that counts the category`, cats.some((c) => c.includes(`Est pay ${stamp}`) && c.includes('also counted by Est twin')), cats.filter((c) => c.includes('Est pay')))
        await frame.locator('[data-testid="payments-disclosure"] summary').click()
        await sleep(300)
        const axeFrame = await axeRun(frame, FRAME_EXCLUDED_RULES)
        check(`estimate a11y ${scheme}: axe in the page frame with the estimate, warnings and the disclosure open: 0 violations`, axeFrame.length === 0, axeFrame)
        const axeHost = await axeRun(a.page.mainFrame(), ['page-has-heading-one'])
        check(`estimate a11y ${scheme}: axe on the host document: 0 violations`, axeHost.length === 0, axeHost)
        await openCorrection(frame)
        await frame.getByRole('form', { name: 'Reconcile Est card' }).getByLabel('Balance on your statement').fill('abc')
        await frame.getByRole('form', { name: 'Reconcile Est card' }).getByRole('button', { name: 'Reconcile' }).click()
        await sleep(200)
        const axeErr = await axeRun(frame, FRAME_EXCLUDED_RULES)
        check(`estimate a11y ${scheme}: axe with a field error on Reconcile: 0 violations`, axeErr.length === 0, axeErr)

        if (scheme === 'light') {
          // A rename in the dialog does not reconcile: no balance is sent.
          await frame.getByRole('button', { name: 'Edit this debt' }).click()
          const dialog = frame.getByRole('dialog')
          await dialog.waitFor()
          const label = await dialog.getByLabel(/^Balance/).first().evaluate((e) => e.closest('.wm-field')?.querySelector('label')?.textContent ?? '')
          check('estimate dialog: with an estimate the balance field is named as a reconcile', /Balance today \(reconcile\)/.test(label), label)
          const calls2 = trackCalls(a.page)
          await dialog.getByLabel('Name', { exact: true }).fill('Est card renamed')
          await dialog.getByRole('button', { name: /^Save/ }).click()
          await landed(calls2)
          const dput = writes(calls2).find((c) => c.path === `/debts/${estId}`)
          check('estimate dialog: a rename sends no balance (so it does not reconcile) and carries the time zone', dput !== undefined && !('balance' in (dput.body as object)) && typeof (dput.body as Record<string, unknown>)['tz'] === 'string' && dput.status === 200, dput)
          await plugin(base, s, 'PUT', `/debts/${estId}`, { name: 'Est card' })
        }
      } finally { await a.browser.close() }
    }

    for (const width of [390, 360]) {
      const m = await open(pw, base, { width, height: 844 })
      try {
        await m.page.goto(`${base}${DEBT_PAGE}/${estId}`)
        await dismissWizard(m.page)
        const frame = await waitForDebt(m.page, 'Est card')
        await eventually(async () => (await balanceFacts(frame)).summary, (v) => v !== '')
        await frame.locator('[data-testid="payments-disclosure"] summary').click()
        await sleep(300)
        const geo = await frame.evaluate(() => ({
          sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth,
          small: [...document.querySelectorAll('.dp-reconcile .wm-btn, .dp-source .wm-btn, .dp-payments summary')].map((b) => `${b.tagName}.${b.className}:${Math.round(b.getBoundingClientRect().height)}`).filter((h) => Number(h.split(':')[1]) < 44),
        }))
        const host = await m.page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }))
        check(`estimate phone ${width}: no horizontal overflow in the frame or the host`, geo.sw <= geo.cw && host.sw <= host.cw, { geo, host })
        check(`estimate phone ${width}: Reconcile, Save payment source and the disclosure are at least 44 px tall`, geo.small.length === 0, geo)
        const fit = await debtFit(m.page, frame)
        check(`estimate phone ${width}: the frame is as tall as its content with the disclosure open`, Math.abs(fit.box - fit.content) <= 2, fit)
        await m.page.goto(`${base}${PAGE_PATH}`)
        const list = await waitForList(m.page)
        await eventually(async () => list.getByTestId('estimated-chip').count(), (n) => n >= 1)
        const lm = await list.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }))
        check(`estimate phone ${width}: the list of debts with estimated balances has no horizontal overflow`, lm.sw <= lm.cw, lm)
        await shot(m.page, `estimate-phone-${width}`)
        check(`estimate phone ${width}: no console error, failed request or CSP violation`, m.problems.length === 0, m.problems)
      } finally { await m.browser.close() }
    }

    // Core refuses to delete a category a debt counts, and says so in words.
    const refused = await coreCall('DELETE', `/categories/${payCat}`)
    check('estimate: deleting a category a debt counts is refused (409) and names the debt payment source', refused.status === 409 && /debt payment source/.test(String(refused.json?.['message'])), refused)
  } finally {
    await clearDebts(base).catch(() => undefined)
    for (const id of txIds) await coreCall('DELETE', `/transactions/${id}`).catch(() => undefined)
    for (const id of [payCat, otherCat]) await coreCall('DELETE', `/categories/${id}`).catch(() => undefined)
  }
}

// ---------------------------------------------------------------------------
// a11y
// ---------------------------------------------------------------------------

/** Page-level rules do not apply to a document that is one part of a page (ADR 0014). */
const FRAME_EXCLUDED_RULES = ['landmark-one-main', 'page-has-heading-one', 'region']

interface AxeRow { id: string; impact: string | null | undefined; nodes: number; target: string; summary: string }

async function axeRun(frame: Playwright.Frame, disabled: string[]): Promise<AxeRow[]> {
  await frame.evaluate(AXE)
  if (frame !== frame.page().mainFrame()) {
    // A frame is transparent over the host's card or page, and axe cannot see across the boundary: it would measure
    // contrast against the document's default white in dark mode. Put the host's colour under the document for the run.
    const under = await (await frame.frameElement()).evaluate((e) => {
      for (let el: Element | null = e; el !== null; el = el.parentElement) {
        const c = getComputedStyle(el).backgroundColor
        if (c !== 'rgba(0, 0, 0, 0)' && c !== 'transparent') return c
      }
      return 'rgb(255, 255, 255)'
    })
    await frame.evaluate((c) => { document.documentElement.style.backgroundColor = c }, under)
  }
  return frame.evaluate(async (off) => {
    const axe = (window as unknown as { axe: { run: (c: unknown, o: unknown) => Promise<{ violations: Array<{ id: string; impact?: string; nodes: Array<{ target: unknown[]; failureSummary?: string }> }> }> } }).axe
    const r = await axe.run(document, { resultTypes: ['violations'], runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] }, rules: Object.fromEntries(off.map((id) => [id, { enabled: false }])) })
    return r.violations.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.length, target: JSON.stringify(v.nodes[0]?.target), summary: (v.nodes[0]?.failureSummary ?? '').slice(0, 160) }))
  }, disabled)
}

/** A short description of the focused element, from the page's point of view, descending into the frame. */
async function describeFocus(page: Playwright.Page): Promise<string> {
  const host = await page.evaluate(() => {
    const el = document.activeElement
    if (el === null || el === document.body) return { kind: 'body' as const }
    if (el.tagName === 'IFRAME') return { kind: 'iframe' as const }
    const text = (el.getAttribute('aria-label') ?? el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 30)
    return { kind: 'el' as const, text: `${el.tagName.toLowerCase()}${el.id === 'main' ? '#main' : ''} "${text}"` }
  })
  if (host.kind === 'body') return 'body'
  if (host.kind === 'el') return host.text
  const f = pageFrame(page)
  const inner = await f?.evaluate(() => {
    const el = document.activeElement
    if (el === null || el === document.body) return null
    const text = (el.getAttribute('aria-label') ?? el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 30)
    return `${el.tagName.toLowerCase()} "${text}"`
  }).catch(() => null)
  return inner === null || inner === undefined ? 'iframe(nothing inside)' : inner
}

/** How long a key press may take to move focus (host to frame and back, a message hop each way) before "it did not move" is the answer. */
const FOCUS_SETTLE_CAP_MS = 600

/**
 * Presses a key and returns where focus is once it has moved and stayed put (two identical reads in a row), or where it is
 * when the cap runs out because it did not move. Replaces a fixed sleep: it waits as long as the move takes and no longer,
 * and cannot read a half-finished hand-off from the frame to the host.
 */
async function press(page: Playwright.Page, key: 'Tab' | 'Shift+Tab', describe: (p: Playwright.Page) => Promise<string>): Promise<string> {
  const before = await describe(page)
  await page.keyboard.press(key)
  const t0 = Date.now()
  let last = ''
  let same = 0
  for (;;) {
    const now = await describe(page)
    same = now === last ? same + 1 : 0
    last = now
    // Nothing focused (`body`, an empty iframe) is not a place focus has settled: crossing into or out of a frame passes
    // through it for a moment, and the browser's own interface is a real stop that shows up as the cap running out.
    if (same >= 2 && now !== before && now !== 'body' && !now.startsWith('iframe(')) return now
    if (Date.now() - t0 > FOCUS_SETTLE_CAP_MS) return now
  }
}

async function a11yChecks(pw: typeof Playwright, base: string): Promise<void> {
  await seedDebts(base, 4)
  for (const scheme of ['light', 'dark'] as const) {
    const o = await open(pw, base, { width: 1280, height: 900, scheme })
    try {
      const frame = await gotoPage(o, base, 'isolated')
      await sleep(600)
      const lm = await o.page.evaluate(() => ({ main: document.querySelectorAll('main, [role="main"]').length, h1: document.querySelectorAll('h1').length }))
      const fm = await frame.evaluate(() => ({ main: document.querySelectorAll('main, [role="main"]').length, h1: document.querySelectorAll('h1').length, h1Text: document.querySelector('h1')?.textContent, firstHeading: document.querySelector('h1,h2,h3')?.tagName, banner: document.querySelectorAll('header, [role="banner"]').length, nav: document.querySelectorAll('nav, [role="navigation"]').length, headings: [...document.querySelectorAll('h1,h2,h3')].map((h) => `${h.tagName}:${(h.textContent ?? '').trim().slice(0, 30)}`) }))
      check(`a11y ${scheme}: the host has exactly one main landmark, and the frame none`, lm.main === 1 && fm.main === 0, { host: lm, frame: fm })
      check(`a11y ${scheme}: the frame has exactly one h1, the first heading, naming the page`, fm.h1 === 1 && fm.h1Text === 'Debt payoff' && fm.firstHeading === 'H1', fm)
      note(`headings in the page frame (${scheme})`, fm.headings)
      const withAll = await axeRun(frame, [])
      note(`axe in the page frame with no exclusions (${scheme})`, withAll.map((v) => `${v.id}(${v.nodes})`))
      const inFrame = await axeRun(frame, FRAME_EXCLUDED_RULES)
      check(`a11y ${scheme}: axe in the page frame (WCAG 2 A/AA, 2.1, 2.2 AA, best practice), page-level rules excluded: 0 violations`, inFrame.length === 0, inFrame)
      const hostAxe = await axeRun(o.page.mainFrame(), ['page-has-heading-one'])
      check(`a11y ${scheme}: axe on the host document with the page frame in it, page-has-heading-one excluded: 0 violations`, hostAxe.length === 0, hostAxe)

      // With the dialog open: the frame document and the host document.
      await frame.getByRole('button', { name: 'Actions for Debt 02' }).click()
      await frame.getByRole('menuitem', { name: 'Edit' }).click()
      await frame.getByRole('dialog').waitFor()
      await eventually(async () => o.page.locator('.plugin-frame').getAttribute('data-lifted'), (v) => v === 'true')
      await sleep(300)
      const dlgFrame = await axeRun(frame, FRAME_EXCLUDED_RULES)
      check(`a11y ${scheme}: axe in the page frame with the dialog open: 0 violations`, dlgFrame.length === 0, dlgFrame)
      const dlgHost = await axeRun(o.page.mainFrame(), ['page-has-heading-one'])
      check(`a11y ${scheme}: axe on the host with the page frame lifted: 0 violations`, dlgHost.length === 0, dlgHost)
      const role = await frame.evaluate(() => { const d = document.querySelector('dialog')!; return { name: d.getAttribute('aria-labelledby') !== null ? document.getElementById(d.getAttribute('aria-labelledby')!)?.textContent : null, modal: d.matches(':modal') } })
      check(`a11y ${scheme}: the dialog is a modal dialog named by its heading`, role.modal && role.name === 'Edit Debt 02', role)
      await o.page.keyboard.press('Escape')
      await sleep(300)
    } finally { await o.browser.close() }
  }

  // The widget frame, on the dashboard.
  for (const scheme of ['light', 'dark'] as const) {
    const o = await open(pw, base, { width: 1280, height: 2400, scheme })
    try {
      await o.page.goto(`${base}/`)
      await dismissWizard(o.page)
      const f = await (async () => { for (let i = 0; i < 300; i++) { const x = widgetFrame(o.page); if (x !== undefined && (await x.evaluate(() => document.querySelector('.dpw') !== null).catch(() => false))) return x; await sleep(50) } return undefined })()
      if (f === undefined) { check(`a11y ${scheme}: the widget frame draws`, false); continue }
      await sleep(400)
      const fm = await f.evaluate(() => ({ main: document.querySelectorAll('main, [role="main"]').length, h1: document.querySelectorAll('h1').length, headings: document.querySelectorAll('h1,h2,h3,h4').length }))
      check(`a11y ${scheme}: the widget frame has no landmarks and no heading of its own (the card's title is the host's)`, fm.main === 0 && fm.h1 === 0, fm)
      const axe = await axeRun(f, FRAME_EXCLUDED_RULES)
      check(`a11y ${scheme}: axe in the widget frame, page-level rules excluded: 0 violations`, axe.length === 0, axe)
      const hostAxe = await axeRun(o.page.mainFrame(), [])
      note(`axe on the dashboard with the widget frame (${scheme}), no exclusions`, hostAxe.map((v) => `${v.id}(${v.nodes}): ${v.target}`))
      check(`a11y ${scheme}: axe on the dashboard host document: 0 violations`, hostAxe.length === 0, hostAxe)
    } finally { await o.browser.close() }
  }

  // Tab order: the page in the page, and in a frame.
  const sequences: Record<string, string[]> = {}
  for (const mode of ['in-realm', 'isolated'] as Mode[]) {
    const server = await startServer(mode)
    try {
      const o = await open(pw, server.base, { width: 1280, height: 900 })
      try {
        const frame = await gotoPage(o, server.base, mode)
        await sleep(500)
        const describe = mode === 'isolated' ? describeFocus : async (p: Playwright.Page) => p.evaluate(() => { const el = document.activeElement; if (el === null || el === document.body) return 'body'; const text = (el.getAttribute('aria-label') ?? el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 30); return `${el.tagName.toLowerCase()}${el.id === 'main' ? '#main' : ''} "${text}"` })
        void frame
        const firstStop = await press(o.page, 'Tab', describe)
        check(`a11y [${mode}]: the first Tab stop is the skip link`, firstStop?.includes('Skip to content') === true, firstStop)
        await o.page.keyboard.press('Enter')
        await sleep(100)
        const stops: string[] = []
        for (let i = 0; i < 90; i++) { stops.push(await press(o.page, 'Tab', describe)); if (stops.at(-1) === 'body' || stops.at(-1)?.includes('Skip to content') === true) break }
        // The page's own stops are those up to where focus leaves it: the first 'body' in the page (the browser's own interface
        // takes a stop), the skip link in the frame (which hands focus round to it; it has no way to give the stop to the browser).
        const own = stops.slice(0, stops.findIndex((s) => s === 'body' || s.includes('Skip to content')))
        await o.page.evaluate(() => document.getElementById('main')!.focus())
        for (let i = 0; i < own.length; i++) await press(o.page, 'Tab', describe)
        const backs: string[] = [await describe(o.page)]
        for (let i = 0; i < own.length - 1; i++) backs.push(await press(o.page, 'Shift+Tab', describe))
        sequences[`${mode} forward`] = own
        sequences[`${mode} backward`] = backs
        note(`Tab from <main> (${mode})`, stops)
        // The end of the page: where focus goes after the last control.
        await o.page.evaluate(() => document.getElementById('main')!.focus())
        const long: string[] = []
        for (let i = 0; i < 90; i++) { long.push(await press(o.page, 'Tab', describe)); if (long.at(-1) === 'body' || long.at(-1)?.includes('Skip to content') === true) break }
        sequences[`${mode} long`] = long
        // In the page: the browser's own interface (`body`). In the frame: round to the skip link, in the one press after the last
        // control, never the frame's first control again and never nothing.
        check(`a11y [${mode}]: Tab leaves the page at its end (focus is not trapped in the last control)`,
          mode === 'in-realm' ? long.at(-1) === 'body' : long.at(-1)?.includes('Skip to content') === true && long.at(-2) === own.at(-1), long.slice(-4))
        if (mode === 'isolated') {
          // The same hand-off, repeated: it must land in the same place every time.
          const repeats: string[] = []
          for (let rep = 0; rep < 5; rep++) {
            await o.page.evaluate(() => document.getElementById('main')!.focus())
            for (let i = 0; i < own.length; i++) await press(o.page, 'Tab', describe)
            repeats.push(await press(o.page, 'Tab', describe))
          }
          check('a11y [isolated]: Tab from the last control goes to the skip link, five times out of five', repeats.every((r) => r.includes('Skip to content')), repeats)
        }
      } finally { await o.browser.close() }
    } finally { await server.close() }
  }
  const a = sequences['in-realm forward']!
  const b = sequences['isolated forward']!
  check('a11y: Tab from <main> visits the same controls, in the same order, in the frame as in the page (its own stops)', JSON.stringify(a) === JSON.stringify(b), { inRealm: a, isolated: b })
  check('a11y: Shift+Tab from the last control walks back through the same controls, in the reverse order, in the frame and in the page', JSON.stringify(sequences['in-realm backward']) === JSON.stringify([...a].reverse()) && JSON.stringify(sequences['isolated backward']) === JSON.stringify([...b].reverse()), { inRealm: sequences['in-realm backward'], isolated: sequences['isolated backward'] })
  report['tabSequences'] = sequences

  // Live regions in the page frame: the status region and the plan summary are in the accessibility tree and speak after a change.
  const o = await open(pw, base, { width: 1280, height: 900 })
  try {
    const frame = await gotoPage(o, base, 'isolated')
    await sleep(500)
    const regions = await frame.evaluate(() => [...document.querySelectorAll('[role="status"],[role="alert"],[aria-live]')].map((e) => ({ role: e.getAttribute('role'), live: e.getAttribute('aria-live'), text: (e.textContent ?? '').trim().slice(0, 60) })))
    note('live regions in the page frame at load', regions)
    const cdp = await o.ctx.newCDPSession(frame).catch(() => null)
    if (cdp !== null) {
      const tree = (await cdp.send('Accessibility.getFullAXTree')) as { nodes: Array<{ role?: { value: string }; properties?: Array<{ name: string; value: { value: unknown } }>; ignored?: boolean }> }
      const live = tree.nodes.filter((n) => !n.ignored && (n.properties ?? []).some((p) => p.name === 'live' && p.value.value !== 'off'))
      note('accessibility tree of the page frame: nodes with a live setting', live.map((n) => ({ role: n.role?.value, live: n.properties!.find((p) => p.name === 'live')!.value.value })))
      check('a11y: the page frame\'s accessibility tree exposes its live regions (polite)', live.length >= 2 && live.every((n) => n.properties!.find((p) => p.name === 'live')!.value.value === 'polite'), live.length)
    } else note('accessibility tree of the page frame', 'the frame has no CDP target of its own')
    await frame.evaluate(() => { (window as unknown as { __seen: string[] }).__seen = []; new MutationObserver(() => { for (const e of document.querySelectorAll('[role="status"]')) { const t = (e.textContent ?? '').trim(); if (t !== '') (window as unknown as { __seen: string[] }).__seen.push(t.slice(0, 70)) } }).observe(document.body, { subtree: true, childList: true, characterData: true }) })
    await frame.getByRole('switch', { name: /Include Debt 02 in the payoff plan/ }).click()
    await sleep(900)
    const seen = await frame.evaluate(() => [...new Set((window as unknown as { __seen: string[] }).__seen)])
    note('status texts seen after switching a debt out of the plan', seen)
    check('a11y: the page\'s live region announces the toggle (inside the frame)', seen.some((t) => /Debt 02 left out of the plan/.test(t)), seen)
    await frame.getByRole('switch', { name: /Include Debt 02 in the payoff plan/ }).click()
    await sleep(500)
  } finally { await o.browser.close() }
}

// ---------------------------------------------------------------------------
// visual
// ---------------------------------------------------------------------------

async function visualChecks(pw: typeof Playwright, base: string): Promise<void> {
  await seedDebts(base, 4)
  // Phone layout of the page frame: the checkbox size and the table scroll, which are host CSS an in-realm page gets.
  const ph = await open(pw, base, { width: 390, height: 844 })
  try {
    const frame = await gotoPage(ph, base, 'isolated')
    await sleep(600)
    const m = await frame.evaluate(() => {
      const cb = document.querySelector('.dp-debts button[role="switch"], .dp-debts input[type="checkbox"], .dp input[type="checkbox"]') as HTMLElement | null
      const r = cb?.getBoundingClientRect()
      return { checkbox: r === undefined ? null : { w: Math.round(r.width), h: Math.round(r.height) }, scrollW: document.documentElement.scrollWidth, clientW: document.documentElement.clientWidth }
    })
    note('phone: the page frame\'s first checkbox and horizontal overflow', m)
    check('phone: tap targets: the page frame\'s checkboxes are 20 px, as they are for an in-realm page', m.checkbox !== null && m.checkbox.w >= 20 && m.checkbox.h >= 20, m)
    check('phone: no horizontal overflow in the page frame or on the host', m.scrollW <= m.clientW && (await ph.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)), m)
    await shot(ph.page, 'phone-page')
    check('phone: no console error or CSP violation', ph.problems.length === 0, ph.problems)
  } finally { await ph.browser.close() }
  const helper = await open(pw, base, { width: 1280, height: 900 })
  try {
    const frame = await gotoPage(helper, base, 'isolated')
    await sleep(500)
    for (const theme of ['Dark', 'Light'] as const) {
      const menu = helper.page.getByRole('button', { name: 'Menu', exact: true })
      if (await menu.isVisible()) await menu.click()
      await helper.page.locator('.account__trigger').click()
      await helper.page.getByRole('button', { name: theme }).click()
      await helper.page.keyboard.press('Escape')
      await sleep(500)
      const fc = await frame.evaluate(() => ({ html: getComputedStyle(document.documentElement).backgroundColor, bg: getComputedStyle(document.documentElement).getPropertyValue('--wm-bg').trim(), scheme: document.documentElement.getAttribute('data-theme') }))
      const hostBg = await helper.page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--wm-bg').trim())
      check(`visual ${theme}: the page frame follows the host theme (--wm-bg ${hostBg}, scheme ${fc.scheme})`, fc.bg === hostBg && fc.scheme === theme.toLowerCase(), { fc, hostBg })
      await shot(helper.page, `theme-${theme.toLowerCase()}`)
    }
  } finally { await helper.browser.close() }
}

// ---------------------------------------------------------------------------
// measure
// ---------------------------------------------------------------------------

function browserProcesses(): { rssMiB: number; renderers: number } {
  const out = execSync('ps -eo rss=,args=', { encoding: 'utf8' })
  let kib = 0
  let renderers = 0
  for (const line of out.split('\n')) {
    if (!line.includes('/opt/pw-browsers') && !line.includes(CHROMIUM)) continue
    kib += Number(line.trim().split(/\s+/)[0] ?? 0)
    if (line.includes('--type=renderer')) renderers += 1
  }
  return { rssMiB: Math.round(kib / 1024), renderers }
}

interface Sample { readyMs: number; rssMiB: number; renderers: number; mainHeapMiB: number; frameHeapMiB: number; frames: number; transferKiB: number }

/** `surface` is the page (time to the chart) or the dashboard (time to the Debt-free widget's content). */
async function sampleOnce(pw: typeof Playwright, base: string, mode: Mode, surface: 'page' | 'widget'): Promise<Sample> {
  const o = await open(pw, base, { width: 1280, height: surface === 'widget' ? 2400 : 900 })
  try {
    const cdp = await o.ctx.newCDPSession(o.page)
    await cdp.send('Network.enable')
    let transfer = 0
    cdp.on('Network.loadingFinished', (e: { encodedDataLength: number }) => { transfer += e.encodedDataLength })
    const t0 = Date.now()
    await o.page.goto(`${base}${surface === 'page' ? PAGE_PATH : '/'}`)
    let frame: Playwright.Frame
    if (surface === 'page') frame = await waitForPage(o.page, mode)
    else {
      frame = o.page.mainFrame()
      for (let i = 0; i < 600; i++) {
        const f = mode === 'isolated' ? widgetFrame(o.page) : o.page.mainFrame()
        if (f !== undefined && (await f.evaluate(() => document.querySelector('.dpw') !== null).catch(() => false))) { frame = f; break }
        await sleep(30)
      }
    }
    const readyMs = Date.now() - t0
    await sleep(2500)
    const heapOf = async (s: Playwright.CDPSession): Promise<number> => {
      await s.send('Performance.enable').catch(() => undefined)
      await s.send('HeapProfiler.collectGarbage').catch(() => undefined)
      const metrics = (await s.send('Performance.getMetrics')).metrics
      return (metrics.find((x) => x.name === 'JSHeapUsedSize')?.value ?? 0) / 1048576
    }
    const mainHeap = await heapOf(cdp)
    let frameHeap = 0
    if (mode === 'isolated') {
      const s = await o.ctx.newCDPSession(frame).catch(() => null)
      if (s !== null) { const h = await heapOf(s); frameHeap = h === mainHeap ? 0 : h }
    }
    const proc = browserProcesses()
    return {
      readyMs, rssMiB: proc.rssMiB, renderers: proc.renderers, mainHeapMiB: Math.round(mainHeap * 10) / 10, frameHeapMiB: Math.round(frameHeap * 10) / 10,
      frames: o.page.frames().filter((f) => f.url().includes('/plugin-frame')).length, transferKiB: Math.round(transfer / 102.4) / 10,
    }
  } finally { await o.browser.close() }
}

async function bytes(pw: typeof Playwright, base: string, mode: Mode, surface: 'page' | 'widget'): Promise<Array<{ owner: string; url: string; bytes: number; gzip: number }>> {
  const o = await open(pw, base, { width: 1280, height: surface === 'widget' ? 2400 : 900 })
  try {
    const rows: Array<{ owner: string; url: string; bytes: number; gzip: number }> = []
    const pending: Array<Promise<void>> = []
    o.page.on('response', (r) => {
      const t = r.request().resourceType()
      if (t !== 'script' && t !== 'stylesheet') return
      pending.push((async () => {
        const body = await r.body().catch(() => Buffer.alloc(0))
        rows.push({ owner: r.frame() === o.page.mainFrame() ? 'page' : 'frame', url: new URL(r.url()).pathname, bytes: body.length, gzip: gzipSync(body).length })
      })())
    })
    await o.page.goto(`${base}${surface === 'page' ? PAGE_PATH : '/'}`)
    if (surface === 'page') await waitForPage(o.page, mode)
    else for (let i = 0; i < 600; i++) { const f = mode === 'isolated' ? widgetFrame(o.page) : o.page.mainFrame(); if (f !== undefined && (await f.evaluate(() => document.querySelector('.dpw') !== null).catch(() => false))) break; await sleep(30) }
    await sleep(1200)
    await Promise.all(pending)
    return rows
  } finally { await o.browser.close() }
}

async function measure(pw: typeof Playwright): Promise<void> {
  const servers = { 'in-realm': await startServer('in-realm'), isolated: await startServer('isolated') }
  try {
    await seedDebts(servers.isolated.base, 5)
    for (const surface of ['page', 'widget'] as const) {
      const samples: Record<Mode, Sample[]> = { 'in-realm': [], isolated: [] }
      for (let i = 0; i < SAMPLES; i++) {
        for (const mode of (i % 2 === 0 ? ['in-realm', 'isolated'] : ['isolated', 'in-realm']) as Mode[]) {
          if (!MODES.includes(mode)) continue
          manifests(mode)
          const s = await sampleOnce(pw, servers[mode].base, mode, surface)
          samples[mode].push(s)
          console.log(`  ${surface} ${mode} #${i + 1}: ${JSON.stringify(s)}`)
        }
      }
      const rows: Record<string, unknown> = {}
      for (const mode of (['in-realm', 'isolated'] as Mode[]).filter((m) => MODES.includes(m))) {
        const s = samples[mode]
        rows[mode] = {
          n: s.length,
          readyMs: { median: median(s.map((x) => x.readyMs)), min: Math.min(...s.map((x) => x.readyMs)), max: Math.max(...s.map((x) => x.readyMs)) },
          rssMiB: { median: median(s.map((x) => x.rssMiB)), min: Math.min(...s.map((x) => x.rssMiB)), max: Math.max(...s.map((x) => x.rssMiB)) },
          renderers: median(s.map((x) => x.renderers)), mainHeapMiB: median(s.map((x) => x.mainHeapMiB)), frameHeapMiB: median(s.map((x) => x.frameHeapMiB)),
          frames: median(s.map((x) => x.frames)), transferKiB: median(s.map((x) => x.transferKiB)),
        }
      }
      report[`measure-${surface}`] = rows
      console.log(`\nMEASURE ${surface} (median of n, alternating order):`)
      console.log(JSON.stringify(rows, null, 2))
      if (MODES.length < 2) continue
      manifests('in-realm')
      const inr = await bytes(pw, servers['in-realm'].base, 'in-realm', surface)
      manifests('isolated')
      const iso = await bytes(pw, servers.isolated.base, 'isolated', surface)
      const sum = (rs: Array<{ owner: string; bytes: number; gzip: number }>, owner?: string): Record<string, number> => {
        const sel = owner === undefined ? rs : rs.filter((r) => r.owner === owner)
        return { files: sel.length, raw: sel.reduce((a, r) => a + r.bytes, 0), gzip: sel.reduce((a, r) => a + r.gzip, 0) }
      }
      report[`bytes-${surface}`] = { inRealm: sum(inr), isolatedPage: sum(iso, 'page'), isolatedFrame: sum(iso, 'frame'), isolatedAll: sum(iso) }
      console.log(`SCRIPT+STYLE BYTES ${surface}`, JSON.stringify(report[`bytes-${surface}`]))
    }
  } finally {
    await clearDebts(servers.isolated.base).catch(() => undefined)
    await servers['in-realm'].close()
    await servers.isolated.close()
  }
}

// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  const pw = await import(process.env['PLAYWRIGHT_CORE'] ?? 'playwright-core') as typeof Playwright
  const probe = await pw.chromium.launch({ executablePath: CHROMIUM, args: ['--no-sandbox'] })
  console.log(`engine: chromium ${probe.version()}`)
  await probe.close()

  const isolated = await startServer('isolated')
  try {
    if (wants('load')) await loadChecks(pw, isolated.base)
    if (wants('writes')) await writeChecks(pw, isolated.base)
    if (wants('dialog')) await dialogChecks(pw, isolated.base)
    if (wants('custom')) await customChecks(pw, isolated.base)
    if (wants('lump')) await lumpChecks(pw, isolated.base)
    if (wants('perdebt')) await perDebtGroup(pw, isolated.base)
    if (wants('estimate')) await estimateChecks(pw, isolated.base)
    if (wants('a11y')) await a11yChecks(pw, isolated.base)
    if (wants('visual')) await visualChecks(pw, isolated.base)
  } finally {
    await clearDebts(isolated.base).catch(() => undefined)
    await isolated.close()
  }

  if (wants('measure')) await measure(pw)

  const out = process.env['BROWSER_CHECK_OUT']
  if (out !== undefined) writeFileSync(out, JSON.stringify({ checks, report }, null, 2))
  const failed = checks.filter((c) => !c.pass)
  console.log(`\n${checks.length} checks, ${failed.length} failed.`)
  process.exit(failed.length === 0 ? 0 : 1)
}

main().catch((error: unknown) => { console.error(error); process.exit(2) })
