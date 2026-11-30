import { screen } from '@testing-library/react'
import type { PluginContext, PluginManifest } from '@wickermoney/plugin-sdk'
import { MemoryRouter, Routes } from 'react-router'
import { describe, expect, it, vi } from 'vitest'
import { navEntriesFor } from '../shell/navEntriesFor.js'
import { pageTitleFor } from '../shell/pageTitleFor.js'
import { renderWithToasts } from '../testing/renderWithToasts.js'
import { framePathUnder } from './isolated/framePathUnder.js'
import { PluginRegistryCtx } from './registry/pluginRegistryContext.js'
import { pluginRoutes } from './PluginRoutes.js'

/**
 * A plugin with two pages, one nested under the other's address, the second with no `nav`, as Debt payoff's
 * list and per-debt pages are declared (apps/api/src/plugins/bundled.ts).
 */
const manifest = {
  id: 'test.debts', name: 'Debts', version: '0.1.0', description: '', author: '', sdkVersion: 0, permissions: [],
  remoteEntry: '/plugins/test.debts/remoteEntry.js', requiredTables: [],
  contributes: {
    widgets: [],
    pages: [
      { path: 'debts', title: 'Debts', nav: { label: 'Debts', section: 'main', order: 27 }, module: './ListPage' },
      { path: 'debts/debt', title: 'Debt details', module: './DebtPage' },
    ],
  },
} as unknown as PluginManifest
const ctx = { session: { userId: 'u', email: 'e', timezone: 'UTC' }, navigate: vi.fn() } as unknown as PluginContext

const at = (address: string) => (
  <PluginRegistryCtx.Provider value={{ plugins: [], failures: [], refresh: async () => {}, runtimes: { 'test.debts': 'isolated' } }}>
    <MemoryRouter initialEntries={[address]}>
      <Routes>{pluginRoutes([manifest], () => ctx)}</Routes>
    </MemoryRouter>
  </PluginRegistryCtx.Provider>
)

const frameModule = (container: HTMLElement): string | null => {
  const src = container.querySelector('iframe')?.getAttribute('src') ?? ''
  return new URLSearchParams(src.split('#')[1] ?? '').get('module')
}

describe('a plugin with a second page under the first one\'s address', () => {
  it('lists only the page that has a nav entry', () => {
    expect(navEntriesFor([manifest], 'main')).toEqual([{ to: '/p/test.debts/debts', label: 'Debts', order: 27 }])
    for (const section of ['reports', 'settings'] as const) expect(navEntriesFor([manifest], section)).toEqual([])
  })

  it('mounts each page\'s own module, the nested one ahead of the splat of the first', () => {
    expect(frameModule(renderWithToasts(at('/p/test.debts/debts')).container)).toBe('./ListPage')
    expect(frameModule(renderWithToasts(at('/p/test.debts/debts/debt/abc-123')).container)).toBe('./DebtPage')
    expect(frameModule(renderWithToasts(at('/p/test.debts/debts/debt')).container)).toBe('./DebtPage')
    // An address under the first page that is not the second one stays on the first.
    expect(frameModule(renderWithToasts(at('/p/test.debts/debts/other')).container)).toBe('./ListPage')
  })

  it('mounts one frame, not two', () => {
    expect(renderWithToasts(at('/p/test.debts/debts/debt/abc')).container.querySelectorAll('iframe')).toHaveLength(1)
    expect(screen.queryByRole('heading', { name: 'Page not found' })).toBeNull()
  })

  it('titles the nested address after the second page, and the first after itself', () => {
    expect(pageTitleFor('/p/test.debts/debts', [manifest])).toBe('Debts - Wicker Money')
    expect(pageTitleFor('/p/test.debts/debts/debt/abc-123', [manifest])).toBe('Debt details - Wicker Money')
    expect(pageTitleFor('/p/test.debts/debts/other', [manifest])).toBe('Debts - Wicker Money')
  })

  it('tells each frame the part of the address under its own page', () => {
    const list = '/p/test.debts/debts'
    const debt = '/p/test.debts/debts/debt'
    expect(framePathUnder(debt, `${debt}/abc-123`, '')).toBe('/abc-123')
    expect(framePathUnder(debt, `${debt}/abc-123`, '?x=1')).toBe('/abc-123?x=1')
    expect(framePathUnder(debt, debt, '')).toBe('/')
    // The same address, under the first page, is a longer path.
    expect(framePathUnder(list, `${debt}/abc-123`, '')).toBe('/debt/abc-123')
  })
})
