import { SDK_MAJOR_VERSION } from '@wickermoney/plugin-sdk'
import { describe, expect, it } from 'vitest'
import { collectPluginThemes, MAX_PLUGIN_THEMES_LISTED, MAX_PLUGIN_NAME_SHOWN } from './pluginThemes.js'

const RLO = String.fromCharCode(0x202e)
const NUL = String.fromCharCode(0)

const plugin = (themes: unknown, over: Record<string, unknown> = {}): unknown => ({
  id: 'acme.themes', name: 'Acme Themes', version: '1.0.0', sdkVersion: SDK_MAJOR_VERSION,
  description: '', author: '', requiredTables: [], permissions: [], remoteEntry: '/plugins/acme-themes/remoteEntry.js',
  contributes: { pages: [], widgets: [], endpoints: false, exporters: false, themes }, ...over,
})
const theme = (over: Record<string, unknown> = {}) => ({
  id: 'midnight', label: 'Midnight', mode: 'dark', tokens: { '--wm-bg': '#0b0d12', '--wm-accent': 'rgb(120 200 255)' }, ...over,
})
/** Every shape a manifest could carry here without the API having refused it first. */
const none = (themes: unknown, over?: Record<string, unknown>): void => {
  const { themes: kept, rejected } = collectPluginThemes([plugin(themes, over)])
  expect(kept).toEqual([])
  expect(rejected.length).toBeGreaterThan(0)
}

describe('collectPluginThemes: what is kept', () => {
  it('keeps a valid theme with its plugin, mode and tokens, under a key made of both ids', () => {
    const { themes, rejected } = collectPluginThemes([plugin([theme()])])
    expect(rejected).toEqual([])
    expect(themes).toHaveLength(1)
    expect(themes[0]).toMatchObject({
      key: 'acme.themes/midnight', pluginId: 'acme.themes', pluginName: 'Acme Themes', id: 'midnight',
      label: 'Midnight', mode: 'dark', tokens: { '--wm-bg': '#0b0d12', '--wm-accent': 'rgb(120 200 255)' },
    })
  })

  it('returns frozen themes, so nothing downstream can add a token to one', () => {
    const [t] = collectPluginThemes([plugin([theme()])]).themes
    expect(Object.isFrozen(t)).toBe(true)
    expect(Object.isFrozen(t?.tokens)).toBe(true)
  })

  it('ignores plugins with no themes, an empty list, or something that is not a manifest', () => {
    const result = collectPluginThemes([plugin(undefined), plugin([]), null, 7, 'x', [], {}, { contributes: null }])
    expect(result.themes).toEqual([])
    expect(result.rejected).toEqual([])
  })

  it('keeps the good themes of a plugin whose other theme is bad', () => {
    const { themes, rejected } = collectPluginThemes([plugin([theme({ id: 'bad', tokens: { '--wm-bg': 'url(x)' } }), theme({ id: 'good' })])])
    expect(themes.map((t) => t.id)).toEqual(['good'])
    expect(rejected.map((r) => r.themeId)).toEqual(['bad'])
  })

  it('lists the same theme id from two plugins as two themes, told apart by key and plugin name', () => {
    const { themes } = collectPluginThemes([
      plugin([theme()]), plugin([theme()], { id: 'other.themes', name: 'Other Themes' }),
    ])
    expect(themes.map((t) => t.key)).toEqual(['acme.themes/midnight', 'other.themes/midnight'])
    expect(themes.map((t) => t.pluginName)).toEqual(['Acme Themes', 'Other Themes'])
  })

  it('keeps the first of two plugins that claim one id', () => {
    const { themes, rejected } = collectPluginThemes([plugin([theme({ label: 'First' })]), plugin([theme({ label: 'Second' })])])
    expect(themes.map((t) => t.label)).toEqual(['First'])
    expect(rejected[0]?.reason).toBe('plugin id used twice')
  })

  it('keeps a theme called Light or Dark, but never without the plugin that made it', () => {
    const [t] = collectPluginThemes([plugin([theme({ id: 'light', label: 'Light', mode: 'light' })])]).themes
    expect(t?.label).toBe('Light')
    expect(t?.pluginName).toBe('Acme Themes')
  })
})

