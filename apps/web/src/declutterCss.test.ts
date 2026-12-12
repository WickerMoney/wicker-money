import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const css = readFileSync(resolve(process.cwd(), 'src/app.css'), 'utf8')

describe('Accounts and Categories declutter CSS in app.css', () => {
  it('follows the shared .tbl-cards rules so its overrides win at equal specificity', () => {
    const shared = css.indexOf('.tbl-cards .wm-table td[data-label]:not(:first-child) {')
    const mine = css.indexOf('.acct-table.tbl-cards .wm-table tbody td:has(.acct-na)')
    expect(shared).toBeGreaterThan(-1)
    expect(mine).toBeGreaterThan(shared)
  })

  it('puts the account actions in the header row and drops empty and default lines on a phone', () => {
    expect(css).toMatch(/td\[data-col="actions"\] \{ grid-column: 2; grid-row: 1;/)
    expect(css).toMatch(/td:has\(\.acct-na\),[^{]*td:has\(\.acct-default\) \{ display: none; \}/)
  })

  it('drops the empty Under line on a category card', () => {
    expect(css).toMatch(/td:has\(\.cat-none\) \{ display: none; \}/)
  })

  it('colours the quiet checkbox with the brand accent, not the browser blue', () => {
    expect(css).toMatch(/\.check--quiet input[^{]*\{ accent-color: var\(--wm-accent\); \}/)
  })
})
