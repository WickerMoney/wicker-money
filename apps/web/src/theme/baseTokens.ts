/**
 * The host's own colour tokens in its light and dark base, as `packages/ui-kit/src/tokens.css` defines them.
 *
 * A plugin theme lays its tokens over one of these, so the colours a theme does not set (and the ones it points at
 * with `var()`) come from here. The contrast rule needs the numbers; the page itself reads the stylesheet. A test
 * parses `tokens.css` and fails if the two drift apart.
 */
export type ColorTokenValues = Readonly<Record<string, string>>

/** Light base: the bare `:root` block of `tokens.css`. */
export const LIGHT_BASE: ColorTokenValues = {
  '--wm-bg': '#f7f8fa',
  '--wm-surface': '#ffffff',
  '--wm-surface-alt': '#f1f3f6',
  '--wm-border': '#dfe3e9',
  '--wm-text': '#16191d',
  '--wm-text-muted': '#5b6472',
  '--wm-accent': '#2e500d',
  '--wm-accent-text': '#ffffff',
  '--wm-positive': '#0a7660',
  '--wm-negative': '#c0392b',
  '--wm-warning': '#8a5a0a',
  '--wm-chart-1': '#40731a',
  '--wm-chart-2': '#d49824',
  '--wm-chart-3': '#8166c3',
  '--wm-chart-4': '#d97c50',
  '--wm-chart-5': '#2971c6',
  '--wm-chart-6': '#98397e',
  '--wm-chart-other': '#bcbab6',
  '--wm-chart-grid': '#e3e6ea',
}

/** Dark base: the `:root[data-theme="dark"]` block of `tokens.css`. */
export const DARK_BASE: ColorTokenValues = {
  '--wm-bg': '#0f1216',
  '--wm-surface': '#171b21',
  '--wm-surface-alt': '#1e232b',
  '--wm-border': '#2b323c',
  '--wm-text': '#e8eaed',
  '--wm-text-muted': '#9aa4b2',
  '--wm-accent': '#a9d173',
  '--wm-accent-text': '#0c301c',
  '--wm-positive': '#29a987',
  '--wm-negative': '#e5736a',
  '--wm-warning': '#e0a84a',
  '--wm-chart-1': '#43761e',
  '--wm-chart-2': '#bf881e',
  '--wm-chart-3': '#927ad2',
  '--wm-chart-4': '#d4774c',
  '--wm-chart-5': '#4081d2',
  '--wm-chart-6': '#b54d98',
  '--wm-chart-other': '#4e4d49',
  '--wm-chart-grid': '#2b323c',
}

/** The base a theme of the given mode is laid over. */
export const baseFor = (mode: 'light' | 'dark'): ColorTokenValues => (mode === 'dark' ? DARK_BASE : LIGHT_BASE)
