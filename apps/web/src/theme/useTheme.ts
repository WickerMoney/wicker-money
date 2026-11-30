import { useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { PluginRegistryCtx } from '../plugins/registry/pluginRegistryContext.js'
import { applyPluginTheme, clearPluginTheme } from './applyPluginTheme.js'
import { applyTheme } from './applyTheme.js'
import { collectPluginThemes, type PluginTheme } from './pluginThemes.js'
import {
  pluginThemeKey, readPluginThemeChoice, writePluginThemeChoice, type PluginThemeChoice,
} from './pluginThemeStorage.js'
import type { ThemePreference } from './ThemePreference.js'
import { readThemePreference, writeThemePreference } from './themeStorage.js'

/** What {@link useTheme} returns. */
export interface ThemeState {
  /**
   * The light, dark or system choice. While a plugin theme is in use this is the "previous choice": what the app
   * returns to when the plugin theme goes away.
   */
  readonly preference: ThemePreference
  /** Applies a light, dark or system choice to the document, remembers it, and drops any plugin theme. */
  readonly setPreference: (next: ThemePreference) => void
  /** Themes the enabled plugins offer that this host validated, in registry order. Empty outside a registry. */
  readonly pluginThemes: readonly PluginTheme[]
  /** The plugin theme in use, or `null`. */
  readonly activePluginTheme: PluginTheme | null
  /** Uses a plugin theme (and remembers it) without touching the light, dark or system choice. */
  readonly setPluginTheme: (theme: PluginTheme) => void
}

/**
 * The user's theme choice: light, dark or system, or a theme a plugin contributes.
 *
 * Light, dark and system set `data-theme` (or remove it) as before. A plugin theme sets `data-theme` to its mode, so
 * what it does not set comes from the matching base, and sets only its validated `--wm-` tokens as custom
 * properties on the document root. It never replaces the remembered light, dark or system choice, so removing or
 * disabling the plugin returns the app to exactly that.
 *
 * A remembered plugin choice is dropped once a registry has loaded and no longer offers that theme. A registry that
 * failed to load (its failure entry for `*`) proves nothing, so the choice is kept and only its mode applies until a
 * later load settles it. Outside a registry provider (the sign-in screen, tests) no plugin theme is offered or applied.
 */
export function useTheme(): ThemeState {
  const registry = useContext(PluginRegistryCtx)
  const [preference, setState] = useState<ThemePreference>(readThemePreference)
  const [choice, setChoice] = useState<PluginThemeChoice | null>(readPluginThemeChoice)

  const plugins = registry?.plugins
  const pluginThemes = useMemo(() => collectPluginThemes(plugins ?? []).themes, [plugins])
  const settled = registry !== null && !registry.failures.some((f) => f.pluginId === '*')
  const active = useMemo(
    () => (choice === null ? null : pluginThemes.find((t) => t.key === pluginThemeKey(choice)) ?? null),
    [choice, pluginThemes],
  )

  useEffect(() => {
    if (choice !== null && settled && active === null) {
      writePluginThemeChoice(null)
      setChoice(null)
    }
  }, [choice, settled, active])

  // Applied in an effect so the document matches the state on first render too,
  // covering the case where public/theme-init.js did not run.
  useEffect(() => {
    if (active !== null) {
      applyTheme(active.mode)
      applyPluginTheme(active)
      return clearPluginTheme
    }
    applyTheme(choice !== null ? choice.mode : preference)
    return undefined
  }, [active, choice, preference])

  const setPreference = useCallback((next: ThemePreference) => {
    setState(next)
    writeThemePreference(next)
    setChoice(null)
    writePluginThemeChoice(null)
  }, [])

  const setPluginTheme = useCallback((theme: PluginTheme) => {
    const next: PluginThemeChoice = { mode: theme.mode, pluginId: theme.pluginId, themeId: theme.id }
    setChoice(next)
    writePluginThemeChoice(next)
  }, [])

  return { preference, setPreference, pluginThemes, activePluginTheme: active, setPluginTheme }
}