describe('collectPluginThemes: every rejected shape that could reach the web', () => {
  it.each([
    ['themes that are not a list', { a: 1 }],
    ['a theme that is not an object', ['midnight']],
    ['a null theme', [null]],
    ['a theme with no id', [{ label: 'x', mode: 'dark', tokens: { '--wm-bg': '#000' } }]],
    ['a theme with no label', [{ id: 'x', mode: 'dark', tokens: { '--wm-bg': '#000' } }]],
    ['a theme with no mode', [{ id: 'x', label: 'x', tokens: { '--wm-bg': '#000' } }]],
    ['a theme with no tokens', [{ id: 'x', label: 'x', mode: 'dark' }]],
    ['a mode that is neither light nor dark', [theme({ mode: 'sepia' })]],
    ['a mode in the wrong case', [theme({ mode: 'Dark' })]],
    ['tokens that are an array', [theme({ tokens: ['#000'] })]],
    ['tokens that are null', [theme({ tokens: null })]],
    ['no tokens at all', [theme({ tokens: {} })]],
    ['a token value that is not a string', [theme({ tokens: { '--wm-bg': 5 } })]],
    ['an id with upper case', [theme({ id: 'Midnight' })]],
    ['an id with a space', [theme({ id: 'mid night' })]],
    ['an id with a double hyphen', [theme({ id: 'mid--night' })]],
    ['an id that is empty', [theme({ id: '' })]],
    ['an id with a pipe, which would break the stored choice', [theme({ id: 'a|b' })]],
    ['an id over 40 characters', [theme({ id: 'a'.repeat(41) })]],
    ['an empty label', [theme({ label: '' })]],
    ['a label over 60 characters', [theme({ label: 'a'.repeat(61) })]],
    ['a label with a newline', [theme({ label: 'Mid\nnight' })]],
    ['a label with a NUL', [theme({ label: `Mid${NUL}night` })]],
    ['a label with a bidirectional override', [theme({ label: `Mid${RLO}thgin` })]],
    ['a label with surrounding spaces', [theme({ label: ' Midnight' })]],
  ])('refuses %s', (_what, themes) => { none(themes) })

  it.each([
    ['css', 'body { background: url(//evil.test) }'],
    ['url', 'https://evil.test/theme.css'],
    ['extends', 'wickermoney.other'],
    ['description', 'a theme'],
    ['style', 'color: red'],
    ['__proto__', 'x'],
  ])('refuses an unknown field on a theme (%s) instead of dropping it', (key, value) => {
    none([JSON.parse(JSON.stringify({ ...theme() }).replace(/}$/, `,${JSON.stringify(key)}:${JSON.stringify(value)}}`))])
  })

  it.each([
    ['an unknown token', '--wm-nope'],
    ['a token outside the set (shadow)', '--wm-shadow'],
    ['a token outside the set (font)', '--wm-font'],
    ['a token outside the set (a chart alias)', '--wm-chart-surface'],
    ['a token without the --wm-prefix', '--accent'],
    ['a non-token property', 'background'],
    ['a property that would escape the token set', 'background-image'],
    ['an empty name', ''],
    ['a name that tries to end the declaration', '--wm-bg;color'],
    ['a name that opens a block', '--wm-bg{'],
    ['a name with a newline and a second declaration', '--wm-bg\n--wm-text'],
  ])('refuses %s as a token name', (_what, name) => {
    none([theme({ tokens: { [name]: '#000' } })])
  })

  it('refuses a __proto__ token that arrived as a real own key (JSON.parse makes one)', () => {
    const hostile = JSON.parse('{"id":"x","label":"x","mode":"dark","tokens":{"__proto__":"#000"}}')
    none([hostile])
  })

  it('refuses a theme whose tokens inherit through a prototype', () => {
    const tokens = Object.create({ '--wm-bg': '#000' }) as Record<string, string>
    none([theme({ tokens })])
  })

  it.each([
    ['a url()', 'url(https://evil.test/x.png)'],
    ['a url() with quotes', "url('data:image/svg+xml;base64,AAAA')"],
    ['a url() in upper case', 'URL(x)'],
    ['an escaped url()', 'u\\72l(x)'],
    ['a var() of an arbitrary name', 'var(--secret)'],
    ['a var() of a name outside the set', 'var(--wm-shadow)'],
    ['a var() with a fallback', 'var(--wm-surface, red)'],
    ['a var() of a length token for a colour', 'var(--wm-gap)'],
    ['a semicolon', '#000; color: red'],
    ['a closing brace', '#000 }'],
    ['an opening brace', '{#000'],
    ['a second declaration', '#000;--wm-text:#fff'],
    ['a comment', '#000 /* x */'],
    ['an @import', '@import "x"'],
    ['an expression()', 'expression(alert(1))'],
    ['a calc()', 'calc(1px + 2px)'],
    ['an env()', 'env(safe-area-inset-top)'],
    ['an attr()', 'attr(data-x)'],
    ['a named colour', 'red'],
    ['a keyword', 'inherit'],
    ['an empty value', ''],
    ['surrounding spaces', ' #000 '],
    ['a newline', '#000\n'],
    ['a bad hex length', '#12345'],
    ['a colour function with a letter inside', 'rgb(1 2 x)'],
    ['a nested function', 'rgb(var(--wm-bg) 2 3)'],
    ['an unknown colour function', 'color-mix(in srgb, red, blue)'],
    ['a value over 64 characters', '#' + 'a'.repeat(64)],
  ])('refuses %s as a colour value', (_what, value) => {
    none([theme({ tokens: { '--wm-accent': value } })])
  })

  it.each([
    ['a colour', '#fff'], ['a negative length', '-8px'], ['a length in vw', '100vw'], ['a bare number', '8'],
    ['a url()', 'url(x)'], ['a semicolon', '8px;'], ['a var() of a colour token', 'var(--wm-bg)'], ['a calc()', 'calc(8px)'],
    ['a list', '8px 8px'],
  ])('refuses %s as a length value', (_what, value) => {
    none([theme({ tokens: { '--wm-radius': value } })])
  })

  it('takes at most 8 themes from one plugin and says why the rest were left out', () => {
    const many = Array.from({ length: 9 }, (_, i) => theme({ id: `t${i}` }))
    const { themes, rejected } = collectPluginThemes([plugin(many)])
    expect(themes).toHaveLength(8)
    expect(rejected.map((r) => r.reason)).toEqual(['more than 8 themes from one plugin'])
  })

  it('keeps the first of two themes with one id in a plugin', () => {
    const { themes, rejected } = collectPluginThemes([plugin([theme({ label: 'First' }), theme({ label: 'Second' })])])
    expect(themes.map((t) => t.label)).toEqual(['First'])
    expect(rejected[0]?.reason).toBe('theme id used twice in one plugin')
  })

  it('lists at most 24 themes in all, earlier plugins first', () => {
    const plugins = Array.from({ length: 4 }, (_, p) => plugin(
      Array.from({ length: 8 }, (_, i) => theme({ id: `t${i}` })), { id: `acme.p${p}`, name: `P${p}` },
    ))
    const { themes, rejected } = collectPluginThemes(plugins)
    expect(themes).toHaveLength(MAX_PLUGIN_THEMES_LISTED)
    expect(new Set(themes.map((t) => t.pluginId))).toEqual(new Set(['acme.p0', 'acme.p1', 'acme.p2']))
    expect(rejected).toHaveLength(8)
  })

  it.each([
    ['one token that points at itself', { '--wm-bg': 'var(--wm-bg)' }],
    ['two tokens that point at each other', { '--wm-bg': 'var(--wm-surface)', '--wm-surface': 'var(--wm-bg)' }],
    ['a loop through the chart palette', { '--wm-chart-1': 'var(--wm-chart-2)', '--wm-chart-2': 'var(--wm-chart-1)' }],
    ['a chain of 9 hops', {
      '--wm-chart-1': 'var(--wm-chart-2)', '--wm-chart-2': 'var(--wm-chart-3)', '--wm-chart-3': 'var(--wm-chart-4)',
      '--wm-chart-4': 'var(--wm-chart-5)', '--wm-chart-5': 'var(--wm-chart-6)', '--wm-chart-6': 'var(--wm-chart-other)',
      '--wm-chart-other': 'var(--wm-chart-grid)', '--wm-chart-grid': 'var(--wm-bg)', '--wm-bg': 'var(--wm-surface)',
      '--wm-surface': 'var(--wm-text)', '--wm-text': 'var(--wm-text-muted)', '--wm-text-muted': 'var(--wm-border)',
      '--wm-border': 'var(--wm-surface-alt)', '--wm-surface-alt': 'var(--wm-accent)', '--wm-accent': 'var(--wm-accent-text)',
      '--wm-accent-text': 'var(--wm-positive)', '--wm-positive': 'var(--wm-negative)', '--wm-negative': 'var(--wm-warning)',
      '--wm-warning': 'var(--wm-bg)',
    }],
  ])('refuses %s, which the SDK validator accepts', (_what, tokens) => {
    none([theme({ tokens })])
  })

  it('accepts a var() that ends at the base, and one short chain', () => {
    const { themes } = collectPluginThemes([plugin([theme({ tokens: { '--wm-accent': 'var(--wm-chart-1)', '--wm-chart-2': 'var(--wm-accent)' } })])])
    expect(themes).toHaveLength(1)
  })

  it.each([
    ['a plugin id that is not reverse-domain', { id: 'Acme' }],
    ['a plugin id with a pipe', { id: 'acme.a|b' }],
    ['no plugin id', { id: undefined }],
    ['no name', { name: undefined }],
    ['an empty name', { name: '' }],
    ['a name that is not text', { name: { toString: 'x' } }],
    ['no version', { version: undefined }],
    ['a newer SDK major than the host', { sdkVersion: SDK_MAJOR_VERSION + 1 }],
    ['an SDK version that is not a number', { sdkVersion: '0' }],
    ['a remote entry that is not allowed', { remoteEntry: 'javascript:alert(1)' }],
  ])('offers no theme from a plugin with %s', (_what, over) => {
    none([theme()], over)
  })

  it('shows a plugin name cleaned of controls and bidirectional overrides, on one line, at most 40 characters', () => {
    const name = `Evil${RLO}\nPlugin${NUL}  ${'x'.repeat(80)}`
    const [t] = collectPluginThemes([plugin([theme()], { name })]).themes
    // eslint-disable-next-line no-control-regex
    expect(t?.pluginName).not.toMatch(new RegExp('[\\u0000-\\u001f\\u202a-\\u202e]'))
    expect([...(t?.pluginName ?? '')].length).toBeLessThanOrEqual(MAX_PLUGIN_NAME_SHOWN)
    expect(t?.pluginName.startsWith('Evil Plugin')).toBe(true)
  })

  it('shows a plugin name made only of controls as "Unnamed plugin"', () => {
    const [t] = collectPluginThemes([plugin([theme()], { name: `\n${RLO}` })]).themes
    expect(t?.pluginName).toBe('Unnamed plugin')
  })

  it('does not trust a manifest it was handed: nothing but validated tokens survive from a hostile getter-free object', () => {
    const raw = theme() as Record<string, unknown>
    const { themes } = collectPluginThemes([plugin([raw])])
    raw['tokens'] = { '--wm-bg': 'url(x)' }
    expect(themes[0]?.tokens).toEqual({ '--wm-bg': '#0b0d12', '--wm-accent': 'rgb(120 200 255)' })
  })

  it('never throws, whatever it is given', () => {
    const weird = [undefined, null, 0, NaN, '', [], {}, { contributes: { themes: 'x' } }, { contributes: { themes: [undefined] } },
      { id: 'a.b', contributes: { themes: [{}] } }, Symbol.iterator.toString()]
    expect(() => collectPluginThemes(weird)).not.toThrow()
    expect(collectPluginThemes(weird).themes).toEqual([])
  })
})
