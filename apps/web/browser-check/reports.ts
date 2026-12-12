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
 *  - share:    the Share view and content card: canvas `toBlob` and `toDataURL` inside the sandboxed frame, the real
 *              Save click (keyboard and pointer) through the host's `download`, the saved PNG decoded (header, size,
 *              pixels), the refusals (rate limit, no gesture) in words, nothing hidden in the DOM, the canvas drawing
 *              calls or the file name, a card that does not change when what is never shown changes, busy and focus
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
import { crc32, gzipSync, inflateSync } from 'node:zlib'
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
const VIEWS = ['Summary', 'Merchants', 'Largest purchases', 'Share', 'Setup'] as const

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
  await app.listen({ port: Number(process.env['BROWSER_CHECK_PORT'] ?? 0), host: 'localhost' })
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
  await eventually(async () => frame.evaluate((v) => [...document.querySelectorAll('.rp-seg__btn, .wm-page-header__actions button[aria-pressed]')].some((b) => b.textContent === v && b.getAttribute('aria-pressed') === 'true'), view))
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
    for (let i = 0; i < VIEWS.length + 2; i++) stops.push(await press(o.page, 'Tab'))
    note('Tab from <main>', stops)
    // Share and Setup are in the page header, so they come before the three views in the Tab order.
    const TAB_ORDER = ['Share', 'Setup', 'Summary', 'Merchants', 'Largest purchases']
    check('keyboard: Tab from <main> visits Share and Setup, then the three views, then the period', TAB_ORDER.every((v, i) => stops[i] === `button "${v}"`) && stops[TAB_ORDER.length]!.startsWith('select'), stops)

    // Open Merchants with Enter. Focus stays on the button that was pressed while the report loads.
    await o.page.evaluate(() => document.getElementById('main')!.focus())
    await press(o.page, 'Tab'); await press(o.page, 'Tab'); await press(o.page, 'Tab')
    const merchants = await press(o.page, 'Tab')
    check('keyboard: the fourth stop is the Merchants button', merchants === 'button "Merchants"', merchants)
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
    const during = await frame.evaluate(() => ({ select: document.querySelector('select')!.value, views: [...document.querySelectorAll('.rp-seg__btn, .wm-page-header__actions button[aria-pressed]')].map((b) => b.getAttribute('aria-disabled')) }))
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
        // The Share view with its description open and a refusal showing (a second save inside the host's 5 seconds).
        await chooseView(frame, 'Share')
        await frame.locator('details summary').click()
        await eventually(async () => (await status(frame)) === 'Image ready.', 20_000)
        await frame.getByRole('button', { name: 'Save image' }).click()
        // The first save may draw the card on the click (a cold canvas can take a second); a click while it is in flight is
        // ignored as busy, so wait for "Saved" and then click inside the host's 5 seconds.
        check(`a11y ${scheme} ${width}px: the first save is announced as saved (and "Image ready." does not talk over it)`, await eventually(async () => (await status(frame)).startsWith('Saved'), 10_000))
        await frame.getByRole('button', { name: 'Save image' }).click()
        check(`a11y ${scheme} ${width}px: a refused save shows an alert in the Share view, and it stays the last thing announced`, await eventually(async () => (await frame.getByRole('alert').count()) >= 1 && (await status(frame)).includes('one file every few seconds'), 5000), { status: await status(frame), alerts: await frame.getByRole('alert').allTextContents(), focus: await describeFocus(o.page) })
        const shareErrs = await axeRun(frame, FRAME_EXCLUDED_RULES)
        check(`a11y ${scheme} ${width}px: axe on the Share view with the description open and an error showing: 0 violations`, shareErrs.length === 0, shareErrs)
      } finally { await o.browser.close() }
    }
  }
}


// ---------------------------------------------------------------------------
// share
// ---------------------------------------------------------------------------

/** A decoded PNG: what the header says, whether every chunk's checksum holds, and the pixels as 8-bit RGBA rows. */
interface Png { width: number; height: number; bitDepth: number; colorType: number; interlace: number; chunksOk: boolean; endsWithIend: boolean; rgba: Buffer | null; bytes: number }

