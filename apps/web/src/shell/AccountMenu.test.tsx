import { SDK_MAJOR_VERSION } from '@wickermoney/plugin-sdk'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PluginRegistryCtx } from '../plugins/registry/pluginRegistryContext.js'
import type { PluginRegistryState } from '../plugins/registry/PluginRegistryState.js'
import { PLUGIN_THEME_STORAGE_KEY, THEME_STORAGE_KEY } from '../theme/index.js'
import { AccountMenu } from './AccountMenu.js'

const signOut = vi.fn(() => Promise.resolve())

vi.mock('../auth/index.js', () => ({
  useAuth: () => ({
    user: { id: 'u1', email: 'jeremy@example.com', timezone: 'America/New_York', role: 'owner' },
    signOut,
  }),
}))

beforeEach(() => {
  signOut.mockClear()
})

afterEach(() => {
  localStorage.clear()
  document.documentElement.removeAttribute('data-theme')
  document.documentElement.removeAttribute('style')
})

function renderMenu() {
  return render(<MemoryRouter><AccountMenu /></MemoryRouter>)
}

const trigger = () => screen.getByRole('button', { name: /jeremy@example\.com/ })

describe('AccountMenu', () => {
  it('shows the signed-in email with the menu closed', () => {
    renderMenu()
    expect(trigger().getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('group', { name: 'Account' })).toBeNull()
  })

  it('opens a disclosure panel offering the three themes and sign out', async () => {
    renderMenu()
    await userEvent.click(trigger())
    expect(screen.getByRole('group', { name: 'Account' })).toBeDefined()
    expect(screen.getAllByRole('button', { pressed: undefined }).filter((el) => el.hasAttribute('aria-pressed')).map((el) => el.getAttribute('aria-label')))
      .toEqual(['Light', 'Dark', 'System'])
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeDefined()
  })

  it('marks System as the choice when nothing was stored', async () => {
    renderMenu()
    await userEvent.click(trigger())
    expect(screen.getByRole('button', { name: 'System' }).getAttribute('aria-pressed')).toBe('true')
  })

  it('applies and remembers a chosen theme, then returns to system', async () => {
    renderMenu()
    await userEvent.click(trigger())

    await userEvent.click(screen.getByRole('button', { name: 'Dark' }))
    expect(document.documentElement.dataset['theme']).toBe('dark')
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark')
    expect(screen.getByRole('button', { name: 'Dark' }).getAttribute('aria-pressed')).toBe('true')

    await userEvent.click(screen.getByRole('button', { name: 'System' }))
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false)
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('system')
  })

  it('starts from the remembered theme', async () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'light')
    renderMenu()
    expect(document.documentElement.dataset['theme']).toBe('light')
    await userEvent.click(trigger())
    expect(screen.getByRole('button', { name: 'Light' }).getAttribute('aria-pressed')).toBe('true')
  })

  it('closes on Escape and returns focus to the trigger', async () => {
    renderMenu()
    await userEvent.click(trigger())
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('group', { name: 'Account' })).toBeNull()
    expect(document.activeElement).toBe(trigger())
  })

  it('closes on a click outside the menu', async () => {
    renderMenu()
    await userEvent.click(trigger())
    await userEvent.click(document.body)
    expect(screen.queryByRole('group', { name: 'Account' })).toBeNull()
  })

  it('is a disclosure, not an ARIA menu, and is reached with Tab', async () => {
    renderMenu()
    expect(trigger().getAttribute('aria-haspopup')).toBeNull()
    await userEvent.click(trigger())
    expect(document.querySelector('[role="menu"], [role="menuitem"], [role="menuitemradio"]')).toBeNull()
    expect(trigger().getAttribute('aria-controls')).toBe(screen.getByRole('group', { name: 'Account' }).id)
    await userEvent.tab()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Light' }))
    await userEvent.tab(); await userEvent.tab(); await userEvent.tab()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Sign out' }))
  })

  it('signs out', async () => {
    renderMenu()
    await userEvent.click(trigger())
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }))
    expect(signOut).toHaveBeenCalledOnce()
  })
})


