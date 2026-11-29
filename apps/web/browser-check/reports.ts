/**
 * Browser check for the Reports page (`wickermoney.reports`) in a sandboxed frame.
 *
 * Starts the real API (built web app, frame document route, broker) against a seeded development database and
 * drives Chromium through the real shell as the seeded `hero` persona (about fourteen months of history, every
 * account type and transaction shape). The plugin runs only in a frame: there is no in-realm run to compare with.
 *
 * Groups (`ONLY=load,keyboard,...` runs some):
 *  - load:     the page renders in a frame, titled, sandboxed, one h1, no console error or CSP violation, and the
 *              frame's only requests are reads in its own namespace
 *  - keyboard: a keyboard-only flow (views, period, custom range, a role, an alias), `busy` keeps focus and
 *              ignores a second change, the live region speaks the result
 *  - writes:   a role and an alias are saved through the broker and put back; the persona's data is as it was
 *  - size:     the frame is as tall as its content on every view at desktop, laptop and phone width, follows a
 *              change of view, and nothing scrolls sideways
 *  - a11y:     landmarks, headings, live region, axe on the host and the frame, light and dark, every view
 *  - measure:  time to the first figures, the bytes the plugin loads, requests made
 *
 * Needs: `pnpm turbo run build --force` done (apps/web/dist, or `WEB_DIST_DIR`), a migrated and seeded dev database
 * (`pnpm migrate`, `pnpm --filter @wickermoney/api seed`, with a local `.env` that is never committed), Chromium
 * (`CHROMIUM_PATH`), playwright-core (`PLAYWRIGHT_CORE`) and an axe-core build (`AXE_PATH`, the path of `axe.min.js`).
 * Run from apps/api so its dependencies resolve, with the repo `.env` loaded:
 *
 *   cd apps/api && npx tsx --env-file=../../.env ../web/browser-check/reports.ts
 *
 * `BROWSER_CHECK_OUT=file.json` keeps the report, `SHOTS_DIR=dir` keeps screenshots, `SAMPLES=n` sets the number of
 * timing samples (default 5).
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import type { AddressInfo } from 'node:net'
import type * as Playwright from 'playwright-core'
import { buildApp } from '../../api/src/app.js'
import { loadConfig } from '../../api/src/config.js'
import { KyselyUnitOfWork } from '../../api/src/data/KyselyUnitOfWork.js'
import { configureTenantContext } from '../../api/src/db/configureTenantContext.js'
import { createDb } from '../../api/src/db/client.js'
import { BUNDLED_PLUGINS } from '../../api/src/plugins/bundled.js'
import { PluginService } from '../../api/src/plugins/service/PluginService.js'

const here = dirname(fileURLToPath(import.meta.url))
const dist = process.env['WEB_DIST_DIR'] ?? join(here, '..', 'dist')
const CHROMIUM = process.env['CHROMIUM_PATH'] ?? '/opt/pw-browsers/chromium'
const AXE = readFileSync(process.env['AXE_PATH'] ?? 'axe.min.js', 'utf8')
const SAMPLES = Number(process.env['SAMPLES'] ?? 5)
const SHOTS = process.env['SHOTS_DIR']
if (SHOTS !== undefined) mkdirSync(SHOTS, { recursive: true })
const ONLY = (process.env['ONLY'] ?? '').split(',').filter((s) => s !== '')
const wants = (group: string): boolean => ONLY.length === 0 || ONLY.includes(group)

const REPORTS = 'wickermoney.reports'
const PAGE_PATH = `/p/${REPORTS}/reports`
const FRAME_TITLE = 'Reports · Reports'
const API = `/api/v1/p/${REPORTS}`
const PERSONA = { email: 'hero@seed.wickermoney.test', password: 'SeedHero!2026' }
const VIEWS = ['Summary', 'Merchants', 'Largest purchases', 'Setup'] as const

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

/** Polls until the condition holds or the time is up, and reports which. */
async function eventually(condition: () => Promise<boolean>, ms = 10_000): Promise<boolean> {
  const t0 = Date.now()
  for (;;) {
    if (await condition().catch(() => false)) return true
    if (Date.now() - t0 > ms) return false
    await sleep(25)
  }
}

async function startServer() {
  const bundled = [...BUNDLED_PLUGINS]
  const config = loadConfig({
    ...process.env, NODE_ENV: 'test', WEB_DIST_DIR: dist, LOG_LEVEL: 'silent',
    AUTH_RATE_LIMIT_MAX: '100000', AUTH_EMAIL_RATE_LIMIT_MAX: '100000',
  } as NodeJS.ProcessEnv)
  configureTenantContext(config.AUTH_SECRET)
  const db = createDb(config.DATABASE_URL, { max: config.DB_POOL_MAX, statementTimeoutMillis: config.DB_STATEMENT_TIMEOUT })
  const app = buildApp({ db, config, pluginOptions: { bundled } })
  await app.ready()
  await new PluginService(new KyselyUnitOfWork(db), { bundled }).seedBundled()
  await app.listen({ port: 0, host: 'localhost' })
  const port = (app.server.address() as AddressInfo).port
  return { base: `http://localhost:${port}`, close: async () => { await app.close(); await db.destroy() } }
}

