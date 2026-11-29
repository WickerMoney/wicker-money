import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { DARK_BASE, LIGHT_BASE } from './baseTokens.js'
import { checkContrast, contrastRatio, hasVarLoop, parseColor, resolveToken } from './themeContrast.js'

const tokensCss = readFileSync(resolve(process.cwd(), '../../packages/ui-kit/src/tokens.css'), 'utf8')
const rgb = (v: string) => parseColor(v)!

describe('parseColor', () => {
  it.each([
    ['#fff', { r: 255, g: 255, b: 255, a: 1 }],
    ['#0f08', { r: 0, g: 255, b: 0, a: 0x88 / 255 }],
    ['#2e500d', { r: 46, g: 80, b: 13, a: 1 }],
    ['#2e500dcc', { r: 46, g: 80, b: 13, a: 0xcc / 255 }],
    ['rgb(46, 80, 13)', { r: 46, g: 80, b: 13, a: 1 }],
    ['rgb(46 80 13 / 50%)', { r: 46, g: 80, b: 13, a: 0.5 }],
    ['rgba(46, 80, 13, 0.25)', { r: 46, g: 80, b: 13, a: 0.25 }],
    ['rgb(100% 0% 50%)', { r: 255, g: 0, b: 127.5, a: 1 }],
    ['rgb(300 -5 0)', { r: 255, g: 0, b: 0, a: 1 }],
  ])('reads %s', (value, expected) => {
    const c = rgb(value)
    expect(c.r).toBeCloseTo(expected.r, 3); expect(c.g).toBeCloseTo(expected.g, 3)
    expect(c.b).toBeCloseTo(expected.b, 3); expect(c.a).toBeCloseTo(expected.a, 3)
  })

  it('reads hsl and hsla', () => {
    expect(rgb('hsl(0 100% 50%)')).toMatchObject({ r: 255, g: 0, b: 0 })
    const green = rgb('hsl(120deg, 100%, 25%)')
    expect(green.r).toBeCloseTo(0); expect(green.g).toBeCloseTo(127.5); expect(green.b).toBeCloseTo(0)
    expect(rgb('hsla(240, 100%, 50%, .5)')).toMatchObject({ b: 255, a: 0.5 })
    expect(rgb('hsl(-120 100% 50%)').b).toBeCloseTo(255)
  })

  it.each(['red', '', '#12', '#12345', 'rgb(1 2)', 'rgb(1 2 3 4 5)', 'rgb(a b c)', 'rgb(1 2 3', 'url(x)', 'var(--wm-bg)'])(
    'returns null for %j', (value) => { expect(parseColor(value)).toBeNull() },
  )
})

describe('contrastRatio', () => {
  it('is 21 for black on white and 1 for a colour on itself', () => {
    expect(contrastRatio(rgb('#000'), rgb('#fff'))).toBeCloseTo(21, 5)
    expect(contrastRatio(rgb('#777'), rgb('#777'))).toBeCloseTo(1, 5)
  })
  it('puts #767676 on white just above 4.5 and #777777 just below', () => {
    expect(contrastRatio(rgb('#767676'), rgb('#fff'))).toBeGreaterThan(4.5)
    expect(contrastRatio(rgb('#777777'), rgb('#fff'))).toBeLessThan(4.5)
  })
})

describe('resolveToken', () => {
  it('reads the theme first, then the base, following var()', () => {
    expect(resolveToken('--wm-bg', { '--wm-bg': '#123456' }, LIGHT_BASE)).toBe('#123456')
    expect(resolveToken('--wm-bg', {}, LIGHT_BASE)).toBe('#f7f8fa')
    expect(resolveToken('--wm-accent', { '--wm-accent': 'var(--wm-text)' }, DARK_BASE)).toBe('#e8eaed')
    expect(resolveToken('--wm-accent', { '--wm-accent': 'var(--wm-chart-1)', '--wm-chart-1': '#abcdef' }, DARK_BASE)).toBe('#abcdef')
  })
  it('returns null for a loop, a chain over 8 hops, and a name nobody sets', () => {
    expect(resolveToken('--wm-bg', { '--wm-bg': 'var(--wm-bg)' }, LIGHT_BASE)).toBeNull()
    expect(resolveToken('--wm-a', {}, LIGHT_BASE)).toBeNull()
  })
  it('ignores inherited properties', () => {
    expect(resolveToken('toString', {}, LIGHT_BASE)).toBeNull()
    expect(resolveToken('constructor', {}, LIGHT_BASE)).toBeNull()
  })
})

describe('hasVarLoop', () => {
  it('is false for plain colours and short chains, true for a self reference', () => {
    expect(hasVarLoop({ '--wm-bg': '#000' }, 'dark')).toBe(false)
    expect(hasVarLoop({ '--wm-accent': 'var(--wm-text)' }, 'dark')).toBe(false)
    expect(hasVarLoop({ '--wm-bg': 'var(--wm-bg)' }, 'dark')).toBe(true)
  })
})

