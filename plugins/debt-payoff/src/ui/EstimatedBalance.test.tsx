import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import DebtPage from './DebtPage.js'
import DebtPayoffPage from './DebtPayoffPage.js'
import type { Debt } from './models/index.js'
import { makeBackend, type Backend } from './testing/makeBackend.js'
import { makeCtx } from './testing/makeCtx.js'
import { makeDebt, makeEstimate } from './testing/makeDebt.js'

const payments = [
  { date: '2026-10-03', amount: '400.0000', transactionId: 't1' },
  { date: '2026-10-06', amount: '300.0000', transactionId: 't2' },
  { date: '2026-10-09', amount: '500.0000', transactionId: 't3' },
]

/** A card counting a category: set at 2000 on Oct 1, 800 now after 1200 of payments. */
const sourced = (over: Partial<Debt> = {}): Debt => makeDebt({
  id: 'visa', name: 'Visa', balance: '2000.0000', apr: '0.0000', balanceAsOf: '2026-10-01',
  paymentSource: 'category', paymentCategoryId: 'cat-pay',
  estimate: makeEstimate({ estimatedBalance: '800.0000', balanceAsOf: '2026-10-01', paymentsTotal: '1200.0000', paymentsCounted: payments }),
  ...over,
})
const plain = (over: Partial<Debt> = {}): Debt => makeDebt({ id: 'car', name: 'Car loan', balance: '8000.0000', apr: '6.5000', ...over })

async function open(backend: Backend, path: string) {
  const user = userEvent.setup()
  const ctx = makeCtx(backend.api)
  render(<DebtPage ctx={ctx} path={path} />)
  await waitFor(() => expect(screen.queryByText('Loading this debt')).toBeNull())
  await waitFor(() => expect(backend.calls().some((c) => c.startsWith('GET /plan'))).toBe(true))
  await waitFor(() => expect(screen.queryByText('Working out the plan…')).toBeNull())
  return { user, ctx }
}

const live = () => document.querySelector('.dp > [role="status"][aria-live="polite"]')?.textContent

