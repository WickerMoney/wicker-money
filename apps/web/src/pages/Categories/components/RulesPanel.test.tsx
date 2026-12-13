import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { api } from '../../../api/client.js'
import type { Rule, RuleCondition } from '../../../models/index.js'
import { makeCategory } from '../../../testing/makeCategory.js'
import { renderWithToasts } from '../../../testing/renderWithToasts.js'
import { makeStatus } from '../../../testing/makeStatus.js'
import { findToast } from '../../../testing/toastTexts.js'
import { RulesPanel } from './RulesPanel.js'

const condition = (id: string, text: string): RuleCondition => ({
  id, condition_type: 'merchant_contains', text_value: text, is_case_sensitive: false,
  direction: null, amount_value: null, amount_min: null, amount_max: null,
})
const rule = (id: string, category_id: string, text: string): Rule =>
  ({ id, category_id, priority: 0, conditions: [condition(`c-${id}`, text)] })

const categories = [
  makeCategory({ id: 'food', name: 'Food' }),
  makeCategory({ id: 'car', name: 'Car', slug: 'car' }),
]
const rules = [rule('r1', 'food', 'KROGER'), rule('r2', 'car', 'SHELL'), rule('r3', 'food', 'ALDI')]

function mount(onChanged = vi.fn(async () => {})) {
  const status = makeStatus()
  renderWithToasts(<RulesPanel rules={rules} categories={categories} status={status} onChanged={onChanged} />)
  return { user: userEvent.setup(), onChanged, status }
}

afterEach(() => { vi.restoreAllMocks() })

describe('RulesPanel', () => {
  it('shows one closed group per category with its rule count, and no rules yet', () => {
    mount()
    expect(screen.getByRole('button', { name: /Food\s*2 rules/ }).getAttribute('aria-expanded')).toBe('false')
    expect(screen.getByRole('button', { name: /Car\s*1 rule$/ })).toBeTruthy()
    expect(screen.queryByRole('table')).toBeNull()
    expect(screen.getByText('3 rules in 2 categories')).toBeTruthy()
  })

  it('previews what a closed group matches, and drops the preview once it is open', async () => {
    const { user } = mount()
    expect(screen.getByText('contains “KROGER”, contains “ALDI”')).toBeTruthy()
    expect(screen.getByText('contains “SHELL”')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: /Car/ }))
    expect(screen.queryByText('contains “SHELL”')).toBeNull()
    expect(screen.getByText('contains “KROGER”, contains “ALDI”')).toBeTruthy()
  })

  it('opens a group to show its rules, and closes it again', async () => {
    const { user } = mount()
    await user.click(screen.getByRole('button', { name: /Food/ }))
    expect(screen.getByText(/Merchant contains 'KROGER'/)).toBeTruthy()
    expect(screen.getByText(/Merchant contains 'ALDI'/)).toBeTruthy()
    expect(screen.queryByText(/Merchant contains 'SHELL'/)).toBeNull()

    await user.click(screen.getByRole('button', { name: /Food/ }))
    expect(screen.queryByRole('table')).toBeNull()
  })

  it('expands and collapses every group', async () => {
    const { user } = mount()
    await user.click(screen.getByRole('button', { name: 'Expand all' }))
    expect(screen.getByText(/Merchant contains 'SHELL'/)).toBeTruthy()
    expect(screen.getByText(/Merchant contains 'KROGER'/)).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Collapse all' }))
    expect(screen.queryByRole('table')).toBeNull()
  })

  it('deletes a rule from an open group and tells the page to reload', async () => {
    const del = vi.spyOn(api, 'del').mockResolvedValue(undefined)
    const { user, onChanged } = mount()
    await user.click(screen.getByRole('button', { name: /Car/ }))
    await user.click(screen.getByRole('button', { name: 'Delete' }))
    await waitFor(() => { expect(onChanged).toHaveBeenCalled() })
    expect(del).toHaveBeenCalledWith('/category-rules/r2')
    expect(await findToast()).toEqual(["Deleted a rule for 'Car'."])
  })

  it('says why in an error toast when the delete is refused', async () => {
    vi.spyOn(api, 'del').mockRejectedValue(new Error('down'))
    const { user, onChanged, status } = mount()
    await user.click(screen.getByRole('button', { name: /Car/ }))
    await user.click(screen.getByRole('button', { name: 'Delete' }))

    expect(await findToast()).toEqual(['Error: down'])
    expect(onChanged).not.toHaveBeenCalled()
    expect(status.show).not.toHaveBeenCalled()
  })

  it('shows the empty state, with no groups, when there are no rules', () => {
    renderWithToasts(<RulesPanel rules={[]} categories={categories} status={makeStatus()} onChanged={vi.fn(async () => {})} />)
    expect(screen.getByText('No rules yet')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Expand all' })).toBeNull()
  })
})