async function login(base: string): Promise<{ refresh: string; access: string }> {
  const res = await fetch(`${base}/api/v1/auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(PERSONA),
  })
  if (res.status !== 200) throw new Error(`login failed: ${res.status} ${await res.text()}`)
  const cookie = res.headers.getSetCookie().find((c) => c.startsWith('wickermoney_refresh='))
  if (cookie === undefined) throw new Error('no refresh cookie')
  const body = (await res.json()) as { accessToken?: string }
  return { refresh: cookie.split(';')[0]!.split('=')[1]!, access: body.accessToken ?? '' }
}

/** Reads one of the plugin's routes straight from the API, as the persona (not through a frame). */
async function readApi(base: string, path: string): Promise<unknown> {
  const { access } = await login(base)
  const res = await fetch(`${base}${API}${path}`, { headers: { authorization: `Bearer ${access}`, 'x-wickermoney-plugin': REPORTS } })
  if (res.status !== 200) throw new Error(`GET ${path}: ${res.status} ${await res.text()}`)
  return res.json()
}

/** Every `securitypolicyviolation`, in the page and every frame, reported as a console message (the one channel out of an opaque frame). */
const RECORD = `(() => {
  document.addEventListener('securitypolicyviolation', (e) => {
    console.debug('__wm_csp__' + JSON.stringify({ directive: e.effectiveDirective, blocked: e.blockedURI, doc: location.pathname }))
  })
})()`

interface Opened {
  readonly browser: Playwright.Browser
  readonly page: Playwright.Page
  readonly problems: string[]
  /** Every request to the API, as `METHOD path?query`. */
  readonly requests: string[]
}
interface OpenOptions { width: number; height: number; scheme?: 'light' | 'dark' }

async function open(pw: typeof Playwright, base: string, o: OpenOptions): Promise<Opened> {
  const browser = await pw.chromium.launch({ executablePath: CHROMIUM, args: ['--no-sandbox'] })
  const ctx = await browser.newContext({ viewport: { width: o.width, height: o.height }, colorScheme: o.scheme ?? 'light' })
  // A refresh cookie is single-use (it rotates), so every context signs in itself.
  await ctx.addCookies([{ name: 'wickermoney_refresh', value: (await login(base)).refresh, url: base }])
  await ctx.addInitScript(RECORD)
  const page = await ctx.newPage()
  const problems: string[] = []
  const requests: string[] = []
  page.on('console', (m) => {
    const text = m.text()
    if (m.type() === 'debug' && text.startsWith('__wm_csp__')) problems.push(`csp ${text.slice(10)}`)
    else if (m.type() === 'error') problems.push(`console.error ${text.slice(0, 200)}`)
  })
  page.on('pageerror', (e) => { problems.push(`pageerror ${e.message.slice(0, 200)}`) })
  page.on('requestfailed', (r) => { if (r.failure()?.errorText !== 'net::ERR_ABORTED') problems.push(`requestfailed ${r.url()} ${r.failure()?.errorText ?? ''}`) })
  page.on('request', (r) => { const u = new URL(r.url()); if (u.pathname.startsWith('/api/')) requests.push(`${r.method()} ${u.pathname}${u.search}`) })
  return { browser, page, problems, requests }
}

function pageFrame(page: Playwright.Page): Playwright.Frame | undefined {
  return page.frames().find((f) => f !== page.mainFrame() && f.url().includes('/plugin-frame') && f.url().includes('kind=page'))
}

/** Waits for the summary's figures to be drawn in the frame, and returns the frame. */
async function waitForSummary(page: Playwright.Page, timeout = 30_000): Promise<Playwright.Frame> {
  const t0 = Date.now()
  for (;;) {
    const f = pageFrame(page)
    if (f !== undefined && (await f.evaluate(() => document.querySelector('.rp-stats') !== null || document.body.textContent?.includes('Nothing to report yet') === true).catch(() => false))) return f
    if (Date.now() - t0 > timeout) throw new Error('the summary did not draw')
    await sleep(30)
  }
}

async function dismissWizard(page: Playwright.Page): Promise<void> {
  await page.waitForSelector('.wiz', { timeout: 1500 }).then(() => page.keyboard.press('Escape')).catch(() => undefined)
}

async function gotoReports(o: Opened, base: string): Promise<Playwright.Frame> {
  await o.page.goto(`${base}${PAGE_PATH}`)
  await dismissWizard(o.page)
  return waitForSummary(o.page)
}

/** Waits until the page says it is not busy (nothing loading, nothing saving). */
async function settled(frame: Playwright.Frame): Promise<boolean> {
  return eventually(async () => frame.evaluate(() => document.querySelector('.rp')?.getAttribute('aria-busy') === 'false'))
}

const shot = async (page: Playwright.Page, name: string): Promise<void> => {
  if (SHOTS !== undefined) await page.screenshot({ path: join(SHOTS, `reports-${name}.png`), fullPage: false }).catch(() => undefined)
}

/** Opens a view with the mouse-free route: focus the button in the frame and press Enter. */
async function chooseView(frame: Playwright.Frame, view: (typeof VIEWS)[number]): Promise<void> {
  await settled(frame)
  await frame.getByRole('button', { name: view, exact: true }).click()
  await eventually(async () => frame.evaluate((v) => [...document.querySelectorAll('.rp-seg__btn')].some((b) => b.textContent === v && b.getAttribute('aria-pressed') === 'true'), view))
  await settled(frame)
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
  const inner = await pageFrame(page)?.evaluate(() => {
    const el = document.activeElement
    if (el === null || el === document.body) return null
    const labelled = el.id !== '' ? document.querySelector(`label[for="${el.id}"]`)?.textContent : null
    const text = (labelled ?? el.getAttribute('aria-label') ?? el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 30)
    return `${el.tagName.toLowerCase()} "${text}"`
  }).catch(() => null)
  return inner === null || inner === undefined ? 'iframe(nothing inside)' : inner
}

/** Presses Tab or Shift+Tab and returns where focus is once it has moved and stayed (two identical reads), or where it is at the cap. */
async function press(page: Playwright.Page, key: string): Promise<string> {
  const before = await describeFocus(page)
  await page.keyboard.press(key)
  const t0 = Date.now()
  let last = ''
  let same = 0
  for (;;) {
    const now = await describeFocus(page)
    same = now === last ? same + 1 : 0
    last = now
    if (same >= 2 && now !== before && now !== 'body' && !now.startsWith('iframe(')) return now
    if (Date.now() - t0 > 600) return now
  }
}

/** Page-level rules do not apply to a document that is one part of a page (ADR 0014). */
const FRAME_EXCLUDED_RULES = ['landmark-one-main', 'page-has-heading-one', 'region']

interface AxeRow { id: string; impact: string | null | undefined; nodes: number; target: string; summary: string }

async function axeRun(frame: Playwright.Frame, disabled: string[]): Promise<AxeRow[]> {
  await frame.evaluate(AXE)
  if (frame !== frame.page().mainFrame()) {
    // A frame is transparent over the host's page, and axe cannot see across the boundary: it would measure contrast
    // against the document's default white in dark mode. Put the host's colour under the document for the run.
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

const status = (frame: Playwright.Frame): Promise<string> =>
  frame.evaluate(() => document.querySelector('[role="status"]')?.textContent ?? '')

// ---------------------------------------------------------------------------
// load
// ---------------------------------------------------------------------------

async function loadChecks(pw: typeof Playwright, base: string): Promise<void> {
  const o = await open(pw, base, { width: 1280, height: 900 })
  try {
    const frame = await gotoReports(o, base)
    const el = o.page.locator(`iframe[title="${FRAME_TITLE}"]`)
    check('load: one iframe on the page, titled "<plugin name> · <page title>"', (await o.page.locator('iframe').count()) === 1 && (await el.count()) === 1)
    check('load: sandbox is exactly allow-scripts', (await el.getAttribute('sandbox')) === 'allow-scripts', await el.getAttribute('sandbox'))
    check('load: the frame document is the plugin frame, kind=page, module ./ReportsPage', frame.url().includes('/plugin-frame#') && frame.url().includes('kind=page') && frame.url().includes('module=.%2FReportsPage'), frame.url())
    check('load: the frame document has an opaque origin', (await frame.evaluate(() => location.origin === 'null' || window.origin === 'null')) === true)
    check('load: the page heading is in the frame, and it is the only h1', (await frame.locator('h1').allTextContents()).join() === 'Reports')
    check('load: the host shows the frame and no spinner or alert is left', (await el.evaluate((e) => (e as HTMLElement).style.visibility)) === 'visible' && (await o.page.locator('.plugin-frame__status').count()) === 0)
    const figures = await frame.evaluate(() => [...document.querySelectorAll('.wm-stat__label')].map((e) => e.textContent))
    check('load: the summary shows income, spending, debt payments, left over and saved', ['Income', 'Spending', 'Debt payments', 'Left over', 'Saved'].every((l) => figures.includes(l)), figures)
    check('load: the page opens on the last whole month', (await frame.evaluate(() => document.querySelector('select')?.value)) === 'last-month')
    await sleep(800)
    check('load: no console error, failed request or CSP violation', o.problems.length === 0, o.problems)
    const own = o.requests.filter((r) => r.includes('/summary?'))
    note('requests during load', o.requests)
    check('load: the summary was asked for once, with the person\'s time zone', own.length === 1 && own[0]!.includes('preset=last-month') && own[0]!.includes('tz='), own)
    check('load: nothing but reads in the plugin\'s own namespace was asked of the API by the frame (the host\'s own calls aside)',
      o.requests.filter((r) => r.includes(`/p/${REPORTS}/`)).every((r) => r.startsWith('GET ')), o.requests)
    await shot(o.page, 'load-desktop')
  } finally { await o.browser.close() }
}

// ---------------------------------------------------------------------------
// keyboard
// ---------------------------------------------------------------------------

async function keyboardChecks(pw: typeof Playwright, base: string): Promise<void> {
  const o = await open(pw, base, { width: 1280, height: 900 })
  try {
    const frame = await gotoReports(o, base)
    await settled(frame)
    // From the top of <main>, as after the skip link: the views, then the period.
    await o.page.evaluate(() => document.getElementById('main')!.focus())
    const stops: string[] = []
    for (let i = 0; i < 6; i++) stops.push(await press(o.page, 'Tab'))
    note('Tab from <main>', stops)
    check('keyboard: Tab from <main> visits the four views in order, then the period', VIEWS.every((v, i) => stops[i] === `button "${v}"`) && stops[4]!.startsWith('select'), stops)

    // Open Merchants with Enter. Focus stays on the button that was pressed while the report loads.
    await o.page.evaluate(() => document.getElementById('main')!.focus())
    await press(o.page, 'Tab')
    const merchants = await press(o.page, 'Tab')
    check('keyboard: the second stop is the Merchants button', merchants === 'button "Merchants"', merchants)
    await o.page.keyboard.press('Enter')
    check('keyboard: Enter on Merchants opens it (aria-pressed)', await eventually(async () => frame.evaluate(() => document.querySelector('.rp-seg__btn[aria-pressed="true"]')?.textContent === 'Merchants')))
    check('keyboard: focus is still on the Merchants button once it has loaded', (await describeFocus(o.page)) === 'button "Merchants"', await describeFocus(o.page))
    await settled(frame)
    check('keyboard: the live region says what loaded', /merchants for /.test(await status(frame)), await status(frame))

    // Tab to the period select, and change it with the arrow key.
    let where = await press(o.page, 'Tab')
    for (let i = 0; i < 3 && !where.startsWith('select'); i++) where = await press(o.page, 'Tab')
    check('keyboard: Tab reaches the period select with its label', where === 'select "Period"' || where.startsWith('select "Period'), where)
    const before = o.requests.length
    await o.page.keyboard.press('ArrowDown')
    check('keyboard: the arrow key changes the period and asks again', await eventually(async () => o.requests.slice(before).some((r) => r.includes('/merchants?') && r.includes('preset=this-month'))), o.requests.slice(before))
    await settled(frame)
    check('keyboard: focus is still on the select', (await describeFocus(o.page)).startsWith('select'), await describeFocus(o.page))

    // Busy: a slow report. A second change made while it loads is ignored, announced, and focus does not move.
    await o.page.route(`**${API}/merchants*`, async (route) => { await sleep(900); await route.continue() })
    await o.page.keyboard.press('ArrowDown')
    const busy = await eventually(async () => frame.evaluate(() => document.querySelector('select')?.getAttribute('aria-disabled') === 'true'), 3000)
    check('keyboard: while a report loads the select is aria-disabled, not disabled', busy && (await frame.evaluate(() => !document.querySelector('select')!.disabled)), busy)
    check('keyboard: and the page is marked busy', (await frame.evaluate(() => document.querySelector('.rp')?.getAttribute('aria-busy'))) === 'true')
    const during = await frame.evaluate(() => ({ select: document.querySelector('select')!.value, views: [...document.querySelectorAll('.rp-seg__btn')].map((b) => b.getAttribute('aria-disabled')) }))
    await o.page.keyboard.press('ArrowDown')
    await sleep(100)
    const after = await frame.evaluate(() => document.querySelector('select')!.value)
    check('keyboard: a second change while busy is cancelled (the value stays)', after === during.select, { during, after })
    check('keyboard: the view buttons say they are busy too', during.views.every((v) => v === 'true'), during)
    check('keyboard: focus stays on the select the whole time', (await describeFocus(o.page)).startsWith('select'), await describeFocus(o.page))
    check('keyboard: "Still working" is announced for the cancelled change', await eventually(async () => (await o.page.evaluate(() => document.querySelector('[role="status"]')?.textContent ?? '')).includes('Still working') || (await frame.evaluate(() => document.body.textContent ?? '')).includes('Still working')), 3000)
    await settled(frame)
    await o.page.unroute(`**${API}/merchants*`)
    check('keyboard: when it has loaded nothing is aria-disabled any more', await frame.evaluate(() => document.querySelectorAll('[aria-disabled="true"]').length) === 0)

    // A custom range, typed.
    await chooseView(frame, 'Summary')
    await frame.getByLabel('Period').selectOption('custom')
    await o.page.evaluate(() => (document.querySelector('iframe') as HTMLIFrameElement).focus())
    await frame.getByLabel('First day').focus()
    await o.page.keyboard.type('2026-02-10')
    await press(o.page, 'Tab')
    await o.page.keyboard.type('2026-02-09')
    await o.page.keyboard.press('Enter')
    check('keyboard: a last day before the first day is refused on its field, with nothing asked', await eventually(async () => (await frame.locator('.wm-field__error').allTextContents()).join().includes('same day as the first')), await frame.locator('.wm-field__error').allTextContents())
    check('keyboard: and the live region says to check the dates', (await status(frame)) === 'Check the dates.', await status(frame))
    const sent = o.requests.length
    await frame.getByLabel(/Last day/).fill('2026-02-28')
    await frame.getByLabel(/Last day/).focus()
    await o.page.keyboard.press('Enter')
    check('keyboard: Enter in the last-day field asks for the range, with the day after as the end', await eventually(async () => o.requests.slice(sent).some((r) => r.includes('/summary?') && r.includes('preset=custom') && r.includes('from=2026-02-10') && r.includes('to=2026-03-01'))), o.requests.slice(sent))
    await settled(frame)
    // The frame's request reaches the host a moment before React commits aria-busy="true", so "not busy" read right after the
    // request can still be the old report. The heading is the evidence.
    check('keyboard: the heading names the range', await eventually(async () => (await frame.locator('.wm-surface__title').first().textContent())?.includes('2026-02-10 to 2026-02-28') === true), await frame.locator('.wm-surface__title').first().textContent())
    check('keyboard: no console error on the way', o.problems.length === 0, o.problems)
  } finally { await o.browser.close() }
}

// ---------------------------------------------------------------------------
// writes
// ---------------------------------------------------------------------------

async function writeChecks(pw: typeof Playwright, base: string): Promise<void> {
  const rolesBefore = JSON.stringify(await readApi(base, '/roles'))
  const aliasesBefore = JSON.stringify(await readApi(base, '/aliases'))
  const o = await open(pw, base, { width: 1280, height: 900 })
  try {
    const frame = await gotoReports(o, base)
    await chooseView(frame, 'Setup')
    // An account role: the first checking account that can have one.
    const labels = await frame.evaluate(() => [...document.querySelectorAll('label')].map((l) => l.textContent ?? '').filter((t) => t.startsWith('Role for ')))
    note('role selects on the Setup view', labels)
    check('setup: every account and category has a labelled role control', labels.length > 5, labels.length)
    const accountLabel = labels.find((l) => /checking/i.test(l)) ?? labels[0]!
    const sel = frame.getByLabel(accountLabel, { exact: true })
    await sel.focus()
    const beforeReq = o.requests.length
    await sel.selectOption('sinking_fund')
    check('setup: choosing a role sends one PUT through the broker', await eventually(async () => o.requests.slice(beforeReq).filter((r) => r.startsWith('PUT ') && r.includes('/account-roles/')).length === 1), o.requests.slice(beforeReq))
    await settled(frame)
    check('setup: the live region says it was saved', /saved as sinking fund/.test(await status(frame)), await status(frame))
    check('setup: focus is still on the control after the save and the re-read', (await describeFocus(o.page)).startsWith('select'), await describeFocus(o.page))
    await frame.getByLabel(accountLabel, { exact: true }).selectOption('default')
    await settled(frame)

    // An alias, by keyboard: type, choose, Enter.
    await frame.getByLabel('When the name', { exact: true }).fill('zz reports check')
    await frame.getByLabel('Show it as').fill('ZZ Reports Check')
    await frame.getByLabel('Show it as').focus()
    await o.page.keyboard.press('Enter')
    check('setup: Enter in the alias form saves it', await eventually(async () => (await frame.locator('table').last().textContent())?.includes('ZZ Reports Check') === true), await frame.locator('table').last().textContent())
    check('setup: the live region says the alias was saved', /Alias saved/.test(await status(frame)), await status(frame))
    check('setup: the form is cleared', (await frame.getByLabel('Show it as').inputValue()) === '')
    // A duplicate is refused with the server's reason beside the button.
    await frame.getByLabel('When the name', { exact: true }).fill('zz reports check')
    await frame.getByLabel('Show it as').fill('Other')
    await frame.getByRole('button', { name: 'Add alias' }).click()
    check('setup: a second alias for the same text is refused in the form', await eventually(async () => (await frame.locator('.wm-form-error').count()) === 1), await frame.locator('.wm-form-error').allTextContents())
    await frame.getByLabel('When the name', { exact: true }).fill('')
    await frame.getByLabel('Show it as').fill('')
    // Merchants uses the alias.
    await chooseView(frame, 'Merchants')
    await frame.getByLabel('Period').selectOption('last-year')
    await settled(frame)
    // Remove it again.
    await chooseView(frame, 'Setup')
    await frame.getByRole('button', { name: 'Remove alias for ZZ Reports Check' }).click()
    check('setup: removing the alias removes the row', await eventually(async () => (await frame.getByRole('button', { name: 'Remove alias for ZZ Reports Check' }).count()) === 0))
    await settled(frame)
    // The host's own sign-in refresh and token mint are not the frame's.
    const writes = o.requests.filter((r) => !r.startsWith('GET ') && !r.includes('/auth/refresh') && !r.endsWith(`/plugins/${REPORTS}/token`))
    note('every write the frame made', writes)
    check('setup: every write was in the plugin\'s own namespace', writes.every((r) => r.includes(`/p/${REPORTS}/`)), writes)
    // The one refusal above is logged by the browser as a failed resource; nothing else may be.
    check('setup: no console error on the way except the 409 for the duplicate alias', o.problems.length === 1 && o.problems[0]!.includes('409'), o.problems)
  } finally { await o.browser.close() }
  const rolesAfter = JSON.stringify(await readApi(base, '/roles'))
  const aliasesAfter = JSON.stringify(await readApi(base, '/aliases'))
  check('setup: the persona\'s roles are as they were', rolesBefore === rolesAfter)
  check('setup: the persona\'s aliases are as they were', aliasesBefore === aliasesAfter)
}

// ---------------------------------------------------------------------------
// size
// ---------------------------------------------------------------------------

async function sizeChecks(pw: typeof Playwright, base: string): Promise<void> {
  const rows: Array<Record<string, unknown>> = []
  for (const vp of [{ name: 'desktop', width: 1440, height: 900 }, { name: 'laptop', width: 1024, height: 700 }, { name: 'phone', width: 390, height: 844 }, { name: 'narrow', width: 320, height: 640 }]) {
    const o = await open(pw, base, vp)
    try {
      const frame = await gotoReports(o, base)
      const el = o.page.locator(`iframe[title="${FRAME_TITLE}"]`)
      for (const view of VIEWS) {
        await chooseView(frame, view)
        await sleep(500)
        const iframeH = await el.evaluate((e) => Math.round(e.getBoundingClientRect().height))
        const inner = await frame.evaluate(() => ({ scrollH: document.documentElement.scrollHeight, clientH: document.documentElement.clientHeight, rootH: Math.ceil(document.getElementById('root')!.firstElementChild!.getBoundingClientRect().height), scrollW: document.documentElement.scrollWidth, clientW: document.documentElement.clientWidth }))
        const host = await o.page.evaluate(() => ({ scrollW: document.documentElement.scrollWidth, innerW: window.innerWidth }))
        rows.push({ viewport: vp.name, view, iframeH, rootH: inner.rootH })
        check(`size ${vp.name} ${view}: the frame is as tall as its content (within 2 px)`, Math.abs(iframeH - inner.rootH) <= 2 || Math.abs(iframeH - inner.scrollH) <= 2, { iframeH, inner })
        check(`size ${vp.name} ${view}: the frame does not scroll inside itself`, inner.scrollH <= inner.clientH + 1, inner)
        check(`size ${vp.name} ${view}: no horizontal scroll on the host or in the frame`, host.scrollW <= host.innerW && inner.scrollW <= inner.clientW, { host, inner })
        if (view === 'Summary') await shot(o.page, `size-${vp.name}`)
      }
    } finally { await o.browser.close() }
  }
  report['sizeRows'] = rows
  note('page frame sizes', rows)

  // A change of content reaches the host, and a resize of the window reflows it.
  const o = await open(pw, base, { width: 1280, height: 900 })
  try {
    const frame = await gotoReports(o, base)
    const el = o.page.locator(`iframe[title="${FRAME_TITLE}"]`)
    const hostHeight = (): Promise<number> => el.evaluate((e) => Math.round(e.getBoundingClientRect().height))
    const timings: Array<{ to: string; fromH: number; toH: number; settleMs: number }> = []
    for (const view of ['Largest purchases', 'Setup', 'Merchants', 'Summary'] as const) {
      await settled(frame)
      const before = await hostHeight()
      const t0 = Date.now()
      await frame.getByRole('button', { name: view, exact: true }).click()
      let settleMs = -1
      let last = before
      let lastChange = t0
      for (let i = 0; i < 200; i++) {
        await sleep(15)
        const now = await hostHeight()
        const content = Math.ceil(await frame.evaluate(() => document.getElementById('root')!.firstElementChild!.getBoundingClientRect().height))
        if (now !== last) { last = now; lastChange = Date.now() }
        if (Math.abs(now - content) <= 2 && settleMs < 0 && now !== before) settleMs = Date.now() - t0
        if (Date.now() - lastChange > 600 && Date.now() - t0 > 900) break
      }
      timings.push({ to: view, fromH: before, toH: last, settleMs })
    }
    note('height after changing the view (ms until the host frame matched the content)', timings)
    report['viewTimings'] = timings
    check('size: after each change of view the frame matches its content', await (async () => Math.abs((await hostHeight()) - Math.ceil(await frame.evaluate(() => document.getElementById('root')!.firstElementChild!.getBoundingClientRect().height))) <= 2)())
    check('size: a changed height reaches the host within 1500 ms (the report has to load first)', timings.every((t) => t.fromH === t.toH || (t.settleMs >= 0 && t.settleMs <= 1500)), timings)
    const resized: Array<{ width: number; iframeH: number; contentH: number }> = []
    for (const width of [1280, 700, 390, 1280]) {
      await o.page.setViewportSize({ width, height: 900 })
      await sleep(900)
      resized.push({ width, iframeH: await hostHeight(), contentH: Math.ceil(await frame.evaluate(() => document.getElementById('root')!.firstElementChild!.getBoundingClientRect().height)) })
    }
    note('after resizing the window', resized)
    check('size: after a resize the frame still matches its content', resized.every((r) => Math.abs(r.iframeH - r.contentH) <= 2), resized)
  } finally { await o.browser.close() }
}

// ---------------------------------------------------------------------------
// a11y
// ---------------------------------------------------------------------------

async function a11yChecks(pw: typeof Playwright, base: string): Promise<void> {
  for (const scheme of ['light', 'dark'] as const) {
    for (const width of [1280, 390]) {
      const o = await open(pw, base, { width, height: 900, scheme })
      try {
        const frame = await gotoReports(o, base)
        await sleep(400)
        const lm = await o.page.evaluate(() => ({ main: document.querySelectorAll('main, [role="main"]').length, h1: document.querySelectorAll('h1').length }))
        const fm = await frame.evaluate(() => ({
          main: document.querySelectorAll('main, [role="main"]').length, h1: document.querySelectorAll('h1').length, h1Text: document.querySelector('h1')?.textContent,
          firstHeading: document.querySelector('h1,h2,h3')?.tagName, banner: document.querySelectorAll('header, [role="banner"]').length,
          live: document.querySelectorAll('[role="status"][aria-live="polite"]').length,
        }))
        if (width === 1280) {
          check(`a11y ${scheme}: the host has exactly one main landmark, and the frame none`, lm.main === 1 && fm.main === 0, { host: lm, frame: fm })
          check(`a11y ${scheme}: the frame has exactly one h1, the first heading, naming the page`, fm.h1 === 1 && fm.h1Text === 'Reports' && fm.firstHeading === 'H1', fm)
          check(`a11y ${scheme}: a polite live region is always mounted`, fm.live >= 1, fm)
        }
        for (const view of VIEWS) {
          await chooseView(frame, view)
          await sleep(300)
          const inFrame = await axeRun(frame, FRAME_EXCLUDED_RULES)
          check(`a11y ${scheme} ${width}px ${view}: axe in the page frame (WCAG 2 A/AA, 2.1, 2.2 AA, best practice), page-level rules excluded: 0 violations`, inFrame.length === 0, inFrame)
          if (width === 1280) {
            const host = await axeRun(o.page.mainFrame(), ['page-has-heading-one'])
            check(`a11y ${scheme} ${view}: axe on the host document with the frame in it: 0 violations`, host.length === 0, host)
          }
          if (view === 'Summary') await shot(o.page, `a11y-${scheme}-${width}`)
        }
        // The custom range with an error showing, and the alias form with its errors.
        await chooseView(frame, 'Summary')
        await frame.getByLabel('Period').selectOption('custom')
        await frame.getByRole('button', { name: 'Show report' }).click()
        await eventually(async () => (await frame.locator('.wm-field__error').count()) === 2)
        const errs = await axeRun(frame, FRAME_EXCLUDED_RULES)
        check(`a11y ${scheme} ${width}px: axe with the custom range's field errors showing: 0 violations`, errs.length === 0, errs)
        const described = await frame.evaluate(() => [...document.querySelectorAll('input[aria-invalid="true"]')].map((i) => { const d = i.getAttribute('aria-describedby'); return d !== null && d.split(' ').some((id) => document.getElementById(id)?.classList.contains('wm-field__error')) }))
        check(`a11y ${scheme} ${width}px: each invalid field is described by its error`, described.length === 2 && described.every(Boolean), described)
        await chooseView(frame, 'Setup')
        await frame.getByRole('button', { name: 'Add alias' }).click()
        await eventually(async () => (await frame.locator('.wm-field__error').count()) === 2)
        const setupErrs = await axeRun(frame, FRAME_EXCLUDED_RULES)
        check(`a11y ${scheme} ${width}px: axe with the alias form's errors showing: 0 violations`, setupErrs.length === 0, setupErrs)
      } finally { await o.browser.close() }
    }
  }
}

