/**
 * Plugin themes in the theme switcher (`contributes.themes`), in a real Chromium against the real API.
 *
 * There is no bundled theme plugin, so this check serves two FIXTURE plugins: it starts the API with
 * `BUNDLED_PLUGINS` plus two hand-written manifests (below) passed as `pluginOptions.bundled`, the way the hostile
 * suite injects its fixture. They declare themes and nothing else (no page, no widget, no entry file is ever fetched).
 * The API validates and serves them like any manifest, so the web reads them from `GET /plugins`.
 *
 * Checks, on the built web app:
 *  - the switcher lists each valid theme beside Light, Dark and System, marked "Plugin: <name>", with the same theme
 *    id from two plugins told apart, and a theme that fails the contrast rule listed and flagged;
 *  - a theme applies only as inline custom properties on the root (the `style` attribute holds the tokens and
 *    nothing else, no `<style>` or stylesheet is added), sets `data-theme` to its mode, paints the page, and reaches a
 *    plugin frame;
 *  - the choice survives a reload; `wickermoney.theme` (the previous choice) is untouched;
 *  - with the OS in dark mode, System follows it and a light plugin theme overrides it;
 *  - disabling a plugin (owner PATCH) takes its themes off the open page and returns to the previous choice;
 *  - a hostile `GET /plugins` body (a theme with `url()`) is refused and nothing reaches the attacker's host;
 *  - keyboard: Tab order, Enter and Space, Escape; phone width: drawer, the list inside the window, no overflow;
 *  - axe in every state: system (OS light and dark), light, dark and each fixture theme, desktop and phone. The one
 *    theme that fails contrast is expected to have colour-contrast findings and no other.
 *
 * Needs `pnpm build` (apps/web/dist), a migrated test database (the `TEST_*` variables, as for the hostile suite),
 * Chromium (`CHROMIUM_PATH`), playwright-core (`PLAYWRIGHT_CORE`) and axe-core (`AXE_PATH`, the path of `axe.min.js`).
 * The live-removal check waits 31 s (the registry's refetch interval).
 *
 *   cd apps/api && AXE_PATH=/path/to/axe.min.js npx tsx ../web/browser-check/themes.ts
 *
 * `BROWSER_CHECK_OUT=file.json` keeps the report, `SHOTS_DIR=dir` keeps screenshots.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { AddressInfo } from 'node:net'
import type * as Playwright from 'playwright-core'
import { SDK_MAJOR_VERSION, type PluginManifest } from '@wickermoney/plugin-sdk'
import { buildApp } from '../../api/src/app.js'
import { loadConfig } from '../../api/src/config.js'
import { KyselyUnitOfWork } from '../../api/src/data/KyselyUnitOfWork.js'
import { configureTenantContext } from '../../api/src/db/configureTenantContext.js'
import { createDb } from '../../api/src/db/client.js'
import { BUNDLED_PLUGINS } from '../../api/src/plugins/bundled.js'
import { PluginService } from '../../api/src/plugins/service/PluginService.js'
import { TEST_ADMIN_DATABASE_URL, TEST_AUTH_SECRET, TEST_DATABASE_URL, migrateTestDatabase } from '../../api/src/testing/harness.js'

const here = dirname(fileURLToPath(import.meta.url))
const dist = join(here, '..', 'dist')
const CHROMIUM = process.env['CHROMIUM_PATH'] ?? '/opt/pw-browsers/chromium'
const AXE = readFileSync(process.env['AXE_PATH'] ?? 'axe.min.js', 'utf8')
const SHOTS = process.env['SHOTS_DIR']
if (SHOTS !== undefined) mkdirSync(SHOTS, { recursive: true })
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

interface Check { readonly name: string; readonly pass: boolean; readonly detail?: unknown }
const checks: Check[] = []
const check = (name: string, pass: boolean, detail?: unknown): void => {
  checks.push({ name, pass, ...(detail !== undefined ? { detail } : {}) })
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${pass || detail === undefined ? '' : `  ${JSON.stringify(detail)}`}`)
}

// ---- the fixture plugins ---------------------------------------------------------------------------------------

const EMBER = {
  id: 'ember', label: 'Ember', mode: 'light',
  tokens: {
    '--wm-bg': '#fff7ed', '--wm-surface': '#ffffff', '--wm-surface-alt': '#ffedd5', '--wm-border': '#fed7aa',
    '--wm-text': '#1c1917', '--wm-text-muted': '#57534e', '--wm-accent': '#9a3412', '--wm-accent-text': '#ffffff', '--wm-radius': '4px',
  },
}
const ABYSS = {
  id: 'abyss', label: 'Abyss', mode: 'dark',
  tokens: {
    '--wm-bg': '#0a1929', '--wm-surface': '#0f2742', '--wm-surface-alt': '#153356', '--wm-border': '#27456b',
    '--wm-text': '#e6f1ff', '--wm-text-muted': '#9db7d5', '--wm-accent': '#5eb1ff', '--wm-accent-text': '#04213d',
  },
}
const RADII = { id: 'radii', label: 'Square corners', mode: 'light', tokens: { '--wm-radius': '0', '--wm-radius-sm': '0', '--wm-gap': '12px' } }
const GHOST = { id: 'ghost', label: 'Ghost', mode: 'light', tokens: { '--wm-text': '#b5b5b5', '--wm-text-muted': '#cccccc' } }
const OTHER_EMBER = {
  id: 'ember', label: 'Ember', mode: 'dark',
  tokens: {
    '--wm-bg': '#101010', '--wm-surface': '#161616', '--wm-surface-alt': '#1c1c1c', '--wm-border': 'var(--wm-surface-alt)',
    '--wm-text': '#f0f0f0', '--wm-text-muted': '#b0b0b0', '--wm-accent': '#ffb86b', '--wm-accent-text': '#101010',
  },
}

const fixture = (id: string, folder: string, name: string, themes: unknown[]): PluginManifest => ({
  id, name, version: '1.0.0', description: 'Theme fixture for the browser check.', author: 'check', sdkVersion: SDK_MAJOR_VERSION,
  requiredTables: [], permissions: [], remoteEntry: `/plugins/${folder}/remoteEntry.js`,
  contributes: { pages: [], widgets: [], endpoints: false, exporters: false, themes },
}) as PluginManifest
const FIXTURE_A = 'wickermoney.theme-fixture'
const FIXTURES: PluginManifest[] = [
  fixture(FIXTURE_A, 'theme-fixture', 'Fixture Themes', [EMBER, ABYSS, RADII, GHOST]),
  fixture('wickermoney.theme-fixture-other', 'theme-fixture-other', 'Other Fixture', [OTHER_EMBER]),
]

// ---- server and sign-in ----------------------------------------------------------------------------------------

/** The person who signs in: promoted to owner through the admin connection, as the hostile suite does (only the first account on an empty instance is born one). */
const OWNER_EMAIL = `themes-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`

