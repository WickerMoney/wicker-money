import { baseFor } from './baseTokens.js'

/**
 * @module
 * The contrast rule for a plugin theme (WCAG 2.x relative luminance).
 *
 * A theme is offered even when it fails; the switcher says so. The rule is deliberately small and the same for every
 * theme, so "fails" always means the same thing:
 *
 *  - Text pairs need 4.5:1: `--wm-text` and `--wm-text-muted` on each of `--wm-bg`, `--wm-surface` and
 *    `--wm-surface-alt`; `--wm-accent-text` on `--wm-accent` (button labels); `--wm-positive`, `--wm-negative` and
 *    `--wm-warning` on `--wm-surface` (the app prints amounts and notices in them).
 *  - Non-text pairs need 3:1: `--wm-accent` against `--wm-bg` and `--wm-surface` (focus rings, selected icons, bars).
 *
 * How values resolve: a token the theme does not set comes from the host's own light or dark base (by the theme's
 * `mode`); `var(--wm-x)` follows the theme's value for `--wm-x`, or the base's. A translucent colour is laid over the
 * opaque colour behind it: `--wm-bg` over the base page background, the surfaces and the accent over that resolved
 * background, text and status colours over the surface they are checked on, `--wm-accent-text` over the accent. Chart
 * colours, borders and the length tokens are not checked.
 */

/** One pair that falls short. */
export interface ContrastFailure {
  /** The pair in words, e.g. "Text on background". */
  readonly pair: string
  /** The measured ratio, rounded down to two decimals; `null` when a colour could not be read. */
  readonly ratio: number | null
  /** The ratio the pair needed. */
  readonly needed: number
}

/** The result of checking a theme. */
export interface ContrastReport {
  readonly ok: boolean
  readonly failures: readonly ContrastFailure[]
}

/** Longest `var()` chain followed before a value counts as a loop. */
export const MAX_VAR_DEPTH = 8

interface Rgba { readonly r: number; readonly g: number; readonly b: number; readonly a: number }

const VAR = /^var\((--wm-[a-z0-9-]{1,30})\)$/

const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n))

/** Reads one number with an optional `%` or `deg`. */
function num(token: string): { value: number; percent: boolean } | null {
  const m = /^([+-]?(?:\d+\.?\d*|\.\d+))(%|deg)?$/i.exec(token)
  if (m === null) return null
  return { value: Number(m[1]), percent: m[2] === '%' }
}

function hsl(h: number, s: number, l: number): [number, number, number] {
  const hue = ((h % 360) + 360) % 360
  const sat = clamp(s, 0, 100) / 100
  const light = clamp(l, 0, 100) / 100
  const k = (n: number): number => (n + hue / 30) % 12
  const a = sat * Math.min(light, 1 - light)
  const f = (n: number): number => light - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))
  return [f(0) * 255, f(8) * 255, f(4) * 255]
}

/**
 * Reads a colour in the syntax the SDK validator accepts: `#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`, and `rgb()`,
 * `rgba()`, `hsl()`, `hsla()` with commas, spaces or a slash.
 *
 * @returns The colour, or `null` when it is not one of those.
 */
