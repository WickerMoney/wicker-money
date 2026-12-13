import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import ReportsPage from './ReportsPage.js'
import { ALIASES, MERCHANTS, PURCHASES, ROLES, SUMMARY } from './testing/fixtures.js'
import { makeApi, makeCtx, type MockApi } from './testing/makeCtx.js'

/** Answers each route with its fixture. */
function backend(overrides: Partial<Record<string, unknown>> = {}): MockApi {
  const api = makeApi()
  const answers: Record<string, unknown> = {
    summary: SUMMARY, merchants: MERCHANTS, 'largest-purchases': PURCHASES, roles: ROLES, aliases: ALIASES, ...overrides,
  }
  api.get.mockImplementation(async (path: string) => {
    const route = path.split('/').pop()!.split('?')[0]!
    const answer = answers[route]
    if (answer instanceof Error) throw answer
    return answer
  })
  api.put.mockResolvedValue({})
  api.post.mockResolvedValue({})
  api.del.mockResolvedValue({ removed: 1 })
  return api
}

async function open(api = backend()) {
  const user = userEvent.setup()
  render(<ReportsPage ctx={makeCtx(api)} />)
  await screen.findByText(/Q3 2026, 92 days/)
  return { user, api }
}
const lastGet = (api: MockApi) => String(api.get.mock.calls.at(-1)![0])

describe('the summary', () => {
  it('has one h1, shows the figures with their change as an arrow and a size, and announces the result', async () => {
    await open()
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
    expect(screen.getAllByText('$10005.0000').length).toBeGreaterThan(0)
    expect(screen.getByText('↑ $6005.0000 (150.1%)')).not.toBeNull()
    expect(screen.getAllByText('no change')).toHaveLength(2)
    expect(screen.getByText(/covers about 3.4 months/)).not.toBeNull()
    expect(screen.getByRole('status').textContent).toContain('Q3 2026: 10005.0000 income')
  })

  it('asks for the last month in the person\'s time zone to begin with', async () => {
    const { api } = await open()
    expect(api.get.mock.calls[0]![0]).toBe('/p/wickermoney.reports/summary?preset=last-month&tz=America%2FNew_York')
  })

  it('tells a shortfall from a lack of data', async () => {
    const short = { ...SUMMARY, shortfall: { amount: '620.0000', coveredFromSavings: '100.0000', otherSources: '520.0000' } }
    const { unmount } = render(<ReportsPage ctx={makeCtx(backend({ summary: short }))} />)
    expect(await screen.findByText(/More went out than came in: \$620.0000 short/)).not.toBeNull()
    unmount()
    render(<ReportsPage ctx={makeCtx(backend({ summary: { ...SUMMARY, hasData: false } }))} />)
    expect(await screen.findByText('Nothing to report yet')).not.toBeNull()
  })

  it('shows a failure above the page and keeps the controls', async () => {
    render(<ReportsPage ctx={makeCtx(backend({ summary: new Error('The server said no.') }))} />)
    expect(await screen.findByText('The server said no.')).not.toBeNull()
    expect(screen.getByRole('button', { name: 'Summary' })).not.toBeNull()
  })
})

describe('the page header and tabs', () => {
  it('keeps Share and Setup out of the tab row, in the header, and returns to Summary when one is pressed again', async () => {
    const { user } = await open()
    const tabs = screen.getByRole('group', { name: 'Report view' })
    expect(within(tabs).getAllByRole('button').map((b) => b.textContent)).toEqual(['Summary', 'Merchants', 'Largest purchases'])
    const header = screen.getByRole('banner')
    await user.click(within(header).getByRole('button', { name: 'Setup' }))
    expect(within(header).getByRole('button', { name: 'Setup' }).getAttribute('aria-pressed')).toBe('true')
    await user.click(within(header).getByRole('button', { name: 'Setup' }))
    expect(await screen.findByText(/Q3 2026, 92 days/)).not.toBeNull()
  })

  it('does not colour Left over or Saved', async () => {
    await open()
    expect(document.querySelector('.wm-pos, .wm-neg')).toBeNull()
  })

  it('says no change the same way in a table as beside the headline figures', async () => {
    const same = { ...SUMMARY, categories: [{ categoryId: 'c1', name: 'Rent', amount: '1500.0000', prior: '1500.0000', change: '0.0000' }] }
    render(<ReportsPage ctx={makeCtx(backend({ summary: same }))} />)
    const rent = (await screen.findByText('Rent')).closest('tr')!
    expect(rent.textContent).toContain('no change')
    expect(rent.textContent).not.toContain('$0')
  })
})

