import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  Amount, Chip, Disclosure, Help, PageHeader, RowMenu, Segmented, Switch, Tabs, amountTone, tabPanelProps, withTrueMinus,
} from './index.js'

afterEach(cleanup)

describe('amountTone', () => {
  it('colours only money coming in', () => {
    expect(amountTone('1850.00')).toBe('income')
    expect(amountTone('+12')).toBe('income')
    expect(amountTone('-84.12')).toBe('neutral')
    expect(amountTone('0.00')).toBe('neutral')
    expect(amountTone('')).toBe('neutral')
  })
})

describe('withTrueMinus', () => {
  it('swaps the hyphen for a minus sign, before or after the currency symbol', () => {
    expect(withTrueMinus('-$84.12')).toBe('−$84.12')
    expect(withTrueMinus('$-84.12')).toBe('$−4.12'.replace('4.12', '84.12'))
  })
  it('leaves anything else alone', () => {
    expect(withTrueMinus('$84.12')).toBe('$84.12')
    expect(withTrueMinus('2026-10-22')).toBe('2026-10-22')
  })
})

describe('Amount', () => {
  it('is plain text by default, with a true minus', () => {
    const { container } = render(<Amount value="-$84.12" />)
    const el = container.querySelector('.wm-amount')
    expect(el?.textContent).toBe('−$84.12')
    expect(el?.className).not.toContain('--')
  })
  it('takes the income colour and an optional plus sign', () => {
    const { container } = render(<Amount value="$1,850.00" tone="income" signed />)
    const el = container.querySelector('.wm-amount')
    expect(el?.textContent).toBe('+$1,850.00')
    expect(el?.className).toContain('wm-amount--income')
  })
  it('does not add a plus to an amount that already has a sign', () => {
    render(<Amount value="+$5.00" tone="income" signed />)
    expect(screen.getByText('+$5.00')).toBeDefined()
  })
  it('has an over tone for budgets', () => {
    const { container } = render(<Amount value="$60.18" tone="over" />)
    expect(container.querySelector('.wm-amount--over')).not.toBeNull()
  })
})

describe('PageHeader', () => {
  it('renders the title as the page heading, with a subtitle and actions', () => {
    render(<PageHeader title="Budgets" subtitle="November 2026" actions={<button type="button">Add line</button>} />)
    expect(screen.getByRole('heading', { level: 1, name: 'Budgets' })).toBeDefined()
    expect(screen.getByText('November 2026')).toBeDefined()
    expect(screen.getByRole('button', { name: 'Add line' })).toBeDefined()
  })

  it('shows a control beside the title, inside the heading row but outside the heading', () => {
    render(<PageHeader title="Budgets" titleAside={<button type="button">Next month</button>} />)
    const heading = screen.getByRole('heading', { level: 1, name: 'Budgets' })
    expect(heading.nextElementSibling?.textContent).toBe('Next month')
  })
})

function TabsHarness({ onChange }: { readonly onChange?: (id: string) => void }) {
  const [value, setValue] = useState('all')
  return (
    <>
      <Tabs
        label="Views" idPrefix="tx" value={value}
        items={[{ id: 'all', label: 'All', count: 10 }, { id: 'unc', label: 'Uncategorized', count: 3 }, { id: 'sug', label: 'Suggested' }]}
        onChange={(id) => { setValue(id); onChange?.(id) }}
      />
      <div {...tabPanelProps('tx', value)}>panel {value}</div>
    </>
  )
}

describe('Tabs', () => {
  it('marks the selected tab and puts only it in the Tab order', () => {
    render(<TabsHarness />)
    const tabs = screen.getAllByRole('tab')
    expect(tabs.map((t) => t.getAttribute('aria-selected'))).toEqual(['true', 'false', 'false'])
    expect(tabs.map((t) => t.getAttribute('tabindex'))).toEqual(['0', '-1', '-1'])
    expect(tabs[0]?.textContent).toBe('All 10')
  })
  it('moves and selects with the arrow keys, wrapping, and Home and End', () => {
    const onChange = vi.fn()
    render(<TabsHarness onChange={onChange} />)
    const list = screen.getByRole('tablist', { name: 'Views' })
    fireEvent.keyDown(list, { key: 'ArrowRight' })
    expect(onChange).toHaveBeenLastCalledWith('unc')
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: /Uncategorized/ }))
    fireEvent.keyDown(list, { key: 'End' })
    expect(onChange).toHaveBeenLastCalledWith('sug')
    fireEvent.keyDown(list, { key: 'ArrowRight' })
    expect(onChange).toHaveBeenLastCalledWith('all')
    fireEvent.keyDown(list, { key: 'ArrowLeft' })
    expect(onChange).toHaveBeenLastCalledWith('sug')
    fireEvent.keyDown(list, { key: 'Home' })
    expect(onChange).toHaveBeenLastCalledWith('all')
  })
  it('names its panel from the tab', () => {
    render(<TabsHarness />)
    const panel = screen.getByRole('tabpanel')
    expect(panel.getAttribute('aria-labelledby')).toBe('tx-tab-all')
    expect(screen.getByRole('tab', { name: /All/ }).getAttribute('aria-controls')).toBe(panel.id)
  })
  it('selects on click', () => {
    const onChange = vi.fn()
    render(<TabsHarness onChange={onChange} />)
    fireEvent.click(screen.getByRole('tab', { name: /Uncategorized/ }))
    expect(onChange).toHaveBeenCalledWith('unc')
  })
})

