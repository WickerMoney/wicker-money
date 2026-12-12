import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { PluginPageProps } from '@wickermoney/plugin-sdk'
import BudgetsPage from './BudgetsPage.js'
import type { MonthLine, MonthResponse, Unbudgeted } from './models/index.js'
import { makeApi } from './testing/makeApi.js'
import { makeCtx } from './testing/makeCtx.js'

const groceries: MonthLine = {
  id: 'l1', categoryId: 'c-groc', categoryName: 'Groceries', planned: '400.0000', carriedIn: '0.0000',
  available: '400.0000', spent: '100.0000', remaining: '300.0000', rollover: false,
  used: 0.25, pace: 0.5, elapsed: 0.5, health: 'ahead', note: null, draft: false, window: null,
}
const coffee: MonthLine = {
  ...groceries, id: 'l2', categoryId: 'c-cof', categoryName: 'Coffee', planned: '0.0000', available: '0.0000',
  spent: '60.0000', remaining: '-60.0000', used: 1, health: 'over',
}

const dining: MonthLine = {
  ...groceries, id: 'l3', categoryId: 'c-din', categoryName: 'Dining', planned: '50.0000', available: '50.0000',
  spent: '60.0000', remaining: '-10.0000', used: 1, health: 'over',
}

const month = (over: Partial<MonthResponse> = {}): MonthResponse => ({
  monthKey: '2026-06', period: { start: '2026-06-01', end: '2026-07-01' }, today: '2026-06-15', draft: false,
  lines: [groceries, coffee], unbudgeted: [],
  summary: {
    planned: '400.0000', available: '400.0000', spent: '160.0000', remaining: '240.0000',
    unbudgetedSpent: '0.0000', overCount: 1, atRiskCount: 0,
  },
  ...over,
})

beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-06-15T12:00:00Z') }) })
afterAll(() => { vi.useRealTimers() })

function renderPage(data: MonthResponse) {
  const api = makeApi()
  api.get.mockImplementation((path: string) => {
    if (path.startsWith('/core/categories')) return Promise.resolve([])
    if (path.startsWith('/core/accounts')) return Promise.resolve({ accounts: [] })
    return Promise.resolve(data)
  })
  api.put.mockResolvedValue({})
  render(<BudgetsPage {...({ ctx: makeCtx(api) } as PluginPageProps)} />)
  return api
}

