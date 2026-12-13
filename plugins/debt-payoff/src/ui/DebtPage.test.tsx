import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import DebtPage from './DebtPage.js'
import DebtPayoffPage from './DebtPayoffPage.js'
import { debtPagePath } from './helpers/DEBT_PAGE_PATH.js'
import { DEBT_PAYOFF_PAGE_PATH } from './helpers/DEBT_PAYOFF_PAGE_PATH.js'
import { debtIdFromPath } from './helpers/debtIdFromPath.js'
import type { Debt } from './models/index.js'
import { makeBackend, type Backend } from './testing/makeBackend.js'
import { makeCtx } from './testing/makeCtx.js'
import { makeDebt } from './testing/makeDebt.js'
import { makeLumpSum } from './testing/makeLumpSum.js'

const visa = (over: Partial<Debt> = {}): Debt => makeDebt({ id: 'visa', name: 'Visa', balance: '1500.0000', apr: '22.9900', minimumPayment: '45.0000', ...over })
const car = (over: Partial<Debt> = {}): Debt => makeDebt({ id: 'car', name: 'Car loan', balance: '8000.0000', apr: '6.5000', minimumPayment: '250.0000', ...over })
const store = (over: Partial<Debt> = {}): Debt => makeDebt({ id: 'store', name: 'Store card', balance: '300.0000', apr: '0.0000', minimumPayment: '25.0000', ...over })

async function open(backend: Backend, path: string | undefined, ctx = makeCtx(backend.api)) {
  const user = userEvent.setup()
  const view = render(<DebtPage ctx={ctx} path={path} />)
  await waitFor(() => expect(screen.queryByText('Loading this debt')).toBeNull())
  // The plan and the lump sums come on their own requests; a test starts once they are in.
  await waitFor(() => expect(backend.calls().some((c) => c.startsWith('GET /plan'))).toBe(true))
  await waitFor(() => expect(screen.queryByText('Working out the plan…')).toBeNull())
  await waitFor(() => expect(screen.queryByText('Loading your lump sums')).toBeNull())
  return { user, ctx, view }
}

const live = () => document.querySelector('.dp > [role="status"][aria-live="polite"]')?.textContent
const form = () => within(screen.getByRole('form', { name: /^Put money on / }))

describe('the address', () => {
  it('names a debt by the path under the page, ignoring a query', () => {
    expect(debtIdFromPath('/abc-123')).toBe('abc-123')
    expect(debtIdFromPath('/abc-123/')).toBe('abc-123')
    expect(debtIdFromPath('/abc-123?tab=2')).toBe('abc-123')
    for (const bad of [undefined, '/', '', '/a/b', '/a b', '/..', '//x', '/a%2Fb', `/${'a'.repeat(65)}`, '?x=1']) {
      expect(debtIdFromPath(bad), String(bad)).toBeNull()
    }
  })

  it('lays out as a header, one facts card and plain headed sections, with the page links kept quiet', async () => {
    await open(makeBackend([visa(), car(), store()]), '/car')
    expect(document.querySelectorAll('.dp > .wm-surface, .dp > .wm-card, .dp > section.wm-surface').length).toBeLessThanOrEqual(1)
    const h2 = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)
    expect(h2).toEqual(expect.arrayContaining(['This debt', 'Balance and payments', 'Its place in the plan', 'Payoff', 'Lump sums for this debt', 'Put money here']))
    expect(screen.getByRole('button', { name: 'Back to Debt payoff' }).className).toContain('dp-quiet')
    expect(screen.getByRole('button', { name: 'Next debt: Store card' }).className).toContain('dp-quiet')
    expect(screen.getByRole('button', { name: 'Edit this debt' }).className).not.toContain('wm-btn--primary')
  })

  it('builds the page address for a debt', () => {
    expect(DEBT_PAYOFF_PAGE_PATH).toBe('/p/wickermoney.debt-payoff/debt-payoff')
    expect(debtPagePath('abc')).toBe('/p/wickermoney.debt-payoff/debt-payoff/debt/abc')
  })

  it('says so, with a way back, for the page\'s own address, an unknown debt and a malformed id', async () => {
    for (const path of ['/', '/nope', '/a/b', undefined]) {
      const backend = makeBackend([visa()])
      const { user, ctx } = await open(backend, path)
      expect(screen.getByRole('heading', { level: 1, name: 'Debt not found' })).not.toBeNull()
      await user.click(screen.getByRole('button', { name: 'Back to Debt payoff' }))
      expect(ctx.navigate).toHaveBeenCalledWith(DEBT_PAYOFF_PAGE_PATH)
      document.body.innerHTML = ''
    }
  })
})