describe('Segmented', () => {
  const items = [{ id: 'a', label: 'Avalanche' }, { id: 'b', label: 'Snowball' }, { id: 'c', label: 'Custom order' }]
  it('is a radio group with one checked item in the Tab order', () => {
    render(<Segmented label="Strategy" items={items} value="b" onChange={() => {}} />)
    expect(screen.getByRole('radiogroup', { name: 'Strategy' })).toBeDefined()
    expect(screen.getAllByRole('radio').map((r) => r.getAttribute('aria-checked'))).toEqual(['false', 'true', 'false'])
    expect(screen.getAllByRole('radio').map((r) => r.getAttribute('tabindex'))).toEqual(['-1', '0', '-1'])
  })
  it('chooses with the arrow keys and on click', () => {
    const onChange = vi.fn()
    render(<Segmented label="Strategy" items={items} value="b" onChange={onChange} />)
    fireEvent.keyDown(screen.getByRole('radiogroup'), { key: 'ArrowRight' })
    expect(onChange).toHaveBeenLastCalledWith('c')
    fireEvent.click(screen.getByRole('radio', { name: 'Avalanche' }))
    expect(onChange).toHaveBeenLastCalledWith('a')
  })
})

describe('Switch', () => {
  it('reports its state and flips on click', () => {
    const onChange = vi.fn()
    render(<Switch checked={false} onChange={onChange} label="Budgets" />)
    const sw = screen.getByRole('switch', { name: 'Budgets' })
    expect(sw.getAttribute('aria-checked')).toBe('false')
    fireEvent.click(sw)
    expect(onChange).toHaveBeenCalledWith(true)
  })
  it('can be named with aria-label alone', () => {
    render(<Switch checked onChange={() => {}} aria-label="Debt payoff plugin" />)
    expect(screen.getByRole('switch', { name: 'Debt payoff plugin' }).getAttribute('aria-checked')).toBe('true')
  })
  it('stays focusable but ignores the click while busy', () => {
    const onChange = vi.fn()
    render(<Switch checked={false} onChange={onChange} label="Budgets" busy />)
    const sw = screen.getByRole('switch', { name: 'Budgets' })
    expect(sw.getAttribute('aria-disabled')).toBe('true')
    expect((sw as HTMLButtonElement).disabled).toBe(false)
    fireEvent.click(sw)
    expect(onChange).not.toHaveBeenCalled()
  })
})

describe('Chip', () => {
  it('shows its text and takes a tone', () => {
    const { container } = render(<Chip tone="accent" icon={<svg />}>Alex Paycheck</Chip>)
    expect(screen.getByText('Alex Paycheck')).toBeDefined()
    expect(container.querySelector('.wm-chip--accent')).not.toBeNull()
    expect(container.querySelector('.wm-chip__icon')?.getAttribute('aria-hidden')).toBe('true')
  })
})

describe('Disclosure', () => {
  it('is closed until asked, and opens with the native details element', () => {
    const onToggle = vi.fn()
    const { container } = render(<Disclosure title="Add a window" description="Money set aside for a date range" onToggle={onToggle}>form</Disclosure>)
    const details = container.querySelector('details') as HTMLDetailsElement
    expect(details.open).toBe(false)
    details.open = true
    fireEvent(details, new Event('toggle'))
    expect(onToggle).toHaveBeenCalledWith(true)
  })
  it('can start open', () => {
    const { container } = render(<Disclosure title="T" defaultOpen>body</Disclosure>)
    expect((container.querySelector('details') as HTMLDetailsElement).open).toBe(true)
  })
})