describe('the budgets page layout', () => {
  it('puts the month stepper in the page header and says the month once', async () => {
    renderPage(month())
    expect(await screen.findByRole('button', { name: 'Previous month' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Next month' })).toBeTruthy()
    expect(screen.getAllByText('June 2026')).toHaveLength(1)
  })

  it('shows the month as one summary: spent of available, with planned and remaining beside it', async () => {
    renderPage(month())
    expect(await screen.findByText('$160.0000')).toBeTruthy()
    expect(screen.getByText(/spent of \$400\.0000/)).toBeTruthy()
    expect(screen.getByText(/Planned \$400\.0000/).textContent).toBe('Planned $400.0000 · $240.0000 remaining')
    expect(screen.getByText(/spent of/).parentElement?.textContent).not.toContain('over')
  })

  it('keeps the add forms closed until the header and section buttons ask for them', async () => {
    renderPage(month())
    await screen.findByText('Coffee')
    expect(screen.queryByLabelText('Add a category')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Add line' }))
    expect(screen.getByLabelText('Add a category')).toBeTruthy()
    expect(screen.queryByLabelText(/Window name|Name/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Add a window' }))
    expect(screen.getByRole('button', { name: 'Add window' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Add an allowance' }))
    expect(screen.getAllByRole('button', { name: 'Cancel' }).length).toBeGreaterThan(0)
  })

  it('says "over" in words on a line that is over, and says nothing on one that is fine', async () => {
    renderPage(month({ lines: [groceries, dining] }))
    await screen.findByText('Dining')
    const row = screen.getByText('Dining').closest('tr')!
    expect(row.textContent).toContain('$10.0000 over')
    expect(screen.queryByText('Status')).toBeNull()
    expect(screen.queryByText('Under pace')).toBeNull()
  })

  it('describes each bar with its state in words, so colour is not the only cue', async () => {
    renderPage(month({ lines: [groceries, dining] }))
    await screen.findByText('Dining')
    expect(screen.getByLabelText(/^Groceries: .*under pace$/)).toBeTruthy()
    expect(screen.getByLabelText(/^Dining: .*over$/)).toBeTruthy()
  })

  it('switches rolling over from the row menu and keeps the plan', async () => {
    const api = renderPage(month())
    await screen.findByText('Groceries')
    fireEvent.click(screen.getAllByRole('button', { name: /^Actions for Groceries/ })[0]!)
    fireEvent.click(screen.getByRole('menuitem', { name: 'Roll over what is left' }))
    await waitFor(() => expect(api.put).toHaveBeenCalled())
    expect(JSON.stringify(api.put.mock.calls[0])).toContain('"rollover":true')
    expect(JSON.stringify(api.put.mock.calls[0])).toContain('400')
  })

  it('shows the biggest unbudgeted categories and folds the rest', async () => {
    const unbudgeted: Unbudgeted[] = Array.from({ length: 8 }, (_, i) => ({
      categoryId: `u${i}`, categoryName: `Cat ${i}`, spent: String(100 - i),
    }))
    renderPage(month({ unbudgeted }))
    expect(await screen.findByText('Cat 0')).toBeTruthy()
    expect(screen.getByText('3 more')).toBeTruthy()
    expect(screen.getByText(/Total unbudgeted/)).toBeTruthy()
  })

  it('says "No budget set" instead of "over" on a $0 plan, with a neutral bar', async () => {
    renderPage(month())
    await screen.findByText('Coffee')
    const row = screen.getByText('Coffee').closest('tr')!
    expect(row.textContent).toContain('No budget set')
    expect(row.textContent).not.toContain('over')
    expect(screen.getByLabelText('Coffee: $60.0000 spent, no budget set')).toBeTruthy()
    expect(row.querySelector('.bud__bar-fill')?.className).toContain('is-neutral')
    expect(row.querySelector('.bud__bar-fill')?.className).not.toContain('is-over')
  })

  it('shows a $ before the plan and never colours an under-pace bar green', async () => {
    renderPage(month())
    await screen.findByText('Groceries')
    const field = screen.getByLabelText('Planned for Groceries').closest('.bud__plan-field')!
    expect(field.textContent).toContain('$')
    const fill = screen.getByLabelText(/^Groceries: .*under pace$/).querySelector('.bud__bar-fill')!
    expect(fill.className).toContain('is-ahead')
  })

  it('adds carried-in to the summary line only when something carried in', async () => {
    renderPage(month({ summary: { ...month().summary, available: '450.0000', remaining: '290.0000' } }))
    expect((await screen.findByText(/^Planned \$400\.0000/)).textContent)
      .toBe('Planned $400.0000 · carried in $50.0000 · $290.0000 remaining')
  })

  it('offers quiet links for windows and allowances when none exist, and opens the forms from them', async () => {
    renderPage(month())
    await screen.findByText('Coffee')
    expect(screen.getByText(/Set money aside for a date range/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Add an allowance' }))
    expect(screen.getByRole('heading', { name: 'Account allowances' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Add a window' }))
    expect(screen.getByRole('button', { name: 'Add window' })).toBeTruthy()
  })

  it('starts a budget line from a spent-with-no-budget row', async () => {
    const api = renderPage(month({
      unbudgeted: [{ categoryId: 'u1', categoryName: 'Pets', spent: '30.0000' }],
    }))
    await screen.findByText('Pets')
    fireEvent.click(screen.getByRole('button', { name: 'Budget this: Pets' }))
    await waitFor(() => expect(api.put).toHaveBeenCalled())
    expect(JSON.stringify(api.put.mock.calls[0])).toContain('u1')
  })
})