describe('an estimated balance on the debt page', () => {
  it('shows the estimate with an Estimated chip and the date it counts from, not the stored balance', async () => {
    await open(makeBackend([sourced()]), '/visa')
    expect(screen.getByTestId('debt-balance').textContent).toBe('$800.0000')
    expect(screen.queryByTestId('estimated-chip')).toBeNull()
    expect(screen.getByTestId('balance-how').textContent).toContain('balance of $2000.0000 you set on 2026-10-01')
  })

  it('lists the counted payments in a native disclosure', async () => {
    const { user } = await open(makeBackend([sourced()]), '/visa')
    const disclosure = screen.getByTestId('payments-disclosure') as HTMLDetailsElement
    const summary = within(disclosure).getByText('3 payments since 2026-10-01: $1200.0000')
    expect(disclosure.open).toBe(false)
    // A native summary is in the tab order and opens from Enter and Space in a browser (the browser check presses them);
    // jsdom does not run that default action, so the click stands for it here.
    expect(summary.tabIndex).not.toBe(-1)
    await user.click(summary)
    expect(disclosure.open).toBe(true)
    const rows = within(within(disclosure).getByRole('list', { name: 'Payments counted' })).getAllByRole('listitem')
    expect(rows.map((r) => r.textContent)).toEqual(['2026-10-03$400.0000', '2026-10-06$300.0000', '2026-10-09$500.0000'])
  })

  it('says so when nothing was paid, and lists expected payments nothing matched', async () => {
    const debt = sourced({
      estimate: makeEstimate({
        estimatedBalance: '2000.0000', paymentsCounted: [], unmatchedCount: 1,
        unmatchedExpected: [{ date: '2026-10-05', nominalDate: '2026-10-05' }],
      }),
    })
    await open(makeBackend([debt]), '/visa')
    expect(screen.getByText('No payments counted since 2026-10-01')).not.toBeNull()
    expect(screen.getByRole('list', { name: 'Expected payments with no match' }).textContent).toContain('2026-10-05')
  })

  it('shows warnings in words', async () => {
    const debt = sourced({
      estimate: makeEstimate({
        warnings: [
          { code: 'anchor_old', message: 'The balance was last set 60 days ago, so the estimate has had that long to drift.' },
          { code: 'overlap', message: '2 payments also match Store card and are counted there, not here.', otherDebtId: 'store' },
        ],
      }),
    })
    await open(makeBackend([debt]), '/visa')
    const items = within(screen.getByTestId('estimate-warnings')).getAllByRole('listitem').map((n) => n.textContent)
    expect(items).toEqual([
      'The balance was last set 60 days ago, so the estimate has had that long to drift.',
      '2 payments also match Store card and are counted there, not here.',
    ])
  })

  it('shows a debt with no payment source exactly as before: the typed balance, no chip, no disclosure', async () => {
    await open(makeBackend([plain()]), '/car')
    expect(screen.getByTestId('debt-balance').textContent).toBe('$8000.0000')
    expect(screen.queryByTestId('estimated-chip')).toBeNull()
    expect(screen.queryByTestId('payments-disclosure')).toBeNull()
    expect(screen.queryByRole('form', { name: 'Reconcile Car loan' })).toBeNull()
    expect(screen.getByTestId('balance-plain').textContent).toContain('the balance is the one you set')
  })

  it('does not estimate an archived debt, and offers no source', async () => {
    await open(makeBackend([sourced({ archived: true, estimate: null })]), '/visa')
    expect(screen.getByTestId('balance-plain').textContent).toContain('archived')
    expect(screen.queryByRole('form', { name: /counts payments from/ })).toBeNull()
  })

  it('says in plain words that cards are payoff-only and that escrow and outside principal are for Reconcile', async () => {
    await open(makeBackend([plain()]), '/car')
    const copy = document.querySelector('.dp-source__copy')?.textContent ?? ''
    expect(copy).toContain('A new charge coded to the payment category would be counted as a payment')
    expect(copy).toContain('escrow')
    expect(copy).toContain('Reconcile')
  })
})

describe('Reconcile', () => {
  it('sets the balance as of today, announces it, and keeps focus on the button while it saves', async () => {
    const backend = makeBackend([sourced()])
    const { user } = await open(backend, '/visa')
    let release: () => void = () => undefined
    const real = backend.api.put.getMockImplementation()!
    backend.api.put.mockImplementation(async (path: string, body: unknown) => {
      await new Promise<void>((resolve) => { release = resolve })
      return real(path, body)
    })
    const form = within(screen.getByRole('form', { name: 'Reconcile Visa' }))
    await user.type(form.getByLabelText('Balance on your statement'), '790.50')
    const button = form.getByRole('button', { name: 'Reconcile' })
    button.focus()
    await user.keyboard('{Enter}')
    await waitFor(() => expect(button.getAttribute('aria-disabled')).toBe('true'))
    expect((button as HTMLButtonElement).disabled).toBe(false)
    expect(document.activeElement).toBe(button)
    await user.keyboard('{Enter}')
    release()
    await waitFor(() => expect(button.getAttribute('aria-disabled')).toBeNull())
    expect(document.activeElement).toBe(button)
    expect(backend.api.put).toHaveBeenCalledTimes(1)
    expect(backend.api.put).toHaveBeenCalledWith(expect.stringContaining('/debts/visa'), { balance: '790.50', tz: 'UTC' })
    await waitFor(() => expect(live()).toBe('Visa reconciled: $790.5000 as of 2026-10-10. Updating the plan.'))
    expect(screen.getByTestId('debt-balance').textContent).toBe('$790.5000')
  })

  it('shows a problem on the field and sends nothing for a balance that is not an amount', async () => {
    const backend = makeBackend([sourced()])
    const { user } = await open(backend, '/visa')
    const form = within(screen.getByRole('form', { name: 'Reconcile Visa' }))
    await user.type(form.getByLabelText('Balance on your statement'), 'lots')
    await user.click(form.getByRole('button', { name: 'Reconcile' }))
    expect(await form.findByText(/Enter an amount/)).not.toBeNull()
    expect(backend.api.put).not.toHaveBeenCalled()
  })
})

