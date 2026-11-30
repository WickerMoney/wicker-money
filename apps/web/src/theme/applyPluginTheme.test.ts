import { SDK_MAJOR_VERSION } from '@wickermoney/plugin-sdk'
import { afterEach, describe, expect, it } from 'vitest'
import { applyPluginTheme, clearPluginTheme } from './applyPluginTheme.js'
import { collectPluginThemes, type PluginTheme } from './pluginThemes.js'

const make = (tokens: Record<string, string>, mode = 'dark'): PluginTheme => {
  const [t] = collectPluginThemes([{
    id: 'acme.themes', name: 'Acme', version: '1', sdkVersion: SDK_MAJOR_VERSION, remoteEntry: '/plugins/acme/remoteEntry.js',
    contributes: { themes: [{ id: 'one', label: 'One', mode, tokens }] },
  }]).themes
  if (t === undefined) throw new Error('fixture theme was refused')
  return t
}
const asTheme = (tokens: Record<string, string>): PluginTheme => ({ ...make({ '--wm-bg': '#000' }), tokens })

afterEach(() => {
  clearPluginTheme()
  document.documentElement.removeAttribute('style')
  document.head.innerHTML = ''
})

describe('applyPluginTheme', () => {
  it('sets each token as a custom property on the root and returns the names', () => {
    const names = applyPluginTheme(make({ '--wm-bg': '#0b0d12', '--wm-radius': '4px' }))
    expect([...names].sort()).toEqual(['--wm-bg', '--wm-radius'])
    expect(document.documentElement.style.getPropertyValue('--wm-bg')).toBe('#0b0d12')
    expect(document.documentElement.style.getPropertyValue('--wm-radius')).toBe('4px')
  })

  it('writes nothing but those properties: no stylesheet, no style element, no other attribute', () => {
    const before = document.documentElement.getAttributeNames().sort()
    applyPluginTheme(make({ '--wm-bg': '#0b0d12' }))
    expect(document.querySelectorAll('style, link[rel="stylesheet"]')).toHaveLength(0)
    expect(document.adoptedStyleSheets).toHaveLength(0)
    expect(document.documentElement.getAttributeNames().sort()).toEqual([...before, 'style'].sort())
    expect(document.documentElement.getAttribute('style')).toBe('--wm-bg: #0b0d12;')
  })

  it('removes what an earlier theme set before applying the next', () => {
    applyPluginTheme(make({ '--wm-bg': '#000', '--wm-radius': '4px' }))
    applyPluginTheme(make({ '--wm-text': '#fff' }))
    expect(document.documentElement.style.getPropertyValue('--wm-bg')).toBe('')
    expect(document.documentElement.style.getPropertyValue('--wm-radius')).toBe('')
    expect(document.documentElement.style.getPropertyValue('--wm-text')).toBe('#fff')
  })

  it('clearPluginTheme removes only its own properties and leaves another feature\'s, and drops an empty style attribute', () => {
    document.documentElement.style.setProperty('--wm-modal-x', '10px')
    applyPluginTheme(make({ '--wm-bg': '#000' }))
    clearPluginTheme()
    expect(document.documentElement.style.getPropertyValue('--wm-modal-x')).toBe('10px')
    expect(document.documentElement.style.getPropertyValue('--wm-bg')).toBe('')
    document.documentElement.style.removeProperty('--wm-modal-x')
    applyPluginTheme(make({ '--wm-bg': '#000' }))
    clearPluginTheme()
    expect(document.documentElement.hasAttribute('style')).toBe(false)
  })

  it('does not clear a property it did not set, even one with a token name', () => {
    document.documentElement.style.setProperty('--wm-text', '#123')
    applyPluginTheme(make({ '--wm-bg': '#000' }))
    clearPluginTheme()
    expect(document.documentElement.style.getPropertyValue('--wm-text')).toBe('#123')
  })

  it('works on another element', () => {
    const el = document.createElement('div')
    applyPluginTheme(make({ '--wm-bg': '#000' }), el)
    expect(el.style.getPropertyValue('--wm-bg')).toBe('#000')
    expect(document.documentElement.style.getPropertyValue('--wm-bg')).toBe('')
    clearPluginTheme(el)
    expect(el.style.getPropertyValue('--wm-bg')).toBe('')
  })

  it.each([
    ['a name that is not a token', 'color', '#000'],
    ['a name with no --wm- prefix', '--accent', '#000'],
    ['a name that ends the declaration', '--wm-bg;color', '#000'],
    ['a url()', '--wm-bg', 'url(https://evil.test/x)'],
    ['a url() in upper case', '--wm-bg', 'URL(x)'],
    ['a semicolon', '--wm-bg', '#000; background: red'],
    ['a brace', '--wm-bg', '#000}body{background:red'],
    ['a quote', '--wm-bg', '"x"'],
    ['a backslash escape', '--wm-bg', 'u\\72l(x)'],
    ['an image function', '--wm-bg', 'image-set(x)'],
    ['a calc()', '--wm-radius', 'calc(1px)'],
    ['a comment', '--wm-bg', '#000/* x */'],
    ['a value over 64 characters', '--wm-bg', `#${'a'.repeat(70)}`],
    ['an empty value', '--wm-bg', ''],
  ])('skips %s even if it somehow reaches it', (_what, name, value) => {
    const names = applyPluginTheme(asTheme({ [name]: value, '--wm-text': '#fff' }))
    expect(names).toEqual(['--wm-text'])
    expect(document.documentElement.getAttribute('style')).toBe('--wm-text: #fff;')
  })

  it('leaves the document\'s own style rules and data-theme alone', () => {
    document.documentElement.setAttribute('data-theme', 'light')
    applyPluginTheme(make({ '--wm-bg': '#000' }))
    expect(document.documentElement.getAttribute('data-theme')).toBe('light')
  })
})