describe('the period', () => {
  it('asks again as soon as a preset is chosen', async () => {
    const { user, api } = await open()
    await user.selectOptions(screen.getByLabelText('Period'), 'ytd')
    await waitFor(() => expect(lastGet(api)).toContain('preset=ytd'))
    expect(lastGet(api)).not.toContain('from=')
  })

  it('checks a custom range before asking, naming each field', async () => {
    const { user, api } = await open()
    const calls = api.get.mock.calls.length
    await user.selectOptions(screen.getByLabelText('Period'), 'custom')
    await user.click(screen.getByRole('button', { name: 'Show report' }))
    expect(screen.getByText(/Enter the first day as year-month-day/)).not.toBeNull()
    expect(screen.getByText(/Enter the last day as year-month-day/)).not.toBeNull()
    expect(api.get.mock.calls.length).toBe(calls)
    expect(screen.getByRole('status').textContent).toBe('Check the dates.')

    await user.type(screen.getByLabelText(/First day/), '2026-03-10')
    await user.type(screen.getByLabelText(/Last day/), '2026-03-01')
    await user.click(screen.getByRole('button', { name: 'Show report' }))
    expect(screen.getByText('The last day must be the same day as the first, or later.')).not.toBeNull()
  })

  it('sends the day after the last day, because the API\'s range is half open', async () => {
    const { user, api } = await open()
    await user.selectOptions(screen.getByLabelText('Period'), 'custom')
    await user.type(screen.getByLabelText(/First day/), '2026-07-01')
    await user.type(screen.getByLabelText(/Last day/), '2026-09-30{Enter}')
    await waitFor(() => expect(lastGet(api)).toContain('preset=custom&from=2026-07-01&to=2026-10-01'))
  })
})

describe('keyboard and focus', () => {
  it('moves between the views with Tab and Enter, and focus stays on the button pressed', async () => {
    const { user, api } = await open()
    const merchants = screen.getByRole('button', { name: 'Merchants' })
    merchants.focus()
    await user.keyboard('{Enter}')
    expect(await screen.findByText(/Merchants, Q3 2026/)).not.toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Merchants' }))
    expect(screen.getByRole('button', { name: 'Merchants' }).getAttribute('aria-pressed')).toBe('true')
    expect(api.get.mock.calls.some((c) => String(c[0]).includes('/merchants?'))).toBe(true)
  })

  it('says it is busy while a report loads without disabling anything or losing focus', async () => {
    const api = backend()
    let release: (v: unknown) => void = () => undefined
    const { user } = await open(api)
    api.get.mockImplementationOnce(() => new Promise((resolve) => { release = resolve }))
    const select = screen.getByLabelText('Period')
    await user.selectOptions(select, 'this-month')
    await waitFor(() => expect(select.getAttribute('aria-disabled')).toBe('true'))
    expect(select.hasAttribute('disabled')).toBe(false)
    expect(document.activeElement).toBe(select)
    expect(screen.getByRole('button', { name: 'Summary' }).getAttribute('aria-disabled')).toBe('true')
    release(SUMMARY)
    await waitFor(() => expect(select.getAttribute('aria-disabled')).toBeNull())
  })
})

