/**
 * Where the choice of a plugin theme is remembered, apart from `THEME_STORAGE_KEY` (`wickermoney.theme`).
 *
 * Value: `<mode>|<plugin id>|<theme id>`, for example `dark|acme.themes|midnight`. The mode rides along so
 * `public/theme-init.js` can set `data-theme` before first paint without knowing any plugin (a test checks that the
 * key and the shape match). Nothing else is stored: the tokens are read from the plugin's manifest each load and
 * validated again, so a stale or edited value can never apply a colour.
 *
 * The light, dark or system choice stays in `THEME_STORAGE_KEY` (`wickermoney.theme`) while a plugin theme is in use: that is the
 * "previous choice" the app returns to when the plugin theme is dropped, because the person chose another
 * theme, or the plugin was disabled or removed, or no longer offers it.
 */
export const PLUGIN_THEME_STORAGE_KEY = 'wickermoney.theme.plugin'

/** A remembered plugin theme choice. */
export interface PluginThemeChoice {
  readonly mode: 'light' | 'dark'
  readonly pluginId: string
  readonly themeId: string
}

const SHAPE = /^(light|dark)\|([a-z0-9]+(?:\.[a-z0-9-]+)+)\|([a-z0-9]+(?:-[a-z0-9]+)*)$/

/** The key a theme goes by: `<plugin id>/<theme id>`. */
export const pluginThemeKey = (choice: Pick<PluginThemeChoice, 'pluginId' | 'themeId'>): string => `${choice.pluginId}/${choice.themeId}`

/**
 * Reads the remembered plugin theme choice.
 *
 * @returns The choice, or `null` when nothing valid is stored or storage is unavailable.
 */
export function readPluginThemeChoice(): PluginThemeChoice | null {
  try {
    const saved = window.localStorage.getItem(PLUGIN_THEME_STORAGE_KEY)
    const m = saved === null || saved.length > 200 ? null : SHAPE.exec(saved)
    return m === null ? null : { mode: m[1] as 'light' | 'dark', pluginId: m[2] as string, themeId: m[3] as string }
  } catch {
    return null
  }
}

/** Remembers a plugin theme choice, or forgets it for `null`. Failure is ignored, as for the base choice. */
export function writePluginThemeChoice(choice: PluginThemeChoice | null): void {
  try {
    if (choice === null) window.localStorage.removeItem(PLUGIN_THEME_STORAGE_KEY)
    else window.localStorage.setItem(PLUGIN_THEME_STORAGE_KEY, `${choice.mode}|${choice.pluginId}|${choice.themeId}`)
  } catch {
    // Storage unavailable; the choice applies for this visit only.
  }
}