async function startServer() {
  const config = loadConfig({
    NODE_ENV: 'test', DATABASE_URL: TEST_DATABASE_URL, AUTH_SECRET: TEST_AUTH_SECRET, AUTH_ACCESS_TTL_SECONDS: '900',
    AUTH_RATE_LIMIT_MAX: '100000', AUTH_EMAIL_RATE_LIMIT_MAX: '100000', LOG_LEVEL: 'silent', WEB_DIST_DIR: dist,
  } as NodeJS.ProcessEnv)
  configureTenantContext(config.AUTH_SECRET)
  const db = createDb(config.DATABASE_URL, { max: config.DB_POOL_MAX, statementTimeoutMillis: config.DB_STATEMENT_TIMEOUT })
  const bundled = [...BUNDLED_PLUGINS, ...FIXTURES]
  const app = buildApp({ db, config, pluginOptions: { bundled } })
  await app.ready()
  await new PluginService(new KyselyUnitOfWork(db), { bundled }).seedBundled()
  await app.listen({ port: 0, host: 'localhost' })
  const port = (app.server.address() as AddressInfo).port
  return { base: `http://localhost:${port}`, close: async () => { await app.close(); await db.destroy() } }
}

async function register(base: string): Promise<{ refresh: string; accessToken: string }> {
  const res = await fetch(`${base}/api/v1/auth/register`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: OWNER_EMAIL, password: 'correct-horse-battery-staple' }),
  })
  if (res.status !== 201) throw new Error(`register failed: ${res.status} ${await res.text()}`)
  const body = await res.json() as { accessToken: string }
  const cookie = res.headers.getSetCookie().find((c) => c.startsWith('wickermoney_refresh='))
  if (cookie === undefined) throw new Error('no refresh cookie')
  return { refresh: cookie.split(';')[0]!.split('=')[1]!, accessToken: body.accessToken }
}