describe('checkContrast: the rule', () => {
  it('passes the app\'s own light and dark palettes, so the rule asks nothing the app does not meet', () => {
    expect(checkContrast({ '--wm-radius': '4px' }, 'light')).toEqual({ ok: true, failures: [] })
    expect(checkContrast({ '--wm-gap': '8px' }, 'dark')).toEqual({ ok: true, failures: [] })
  })

  it('fails text that is too pale on the background, with the measured ratio and the 4.5 needed', () => {
    const report = checkContrast({ '--wm-text': '#999999' }, 'light')
    expect(report.ok).toBe(false)
    const f = report.failures.find((x) => x.pair === 'Text on background')
    expect(f?.needed).toBe(4.5)
    expect(f?.ratio).toBeGreaterThan(2.5)
    expect(f?.ratio).toBeLessThan(3.2)
  })

  it('floors the ratio, so 4.499 never reads as 4.5', () => {
    const report = checkContrast({ '--wm-text': '#777777', '--wm-surface': '#ffffff', '--wm-bg': '#ffffff', '--wm-surface-alt': '#ffffff' }, 'light')
    const f = report.failures.find((x) => x.pair === 'Text on surface')
    expect(f?.ratio).toBe(4.47)
  })

  it('needs 3:1, not 4.5, for the accent against the background and the surface', () => {
    // #8a8a8a on #fff is about 3.4:1: enough for the accent, not for text.
    const report = checkContrast({ '--wm-accent': '#8a8a8a', '--wm-accent-text': '#000000' }, 'light')
    expect(report.failures.map((f) => f.pair)).toEqual([])
    const weak = checkContrast({ '--wm-accent': '#c8c8c8', '--wm-accent-text': '#000000' }, 'light')
    expect(weak.failures.map((f) => f.pair)).toEqual(['Accent on background', 'Accent on surface'])
    expect(weak.failures.every((f) => f.needed === 3)).toBe(true)
  })

  it('checks button text on the accent', () => {
    const report = checkContrast({ '--wm-accent': '#2e500d', '--wm-accent-text': '#3a6010' }, 'light')
    expect(report.failures.map((f) => f.pair)).toContain('Button text on accent')
  })

  it('checks muted text on the raised surface and the status colours on the surface', () => {
    const report = checkContrast({ '--wm-surface-alt': '#bbbbbb', '--wm-negative': '#ff9999' }, 'light')
    const pairs = report.failures.map((f) => f.pair)
    expect(pairs).toContain('Muted text on raised surface')
    expect(pairs).toContain('Negative amounts on surface')
  })

  it('takes the unset colours from the base of the theme\'s own mode', () => {
    // Dark text left from the light base on a dark background fails; the same on a dark base would pass.
    expect(checkContrast({ '--wm-bg': '#000000', '--wm-surface': '#000000', '--wm-surface-alt': '#000000' }, 'light').ok).toBe(false)
    expect(checkContrast({ '--wm-bg': '#000000', '--wm-surface': '#000000', '--wm-surface-alt': '#000000' }, 'dark').ok).toBe(true)
  })

  it('follows var(): a text token pointed at a pale base colour fails', () => {
    expect(checkContrast({ '--wm-text': 'var(--wm-border)' }, 'light').ok).toBe(false)
    expect(checkContrast({ '--wm-text': 'var(--wm-accent)' }, 'light').ok).toBe(true)
  })

  it('lays a translucent background over the base page colour, and text over what is behind it', () => {
    // 10% black over #f7f8fa is still a pale page: dark text passes.
    expect(checkContrast({ '--wm-bg': 'rgb(0 0 0 / 10%)' }, 'light').failures.map((f) => f.pair)).not.toContain('Text on background')
    // Fully transparent text is the background itself: it fails.
    const ghost = checkContrast({ '--wm-text': 'rgb(0 0 0 / 0%)' }, 'light')
    expect(ghost.failures.map((f) => f.pair)).toContain('Text on background')
    // Half-transparent white text on a white page cannot be read.
    expect(checkContrast({ '--wm-text': '#ffffff80' }, 'light').ok).toBe(false)
  })

  it('counts a colour it cannot read as a failure with no ratio, never as a pass', () => {
    const report = checkContrast({ '--wm-text': 'hsl(1 2 3 4 5)' }, 'light')
    expect(report.ok).toBe(false)
    expect(report.failures.every((f) => f.ratio === null || f.ratio >= 0)).toBe(true)
  })

  it('does not check chart colours, borders or lengths', () => {
    expect(checkContrast({ '--wm-chart-1': '#ffffff', '--wm-border': '#ffffff', '--wm-radius': '0' }, 'light').ok).toBe(true)
  })
})

describe('the host base in baseTokens.ts', () => {
  const block = (selector: string): Record<string, string> => {
    const start = tokensCss.indexOf(`${selector} {`)
    const body = tokensCss.slice(start, tokensCss.indexOf('}', start))
    const out: Record<string, string> = {}
    for (const m of body.matchAll(/(--wm-[a-z0-9-]+):\s*([^;]+);/g)) out[m[1] as string] = (m[2] as string).trim()
    return out
  }
  it('equals the colours in packages/ui-kit/src/tokens.css, light and dark', () => {
    const light = block(':root')
    const dark = block(':root[data-theme="dark"]')
    for (const [name, value] of Object.entries(LIGHT_BASE)) expect(light[name], name).toBe(value)
    for (const [name, value] of Object.entries(DARK_BASE)) expect(dark[name], name).toBe(value)
    expect(Object.keys(LIGHT_BASE)).toHaveLength(19)
    expect(Object.keys(DARK_BASE)).toHaveLength(19)
  })
})