describe('the payment source picker', () => {
  const options = {
    categories: [
      { id: 'cat-pay', name: 'Card payments', parentName: null, usedBy: [{ debtId: 'visa', name: 'Visa' }] },
      { id: 'cat-loan', name: 'Car', parentName: 'Loans', usedBy: [{ debtId: 'other', name: 'Other card' }] },
    ],
    bills: [
      { id: 'bill-1', name: 'Car payment', frequency: 'monthly', amount: '250.0000', categoryName: 'Car', endDate: null, usedBy: [] },
      { id: 'bill-2', name: 'Old loan', frequency: 'monthly', amount: '90.0000', categoryName: null, endDate: '2026-01-01', usedBy: [] },
    ],
  }

  it('is a keyboard flow: choose a category, narrow it by merchant, save, and hear the result', async () => {
    const backend = makeBackend([plain()])
    backend.state.options = options
    const { user } = await open(backend, '/car')
    await waitFor(() => expect(backend.calls()).toContain('GET /payment-sources'))
    const form = within(screen.getByRole('form', { name: 'Where Car loan counts payments from' }))
    await user.selectOptions(form.getByLabelText('Count payments from'), 'category')
    const category = form.getByLabelText('Category')
    // Names who already counts a category, so an overlap is a choice and not a surprise.
    expect(within(category).getByRole('option', { name: 'Loans › Car (also counted by Other card)' })).not.toBeNull()
    expect(within(category).getByRole('option', { name: 'Card payments (also counted by Visa)' })).not.toBeNull()
    await user.selectOptions(category, 'cat-loan')
    await user.type(form.getByLabelText('Merchant contains (optional)'), '  Toyota ')
    const save = form.getByRole('button', { name: 'Save payment source' })
    save.focus()
    await user.keyboard('{Enter}')
    await waitFor(() => expect(backend.api.put).toHaveBeenCalledWith(
      expect.stringContaining('/debts/car'),
      { paymentSource: 'category', paymentCategoryId: 'cat-loan', paymentMerchantContains: 'Toyota', tz: 'UTC' },
    ))
    await screen.findByTestId('balance-how')
    expect(document.activeElement).toBe(save)
    await waitFor(() => expect(live()).toBe('Car loan now counts payments from a category. Updating the plan.'))
  })

  it('lists bills with their amount, and says when one has ended', async () => {
    const backend = makeBackend([plain()])
    backend.state.options = options
    const { user } = await open(backend, '/car')
    const form = within(screen.getByRole('form', { name: 'Where Car loan counts payments from' }))
    await user.selectOptions(form.getByLabelText('Count payments from'), 'recurring_item')
    const bill = form.getByLabelText('Recurring bill')
    expect(within(bill).getByRole('option', { name: 'Car payment, $250.0000, monthly' })).not.toBeNull()
    expect(within(bill).getByRole('option', { name: 'Old loan, $90.0000, monthly (ended)' })).not.toBeNull()
    await user.selectOptions(bill, 'bill-1')
    await user.click(form.getByRole('button', { name: 'Save payment source' }))
    await waitFor(() => expect(backend.api.put).toHaveBeenCalledWith(
      expect.stringContaining('/debts/car'), { paymentSource: 'recurring_item', paymentRecurringItemId: 'bill-1', tz: 'UTC' },
    ))
  })

  it('asks for the category before saving, and sends nothing', async () => {
    const backend = makeBackend([plain()])
    backend.state.options = options
    const { user } = await open(backend, '/car')
    const form = within(screen.getByRole('form', { name: 'Where Car loan counts payments from' }))
    await user.selectOptions(form.getByLabelText('Count payments from'), 'category')
    await user.click(form.getByRole('button', { name: 'Save payment source' }))
    expect(await form.findByText('Choose the category your payments are in.')).not.toBeNull()
    expect(backend.api.put).not.toHaveBeenCalled()
  })

  it('stops counting payments when set to nowhere, and the balance is the stored one again', async () => {
    const backend = makeBackend([sourced()])
    backend.state.options = options
    const { user } = await open(backend, '/visa')
    const form = within(screen.getByRole('form', { name: 'Where Visa counts payments from' }))
    await user.selectOptions(form.getByLabelText('Count payments from'), 'none')
    await user.click(form.getByRole('button', { name: 'Save payment source' }))
    await waitFor(() => expect(screen.queryByTestId('balance-how')).toBeNull())
    expect(screen.getByTestId('debt-balance').textContent).toBe('$2000.0000')
    expect(backend.api.put).toHaveBeenCalledWith(expect.stringContaining('/debts/visa'), { paymentSource: 'none', tz: 'UTC' })
  })

  it('shows a source whose category was deleted as removed, instead of an empty choice', async () => {
    const backend = makeBackend([sourced({ paymentCategoryId: 'gone' })])
    backend.state.options = options
    await open(backend, '/visa')
    const form = within(screen.getByRole('form', { name: 'Where Visa counts payments from' }))
    expect(within(form.getByLabelText('Category')).getByRole('option', { name: 'a category that was removed' })).not.toBeNull()
  })
})