/** Decodes a non-interlaced 8-bit PNG (what a canvas gives); returns the header facts even when the pixels cannot be decoded. */
function decodePng(buf: Buffer): Png {
  const sig = buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  if (!sig) return { width: 0, height: 0, bitDepth: 0, colorType: -1, interlace: -1, chunksOk: false, endsWithIend: false, rgba: null, bytes: buf.length }
  let pos = 8
  let chunksOk = true
  let last = ''
  const idat: Buffer[] = []
  let hdr = { width: 0, height: 0, bitDepth: 0, colorType: -1, interlace: -1 }
  while (pos + 12 <= buf.length) {
    const len = buf.readUInt32BE(pos)
    const type = buf.subarray(pos + 4, pos + 8).toString('latin1')
    const data = buf.subarray(pos + 8, pos + 8 + len)
    const crc = buf.readUInt32BE(pos + 8 + len)
    if (crc32(buf.subarray(pos + 4, pos + 8 + len)) !== crc) chunksOk = false
    if (type === 'IHDR') hdr = { width: data.readUInt32BE(0), height: data.readUInt32BE(4), bitDepth: data[8]!, colorType: data[9]!, interlace: data[12]! }
    if (type === 'IDAT') idat.push(data)
    last = type
    pos += 12 + len
  }
  const base = { ...hdr, chunksOk, endsWithIend: last === 'IEND' && pos === buf.length, bytes: buf.length }
  const channels = hdr.colorType === 6 ? 4 : hdr.colorType === 2 ? 3 : 0
  if (channels === 0 || hdr.bitDepth !== 8 || hdr.interlace !== 0) return { ...base, rgba: null }
  const raw = inflateSync(Buffer.concat(idat))
  const stride = hdr.width * channels
  if (raw.length !== hdr.height * (stride + 1)) return { ...base, rgba: null }
  const out = Buffer.alloc(hdr.width * hdr.height * 4, 255)
  const prev = Buffer.alloc(stride)
  const cur = Buffer.alloc(stride)
  for (let y = 0; y < hdr.height; y++) {
    const filter = raw[y * (stride + 1)]!
    raw.copy(cur, 0, y * (stride + 1) + 1, (y + 1) * (stride + 1))
    for (let i = 0; i < stride; i++) {
      const a = i >= channels ? cur[i - channels]! : 0
      const b = prev[i]!
      const c = i >= channels ? prev[i - channels]! : 0
      let v = cur[i]!
      if (filter === 1) v += a
      else if (filter === 2) v += b
      else if (filter === 3) v += (a + b) >> 1
      else if (filter === 4) { const p = a + b - c; const pa = Math.abs(p - a); const pb = Math.abs(p - b); const pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c }
      cur[i] = v & 255
    }
    for (let x = 0; x < hdr.width; x++) {
      const o = (y * hdr.width + x) * 4
      out[o] = cur[x * channels]!; out[o + 1] = cur[x * channels + 1]!; out[o + 2] = cur[x * channels + 2]!
      if (channels === 4) out[o + 3] = cur[x * channels + 3]!
    }
    cur.copy(prev)
  }
  return { ...base, rgba: out }
}

const pixelAt = (png: Png, x: number, y: number): string => {
  const o = (y * png.width + x) * 4
  return `#${[0, 1, 2].map((i) => png.rgba![o + i]!.toString(16).padStart(2, '0')).join('')}`
}

/** The forms an amount could take in text, for an absence check; short ones are left out, because a percentage or a year would match them. */
function amountForms(value: string): string[] {
  const abs = value.replace('-', '')
  const [whole = '0', fraction = '00'] = abs.split('.')
  if (Number(whole) < 1000) return []
  const grouped = Number(whole).toLocaleString('en-US')
  const cents = fraction.slice(0, 2)
  return [`${whole}.${cents}`, `${grouped}.${cents}`, grouped, ...(Number(whole) >= 10_000 ? [whole] : [])]
}
const bounded = (form: string): RegExp => new RegExp(`(?<![\\d,.])${form.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\d|,\\d)`)
const leaks = (text: string, forms: string[]): string[] => forms.filter((f) => bounded(f).test(text))