export function parseColor(value: string): Rgba | null {
  const text = value.trim()
  if (text.startsWith('#')) {
    const hex = text.slice(1)
    if (!/^(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(hex)) return null
    const full = hex.length <= 4 ? [...hex].map((c) => c + c).join('') : hex
    const byte = (i: number): number => parseInt(full.slice(i * 2, i * 2 + 2), 16)
    return { r: byte(0), g: byte(1), b: byte(2), a: full.length === 8 ? byte(3) / 255 : 1 }
  }
  const fn = /^(rgba?|hsla?)\(\s*([^()]*?)\s*\)$/i.exec(text)
  if (fn === null) return null
  const parts = (fn[2] as string).split(/\s*[,/]\s*|\s+/).filter((p) => p !== '')
  if (parts.length !== 3 && parts.length !== 4) return null
  const nums = parts.map(num)
  if (nums.some((n) => n === null)) return null
  const [p1, p2, p3, p4] = nums as Array<{ value: number; percent: boolean }>
  const alpha = p4 === undefined ? 1 : clamp(p4.percent ? p4.value / 100 : p4.value, 0, 1)
  if ((fn[1] as string).toLowerCase().startsWith('rgb')) {
    const ch = (n: { value: number; percent: boolean }): number => clamp(n.percent ? n.value * 2.55 : n.value, 0, 255)
    return { r: ch(p1!), g: ch(p2!), b: ch(p3!), a: alpha }
  }
  const [r, g, b] = hsl(p1!.value, p2!.value, p3!.value)
  return { r, g, b, a: alpha }
}

/** Lays `top` over the opaque `under`. */
const over = (top: Rgba, under: Rgba): Rgba => ({
  r: top.r * top.a + under.r * (1 - top.a),
  g: top.g * top.a + under.g * (1 - top.a),
  b: top.b * top.a + under.b * (1 - top.a),
  a: 1,
})

const channel = (c: number): number => {
  const s = clamp(c, 0, 255) / 255
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
}
const luminance = (c: Rgba): number => 0.2126 * channel(c.r) + 0.7152 * channel(c.g) + 0.0722 * channel(c.b)

/** The WCAG contrast ratio of two opaque colours. */
export function contrastRatio(a: Rgba, b: Rgba): number {
  const la = luminance(a)
  const lb = luminance(b)
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
}

/**
 * Follows `var()` references to a literal value.
 *
 * @param name - The token to resolve.
 * @param tokens - The theme's own tokens.
 * @param base - The host base the theme is laid over.
 * @returns The literal value, or `null` for a loop, a chain longer than {@link MAX_VAR_DEPTH}, or a token nobody sets.
 */
export function resolveToken(
  name: string, tokens: Readonly<Record<string, string>>, base: Readonly<Record<string, string>>,
): string | null {
  const seen = new Set<string>()
  let current = name
  for (let hops = 0; hops <= MAX_VAR_DEPTH; hops++) {
    if (seen.has(current)) return null
    seen.add(current)
    const value = Object.hasOwn(tokens, current) ? tokens[current] : Object.hasOwn(base, current) ? base[current] : undefined
    if (value === undefined) return null
    const ref = VAR.exec(value)
    if (ref === null) return value
    current = ref[1] as string
  }
  return null
}

/**
 * Whether any token of the theme leads to a loop or a chain too long to resolve. Such a theme would leave the
 * properties it names with no value, so the host does not register it.
 */
export function hasVarLoop(tokens: Readonly<Record<string, string>>, mode: 'light' | 'dark'): boolean {
  const base = baseFor(mode)
  return Object.keys(tokens).some((name) => {
    if (!VAR.test(tokens[name] as string)) return false
    return resolveToken(name, tokens, base) === null
  })
}

const TEXT_PAIRS: ReadonlyArray<readonly [string, string, string, string]> = [
  ['Text on background', '--wm-text', '--wm-bg', 'bg'],
  ['Text on surface', '--wm-text', '--wm-surface', 'surface'],
  ['Text on raised surface', '--wm-text', '--wm-surface-alt', 'surface-alt'],
  ['Muted text on background', '--wm-text-muted', '--wm-bg', 'bg'],
  ['Muted text on surface', '--wm-text-muted', '--wm-surface', 'surface'],
  ['Muted text on raised surface', '--wm-text-muted', '--wm-surface-alt', 'surface-alt'],
  ['Button text on accent', '--wm-accent-text', '--wm-accent', 'accent'],
  ['Positive amounts on surface', '--wm-positive', '--wm-surface', 'surface'],
  ['Negative amounts on surface', '--wm-negative', '--wm-surface', 'surface'],
  ['Warnings on surface', '--wm-warning', '--wm-surface', 'surface'],
]
const NON_TEXT_PAIRS: ReadonlyArray<readonly [string, string, string]> = [
  ['Accent on background', '--wm-accent', '--wm-bg'],
  ['Accent on surface', '--wm-accent', '--wm-surface'],
]

/**
 * Checks a theme against the rule in this module's description.
 *
 * @param tokens - The theme's validated tokens.
 * @param mode - The theme's mode, which picks the base the unset tokens come from.
 */
export function checkContrast(tokens: Readonly<Record<string, string>>, mode: 'light' | 'dark'): ContrastReport {
  const base = baseFor(mode)
  const baseBg = parseColor(base['--wm-bg'] as string) as Rgba
  const read = (name: string): Rgba | null => {
    const literal = resolveToken(name, tokens, base)
    return literal === null ? null : parseColor(literal)
  }
  const failures: ContrastFailure[] = []
  const flag = (pair: string, ratio: number | null, needed: number): void => {
    failures.push({ pair, ratio: ratio === null ? null : Math.floor(ratio * 100) / 100, needed })
  }

  const bgRaw = read('--wm-bg')
  const bg = bgRaw === null ? null : over(bgRaw, baseBg)
  const layer = (name: string): Rgba | null => {
    const raw = read(name)
    return raw === null || bg === null ? null : over(raw, bg)
  }
  const under: Record<string, Rgba | null> = {
    bg, surface: layer('--wm-surface'), 'surface-alt': layer('--wm-surface-alt'), accent: layer('--wm-accent'),
  }

  for (const [pair, fgName, , underKey] of TEXT_PAIRS) {
    const back = under[underKey] ?? null
    const fgRaw = read(fgName)
    if (back === null || fgRaw === null) { flag(pair, null, 4.5); continue }
    const ratio = contrastRatio(over(fgRaw, back), back)
    if (ratio < 4.5) flag(pair, ratio, 4.5)
  }
  for (const [pair, fgName, bgName] of NON_TEXT_PAIRS) {
    const back = bgName === '--wm-bg' ? under['bg'] ?? null : under['surface'] ?? null
    const fgRaw = read(fgName)
    if (back === null || fgRaw === null) { flag(pair, null, 3); continue }
    const ratio = contrastRatio(over(fgRaw, back), back)
    if (ratio < 3) flag(pair, ratio, 3)
  }
  return { ok: failures.length === 0, failures }
}