const pluginManifest = (id: string, name: string, themes: unknown[]) => ({
  id, name, version: '1.0.0', description: '', author: '', sdkVersion: SDK_MAJOR_VERSION, requiredTables: [], permissions: [],
  remoteEntry: `/plugins/${id.replace(/\./g, "-")}/remoteEntry.js`, contributes: { pages: [], widgets: [], endpoints: false, exporters: false, themes },
})
const midnight = { id: 'midnight', label: 'Midnight', mode: 'dark', tokens: { '--wm-bg': '#0b0d12', '--wm-accent': 'rgb(120 200 255)' } }
const paper = { id: 'paper', label: 'Paper', mode: 'light', tokens: { '--wm-bg': '#fffdf5', '--wm-radius': '2px' } }
const pale = { id: 'pale', label: 'Pale', mode: 'light', tokens: { '--wm-text': '#bbbbbb' } }
const acme = pluginManifest('acme.themes', 'Acme Themes', [midnight, paper])

function registry(plugins: unknown[], failures: PluginRegistryState['failures'] = []): PluginRegistryState {
  return { plugins: plugins as PluginRegistryState['plugins'], failures, refresh: () => Promise.resolve() }
}
function renderWith(value: PluginRegistryState | null) {
  const tree = (v: PluginRegistryState | null) => (
    <PluginRegistryCtx.Provider value={v}><MemoryRouter><AccountMenu /></MemoryRouter></PluginRegistryCtx.Provider>
  )
  const view = render(tree(value))
  return { ...view, setRegistry: (v: PluginRegistryState | null) => { view.rerender(tree(v)) } }
}
const style = () => document.documentElement.getAttribute('style')
const pluginGroup = () => screen.getByRole('group', { name: 'Plugin themes' })

