import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { api } from '../../api/client.js'
import { makeAccount } from '../../testing/makeAccount.js'
import { renderWithToasts } from '../../testing/renderWithToasts.js'
import { findToast, toastTexts } from '../../testing/toastTexts.js'
import { AccountsPage } from './AccountsPage.js'

afterEach(() => { vi.restoreAllMocks() })

const checking = makeAccount({ id: 'chk', name: 'Checking' })
const savings = makeAccount({ id: 'sav', name: 'Savings', accountType: 'savings', spendable: false })

function serve(accounts = [checking, savings]) {
  return vi.spyOn(api, 'get').mockImplementation(async (path: string) => {
    if (path.startsWith('/accounts/') && path.endsWith('/usage')) return { total: 0, by: [], unreadable: [] } as never
    return accounts as never
  })
}

describe('the Accounts page', () => {
  it('keeps a failed load in the page banner, which is for load failures only', async () => {
    vi.spyOn(api, 'get').mockRejectedValue(new Error('The server is down.'))
    renderWithToasts(<AccountsPage />)

    expect((await screen.findByRole('alert')).textContent).toBe('The server is down.')
    expect(toastTexts()).toEqual([])
  })

  it('says an archive happened in a toast and leaves the banner empty', async () => {
    serve()
    vi.spyOn(api, 'post').mockResolvedValue({})
    const user = userEvent.setup()
    renderWithToasts(<AccountsPage />)
    const row = (await screen.findByText('Checking')).closest('tr, li, [role="row"], .tbl-card') as HTMLElement
    await user.click(within(row).getByRole('button', { name: /^Actions for / }))
    await user.click(screen.getByRole('menuitem', { name: 'Archive' }))

    expect(await findToast("Archived 'Checking'.")).toHaveLength(1)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('names the account in a toast when it is deleted with nothing on it', async () => {
    serve()
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    vi.spyOn(api, 'del').mockResolvedValue(undefined)
    const user = userEvent.setup()
    renderWithToasts(<AccountsPage />)
    const row = (await screen.findByText('Savings')).closest('tr, li, [role="row"], .tbl-card') as HTMLElement
    await user.click(within(row).getByRole('button', { name: /^Actions for / }))
    await user.click(screen.getByRole('menuitem', { name: 'Delete' }))

    expect(await findToast()).toEqual(["Deleted account 'Savings'."])
  })

  it('raises the add toast once the dialog has closed', async () => {
    serve()
    vi.spyOn(api, 'post').mockResolvedValue({})
    const user = userEvent.setup()
    renderWithToasts(<AccountsPage />)
    await screen.findByText('Checking')

    await user.click(screen.getAllByRole('button', { name: 'Add account' })[0] as HTMLElement)
    const dialog = await screen.findByRole('dialog')
    await user.type(within(dialog).getByLabelText('Name'), 'Holiday')
    await user.click(within(dialog).getByRole('button', { name: 'Add account' }))

    expect(await findToast()).toEqual(["Added account 'Holiday'."])
    await waitFor(() => { expect(screen.queryByRole('dialog')).toBeNull() })
  })

  it('totals assets and debts above the list, in the accounts\' one currency', async () => {
    serve([
      makeAccount({ id: 'a', name: 'Checking', balance: '100.00' }),
      makeAccount({ id: 'b', name: 'Visa', accountType: 'credit_card', balance: '-40.00' }),
    ])
    renderWithToasts(<AccountsPage />)
    const totals = await screen.findByRole('group', { name: 'Totals' })
    expect(within(totals).getByText('Assets').nextElementSibling?.textContent).toMatch(/100\.00/)
    expect(within(totals).getByText('Debts').nextElementSibling?.textContent).toMatch(/40\.00/)
  })

  it('leaves the totals out when accounts use different currencies', async () => {
    serve([makeAccount({ id: 'a', name: 'Checking' }), makeAccount({ id: 'b', name: 'Euro', currencyCode: 'EUR' })])
    renderWithToasts(<AccountsPage />)
    await screen.findByText('Euro')
    expect(screen.queryByRole('group', { name: 'Totals' })).toBeNull()
  })

  it('marks the usual currency and an empty buffer so a phone card can drop those lines', async () => {
    serve([
      makeAccount({ id: 'a', name: 'Checking', bufferAmount: '0.00' }),
      makeAccount({ id: 'b', name: 'Main', accountType: 'savings', bufferAmount: '50.00' }),
      makeAccount({ id: 'c', name: 'Euro', currencyCode: 'EUR', accountType: 'investment' }),
    ])
    renderWithToasts(<AccountsPage />)
    const usd = (await screen.findByText('Checking')).closest('tr') as HTMLElement
    expect(usd.querySelector('td[data-col="currency"] .acct-default')).not.toBeNull()
    expect(usd.querySelector('td[data-col="buffer"] .acct-na')).not.toBeNull()
    const funded = screen.getByText('Main').closest('tr') as HTMLElement
    expect(funded.querySelector('td[data-col="buffer"] .acct-na')).toBeNull()
    const eur = screen.getByText('Euro').closest('tr') as HTMLElement
    expect(eur.querySelector('td[data-col="currency"] .acct-default')).toBeNull()
  })
})