describe('Help', () => {
  it('names the "?" and holds the explanation', () => {
    const { container } = render(<Help label="How rolling over works">Leftovers carry to next month.</Help>)
    expect(screen.getByLabelText('How rolling over works').textContent).toBe('?')
    expect(container.querySelector('.wm-help__body')?.textContent).toBe('Leftovers carry to next month.')
  })
})

describe('RowMenu', () => {
  const actions = (spies: Record<string, () => void>) => [
    { id: 'edit', label: 'Edit', onSelect: spies['edit'] ?? (() => {}) },
    { id: 'match', label: 'Match to recurring…', onSelect: spies['match'] ?? (() => {}), disabled: true },
    { id: 'select', label: 'Select', onSelect: spies['select'] ?? (() => {}) },
    { id: 'sep', separator: true as const },
    { id: 'delete', label: 'Delete', onSelect: spies['delete'] ?? (() => {}), danger: true },
  ]
  const open = () => fireEvent.click(screen.getByRole('button', { name: 'Actions for Coffee' }))

  it('is a labelled button that opens a menu and focuses the first action', () => {
    render(<RowMenu label="Actions for Coffee" items={actions({})} />)
    const trigger = screen.getByRole('button', { name: 'Actions for Coffee' })
    expect(trigger.getAttribute('aria-haspopup')).toBe('menu')
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('menu')).toBeNull()
    open()
    expect(trigger.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByRole('menu', { name: 'Actions for Coffee' })).toBeDefined()
    expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Edit' }))
    expect(screen.getByRole('separator')).toBeDefined()
  })

  it('moves with the arrow keys, skipping a disabled action, and wraps', () => {
    render(<RowMenu label="Actions for Coffee" items={actions({})} />)
    open()
    const menu = screen.getByRole('menu')
    fireEvent.keyDown(menu, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Select' }))
    fireEvent.keyDown(menu, { key: 'End' })
    expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Delete' }))
    fireEvent.keyDown(menu, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Edit' }))
    fireEvent.keyDown(menu, { key: 'ArrowUp' })
    expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Delete' }))
    fireEvent.keyDown(menu, { key: 'Home' })
    expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Edit' }))
  })

  it('closes on Escape and returns focus to the button', () => {
    render(<RowMenu label="Actions for Coffee" items={actions({})} />)
    open()
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Actions for Coffee' }))
  })

  it('closes on Tab without taking focus', () => {
    render(<RowMenu label="Actions for Coffee" items={actions({})} />)
    open()
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Tab' })
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('closes, returns focus, then runs the chosen action', () => {
    const seen: string[] = []
    const onDelete = vi.fn(() => { seen.push(document.activeElement === screen.getByRole('button', { name: 'Actions for Coffee' }) ? 'focus-on-trigger' : 'focus-elsewhere') })
    render(<RowMenu label="Actions for Coffee" items={actions({ delete: onDelete })} />)
    open()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }))
    expect(onDelete).toHaveBeenCalledTimes(1)
    expect(seen).toEqual(['focus-on-trigger'])
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('does not run a disabled action', () => {
    const onMatch = vi.fn()
    render(<RowMenu label="Actions for Coffee" items={actions({ match: onMatch })} />)
    open()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Match to recurring…' }))
    expect(onMatch).not.toHaveBeenCalled()
  })

  it('closes on a press outside, but not inside', () => {
    render(<div><RowMenu label="Actions for Coffee" items={actions({})} /><p>elsewhere</p></div>)
    open()
    fireEvent.pointerDown(screen.getByRole('menu'))
    expect(screen.queryByRole('menu')).not.toBeNull()
    fireEvent.pointerDown(screen.getByText('elsewhere'))
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('opens with Arrow Down on the button', () => {
    render(<RowMenu label="Actions for Coffee" items={actions({})} />)
    fireEvent.keyDown(screen.getByRole('button', { name: 'Actions for Coffee' }), { key: 'ArrowDown' })
    expect(screen.getByRole('menu')).toBeDefined()
  })

  it('ignores the click while busy but stays focusable', () => {
    render(<RowMenu label="Actions for Coffee" items={actions({})} busy />)
    const trigger = screen.getByRole('button', { name: 'Actions for Coffee' })
    expect(trigger.getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(trigger)
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('draws its icon for the eye only', () => {
    render(<RowMenu label="Actions for Coffee" items={actions({})} />)
    expect(screen.getByRole('button', { name: 'Actions for Coffee' }).querySelector('svg')?.getAttribute('aria-hidden')).toBe('true')
  })
})