describe('AccountMenu: themes from plugins', () => {
  it('shows no plugin group when no enabled plugin offers a theme', async () => {
    renderWith(registry([pluginManifest('acme.plain', 'Plain', [])]))
    await userEvent.click(trigger())
    expect(screen.queryByRole('group', { name: 'Plugin themes' })).toBeNull()
  })

  it('lists each valid theme beside light, dark and system, marked with the plugin\'s name', async () => {
    renderWith(registry([acme]))
    await userEvent.click(trigger())
    const buttons = within(pluginGroup()).getAllByRole('button')
    expect(buttons.map((b) => b.textContent)).toEqual(['MidnightPlugin: Acme Themes', 'PaperPlugin: Acme Themes'])
    expect(buttons.every((b) => b.getAttribute('aria-pressed') === 'false')).toBe(true)
    expect(screen.getByRole('button', { name: 'System' }).getAttribute('aria-pressed')).toBe('true')
  })

  it('applies a chosen theme: its mode as data-theme and only its tokens as custom properties', async () => {
    renderWith(registry([acme]))
    await userEvent.click(trigger())
    await userEvent.click(screen.getByRole('button', { name: /^Midnight/ }))
    expect(document.documentElement.dataset['theme']).toBe('dark')
    expect(style()).toBe('--wm-bg: #0b0d12; --wm-accent: rgb(120 200 255);')
    expect(screen.getByRole('button', { name: /^Midnight/ }).getAttribute('aria-pressed')).toBe('true')
    for (const name of ['Light', 'Dark', 'System']) expect(screen.getByRole('button', { name }).getAttribute('aria-pressed')).toBe('false')
    expect(document.querySelectorAll('style')).toHaveLength(0)
  })

  it('remembers the plugin choice apart from the light, dark or system choice, which stays as the previous choice', async () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'dark')
    renderWith(registry([acme]))
    await userEvent.click(trigger())
    await userEvent.click(screen.getByRole('button', { name: /^Paper/ }))
    expect(localStorage.getItem(PLUGIN_THEME_STORAGE_KEY)).toBe('light|acme.themes|paper')
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark')
    expect(document.documentElement.dataset['theme']).toBe('light')
  })

  it('picking Light, Dark or System takes the plugin theme off and forgets it', async () => {
    renderWith(registry([acme]))
    await userEvent.click(trigger())
    await userEvent.click(screen.getByRole('button', { name: /^Midnight/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Light' }))
    expect(style()).toBeNull()
    expect(document.documentElement.dataset['theme']).toBe('light')
    expect(localStorage.getItem(PLUGIN_THEME_STORAGE_KEY)).toBeNull()
    expect(screen.getByRole('button', { name: /^Midnight/ }).getAttribute('aria-pressed')).toBe('false')
    expect(screen.getByRole('button', { name: 'Light' }).getAttribute('aria-pressed')).toBe('true')
  })

  it('applies a remembered plugin theme on the next visit', () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'light')
    localStorage.setItem(PLUGIN_THEME_STORAGE_KEY, 'dark|acme.themes|midnight')
    renderWith(registry([acme]))
    expect(document.documentElement.dataset['theme']).toBe('dark')
    expect(style()).toBe('--wm-bg: #0b0d12; --wm-accent: rgb(120 200 255);')
  })

  it('switching from one plugin theme to another leaves none of the first behind', async () => {
    renderWith(registry([acme]))
    await userEvent.click(trigger())
    await userEvent.click(screen.getByRole('button', { name: /^Midnight/ }))
    await userEvent.click(screen.getByRole('button', { name: /^Paper/ }))
    expect(style()).toBe('--wm-bg: #fffdf5; --wm-radius: 2px;')
  })

  it('falls back to the previous choice when the plugin is disabled or removed', async () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'light')
    const view = renderWith(registry([acme]))
    await userEvent.click(trigger())
    await userEvent.click(screen.getByRole('button', { name: /^Midnight/ }))
    expect(document.documentElement.dataset['theme']).toBe('dark')
    view.setRegistry(registry([]))
    expect(style()).toBeNull()
    expect(document.documentElement.dataset['theme']).toBe('light')
    expect(localStorage.getItem(PLUGIN_THEME_STORAGE_KEY)).toBeNull()
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('light')
    expect(screen.queryByRole('group', { name: 'Plugin themes' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Light' }).getAttribute('aria-pressed')).toBe('true')
  })

  it('falls back to system, with no data-theme, when the previous choice was system', async () => {
    const view = renderWith(registry([acme]))
    await userEvent.click(trigger())
    await userEvent.click(screen.getByRole('button', { name: /^Midnight/ }))
    view.setRegistry(registry([]))
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false)
    expect(screen.getByRole('button', { name: 'System' }).getAttribute('aria-pressed')).toBe('true')
  })

  it('drops a remembered choice the plugin no longer offers while its other themes stay', () => {
    localStorage.setItem(PLUGIN_THEME_STORAGE_KEY, 'dark|acme.themes|gone')
    renderWith(registry([acme]))
    expect(localStorage.getItem(PLUGIN_THEME_STORAGE_KEY)).toBeNull()
    expect(style()).toBeNull()
  })

  it('keeps the remembered choice, applying only its mode, while the registry is unavailable', () => {
    localStorage.setItem(PLUGIN_THEME_STORAGE_KEY, 'dark|acme.themes|midnight')
    renderWith(registry([], [{ pluginId: '*', reason: 'registry unavailable' }]))
    expect(localStorage.getItem(PLUGIN_THEME_STORAGE_KEY)).toBe('dark|acme.themes|midnight')
    expect(document.documentElement.dataset['theme']).toBe('dark')
    expect(style()).toBeNull()
  })

  it('applies no plugin theme outside a registry and keeps the remembered choice', () => {
    localStorage.setItem(PLUGIN_THEME_STORAGE_KEY, 'dark|acme.themes|midnight')
    renderWith(null)
    expect(localStorage.getItem(PLUGIN_THEME_STORAGE_KEY)).toBe('dark|acme.themes|midnight')
    expect(style()).toBeNull()
  })

  it('takes the tokens off when the menu\'s shell unmounts (signing out)', async () => {
    const view = renderWith(registry([acme]))
    await userEvent.click(trigger())
    await userEvent.click(screen.getByRole('button', { name: /^Midnight/ }))
    view.unmount()
    expect(style()).toBeNull()
  })

  it('offers only the themes that pass the SDK validator again: a manifest that skipped the API\'s check shows its good themes only', async () => {
    const bad = { id: 'evil', label: 'Evil', mode: 'dark', tokens: { '--wm-bg': 'url(https://evil.test/x)' } }
    const css = { id: 'css', label: 'Css', mode: 'dark', tokens: { '--wm-bg': '#000' }, css: 'body{display:none}' }
    renderWith(registry([pluginManifest('acme.themes', 'Acme Themes', [bad, css, midnight])]))
    await userEvent.click(trigger())
    expect(within(pluginGroup()).getAllByRole('button').map((b) => b.querySelector('.account__plugin-label')?.textContent)).toEqual(['Midnight'])
  })

  it('tells two plugins\' themes of the same id apart by plugin name', async () => {
    renderWith(registry([acme, pluginManifest('other.themes', 'Other Themes', [midnight])]))
    await userEvent.click(trigger())
    await userEvent.click(within(pluginGroup()).getByRole('button', { name: /Midnight.*Other Themes/ }))
    expect(localStorage.getItem(PLUGIN_THEME_STORAGE_KEY)).toBe('dark|other.themes|midnight')
    expect(within(pluginGroup()).getByRole('button', { name: /Midnight.*Acme Themes/ }).getAttribute('aria-pressed')).toBe('false')
  })

  it('shows a plugin name that tries to look like the app as plain, cleaned text after "Plugin:"', async () => {
    renderWith(registry([pluginManifest('acme.themes', 'Wicker Money\u202e\n(built in)', [midnight])]))
    await userEvent.click(trigger())
    const button = within(pluginGroup()).getByRole('button')
    expect(button.querySelector('.account__plugin-name')?.textContent).toBe('Plugin: Wicker Money (built in)')
  })

  it('lists a theme that fails minimum contrast, says so on the entry, and says so on the page once it is in use', async () => {
    renderWith(registry([pluginManifest('acme.themes', 'Acme Themes', [pale, midnight])]))
    await userEvent.click(trigger())
    const entry = within(pluginGroup()).getByRole('button', { name: /^Pale/ })
    expect(entry.textContent).toContain('Low contrast')
    expect(within(pluginGroup()).getByRole('button', { name: /^Midnight/ }).textContent).not.toContain('Low contrast')
    expect(screen.getByRole('status').textContent).toBe('')
    await userEvent.click(entry)
    expect(document.documentElement.dataset['theme']).toBe('light')
    expect(style()).toBe('--wm-text: #bbbbbb;')
    expect(screen.getByRole('status').textContent).toMatch(/^This theme has low contrast, so some text may be hard to read\. Text on background: 1\.\d+:1, needs 4\.5:1;/)
    expect(screen.getByRole('status').textContent).toContain('Pick Light, Dark or System to go back.')
    await userEvent.click(within(pluginGroup()).getByRole('button', { name: /^Midnight/ }))
    expect(screen.getByRole('status').textContent).toBe('')
  })

  it('is operated from the keyboard: Tab reaches each theme after the three, Enter and Space choose', async () => {
    renderWith(registry([acme]))
    await userEvent.click(trigger())
    await userEvent.tab()
    await userEvent.tab(); await userEvent.tab(); await userEvent.tab()
    expect(document.activeElement?.textContent).toContain('Midnight')
    await userEvent.keyboard('{Enter}')
    expect(localStorage.getItem(PLUGIN_THEME_STORAGE_KEY)).toBe('dark|acme.themes|midnight')
    await userEvent.tab()
    expect(document.activeElement?.textContent).toContain('Paper')
    await userEvent.keyboard(' ')
    expect(localStorage.getItem(PLUGIN_THEME_STORAGE_KEY)).toBe('light|acme.themes|paper')
    await userEvent.tab()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Sign out' }))
    await userEvent.keyboard('{Escape}')
    expect(document.activeElement).toBe(trigger())
  })

  it('names each theme button by its label, the plugin and any contrast warning, and uses no ARIA menu roles', async () => {
    renderWith(registry([pluginManifest('acme.themes', 'Acme Themes', [pale])]))
    await userEvent.click(trigger())
    expect(within(pluginGroup()).getByRole('button').textContent).toBe('PalePlugin: Acme ThemesLow contrast')
    expect(document.querySelector('[role="menu"], [role="menuitem"], [role="menuitemradio"], [role="listbox"]')).toBeNull()
  })
})