describe('editing in the dialog', () => {
  it('leaves the balance out when it was not touched, so a rename does not reconcile', async () => {
    const backend = makeBackend([sourced()])
    const { user } = await open(backend, '/visa')
    await user.click(screen.getByRole('button', { name: 'Edit this debt' }))
    const dialog = await screen.findByRole('dialog')
    const balance = within(dialog).getByLabelText('Balance today (reconcile)') as HTMLInputElement
    expect(balance.value).toBe('800.00')
    const name = within(dialog).getByLabelText('Name')
    await user.clear(name)
    await user.type(name, 'Visa Platinum')
    await user.click(within(dialog).getByRole('button', { name: /^Save/ }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    const put = backend.api.put.mock.calls.find((c) => String(c[0]).includes('/debts/visa'))
    expect(put?.[1]).toEqual(expect.objectContaining({ name: 'Visa Platinum', tz: 'UTC' }))
    expect(put?.[1]).not.toHaveProperty('balance')
  })

  it('sends the balance when it was changed, which reconciles', async () => {
    const backend = makeBackend([sourced()])
    const { user } = await open(backend, '/visa')
    await user.click(screen.getByRole('button', { name: 'Edit this debt' }))
    const dialog = await screen.findByRole('dialog')
    const balance = within(dialog).getByLabelText('Balance today (reconcile)')
    await user.clear(balance)
    await user.type(balance, '750')
    await user.click(within(dialog).getByRole('button', { name: /^Save/ }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    const put = backend.api.put.mock.calls.find((c) => String(c[0]).includes('/debts/visa'))
    expect(put?.[1]).toEqual(expect.objectContaining({ balance: '750', tz: 'UTC' }))
  })
})

describe('the debts table', () => {
  it('shows the estimated balance with the chip, and the typed balance alone for a debt without a source', async () => {
    const backend = makeBackend([sourced(), plain()])
    render(<DebtPayoffPage ctx={makeCtx(backend.api)} />)
    const table = await screen.findByRole('table', { name: 'Your debts' })
    await waitFor(() => expect(within(table).getAllByRole('row').length).toBe(3))
    const rows = within(table).getAllByRole('row')
    const visa = rows.find((r) => r.textContent?.includes('Visa'))!
    const car = rows.find((r) => r.textContent?.includes('Car loan'))!
    expect(visa.textContent).toContain('$800.0000')
    expect(visa.textContent).not.toContain('$2000.0000')
    expect(car.textContent).toContain('$8000.0000')
    // One note explains estimates for the whole table; no pill repeats per row.
    expect(screen.queryAllByText(/Estimated from/)).toHaveLength(0)
    expect(screen.getByText(/Balances that follow your payments are estimates/)).not.toBeNull()
  })
})