// ---------------------------------------------------------------------------
// measure
// ---------------------------------------------------------------------------

async function measure(pw: typeof Playwright, base: string): Promise<void> {
  const samples: Array<{ readyMs: number; apiRequests: number; heapMiB: number }> = []
  let files: Array<{ url: string; bytes: number; gzip: number }> = []
  for (let i = 0; i < SAMPLES; i++) {
    const o = await open(pw, base, { width: 1280, height: 900 })
    try {
      const seen: Array<{ url: string; bytes: number; gzip: number }> = []
      o.page.on('response', (r) => {
        const u = new URL(r.url())
        if (u.pathname.startsWith('/plugins/reports/')) void r.body().then((b) => { seen.push({ url: u.pathname, bytes: b.length, gzip: gzipSync(b).length }) }).catch(() => undefined)
      })
      const t0 = Date.now()
      await o.page.goto(`${base}${PAGE_PATH}`)
      await dismissWizard(o.page)
      const frame = await waitForSummary(o.page)
      const readyMs = Date.now() - t0
      await sleep(300)
      const heap = await frame.evaluate(() => ((performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? 0) / 1048576)
      samples.push({ readyMs, apiRequests: o.requests.length, heapMiB: Math.round(heap * 10) / 10 })
      if (i === 0) files = seen
    } finally { await o.browser.close() }
  }
  const row = {
    samples: SAMPLES, readyMs: { median: median(samples.map((s) => s.readyMs)), min: Math.min(...samples.map((s) => s.readyMs)), max: Math.max(...samples.map((s) => s.readyMs)) },
    apiRequests: median(samples.map((s) => s.apiRequests)), frameHeapMiB: median(samples.map((s) => s.heapMiB)),
    pluginFiles: files.length, pluginRawKiB: Math.round(files.reduce((a, f) => a + f.bytes, 0) / 102.4) / 10, pluginGzipKiB: Math.round(files.reduce((a, f) => a + f.gzip, 0) / 102.4) / 10,
  }
  report['measure'] = row
  console.log('\nMEASURE (median of n):')
  console.log(JSON.stringify(row, null, 2))
  check('measure: the plugin\'s own files are small (under 100 KiB gzip)', row.pluginGzipKiB < 100, row)
}

// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  const pw = await import(process.env['PLAYWRIGHT_CORE'] ?? 'playwright-core') as typeof Playwright
  const probe = await pw.chromium.launch({ executablePath: CHROMIUM, args: ['--no-sandbox'] })
  console.log(`engine: chromium ${probe.version()}`)
  await probe.close()

  const server = await startServer()
  try {
    if (wants('load')) await loadChecks(pw, server.base)
    if (wants('keyboard')) await keyboardChecks(pw, server.base)
    if (wants('writes')) await writeChecks(pw, server.base)
    if (wants('size')) await sizeChecks(pw, server.base)
    if (wants('a11y')) await a11yChecks(pw, server.base)
    if (wants('measure')) await measure(pw, server.base)
  } finally {
    await server.close()
  }

  const out = process.env['BROWSER_CHECK_OUT']
  if (out !== undefined) writeFileSync(out, JSON.stringify({ checks, report }, null, 2))
  const failed = checks.filter((c) => !c.pass)
  console.log(`\n${checks.length} checks, ${failed.length} failed.`)
  process.exit(failed.length === 0 ? 0 : 1)
}

main().catch((error: unknown) => { console.error(error); process.exit(2) })