/** A new session for the same person: the refresh cookie rotates on use, so each browser context needs its own. */
async function login(base: string): Promise<{ name: string; value: string; url: string }> {
  const res = await fetch(`${base}/api/v1/auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: OWNER_EMAIL, password: 'correct-horse-battery-staple' }),
  })
  if (res.status !== 200) throw new Error(`login failed: ${res.status} ${await res.text()}`)
  const cookie = res.headers.getSetCookie().find((c) => c.startsWith('wickermoney_refresh='))
  if (cookie === undefined) throw new Error('no refresh cookie')
  return { name: 'wickermoney_refresh', value: cookie.split(';')[0]!.split('=')[1]!, url: base }
}

async function setEnabled(base: string, token: string, id: string, enabled: boolean): Promise<number> {
  const res = await fetch(`${base}/api/v1/plugins/${id}`, {
    method: 'PATCH', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify({ enabled }),
  })
  return res.status
}

// ---- page helpers ----------------------------------------------------------------------------------------------

type Page = Playwright.Page
const TRIGGER = '.account__trigger'

async function dismissWizard(page: Page): Promise<void> {
  await page.waitForSelector('.wiz', { timeout: 6000 }).then(() => page.keyboard.press('Escape')).catch(() => undefined)
  await page.waitForSelector('.wiz', { state: 'detached', timeout: 6000 }).catch(() => undefined)
}

/** Opens the sidebar drawer on a phone, then the account menu. */
async function openMenu(page: Page, phone = false): Promise<void> {
  if (phone && (await page.locator('.shell__menu-btn').getAttribute('aria-expanded')) !== 'true') await page.locator('.shell__menu-btn').click()
  if ((await page.locator(TRIGGER).getAttribute('aria-expanded')) !== 'true') await page.locator(TRIGGER).click()
  await page.waitForSelector('.account__menu')
}

const entry = (page: Page, label: string, plugin?: string) =>
  page.locator('.account__plugin-theme', { has: page.locator('.account__plugin-label', { hasText: new RegExp(`^${label}$`) }), ...(plugin !== undefined ? { hasText: `Plugin: ${plugin}` } : {}) })

interface Snap {
  dataTheme: string | null; style: string | null; bg: string; body: string; styleEls: number; sheets: number
  pressed: string[]; stored: { base: string | null; plugin: string | null }; note: string
}
async function snap(page: Page): Promise<Snap> {
  return page.evaluate(() => {
    const root = document.documentElement
    return {
      dataTheme: root.getAttribute('data-theme'), style: root.getAttribute('style'),
      bg: getComputedStyle(root).getPropertyValue('--wm-bg').trim(), body: getComputedStyle(document.body).backgroundColor,
      styleEls: document.querySelectorAll('style').length, sheets: document.styleSheets.length,
      pressed: [...document.querySelectorAll('.account__menu button[aria-pressed="true"]')].map((b) => (b.getAttribute('aria-label') ?? b.querySelector('.account__plugin-label')?.textContent ?? '?')),
      stored: { base: localStorage.getItem('wickermoney.theme'), plugin: localStorage.getItem('wickermoney.theme.plugin') },
      note: document.querySelector('.account__theme-note')?.textContent ?? '',
    }
  })
}

async function axeFindings(page: Page): Promise<string[]> {
  // evaluate, not addScriptTag: the page's policy (script-src 'self') refuses inline script, a DevTools evaluate is not subject to it.
  if (!(await page.evaluate(() => 'axe' in window))) await page.evaluate(AXE)
  const result = await page.evaluate(() => (window as unknown as { axe: { run: () => Promise<{ violations: Array<{ id: string; nodes: unknown[] }> }> } }).axe.run())
  return result.violations.map((v) => `${v.id} x${v.nodes.length}`)
}

async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS !== undefined) await page.screenshot({ path: join(SHOTS, `${name}.png`) })
}

async function load(ctx: Playwright.BrowserContext, base: string): Promise<Page> {
  const page = await ctx.newPage()
  await page.goto(`${base}/`)
  await dismissWizard(page)
  // Attached, not visible: on a phone the account button is inside the closed drawer.
  await page.waitForSelector(TRIGGER, { state: 'attached' })
  return page
}

async function pickBase(page: Page, label: 'Light' | 'Dark' | 'System'): Promise<void> {
  await page.locator(`.account__segment[aria-label="${label}"]`).click()
}

// ---- main ------------------------------------------------------------------------------------------------------

async function main(): Promise<void> {
  const pw = await import(process.env['PLAYWRIGHT_CORE'] ?? 'playwright-core') as typeof Playwright
  await migrateTestDatabase()
  const admin = createDb(TEST_ADMIN_DATABASE_URL)
  const server = await startServer()
  const browser = await pw.chromium.launch({ executablePath: CHROMIUM, args: ['--no-sandbox'] })
  console.log(`engine: chromium ${browser.version()}`)
  try {
    const session = await register(server.base)
    await admin.updateTable('core.users').set({ role: 'owner' }).where('email', '=', OWNER_EMAIL).execute()
    const promoted = await admin.selectFrom('core.users').select('role').where('email', '=', OWNER_EMAIL).executeTakeFirst()
    check('setup: the signed-in person is an owner (needed to disable a plugin)', promoted?.role === 'owner', promoted)
    const cookie = { name: 'wickermoney_refresh', value: session.refresh, url: server.base }

    // ---------- desktop ----------
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } })
    await ctx.addCookies([cookie])
    const outbound: string[] = []
    await ctx.route(/evil\.test/, (route) => { outbound.push(route.request().url()); return route.abort() })
    const page = await load(ctx, server.base)
    const base0 = await snap(page)
    check('load: no plugin theme applied and none stored at first', base0.style === null && base0.stored.plugin === null, base0)

    await openMenu(page)
    const group = page.locator('.account__plugin-themes')
    check('list: the "Plugin themes" group is in the account menu', await group.count() === 1)
    const rows = await group.locator('.account__plugin-theme').evaluateAll((els) => els.map((e) => e.textContent ?? ''))
    check('list: every valid theme is listed, marked with the plugin that made it, in registry order',
      JSON.stringify(rows.map((r) => r.replace('Low contrast', '|LC'))) === JSON.stringify([
        'EmberPlugin: Fixture Themes', 'AbyssPlugin: Fixture Themes', 'Square cornersPlugin: Fixture Themes',
        'GhostPlugin: Fixture Themes|LC', 'EmberPlugin: Other Fixture',
      ]), rows)
    check('list: Light, Dark and System are still there, System pressed', JSON.stringify((await snap(page)).pressed) === '["System"]')
    check('list: two plugins\' "Ember" are told apart', await entry(page, 'Ember', 'Other Fixture').count() === 1 && await entry(page, 'Ember', 'Fixture Themes').count() === 1)
    check('contrast: only Ghost is flagged "Low contrast"',
      (await group.locator('.account__plugin-flag').evaluateAll((els) => els.map((e) => e.closest('button')?.querySelector('.account__plugin-label')?.textContent))).join() === 'Ghost')
    check('contrast: the note is empty until a failing theme is in use', (await snap(page)).note === '')

    // apply, and what an applied theme writes
    const sheetsBefore = base0.sheets; const stylesBefore = base0.styleEls
    await entry(page, 'Ember', 'Fixture Themes').click()
    const ember = await snap(page)
    check('apply: Ember sets data-theme to its mode', ember.dataTheme === 'light', ember.dataTheme)
    check('apply: the root `style` attribute holds exactly Ember\'s tokens and nothing else',
      ember.style === Object.entries(EMBER.tokens).map(([k, v]) => `${k}: ${v};`).join(' '), ember.style)
    check('apply: no <style> element and no stylesheet was added', ember.styleEls === stylesBefore && ember.sheets === sheetsBefore, ember)
    check('apply: the page paints Ember (--wm-bg and the body background)', ember.bg === '#fff7ed' && ember.body === 'rgb(255, 247, 237)', ember)
    check('apply: Ember is the one pressed button; the base choice is untouched', JSON.stringify(ember.pressed) === '["Ember"]' && ember.stored.plugin === 'light|wickermoney.theme-fixture|ember' && ember.stored.base === base0.stored.base, ember)
    await shot(page, 'desktop-ember')

    // a frame follows
    const frameBg = async (): Promise<string | null> => {
      for (const f of page.frames()) {
        if (f === page.mainFrame()) continue
        const v = await f.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--wm-bg').trim()).catch(() => null)
        if (v !== null && v !== '') return v
      }
      return null
    }
    let fbg: string | null = null
    for (let i = 0; i < 40 && fbg !== '#fff7ed'; i++) { fbg = await frameBg(); if (fbg !== '#fff7ed') await sleep(150) }
    check('frame: a plugin frame on the dashboard received Ember\'s --wm-bg through the theme message', fbg === '#fff7ed', fbg)

    // axe in every state
    const axeStates: Array<[string, () => Promise<void>, boolean]> = [
      ['system, OS light', async () => { await page.emulateMedia({ colorScheme: 'light' }); await pickBase(page, 'System') }, false],
      ['system, OS dark', async () => { await page.emulateMedia({ colorScheme: 'dark' }); await pickBase(page, 'System') }, false],
      ['light', async () => { await pickBase(page, 'Light') }, false],
      ['dark', async () => { await pickBase(page, 'Dark') }, false],
      ['plugin Ember (light)', async () => { await entry(page, 'Ember', 'Fixture Themes').click() }, false],
      ['plugin Abyss (dark)', async () => { await entry(page, 'Abyss').click() }, false],
      ['plugin Square corners (light, lengths only)', async () => { await entry(page, 'Square corners').click() }, false],
      ['plugin Ember from Other Fixture (dark, var() border)', async () => { await entry(page, 'Ember', 'Other Fixture').click() }, false],
      ['plugin Ghost (fails the contrast rule)', async () => { await entry(page, 'Ghost').click() }, true],
    ]
    for (const [name, go, expectContrast] of axeStates) {
      await go()
      await page.waitForTimeout(250)
      const found = await axeFindings(page)
      if (expectContrast) {
        check(`axe, ${name}: only colour-contrast, and at least one (the page says so)`, found.length > 0 && found.every((f) => f.startsWith('color-contrast')), found)
        const s = await snap(page)
        check('contrast: in use, the page says so, naming the pair and the ratio',
          /^This theme has low contrast, so some text may be hard to read\. Text on background: \d\.\d+:1, needs 4\.5:1;/.test(s.note) && s.note.endsWith('Pick Light, Dark or System to go back.'), s.note)
        check('contrast: the note sits in a live region', await page.locator('.account__theme-note[role="status"]').count() === 1)
        await shot(page, 'desktop-ghost')
      } else {
        check(`axe, ${name}: no violations`, found.length === 0, found)
      }
    }

    // the OS preference and System
    await page.emulateMedia({ colorScheme: 'dark' })
    await pickBase(page, 'System')
    const sysDark = await snap(page)
    check('system: with the OS in dark mode and System chosen, no data-theme, no plugin tokens, dark background', sysDark.dataTheme === null && sysDark.style === null && sysDark.bg === '#0f1216', sysDark)
    await entry(page, 'Ember', 'Fixture Themes').click()
    const lightOverDark = await snap(page)
    check('system: a light plugin theme overrides a dark OS (data-theme light, Ember\'s background)', lightOverDark.dataTheme === 'light' && lightOverDark.bg === '#fff7ed', lightOverDark)
    await pickBase(page, 'System')
    const back = await snap(page)
    check('system: choosing System again removes the plugin theme and the OS decides', back.dataTheme === null && back.style === null && back.bg === '#0f1216' && back.stored.plugin === null && back.stored.base === 'system', back)
    await page.emulateMedia({ colorScheme: 'light' })

    // persistence
    await pickBase(page, 'Dark')
    await entry(page, 'Abyss').click()
    await page.reload()
    await page.waitForSelector(TRIGGER)
    await dismissWizard(page)
    await sleep(300)
    const reloaded = await snap(page)
    check('persist: after a reload Abyss is applied again (mode and tokens)', reloaded.dataTheme === 'dark' && reloaded.bg === '#0a1929' && reloaded.style === Object.entries(ABYSS.tokens).map(([k, v]) => `${k}: ${v};`).join(' '), reloaded)
    check('persist: the base choice is still Dark beside it', reloaded.stored.base === 'dark' && reloaded.stored.plugin === 'dark|wickermoney.theme-fixture|abyss', reloaded.stored)
    await openMenu(page)
    check('persist: Abyss shows as the pressed choice and none of Light, Dark, System does', JSON.stringify((await snap(page)).pressed) === '["Abyss"]')

    // live removal and the previous choice
    await entry(page, 'Ember', 'Fixture Themes').click()
    check('previous: setup, Ember in use over a remembered Dark', (await snap(page)).dataTheme === 'light')
    check('remove: the owner disables the plugin', await setEnabled(server.base, session.accessToken, FIXTURE_A, false) === 200)
    await sleep(31_000)
    await page.evaluate(() => { window.dispatchEvent(new Event('focus')) })
    await page.waitForFunction(() => document.querySelectorAll('.account__plugin-theme').length === 1, null, { timeout: 15_000 }).catch(() => undefined)
    const removed = await snap(page)
    check('remove: its four themes left the list at once; the other plugin\'s stays', (await page.locator('.account__plugin-theme').count()) === 1 && (await page.locator('.account__plugin-theme').first().textContent())?.includes('Other Fixture') === true)
    check('previous: the app fell back to the previous choice (Dark), with no tokens left on the page', removed.dataTheme === 'dark' && removed.style === null && removed.bg === '#0f1216' && JSON.stringify(removed.pressed) === '["Dark"]', removed)
    check('previous: the plugin choice was forgotten and the base choice kept', removed.stored.plugin === null && removed.stored.base === 'dark', removed.stored)
    // re-enable: the themes come back, the choice does not
    check('remove: the owner enables it again', await setEnabled(server.base, session.accessToken, FIXTURE_A, true) === 200)
    await page.reload(); await page.waitForSelector(TRIGGER); await dismissWizard(page); await openMenu(page)
    check('re-enable: the themes are back after a reload and Dark is still the choice', (await page.locator('.account__plugin-theme').count()) === 5 && JSON.stringify((await snap(page)).pressed) === '["Dark"]')

    // keyboard
    await page.reload(); await page.waitForSelector(TRIGGER); await dismissWizard(page)
    await page.focus(TRIGGER)
    await page.keyboard.press('Enter')
    const order: string[] = []
    const focused = (): Promise<string> => page.evaluate(() => {
      const a = document.activeElement as HTMLElement | null
      return a === null ? 'none' : (a.getAttribute('aria-label') ?? a.querySelector('.account__plugin-label')?.textContent ?? a.textContent ?? '?').trim()
    })
    const listed = await page.locator('.account__plugin-label').evaluateAll((els) => els.map((e) => e.textContent ?? ''))
    for (let i = 0; i < 3 + listed.length; i++) { await page.keyboard.press('Tab'); order.push(await focused()) }
    check('keyboard: Tab goes Light, Dark, System, then the five plugin themes in the order listed',
      listed.length === 5 && JSON.stringify(order) === JSON.stringify(['Light', 'Dark', 'System', ...listed]), { order, listed })
    await page.keyboard.press('Tab')
    check('keyboard: the next Tab reaches Sign out', (await focused()) === 'Sign out')
    for (let i = 0; i < 1 + (listed.length - 1 - listed.indexOf('Abyss')); i++) await page.keyboard.press('Shift+Tab')
    check('keyboard: Shift+Tab walks back to Abyss', (await focused()) === 'Abyss')
    await page.keyboard.press('Space')
    const bySpace = await snap(page)
    check('keyboard: Space chooses the focused theme', bySpace.dataTheme === 'dark' && bySpace.bg === '#0a1929', bySpace)
    check('keyboard: focus stays on the chosen theme and shows a ring (:focus-visible)', (await focused()) === 'Abyss' && await page.evaluate(() => (document.activeElement as HTMLElement).matches(':focus-visible')))
    await page.keyboard.press('Shift+Tab')
    await page.keyboard.press('Enter')
    check('keyboard: Enter chooses the focused theme', (await snap(page)).bg === '#fff7ed')
    await page.keyboard.press('Escape')
    check('keyboard: Escape closes the menu and returns focus to the account button', (await page.locator('.account__menu').count()) === 0 && await page.evaluate(() => document.activeElement?.classList.contains('account__trigger') === true))
    await openMenu(page)
    await pickBase(page, 'System')

    // a hostile registry body
    const hostile = await browser.newContext({ viewport: { width: 1280, height: 900 } })
    await hostile.addCookies([await login(server.base)])
    await hostile.route(/evil\.test/, (route) => { outbound.push(route.request().url()); return route.abort() })
    await hostile.route(/\/api\/v1\/plugins$/, async (route) => {
      const res = await route.fetch()
      const body = await res.json() as { plugins: Array<{ id: string; contributes: { themes?: unknown[] } }> }
      for (const p of body.plugins) {
        if (p.id === FIXTURE_A) p.contributes.themes = [...(p.contributes.themes ?? []), { id: 'evil', label: 'Evil', mode: 'dark', tokens: { '--wm-bg': 'url(https://evil.test/x.png)' } }]
        if (p.id === 'wickermoney.theme-fixture-other') p.contributes.themes = [{ id: 'css', label: 'Css', mode: 'dark', tokens: { '--wm-bg': '#000' }, css: 'body{display:none}' }]
      }
      await route.fulfill({ status: 200, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    })
    const hp = await hostile.newPage()
    hp.on('pageerror', (e) => { console.log(`  [hostile page error] ${e.message}`) })
    hp.on('console', (m) => { if (m.type() === 'error') console.log(`  [hostile console] ${m.text()}`) })
    await hp.goto(`${server.base}/`)
    await dismissWizard(hp)
    await hp.waitForSelector(TRIGGER, { timeout: 10_000 }).catch(async () => { console.log(`  [hostile body] ${(await hp.locator('body').innerText()).slice(0, 300)}`) })
    await openMenu(hp)
    const hostileRows = await hp.locator('.account__plugin-theme').count()
    const hs = await snap(hp)
    check('hostile: a registry body whose themes carry url() and an unknown field lists none of those plugins\' themes (the SDK validator refuses the manifest)', hostileRows === 0, hostileRows)
    check('hostile: nothing was applied and nothing reached the attacker\'s host', hs.style === null && outbound.length === 0, { style: hs.style, outbound })
    await hp.close()

    // axe + keyboard on the stored choice done; screenshots of the open menu
    await shot(page, 'desktop-menu')
    await ctx.close()

    // ---------- phone ----------
    const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true })
    await phoneCtx.addCookies([await login(server.base)])
    const phone = await load(phoneCtx, server.base)
    await openMenu(phone, true)
    const geometry = await phone.evaluate(() => {
      const menu = document.querySelector('.account__menu')!.getBoundingClientRect()
      const list = document.querySelector('.account__plugin-list')!
      const heights = [...document.querySelectorAll('.account__plugin-theme')].map((b) => Math.round(b.getBoundingClientRect().height))
      return {
        left: Math.round(menu.left), right: Math.round(menu.right), top: Math.round(menu.top), bottom: Math.round(menu.bottom),
        listOverflowX: list.scrollWidth > list.clientWidth, pageOverflowX: document.documentElement.scrollWidth > innerWidth, heights,
        segment: [...document.querySelectorAll('.account__segment')].map((b) => Math.round(b.getBoundingClientRect().height)),
      }
    })
    check('phone: the account menu with the plugin list is inside the 390 px window, with no sideways scroll',
      geometry.left >= 0 && geometry.right <= 390 && geometry.top >= 0 && !geometry.listOverflowX && !geometry.pageOverflowX, geometry)
    check('phone: every theme button is at least 44 px tall', geometry.heights.length === 5 && geometry.heights.every((h) => h >= 44), geometry.heights)
    await shot(phone, 'phone-menu')
    for (const [name, go, expectContrast] of [
      ['phone, system', async () => { await pickBase(phone, 'System') }, false],
      ['phone, plugin Ember', async () => { await entry(phone, 'Ember', 'Fixture Themes').tap() }, false],
      ['phone, plugin Abyss', async () => { await entry(phone, 'Abyss').tap() }, false],
      ['phone, plugin Ghost', async () => { await entry(phone, 'Ghost').tap() }, true],
    ] as Array<[string, () => Promise<void>, boolean]>) {
      await go(); await phone.waitForTimeout(250)
      const found = await axeFindings(phone)
      if (expectContrast) check(`axe, ${name}: only colour-contrast`, found.length > 0 && found.every((f) => f.startsWith('color-contrast')), found)
      else check(`axe, ${name}: no violations`, found.length === 0, found)
    }
    const afterTap = await snap(phone)
    check('phone: a tap on a theme applies it and the drawer stays open', afterTap.dataTheme === 'light' && (await phone.locator('.account__menu').count()) === 1, afterTap)
    await shot(phone, 'phone-ghost')
    await phoneCtx.close()
  } finally {
    await admin.updateTable('core.users').set({ role: 'member' }).where('email', '=', OWNER_EMAIL).execute().catch(() => undefined)
    await admin.destroy()
    await browser.close()
    await server.close()
  }
  const failed = checks.filter((c) => !c.pass)
  console.log(`\n${checks.length - failed.length} passed, ${failed.length} failed of ${checks.length}`)
  const out = process.env['BROWSER_CHECK_OUT']
  if (out !== undefined) writeFileSync(out, JSON.stringify({ checks }, null, 2))
  process.exit(failed.length === 0 ? 0 : 1)
}

main().catch((err) => { console.error(err); process.exit(1) })
