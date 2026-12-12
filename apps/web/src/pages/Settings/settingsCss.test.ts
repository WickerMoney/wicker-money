import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const css = readFileSync(resolve(process.cwd(), 'src/app.css'), 'utf8')
const rule = (selector: string): string => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\>]/g, '\\$&')
  return new RegExp(`${escaped}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? ''
}

describe('Settings styles in app.css', () => {
  it('lets plugin descriptions wrap instead of truncating to one line', () => {
    const body = rule('.plugin-card__desc')
    expect(body).not.toMatch(/white-space:\s*nowrap/)
    expect(body).not.toMatch(/text-overflow/)
    expect(body).toMatch(/overflow-wrap:\s*anywhere/)
  })

  it('flattens people rows to divided rows, not bordered cards', () => {
    const body = rule('.people-row')
    expect(body).not.toMatch(/border:\s*1px/)
    expect(body).not.toMatch(/border-radius/)
    expect(body).toMatch(/border-bottom:/)
  })

  it('does not outline the danger surfaces in red', () => {
    expect(css).not.toMatch(/\.danger-zone \.wm-surface\s*\{[^}]*border-color/)
  })

  it('keeps a disabled Save legible in the time zone form', () => {
    const body = rule('.tz-form > .wm-btn--primary:disabled')
    expect(body).toMatch(/opacity:\s*1/)
    expect(body).toMatch(/background:\s*var\(--wm-surface-alt\)/)
  })

  it('wraps long config values', () => {
    expect(rule('.config-table code')).toMatch(/overflow-wrap:\s*anywhere/)
  })
})