describe('merchants', () => {
  it('turns a suggestion into an alias on request, never on its own', async () => {
    const { user, api } = await open()
    await user.click(screen.getByRole('button', { name: 'Merchants' }))
    const button = await screen.findByRole('button', { name: 'Show Blue Bottle Coffee as BLUE BOTTLE' })
    expect(api.post).not.toHaveBeenCalled()
    await user.click(button)
    expect(api.post).toHaveBeenCalledWith('/p/wickermoney.reports/aliases', { pattern: 'blue bottle coffee', matchType: 'exact', canonical: 'BLUE BOTTLE' })
    await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/Alias saved/))
  })
})

describe('largest purchases', () => {
  it('asks for the number chosen and whether to leave recurring ones out', async () => {
    const { user, api } = await open()
    await user.click(screen.getByRole('button', { name: 'Largest purchases' }))
    expect(await screen.findByText('Laptop Store')).not.toBeNull()
    await user.selectOptions(screen.getByLabelText('How many'), '20')
    await waitFor(() => expect(lastGet(api)).toContain('limit=20&excludeRecurring=false'))
    await user.click(screen.getByLabelText(/Leave out bills/))
    await waitFor(() => expect(lastGet(api)).toContain('excludeRecurring=true'))
  })
})

describe('setup', () => {
  it('saves an account role and a category role, and says so', async () => {
    const { user, api } = await open()
    await user.click(screen.getByRole('button', { name: 'Setup' }))
    await user.selectOptions(await screen.findByLabelText('Role for Savings'), 'emergency_fund')
    expect(api.put).toHaveBeenCalledWith('/p/wickermoney.reports/account-roles/a1', { role: 'emergency_fund' })
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Savings saved as emergency fund.'))
    await user.selectOptions(screen.getByLabelText('Role for Car loan'), 'debt_payment')
    expect(api.put).toHaveBeenCalledWith('/p/wickermoney.reports/category-roles/c3', { role: 'debt_payment' })
    expect(screen.queryByLabelText('Role for Visa')).toBeNull()
    expect(screen.getByText('Cards, loans and investments cannot have a role')).not.toBeNull()
  })

  it('adds and removes an alias, checking the form first', async () => {
    const { user, api } = await open()
    await user.click(screen.getByRole('button', { name: 'Setup' }))
    await screen.findByLabelText('Role for Savings')
    await user.click(screen.getByRole('button', { name: 'Add alias' }))
    expect(screen.getByText('Enter the name to look for.')).not.toBeNull()
    expect(api.post).not.toHaveBeenCalled()
    await user.type(screen.getAllByLabelText('When the name')[0]!, 'sq *blue')
    await user.type(screen.getByLabelText('Show it as'), 'Blue Bottle')
    await user.click(screen.getByRole('button', { name: 'Add alias' }))
    expect(api.post).toHaveBeenCalledWith('/p/wickermoney.reports/aliases', { pattern: 'sq *blue', matchType: 'contains', canonical: 'Blue Bottle' })

    await user.click(within(screen.getByRole('table', { name: 'Merchant aliases' })).getByRole('button', { name: 'Remove alias for Amazon' }))
    expect(api.del).toHaveBeenCalledWith('/p/wickermoney.reports/aliases/al1')
  })

  it('shows the server\'s reason when an alias is refused, beside the button', async () => {
    const api = backend()
    api.post.mockRejectedValueOnce(new Error('You already have an alias for that.'))
    const { user } = await open(api)
    await user.click(screen.getByRole('button', { name: 'Setup' }))
    await screen.findByLabelText('Role for Savings')
    await user.type(screen.getAllByLabelText('When the name')[0]!, 'amzn')
    await user.type(screen.getByLabelText('Show it as'), 'Amazon')
    await user.click(screen.getByRole('button', { name: 'Add alias' }))
    expect((await screen.findByRole('alert')).textContent).toBe('You already have an alias for that.')
  })
})
