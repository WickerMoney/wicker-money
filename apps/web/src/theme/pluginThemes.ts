import { parseManifest, type PluginManifest } from '@wickermoney/plugin-sdk'
import { cleanPluginText } from '../plugins/isolated/pluginNotify.js'
import { checkContrast, hasVarLoop, type ContrastReport } from './themeContrast.js'

/** Most themes the switcher lists in all; the rest are left out (plugins earlier in the registry win). */
export const MAX_PLUGIN_THEMES_LISTED = 24
/** Most themes taken from one plugin (the SDK validator refuses a manifest with more). */
export const MAX_THEMES_FROM_ONE_PLUGIN = 8
/** Longest plugin name shown beside a theme, in characters. */
export const MAX_PLUGIN_NAME_SHOWN = 40

/** A theme a plugin contributes, validated by this host and ready to apply. Only {@link collectPluginThemes} makes one. */
export interface PluginTheme {
  /** `<plugin id>/<theme id>`: unique in the app, the identity a stored choice refers to. */
  readonly key: string
  readonly pluginId: string
  /** The plugin's manifest name, cleaned for one line and cut to {@link MAX_PLUGIN_NAME_SHOWN} characters. */
  readonly pluginName: string
  /** The theme's id inside its plugin. */
  readonly id: string
  /** The theme's label as the SDK validator accepted it (one line, at most 60 characters). */
  readonly label: string
  readonly mode: 'light' | 'dark'
  /** Token name to value: only what the SDK validator accepted. */
  readonly tokens: Readonly<Record<string, string>>
  /** Whether the theme meets the contrast rule in `themeContrast.ts`. */
  readonly contrast: ContrastReport
}

/** Why one theme was left out. Never shown to people; it is for tests and the console of a developer. */
export interface RejectedTheme {
  readonly pluginId: string
  readonly themeId: string
  readonly reason: string
}

/** What {@link collectPluginThemes} found. */
export interface CollectedThemes {
  readonly themes: readonly PluginTheme[]
  readonly rejected: readonly RejectedTheme[]
}

const shownName = (name: string): string => {
  const clean = cleanPluginText(name)
  const cut = clean.length > MAX_PLUGIN_NAME_SHOWN ? `${[...clean].slice(0, MAX_PLUGIN_NAME_SHOWN - 1).join('')}…` : clean
  return cut === '' ? 'Unnamed plugin' : cut
}

const idOf = (value: unknown): string => (typeof value === 'string' ? value.slice(0, 80) : '?')

/**
 * Reads the themes of the loaded plugins and keeps the ones this host will offer.
 *
 * The registry's manifests were validated when they were loaded, and the API checked them before that. This does not
 * rely on either: every theme is run through the SDK's own validator (`parseManifest`) again, alone, inside a minimal
 * manifest built from the plugin's `id`, `name`, `version`, `sdkVersion` and `remoteEntry`. What the validator returns
 * is what is kept, so a field it drops (a `__proto__` token) is gone and an unknown one is a refusal. One bad theme
 * costs that theme only.
 *
 * Further refusals the validator does not make: a theme id used twice in one plugin (the first wins), a `var()` chain
 * that loops or is longer than the host will follow, a plugin id used twice (the first plugin wins), more than
 * {@link MAX_THEMES_FROM_ONE_PLUGIN} themes from one plugin, and more than {@link MAX_PLUGIN_THEMES_LISTED} in all.
 *
 * A theme that fails the contrast rule is kept and carries its report; the switcher says so.
 *
 * @param plugins - Manifests of the enabled plugins. Treated as untrusted: they may be anything.
 */
export function collectPluginThemes(plugins: readonly unknown[]): CollectedThemes {
  const themes: PluginTheme[] = []
  const rejected: RejectedTheme[] = []
  const seenPlugins = new Set<string>()
  for (const plugin of plugins) {
    if (typeof plugin !== 'object' || plugin === null) continue
    const manifest = plugin as Partial<PluginManifest>
    const pluginId = idOf(manifest.id)
    const list = manifest.contributes?.themes
    if (list !== undefined && !Array.isArray(list)) {
      rejected.push({ pluginId, themeId: '*', reason: 'themes is not a list' })
      continue
    }
    if (list === undefined || list.length === 0) continue
    if (seenPlugins.has(pluginId)) {
      rejected.push({ pluginId, themeId: '*', reason: 'plugin id used twice' })
      continue
    }
    seenPlugins.add(pluginId)
    const seenThemes = new Set<string>()
    list.forEach((raw: unknown, index: number) => {
      const themeId = idOf(typeof raw === 'object' && raw !== null ? (raw as { id?: unknown }).id : undefined)
      const reject = (reason: string): void => { rejected.push({ pluginId, themeId, reason }) }
      if (index >= MAX_THEMES_FROM_ONE_PLUGIN) return reject('more than 8 themes from one plugin')
      if (themes.length >= MAX_PLUGIN_THEMES_LISTED) return reject('more than 24 themes listed')
      const { manifest: checked, error } = parseManifest({
        id: manifest.id, name: manifest.name, version: manifest.version, sdkVersion: manifest.sdkVersion,
        remoteEntry: manifest.remoteEntry, contributes: { themes: [raw] },
      })
      const theme = checked?.contributes.themes?.[0]
      if (checked === undefined || theme === undefined) return reject(error ?? 'invalid theme')
      if (seenThemes.has(theme.id)) return reject('theme id used twice in one plugin')
      if (hasVarLoop(theme.tokens, theme.mode)) return reject('var() loop or chain too long')
      seenThemes.add(theme.id)
      themes.push(Object.freeze({
        key: `${checked.id}/${theme.id}`,
        pluginId: checked.id,
        pluginName: shownName(checked.name),
        id: theme.id,
        label: theme.label,
        mode: theme.mode,
        tokens: Object.freeze({ ...theme.tokens }),
        contrast: checkContrast(theme.tokens, theme.mode),
      }))
    })
  }
  return { themes, rejected }
}