interface ShareApi {
  readonly current: { readonly period: { readonly label: string }; readonly totals: Record<string, string>; readonly saved: { readonly net: string; readonly accounts: ReadonlyArray<{ name: string; startBalance: string; endBalance: string; net: string }> } }
  readonly previous: { readonly totals: Record<string, string> }
  readonly comparison: { readonly saved: { readonly prior: string } }
  readonly categories: ReadonlyArray<{ name: string; amount: string }>
  readonly sinking: { readonly withdrawals: string }
  readonly runway: { readonly balance?: string; readonly averageMonthly?: string }
}

async function shareChecks(pw: typeof Playwright, base: string): Promise<void> {
  const o = await open(pw, base, { width: 1280, height: 900 })
  const downloads: Array<{ name: string; buf: Buffer; at: number }> = []
  try {
    const frame0 = await gotoReports(o, base)
    void frame0
    const tz = decodeURIComponent(new URL(`http://x/${o.requests.find((r) => r.includes('/summary?'))!.split(' ')[1]}`).searchParams.get('tz') ?? 'UTC')
    const api = await readApi(base, `/summary?preset=last-month&tz=${encodeURIComponent(tz)}`) as ShareApi
    const roles = await readApi(base, '/roles') as { accounts: ReadonlyArray<{ name: string }> }
    const label = api.current.period.label
    const accountNames = [...new Set([...roles.accounts.map((a) => a.name), ...api.current.saved.accounts.map((a) => a.name)])]
    const allAmounts = [
      ...Object.values(api.current.totals), ...Object.values(api.previous.totals), api.current.saved.net, api.comparison.saved.prior,
      ...api.categories.map((c) => c.amount), ...api.current.saved.accounts.flatMap((a) => [a.startBalance, a.endBalance, a.net]),
      api.sinking.withdrawals, ...(api.runway.balance === undefined ? [] : [api.runway.balance]),
    ]
    const forms = [...new Set(allAmounts.flatMap(amountForms))]
    note('share: account names the share must never contain', accountNames)
    note('share: amount forms the default share must never contain', forms.length)
    check('share: the persona has account names and amounts of a size to search for', accountNames.length >= 3 && forms.length >= 8, { accountNames: accountNames.length, forms: forms.length })

    // The frame: the Share view, with the page's own canvas calls logged from the start.
    const frame = pageFrame(o.page)!
    // The canvas calls are logged from before the Share view opens, because the first card is drawn as it opens.
    await frame.evaluate(() => {
      const w = window as unknown as { __fill: string[]; __strokes: string[] }
      w.__fill = []; w.__strokes = []
      const proto = CanvasRenderingContext2D.prototype
      const fill = proto.fillText
      const stroke = proto.strokeText
      proto.fillText = function (this: CanvasRenderingContext2D, text: string, ...rest: number[]) { w.__fill.push(text); return fill.call(this, text, ...(rest as [number, number])) }
      proto.strokeText = function (this: CanvasRenderingContext2D, text: string, ...rest: number[]) { w.__strokes.push(text); return stroke.call(this, text, ...(rest as [number, number])) }
    })
    await chooseView(frame, 'Share')
    check('share: the view opens with the period in its title and one h1', (await frame.locator('.wm-surface__title').first().textContent()) === `Share ${label}` && (await frame.locator('h1').count()) === 1)
    check('share: "Image ready." is announced once the card is drawn', await eventually(async () => (await status(frame)) === 'Image ready.', 8000), await status(frame))
    await settled(frame)
    const readHtml = (): Promise<string> => frame.evaluate(() => document.documentElement.outerHTML)
    const html0 = await readHtml()
    check('share: by default no dollar amount, no account name and no merchant appears anywhere in the frame (text, attributes, hidden nodes)', !/\$/.test(html0) && accountNames.every((n) => !html0.includes(n)) && leaks(html0, forms).length === 0, { leaks: leaks(html0, forms), dollars: (html0.match(/\$/g) ?? []).length })
    check('share: by default the preview shows percentages and a ranking', /\d+% of income/.test(html0) && /\d+% of spending/.test(html0))
    check('share: by default merchants were not even asked for', !o.requests.some((r) => r.includes('/merchants')), o.requests.filter((r) => r.includes('/merchants')))
    check('share: every figure control starts on Hidden', (await frame.evaluate(() => [...document.querySelectorAll('fieldset select')].map((s) => (s as HTMLSelectElement).value))).every((v) => v === 'hidden'))

    // Can a canvas in the sandboxed frame be turned into a PNG at all? Asked directly, apart from the page's own code.
    const canvasProbe = await frame.evaluate(async () => {
      const c = document.createElement('canvas')
      c.width = 1080; c.height = 1920
      const g = c.getContext('2d')
      if (g === null) return { context: false }
      g.fillStyle = '#fbf8f1'; g.fillRect(0, 0, 1080, 1920)
      g.fillStyle = '#1f1d18'; g.font = '700 60px system-ui, sans-serif'; g.fillText('Probe', 80, 200)
      const t0 = performance.now()
      const blob = await new Promise<Blob | null>((r) => { c.toBlob(r, 'image/png') })
      const t1 = performance.now()
      const url = c.toDataURL('image/png')
      const t2 = performance.now()
      const head = blob === null ? [] : [...new Uint8Array(await blob.arrayBuffer()).slice(0, 8)]
      let read: string
      try { read = [...g.getImageData(80, 190, 1, 1).data].join(',') } catch (e) { read = `error ${(e as Error).name}` }
      return {
        context: true, blobType: blob?.type ?? null, blobBytes: blob?.size ?? 0, head, toBlobMs: Math.round(t1 - t0), dataUrlPrefix: url.slice(0, 22), dataUrlLength: url.length,
        toDataUrlMs: Math.round(t2 - t1), getImageData: read, origin: location.origin, userAgent: navigator.userAgent.includes('Headless'),
      }
    })
    await frame.evaluate(() => { const w = window as unknown as { __fill: string[] }; w.__fill = w.__fill.filter((t) => t !== 'Probe') }) // the probe's own text is not the page's
    note('share: canvas inside the sandboxed frame', canvasProbe)
    report['canvasProbe'] = canvasProbe
    check('share: the sandboxed frame gets a 2D context', (canvasProbe as { context: boolean }).context === true)
    check('share: canvas.toBlob("image/png") works in the sandboxed frame (a PNG blob with the PNG signature)', (canvasProbe as { blobType?: string }).blobType === 'image/png' && JSON.stringify((canvasProbe as { head?: number[] }).head) === JSON.stringify([137, 80, 78, 71, 13, 10, 26, 10]), canvasProbe)
    check('share: canvas.toDataURL("image/png") works in the sandboxed frame', (canvasProbe as { dataUrlPrefix?: string }).dataUrlPrefix === 'data:image/png;base64,' && ((canvasProbe as { dataUrlLength?: number }).dataUrlLength ?? 0) > 1000, canvasProbe)
    check('share: the canvas is not tainted (getImageData reads back)', !String((canvasProbe as { getImageData?: string }).getImageData).startsWith('error'), (canvasProbe as { getImageData?: string }).getImageData)

    const saveButton = frame.getByRole('button', { name: 'Save image' })
    const arm = (): Promise<{ name: string; buf: Buffer; at: number }> => o.page.waitForEvent('download', { timeout: 15_000 }).then(async (d) => {
      const entry = { name: d.suggestedFilename(), buf: readFileSync((await d.path())!), at: Date.now() }
      downloads.push(entry)
      return entry
    })
    const hostText = (): Promise<string> => o.page.evaluate(() => document.body.innerText)

    // 1. Keyboard only: Tab to Save image from the Share button, Enter. The PNG was drawn in the background.
    await o.page.evaluate(() => document.getElementById('main')!.focus())
    let where = ''
    for (let i = 0; i < 40 && where !== 'button "Save image"'; i++) where = await press(o.page, 'Tab')
    check('share keyboard: Tab from <main> reaches Save image, after the view buttons, the period and the settings', where === 'button "Save image"', where)
    const stopsAfterShare = await frame.evaluate(() => [...document.querySelectorAll('select, input, button, summary')].map((e) => e.tagName.toLowerCase()))
    note('share: focusable controls in the frame', stopsAfterShare.length)
    const first = arm()
    const t0 = Date.now()
    await o.page.keyboard.press('Enter')
    const png1 = await first
    const ms1 = png1.at - t0
    const firstCount = await frame.evaluate(() => (window as unknown as { __fill: string[] }).__fill.length)
    note('share: Enter on Save image to the browser\'s download event (PNG already drawn), ms', ms1)
    report['saveMsDrawn'] = ms1
    check('share keyboard: Enter on Save image (a real key press) saves a file', downloads.length === 1)
    check(`share: the file name is the period alone, with the host's extension (wicker-money-<period>-share.png)`, png1.name === `wicker-money-${label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-share.png`, png1.name)
    const d1 = decodePng(png1.buf)
    note('share: saved PNG', { width: d1.width, height: d1.height, bitDepth: d1.bitDepth, colorType: d1.colorType, interlace: d1.interlace, bytes: d1.bytes, chunksOk: d1.chunksOk })
    report['savedPng'] = { width: d1.width, height: d1.height, bitDepth: d1.bitDepth, colorType: d1.colorType, bytes: d1.bytes }
    check('share: the saved file is a PNG 1080 x 1920, 8-bit, every chunk checksum holds, it ends with IEND', d1.width === 1080 && d1.height === 1920 && d1.bitDepth === 8 && d1.chunksOk && d1.endsWithIend, d1)
    check('share: the saved file is well under 5 MiB (the host limit)', d1.bytes > 5_000 && d1.bytes < 2 * 1024 * 1024, d1.bytes)
    check('share: the click-to-download wait with the card already drawn is under 4 s', ms1 < 4000, ms1)
    check('share: the pixels decode, the background is the card colour and the card is not blank', d1.rgba !== null && pixelAt(d1, 540, 1900) === '#fbf8f1' && pixelAt(d1, 540, 8) === '#2a6a49'
      && (() => { let ink = 0; for (let i = 0; i < d1.rgba!.length; i += 4 * 97) if (d1.rgba![i] !== 0xfb) ink++; return ink > 200 })(), d1.rgba === null ? 'no pixels' : [pixelAt(d1, 540, 1900), pixelAt(d1, 540, 8)])
    check('share: the host says what was saved (a toast naming the file and the plugin)', await eventually(async () => /Saved wicker-money-.*-share\.png/.test(await hostText()), 5000), (await hostText()).slice(0, 200))
    check('share: the frame says "Saved <name>." in its live region', await eventually(async () => /^Saved wicker-money-.*-share\.png\.$/.test(await status(frame)), 5000), await status(frame))

    // 2. A second Save inside the host's 5 seconds: refused, in words, and the button is usable again.
    await sleep(300)
    await o.page.keyboard.press('Enter')
    check('share: a second save within 5 s is refused as rate limited, in plain words', await eventually(async () => (await frame.getByRole('alert').allTextContents()).join().includes('one file every few seconds'), 4000), await frame.getByRole('alert').allTextContents())
    check('share: the refusal is spoken (live region) and focus is still on Save image', (await status(frame)).includes('one file every few seconds') && (await describeFocus(o.page)) === 'button "Save image"', [await status(frame), await describeFocus(o.page)])
    check('share: the refused click made no second file', downloads.length === 1)

    // 3. A click the browser does not count as the person's (a script, 5.5 s after the last real input): "Click Save again".
    // No `evaluate` in the 5 s before the request: Playwright's evaluate would give the frame a user gesture.
    await sleep(6000)
    await frame.evaluate(() => { setTimeout(() => { [...document.querySelectorAll('button')].find((b) => b.textContent === 'Save image')!.click() }, 5600) })
    await sleep(6600)
    const gestureMsg = (await frame.getByRole('alert').allTextContents()).join(' | ')
    check('share: a scripted click with no live user activation is refused, and the page says "Click Save again"', /Click Save again/.test(gestureMsg) && downloads.length === 1, { gestureMsg, files: downloads.length })

    // 4. Change a setting and click at once: the card is drawn on the click (not ready yet) and still saved in time. On a
    // machine under heavy load the draw can take longer than the 4 s the page waits; the page then says to click again, and the
    // second click (the card is drawn by then) must work. Which path it took is recorded.
    await frame.getByLabel('Income', { exact: true }).selectOption('exact')
    let second = arm()
    const t1 = Date.now()
    await saveButton.click()
    let onClick = true
    let png2 = await Promise.race([second, sleep(6000).then(() => null)])
    if (png2 === null) {
      onClick = false
      note('share: the page did not save on the click; it said', await frame.getByRole('alert').allTextContents())
      check('share: when a draw on the click is too slow the page says to click Save again', (await frame.getByRole('alert').allTextContents()).join().includes('click Save again'))
      await eventually(async () => (await status(frame)).startsWith('Image ready'), 15_000)
      await sleep(5200)
      second = arm()
      await saveButton.click()
      png2 = await second
    }
    const ms2 = png2.at - t1
    note('share: click on Save image right after a change (drawn on the click) to the download event, ms', { ms: ms2, savedOnTheFirstClick: onClick })
    report['saveMsOnClick'] = { ms: ms2, savedOnTheFirstClick: onClick }
    check('share: a click right after a change still saves (the card is drawn on the click) in under 4 s', downloads.length === 2 && (onClick ? ms2 < 4000 : true), { ms2, onClick })
    const d2 = decodePng(png2.buf)
    check('share: that card is a valid 1080 x 1920 PNG too', d2.width === 1080 && d2.height === 1920 && d2.chunksOk && d2.endsWithIend, d2)
    check('share: showing the income changes the card (its pixels differ from the all-hidden card)', d1.rgba !== null && d2.rgba !== null && !d1.rgba.equals(d2.rgba))

    // 5. What the canvas was asked to draw. Every string, in both saves.
    const drawn = await frame.evaluate(() => ({ fill: (window as unknown as { __fill: string[] }).__fill, stroke: (window as unknown as { __strokes: string[] }).__strokes }))
    const html1 = await readHtml()
    note('share: strings the canvas drew (both saves)', drawn.fill.length)
    const income = amountForms(api.current.totals['income']!)
    const stillHidden = forms.filter((f) => !income.includes(f))
    check('share: the canvas was asked to draw text, and never strokeText', drawn.fill.length > 20 && drawn.stroke.length === 0, { fill: drawn.fill.length, stroke: drawn.stroke.length })
    check('share: no drawn string holds an account name', drawn.fill.every((t) => accountNames.every((n) => !t.includes(n))))
    check('share: no drawn string holds a hidden amount (income aside, which was shown in the second card)', leaks(drawn.fill.join('\n'), stillHidden).length === 0, leaks(drawn.fill.join('\n'), stillHidden))
    check('share: before the income was shown, no drawn string held any amount', leaks(drawn.fill.slice(0, firstCount).join('\n'), forms).length === 0 && firstCount > 10, firstCount)
    check('share: with income exact the preview and the second card show it, and no other amount appears', income.length === 0 || (leaks(html1, income).length > 0 && leaks(html1, stillHidden).length === 0), { income, leaks: leaks(html1, stillHidden) })
    const text1 = await frame.evaluate(() => document.body.innerText)
    check('share: every string the canvas drew is on the page the person sees (the card and the preview say the same)', drawn.fill.every((t) => text1.includes(t.replace(/^\d+\. /, ''))), drawn.fill.filter((t) => !text1.includes(t.replace(/^\d+\. /, ''))))

    // 6. Merchants: only when asked, and they are fetched only then.
    await frame.getByLabel('Income', { exact: true }).selectOption('hidden')
    await frame.getByLabel('Show my top merchants by name').check()
    check('share: choosing merchant names asks for them', await eventually(async () => o.requests.some((r) => r.includes('/merchants?')), 6000))
    await settled(frame)
    check('share: top merchants then appear, with no amounts', await eventually(async () => (await frame.locator('.rp-card').textContent())?.includes('Top merchants') === true, 6000)
      && !/\$/.test((await frame.locator('.rp-card').textContent()) ?? ''), (await frame.locator('.rp-card').textContent())?.slice(0, 300))
    await frame.getByLabel('Show my top merchants by name').uncheck()
    await settled(frame)
    check('share: unchecking removes every merchant name from the page', !(await frame.locator('.rp-card').textContent())?.includes('Top merchants'))

    // 7. Busy: a slow report. Save and the selects say so, nothing is disabled, focus stays on the select.
    await o.page.route(`**${API}/summary*`, async (route) => { await sleep(900); await route.continue() })
    await frame.getByLabel('Period').focus()
    await o.page.keyboard.press('ArrowDown')
    const busy = await eventually(async () => frame.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent === 'Save image')?.getAttribute('aria-disabled') === 'true'), 3000)
    check('share: while the report reloads Save image is aria-disabled (not disabled) and focus stays on the period select', busy
      && (await frame.evaluate(() => ![...document.querySelectorAll('button')].find((b) => b.textContent === 'Save image')!.disabled)) && (await describeFocus(o.page)).startsWith('select'), await describeFocus(o.page))
    await settled(frame)
    await o.page.unroute(`**${API}/summary*`)
    check('share: no console error, CSP violation or failed request in all of that (the two refusals are not errors)', o.problems.length === 0, o.problems)
    await shot(o.page, 'share')
  } finally { await o.browser.close() }

  // 8. The card does not depend on anything that is not shown: change every account name, balance, the sinking funds and the
  // runway in the server's answer; with the same settings the PNG is byte for byte the same pixels as the first one.
  const o2 = await open(pw, base, { width: 1280, height: 900 })
  try {
    await o2.page.route(`**${API}/summary*`, async (route) => {
      const res = await route.fetch()
      const j = await res.json() as { current: { saved: { accounts: Array<Record<string, string>> }; sinkingFunds: Array<Record<string, string>> }; previous: typeof j['current']; runway: Record<string, unknown>; sinking: Record<string, string> }
      for (const side of [j.current, j.previous]) {
        side.saved.accounts.forEach((a) => { a['name'] = 'ZZ Hidden Account'; a['startBalance'] = '987654.3200'; a['endBalance'] = '123456.7800'; a['net'] = '31415.9200' })
        side.sinkingFunds.forEach((f) => { f['name'] = 'ZZ Hidden Fund'; f['startBalance'] = '777777.0100' })
      }
      j.runway['balance'] = '555555.5500'
      j.sinking['withdrawals'] = '424242.4200'
      await route.fulfill({ response: res, json: j })
    })
    await gotoReports(o2, base)
    const frame = pageFrame(o2.page)!
    await chooseView(frame, 'Share')
    check('share: (changed server answer) "Image ready." is announced', await eventually(async () => (await status(frame)) === 'Image ready.', 8000))
    const next = o2.page.waitForEvent('download', { timeout: 15_000 })
    await frame.getByRole('button', { name: 'Save image' }).click()
    const d = await next
    const png3 = decodePng(readFileSync((await d.path())!))
    const first = decodePng(downloads[0]!.buf)
    check('share: with every account name, balance and sinking fund changed in the server\'s answer, the default card has exactly the same pixels', png3.rgba !== null && first.rgba !== null && png3.rgba.equals(first.rgba), { a: png3.bytes, b: first.bytes })
    check('share: and the same PNG bytes', readFileSync((await d.path())!).equals(downloads[0]!.buf))
    const html = await frame.evaluate(() => document.documentElement.outerHTML)
    check('share: the changed names and balances are nowhere in the frame (the Share view never held them)', !html.includes('ZZ Hidden') && !/987,?654|123,?456|555,?555|424,?242|31,?415|777,?777/.test(html))
  } finally { await o2.browser.close() }
  if (SHOTS !== undefined) downloads.forEach((d, i) => { writeFileSync(join(SHOTS, `reports-share-card-${i + 1}.png`), d.buf) })
  report['shareFiles'] = downloads.map((d) => ({ name: d.name, bytes: d.buf.length }))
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
    if (wants('share')) await shareChecks(pw, server.base)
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