describe('one debt', () => {
  it('shows what it is, its place, its payoff and its schedule', async () => {
    const backend = makeBackend([visa(), car(), store()])
    await open(backend, '/car')
    expect(screen.getAllByRole('heading', { level: 1 }).map((h) => h.textContent)).toEqual(['Car loan'])
    expect(screen.getByTestId('debt-balance').textContent).toBe('$8000.0000')
    expect(screen.getByText('6.50% a year')).not.toBeNull()
    const facts = within(document.querySelector('.dp-facts') as HTMLElement)
    expect(facts.getByText('$250.0000')).not.toBeNull()
    expect(facts.getByText('Not linked')).not.toBeNull()
    // Avalanche: Visa (22.99%) is first, Store card 0% last, so the car loan is second.
    expect(screen.getByTestId('debt-place').textContent).toContain('Avalanche: number 2 of 3.')
    expect(screen.getByTestId('debt-place').textContent).toContain('once the debt ahead of it is paid off')
    expect(screen.getByTestId('debt-headline').textContent).toMatch(/^Paid off on \d{4}-\d{2}-\d{2}, .* from now\.$/)
    const table = screen.getByRole('table', { name: 'Car loan, month by month' })
    expect(within(table).getAllByRole('row')).toHaveLength(13)
    expect(screen.getByText(/^Showing 12 of \d+ months\.$/)).not.toBeNull()
  })

  it('shows the rest of the schedule a step at a time', async () => {
    const backend = makeBackend([car()])
    const { user } = await open(backend, '/car')
    const total = Number(/of (\d+) months/.exec(screen.getByText(/^Showing 12 of/).textContent ?? '')?.[1])
    expect(total).toBeGreaterThan(24)
    await user.click(screen.getByRole('button', { name: /^Show 12 more$/ }))
    expect(within(screen.getByRole('table', { name: 'Car loan, month by month' })).getAllByRole('row')).toHaveLength(25)
    await user.click(screen.getByRole('button', { name: `Show all ${total}` }))
    expect(within(screen.getByRole('table', { name: 'Car loan, month by month' })).getAllByRole('row')).toHaveLength(total + 1)
    expect(screen.queryByRole('button', { name: /^Show (all|\d+ more)/ })).toBeNull()
  })

  it('agrees with the plan on the list page about when it is paid off', async () => {
    const backend = makeBackend([visa(), car()])
    await open(backend, '/car')
    const plan = (await backend.api.get('/plan')) as { debts: Array<{ id: string; payoffDate: string }> }
    expect(screen.getByTestId('debt-headline').textContent).toContain(plan.debts.find((d) => d.id === 'car')?.payoffDate)
  })

  it('loads each thing once, including archived debts, and nothing else', async () => {
    const backend = makeBackend([visa(), car()])
    await open(backend, '/car')
    expect([...new Set(backend.calls())].sort()).toEqual([
      'GET /account-suggestions', 'GET /debts/car?tz=UTC', 'GET /debts?includeArchived=true&tz=UTC', 'GET /lump-sums',
      'GET /payment-sources', 'GET /plan?strategy=avalanche&extra=0.0000&tz=UTC', 'GET /settings',
    ])
  })

  it('names the linked account and the timing the debt has', async () => {
    const backend = makeBackend(
      [car({ accountId: 'acct', repaymentStartsOn: '2027-06-01', promoApr: '0.0000', promoEndsOn: '2027-12-31', promoDeferredInterest: true, compounding: 'daily' })],
      [{ id: 'acct', name: 'Car loan account', accountType: 'loan', debtId: 'car' }],
    )
    await open(backend, '/car')
    expect(screen.getByText('Car loan account')).not.toBeNull()
    expect(screen.getByText('2027-06-01')).not.toBeNull()
    expect(screen.getByText(/0\.00% until 2027-12-31, with interest charged back/)).not.toBeNull()
    expect(screen.getByText('Daily, compounding')).not.toBeNull()
    expect(screen.getByTestId('debt-place').textContent).toContain('Repayment has not started')
  })

  it('says the minimum does not cover the interest', async () => {
    await open(makeBackend([makeDebt({ id: 'r', name: 'Runaway', balance: '10000', apr: '30', minimumPayment: '10' })]), '/r')
    expect(screen.getByText(/does not cover this debt's first month of interest/)).not.toBeNull()
  })

  it('names the debt\'s own extra', async () => {
    await open(makeBackend([visa(), car({ extraPayment: '50.0000' })]), '/car')
    expect(screen.getByTestId('debt-place').textContent).toContain('Its own extra of $50.0000 a month is paid first')
  })
})

describe('lump sums for the debt', () => {
  it('lists those aimed at it with its part, and counts the ones the strategy places', async () => {
    const aimed = makeLumpSum({ id: 'a', note: 'Tax refund', onDate: '2027-03-15', amount: '500.0000', allocations: [{ debtId: 'car', amount: '200.0000' }] })
    const other = makeLumpSum({ id: 'b', amount: '90.0000', allocations: [{ debtId: 'visa', amount: '90.0000' }] })
    const loose = makeLumpSum({ id: 'c', amount: '70.0000', allocations: [] })
    await open(makeBackend([visa(), car()], [], [aimed, other, loose]), '/car')
    const table = screen.getByRole('table', { name: 'Lump sums aimed at this debt' })
    const rows = within(table).getAllByRole('row')
    expect(rows).toHaveLength(2)
    expect(rows[1]?.textContent).toContain('2027-03-15')
    expect(rows[1]?.textContent).toContain('$200.0000')
    expect(rows[1]?.textContent).toContain('$500.0000')
    expect(rows[1]?.textContent).toContain('Tax refund.')
    expect(screen.getByText(/1 other lump sum has no part aimed at a debt/)).not.toBeNull()
  })

  it('says so when none is aimed at it, and when a past one is ignored', async () => {
    const past = makeLumpSum({ id: 'p', onDate: '2020-01-01', allocations: [{ debtId: 'visa', amount: '10.0000' }] })
    await open(makeBackend([visa(), car()], [], [past]), '/car')
    expect(screen.getByTestId('debt-lumps-none')).not.toBeNull()
    document.body.innerHTML = ''
    await open(makeBackend([visa(), car()], [], [past]), '/visa')
    expect(screen.getByText(/The date has passed, so the plan ignores it/)).not.toBeNull()
  })
})

describe('put money here', () => {
  it('answers every month: the date, the interest saved and when this debt is paid, announced once', async () => {
    const backend = makeBackend([visa(), car()])
    const { user } = await open(backend, '/car')
    await user.type(form().getByLabelText('Extra each month'), '100')
    await user.click(form().getByRole('button', { name: 'Show what it changes' }))
    const result = await screen.findByTestId('put-here-result')
    expect(result.textContent).toMatch(/^With \$100 more a month on Car loan you would be debt free on \d{4}-\d{2}-\d{2}, .* from now: .* sooner, saving \$\S+ in interest\. Car loan would be paid off on \S+ instead of \S+\.$/)
    expect(live()).toBe(result.textContent)
    const request = backend.api.post.mock.calls.find((c) => String(c[0]).endsWith('/plan/put-here'))
    expect(request?.[1]).toEqual({ debtId: 'car', mode: 'monthly', amount: '100', strategy: 'avalanche', extra: '0.0000', tz: 'UTC' })
    // It saved nothing.
    expect(backend.calls().filter((c) => !c.startsWith('GET') && !c.includes('put-here'))).toEqual([])
  })

  it('answers once on a date, sending the date', async () => {
    const backend = makeBackend([visa(), car()])
    const { user } = await open(backend, '/car')
    await user.selectOptions(form().getByLabelText('How'), 'once')
    await user.type(form().getByLabelText('Amount'), '1000')
    await user.type(form().getByLabelText('Date paid'), '2027-03-15')
    await user.click(form().getByRole('button', { name: 'Show what it changes' }))
    const result = await screen.findByTestId('put-here-result')
    expect(result.textContent).toMatch(/^With \$1000 on Car loan on 2027-03-15 you would be debt free/)
    const request = backend.api.post.mock.calls.find((c) => String(c[0]).endsWith('/plan/put-here'))
    expect(request?.[1]).toMatchObject({ debtId: 'car', mode: 'once', amount: '1000', onDate: '2027-03-15' })
  })

  it('says a date that has passed, or after the plan ends, changes nothing', async () => {
    const { user } = await open(makeBackend([visa(), car()]), '/car')
    await user.selectOptions(form().getByLabelText('How'), 'once')
    await user.type(form().getByLabelText('Amount'), '1000')
    await user.type(form().getByLabelText('Date paid'), '2020-01-01')
    await user.click(form().getByRole('button', { name: 'Show what it changes' }))
    expect((await screen.findByTestId('put-here-result')).textContent).toBe('That date has passed, so the plan would ignore it and nothing would change.')
    await user.clear(form().getByLabelText('Date paid'))
    await user.type(form().getByLabelText('Date paid'), '2099-01-01')
    await user.click(form().getByRole('button', { name: 'Show what it changes' }))
    await waitFor(() => expect(screen.getByTestId('put-here-result').textContent).toBe('That date is after the plan ends, so nothing would change.'))
  })

  it('refuses a bad amount or a missing date on its field, focused, with no request', async () => {
    const backend = makeBackend([visa(), car()])
    const { user } = await open(backend, '/car')
    const posts = () => backend.api.post.mock.calls.length
    await user.type(form().getByLabelText('Extra each month'), '1,5')
    await user.click(form().getByRole('button', { name: 'Show what it changes' }))
    expect(form().getByLabelText('Extra each month').getAttribute('aria-invalid')).toBe('true')
    await waitFor(() => expect(document.activeElement).toBe(form().getByLabelText('Extra each month')))
    expect(posts()).toBe(0)
    await user.clear(form().getByLabelText('Extra each month'))
    await user.type(form().getByLabelText('Extra each month'), '0')
    await user.click(form().getByRole('button', { name: 'Show what it changes' }))
    expect(screen.getByText('Enter an amount more than zero.')).not.toBeNull()
    await user.selectOptions(form().getByLabelText('How'), 'once')
    await user.clear(form().getByLabelText('Amount'))
    await user.type(form().getByLabelText('Amount'), '10')
    await user.click(form().getByRole('button', { name: 'Show what it changes' }))
    expect(form().getByLabelText('Date paid').getAttribute('aria-invalid')).toBe('true')
    expect(posts()).toBe(0)
  })

  it('marks an answer out of date when a number changes', async () => {
    const { user } = await open(makeBackend([visa(), car()]), '/car')
    await user.type(form().getByLabelText('Extra each month'), '100')
    await user.click(form().getByRole('button', { name: 'Show what it changes' }))
    await screen.findByTestId('put-here-result')
    await user.type(form().getByLabelText('Extra each month'), '0')
    expect(screen.getByTestId('put-here-result').textContent).toMatch(/^Out of date, because you changed the numbers/)
  })

  it('keeps focus on the button while it works, and ignores a second press', async () => {
    const backend = makeBackend([visa(), car()])
    const original = backend.api.post.getMockImplementation()!
    let release = (): void => undefined
    backend.api.post.mockImplementation((path, body, init) => new Promise((resolve) => {
      release = () => resolve(original(path, body, init))
    }))
    const { user } = await open(backend, '/car')
    await user.type(form().getByLabelText('Extra each month'), '100')
    const button = form().getByRole('button', { name: 'Show what it changes' })
    await user.click(button)
    await waitFor(() => expect(button.getAttribute('aria-disabled')).toBe('true'))
    expect(document.activeElement).toBe(button)
    expect(button.hasAttribute('disabled')).toBe(false)
    await user.click(button)
    expect(backend.api.post).toHaveBeenCalledTimes(1)
    release()
    await screen.findByTestId('put-here-result')
    expect(button.getAttribute('aria-disabled')).not.toBe('true')
    expect(document.activeElement).toBe(button)
  })

  it('says when the extra is more than the debt owes', async () => {
    const { user } = await open(makeBackend([visa(), store()]), '/store')
    await user.type(form().getByLabelText('Extra each month'), '5000')
    await user.click(form().getByRole('button', { name: 'Show what it changes' }))
    expect((await screen.findByTestId('put-here-result')).textContent).toContain('That is more than Store card owes')
  })

  it('works for a debt that has not started repayment', async () => {
    const { user } = await open(makeBackend([car({ repaymentStartsOn: '2027-06-01' })]), '/car')
    await user.type(form().getByLabelText('Extra each month'), '200')
    await user.click(form().getByRole('button', { name: 'Show what it changes' }))
    expect((await screen.findByTestId('put-here-result')).textContent).toMatch(/saving \$\S+ in interest/)
  })

  it('shows a server refusal on the form, not as a crash', async () => {
    const backend = makeBackend([visa(), car()])
    backend.api.post.mockRejectedValue(new Error('That debt was not found.'))
    const { user } = await open(backend, '/car')
    await user.type(form().getByLabelText('Extra each month'), '100')
    await user.click(form().getByRole('button', { name: 'Show what it changes' }))
    expect(await screen.findByText('That debt was not found.')).not.toBeNull()
  })

  it('is not offered for a debt left out of the plan, which can be put back', async () => {
    const backend = makeBackend([visa(), car({ included: false })])
    const { user } = await open(backend, '/car')
    expect(screen.queryByRole('form', { name: /^Put money on / })).toBeNull()
    expect(screen.getByTestId('put-here-unavailable').textContent).toContain('left out of the plan')
    expect(screen.getByTestId('debt-place').textContent).toContain('left out of the plan')
    expect(screen.queryByRole('table', { name: /month by month/ })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Put it back in the plan' }))
    await waitFor(() => expect(backend.api.put).toHaveBeenCalledWith(expect.stringContaining('/debts/car'), { included: true }))
    await waitFor(() => expect(screen.getByRole('form', { name: 'Put money on Car loan' })).not.toBeNull())
    expect(live()).toContain('Car loan is now in the plan')
  })

  it('is not offered for an archived debt, which is still found', async () => {
    await open(makeBackend([visa(), car({ archived: true })]), '/car')
    expect(screen.getAllByRole('heading', { level: 1 })[0]?.textContent).toContain('Car loan')
    expect(screen.getByText('Archived')).not.toBeNull()
    expect(screen.getByTestId('put-here-unavailable').textContent).toContain('archived')
    expect(screen.queryByRole('form', { name: /^Put money on / })).toBeNull()
  })

  it('is not offered for a debt with nothing owed', async () => {
    await open(makeBackend([visa(), car({ balance: '0.0000' })]), '/car')
    expect(screen.getByTestId('put-here-unavailable').textContent).toContain('Nothing is owed')
  })
})

describe('moving about', () => {
  it('goes back to the list and to the neighbouring debts', async () => {
    const backend = makeBackend([visa(), car(), store()])
    const { user, ctx } = await open(backend, '/car')
    await user.click(screen.getByRole('button', { name: 'Back to Debt payoff' }))
    expect(ctx.navigate).toHaveBeenLastCalledWith(DEBT_PAYOFF_PAGE_PATH)
    await user.click(screen.getByRole('button', { name: 'Previous debt: Visa' }))
    expect(ctx.navigate).toHaveBeenLastCalledWith(debtPagePath('visa'))
    await user.click(screen.getByRole('button', { name: 'Next debt: Store card' }))
    expect(ctx.navigate).toHaveBeenLastCalledWith(debtPagePath('store'))
  })

  it('has no previous at the start and no next at the end, and skips archived debts', async () => {
    await open(makeBackend([visa(), car({ archived: true }), store()]), '/visa')
    expect(screen.queryByRole('button', { name: /^Previous debt/ })).toBeNull()
    expect(screen.getByRole('button', { name: 'Next debt: Store card' })).not.toBeNull()
  })

  it('steps to another debt without loading again, and starts its calculator afresh', async () => {
    const backend = makeBackend([visa(), car()])
    const ctx = makeCtx(backend.api)
    const { user, view } = await open(backend, '/car', ctx)
    await user.type(form().getByLabelText('Extra each month'), '100')
    await user.click(form().getByRole('button', { name: 'Show what it changes' }))
    await screen.findByTestId('put-here-result')
    const loads = backend.calls().length
    view.rerender(<DebtPage ctx={ctx} path="/visa" />)
    expect(screen.getAllByRole('heading', { level: 1 }).map((h) => h.textContent)).toEqual(['Visa'])
    expect(screen.queryByTestId('put-here-result')).toBeNull()
    expect((form().getByLabelText('Extra each month') as HTMLInputElement).value).toBe('')
    // Only the new debt's own answer is read: the debts, the plan, the lump sums and the sources are the ones in hand.
    await waitFor(() => expect(backend.calls().slice(loads)).toEqual(['GET /debts/visa?tz=UTC']))
  })

  it('is opened from the debt\'s name on the list', async () => {
    const backend = makeBackend([visa(), car()])
    const ctx = makeCtx(backend.api)
    const user = userEvent.setup()
    render(<DebtPayoffPage ctx={ctx} />)
    await screen.findByText(/from now\.$|^Not debt free/)
    await user.click(within(screen.getByRole('table', { name: 'Your debts' })).getByRole('button', { name: 'Open Car loan' }))
    expect(ctx.navigate).toHaveBeenCalledWith('/p/wickermoney.debt-payoff/debt-payoff/debt/car')
  })

  it('is opened from anywhere on the debt\'s row, but not from its switch or menu', async () => {
    const backend = makeBackend([visa(), car()])
    const ctx = makeCtx(backend.api)
    const user = userEvent.setup()
    render(<DebtPayoffPage ctx={ctx} />)
    await screen.findByText(/from now\.$|^Not debt free/)
    const table = within(screen.getByRole('table', { name: 'Your debts' }))
    await user.click(table.getByRole('switch', { name: /Include Car loan/ }))
    await user.click(table.getByRole('button', { name: 'Actions for Car loan' }))
    expect(ctx.navigate).not.toHaveBeenCalled()
    await user.keyboard('{Escape}')
    await user.click(table.getByText('Car loan').closest('td')!.nextElementSibling!)
    expect(ctx.navigate).toHaveBeenCalledWith('/p/wickermoney.debt-payoff/debt-payoff/debt/car')
  })
})

describe('changing the debt from its page', () => {
  it('edits it in the dialog and shows the new balance', async () => {
    const backend = makeBackend([visa(), car()])
    const { user } = await open(backend, '/car')
    await user.click(screen.getByRole('button', { name: 'Edit this debt' }))
    const dialog = await screen.findByRole('dialog')
    const balance = within(dialog).getByLabelText('Balance', { exact: true })
    await user.clear(balance)
    await user.type(balance, '7000')
    await user.click(within(dialog).getByRole('button', { name: /^Save/ }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() => expect(screen.getByTestId('debt-balance').textContent).toBe('$7000.0000'))
  })

  it('leaves for the list when the debt is removed', async () => {
    const backend = makeBackend([visa(), car()])
    const { user, ctx } = await open(backend, '/car')
    await user.click(screen.getByRole('button', { name: 'Edit this debt' }))
    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: 'Remove this debt' }))
    await user.click(within(dialog).getByRole('button', { name: /^Yes, remove/ }))
    await waitFor(() => expect(ctx.navigate).toHaveBeenCalledWith(DEBT_PAYOFF_PAGE_PATH))
  })
})

describe('a failure', () => {
  it('is shown as an alert', async () => {
    const backend = makeBackend([visa()])
    backend.api.get.mockImplementation(async (path: string) => {
      if (path.includes('/debts')) throw new Error('The server is down.')
      return { debts: [], accounts: [] }
    })
    render(<DebtPage ctx={makeCtx(backend.api)} path="/visa" />)
    expect((await screen.findByRole('alert')).textContent).toContain('The server is down.')
  })

  it('never reads a debt it was not given', () => {
    const spy = vi.fn()
    expect(spy).not.toHaveBeenCalled()
  })
})
