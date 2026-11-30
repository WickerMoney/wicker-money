import { afterEach, describe, expect, it, vi } from 'vitest'
import themeInitScript from '../../public/theme-init.js?raw'
import {
  PLUGIN_THEME_STORAGE_KEY, pluginThemeKey, readPluginThemeChoice, writePluginThemeChoice,
} from './pluginThemeStorage.js'
import { THEME_STORAGE_KEY } from './themeStorage.js'

afterEach(() => {
  localStorage.clear()
  document.documentElement.removeAttribute('data-theme')
  vi.restoreAllMocks()
})

describe('plugin theme storage', () => {
  it('keeps the plugin choice apart from the light, dark or system choice', () => {
    expect(PLUGIN_THEME_STORAGE_KEY).not.toBe(THEME_STORAGE_KEY)
    localStorage.setItem(THEME_STORAGE_KEY, 'dark')
    writePluginThemeChoice({ mode: 'light', pluginId: 'acme.themes', themeId: 'paper' })
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark')
    expect(localStorage.getItem(PLUGIN_THEME_STORAGE_KEY)).toBe('light|acme.themes|paper')
  })

  it('round-trips a choice and forgets it for null', () => {
    const choice = { mode: 'dark', pluginId: 'acme.my-themes', themeId: 'deep-sea' } as const
    writePluginThemeChoice(choice)
    expect(readPluginThemeChoice()).toEqual(choice)
    expect(pluginThemeKey(choice)).toBe('acme.my-themes/deep-sea')
    writePluginThemeChoice(null)
    expect(readPluginThemeChoice()).toBeNull()
  })

  it.each([
    [''], ['dark'], ['dark|acme.themes'], ['sepia|acme.themes|x'], ['dark|Acme|x'], ['dark|acme.themes|X'],
    ['dark|acme.themes|a|b'], ['dark|acme.themes|a--b'], ['dark|acme.themes|<script>'], ['DARK|acme.themes|x'],
    ['dark|acme.themes|x\n'], ['dark|' + 'a'.repeat(300) + '.b|x'], ['__proto__'],
  ])('ignores a stored value that is not a choice (%j)', (value) => {
    localStorage.setItem(PLUGIN_THEME_STORAGE_KEY, value)
    expect(readPluginThemeChoice()).toBeNull()
  })

  it('survives storage that throws, as private windows do', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked') })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked') })
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => { throw new Error('blocked') })
    expect(readPluginThemeChoice()).toBeNull()
    expect(() => { writePluginThemeChoice({ mode: 'dark', pluginId: 'a.b', themeId: 'c' }) }).not.toThrow()
    expect(() => { writePluginThemeChoice(null) }).not.toThrow()
  })
})

describe('theme-init.js and the plugin choice', () => {
  const run = (): void => { new Function(themeInitScript.replace(/^\/\* global.*$/m, ''))() }

  it('reads the same key as the app', () => {
    expect(themeInitScript).toContain(`'${PLUGIN_THEME_STORAGE_KEY}'`)
  })

  it('applies the mode of a remembered plugin theme, over the base choice, and nothing else', () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'light')
    localStorage.setItem(PLUGIN_THEME_STORAGE_KEY, 'dark|acme.themes|midnight')
    run()
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark')
    expect(document.documentElement.hasAttribute('style')).toBe(false)
  })

  it('falls back to the base choice when the plugin value has no valid mode', () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'light')
    localStorage.setItem(PLUGIN_THEME_STORAGE_KEY, 'sepia|acme.themes|midnight')
    run()
    expect(document.documentElement.getAttribute('data-theme')).toBe('light')
  })

  it('still applies the light or dark base choice alone, and nothing for system', () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'dark')
    run()
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark')
    document.documentElement.removeAttribute('data-theme')
    localStorage.setItem(THEME_STORAGE_KEY, 'system')
    run()
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false)
  })
})
