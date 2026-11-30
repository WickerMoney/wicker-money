import type { PluginTheme } from './pluginThemes.js'

/** Custom properties this module has set on an element, so it removes only its own and never another feature's. */
const applied = new WeakMap<HTMLElement, Set<string>>()

const TOKEN_NAME = /^--wm-[a-z0-9-]{1,30}$/
// A last guard behind the SDK validator: colours and lengths use only these characters. No `url(`, quote, `;`, brace,
// backslash, `!` or `@` can pass, whatever reached here.
const SAFE_VALUE = /^[#a-z0-9.,%()/\s+-]{1,64}$/i
const FORBIDDEN = /url|image|expression|calc|attr|env|\\|\/\*/i

/**
 * Takes a plugin theme off the element: removes the properties it set, and only those.
 *
 * @param root - The element the theme was applied to; the document root by default.
 */
export function clearPluginTheme(root: HTMLElement = document.documentElement): void {
  const names = applied.get(root)
  if (names === undefined) return
  for (const name of names) root.style.removeProperty(name)
  applied.delete(root)
  if (root.getAttribute('style') === '') root.removeAttribute('style')
}

/**
 * Applies a plugin theme: sets each of its tokens as a custom property on the element, through the CSS object model
 * (`style.setProperty`) and nothing else. No stylesheet is added, no `style` text or attribute is written, and a
 * value is never put in markup, so nothing in a theme is parsed as CSS beyond one custom property value.
 *
 * Whatever an earlier theme set is removed first. A name or value that does not look like a design token is skipped.
 * `data-theme` (the light or dark base) is the caller's to set.
 *
 * @param theme - A theme from `collectPluginThemes`.
 * @param root - The element to set properties on; the document root by default.
 * @returns The names that were set.
 */
export function applyPluginTheme(theme: PluginTheme, root: HTMLElement = document.documentElement): readonly string[] {
  clearPluginTheme(root)
  const set = new Set<string>()
  for (const [name, value] of Object.entries(theme.tokens)) {
    if (!TOKEN_NAME.test(name) || !SAFE_VALUE.test(value) || FORBIDDEN.test(value)) continue
    root.style.setProperty(name, value)
    set.add(name)
  }
  applied.set(root, set)
  return [...set]
}
