import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Button, EmptyState, Field, IconButton, Stat, Surface, Table } from './index.js'

describe('Surface', () => {
  it('renders children', () => {
    render(<Surface>content</Surface>)
    expect(screen.getByText('content')).toBeDefined()
  })
  it('omits the header when there is nothing to put in it', () => {
    render(<Surface>body</Surface>)
    expect(screen.queryByRole('heading')).toBeNull()
  })
  it('renders title and action together', () => {
    render(<Surface title="Net worth" action={<span>all time</span>}>b</Surface>)
    expect(screen.getByRole('heading', { name: 'Net worth' })).toBeDefined()
    expect(screen.getByText('all time')).toBeDefined()
  })
})

describe('Button', () => {
  it('defaults to type=button so it cannot submit a form by accident', () => {
    render(<Button>Save</Button>)
    expect(screen.getByRole('button', { name: 'Save' }).getAttribute('type')).toBe('button')
  })
  it('allows an explicit submit', () => {
    render(<Button type="submit">Go</Button>)
    expect(screen.getByRole('button', { name: 'Go' }).getAttribute('type')).toBe('submit')
  })
})

describe('IconButton', () => {
  it('draws the link icon', () => {
    const { container } = render(<IconButton icon="link" label="Link" aria-expanded={false} />)
    expect(screen.getByRole('button', { name: 'Link' }).getAttribute('aria-expanded')).toBe('false')
    expect(container.querySelectorAll('svg path')).toHaveLength(2)
  })
  it('is named by its label, which is also its tooltip, and hides the drawing from readers', () => {
    render(<IconButton icon="edit" label="Edit" />)
    const button = screen.getByRole('button', { name: 'Edit' })
    expect(button.getAttribute('title')).toBe('Edit')
    expect(button.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true')
  })
  it('defaults to type=button and passes clicks and disabled through', () => {
    render(<IconButton icon="delete" label="Delete" variant="danger" disabled />)
    const button = screen.getByRole('button', { name: 'Delete' })
    expect(button.getAttribute('type')).toBe('button')
    expect((button as HTMLButtonElement).disabled).toBe(true)
    expect(button.className).toContain('wm-btn--danger')
  })
})

describe('Field', () => {
  it('associates its label with the control', () => {
    render(<Field label="Email" defaultValue="" />)
    expect(screen.getByLabelText('Email')).toBeDefined()
  })
  it('marks itself invalid and describes the error', () => {
    render(<Field label="Amount" error="Too many decimals" />)
    const input = screen.getByLabelText('Amount')
    expect(input.getAttribute('aria-invalid')).toBe('true')
    expect(screen.getByText('Too many decimals')).toBeDefined()
  })
})

describe('Stat', () => {
  it('derives a negative tone from the value', () => {
    const { container } = render(<Stat label="Balance" value="-42.00" tone="auto" />)
    expect(container.querySelector('.wm-neg')).not.toBeNull()
  })
  it('derives a positive tone from the value', () => {
    const { container } = render(<Stat label="Balance" value="42.00" tone="auto" />)
    expect(container.querySelector('.wm-pos')).not.toBeNull()
  })
})

describe('Table', () => {
  const columns = [
    { key: 'name', header: 'Name', render: (r: { name: string }) => r.name },
    { key: 'amt', header: 'Amount', numeric: true, render: () => '1.00' },
  ]
  it('renders rows', () => {
    render(<Table columns={columns} rows={[{ name: 'Coffee' }]} rowKey={(r) => r.name} />)
    expect(screen.getByText('Coffee')).toBeDefined()
  })
  it('shows the empty state instead of an empty body', () => {
    render(
      <Table columns={columns} rows={[]} rowKey={(r) => r.name}
        empty={<EmptyState title="Nothing yet" />} />,
    )
    expect(screen.getByText('Nothing yet')).toBeDefined()
    expect(screen.queryByRole('table')).toBeNull()
  })
  it('scopes every header to its column', () => {
    render(<Table columns={columns} rows={[{ name: 'A' }]} rowKey={(r) => r.name} />)
    expect(screen.getAllByRole('columnheader').map((h) => h.getAttribute('scope'))).toEqual(['col', 'col'])
  })
  it('names the table from a hidden caption when given one', () => {
    render(<Table caption="Accounts" columns={columns} rows={[{ name: 'A' }]} rowKey={(r) => r.name} />)
    expect(screen.getByRole('table', { name: 'Accounts' })).toBeDefined()
  })
  it('gives an empty header a hidden Actions label that is not copied to the cell label', () => {
    const cols = [...columns, { key: 'act', header: '', render: () => 'y' }]
    const { container } = render(<Table columns={cols} rows={[{ name: 'A' }]} rowKey={(r) => r.name} />)
    expect(screen.getByRole('columnheader', { name: 'Actions' }).querySelector('.wm-visually-hidden')).not.toBeNull()
    expect(container.querySelector('td[data-col="act"]')?.getAttribute('data-label')).toBeNull()
  })
  it('puts a class on its scroller and tags each cell with its column and, for a text header, its label', () => {
    const cols = [
      { key: 'name', header: 'Name', render: (r: { name: string }) => r.name },
      { key: 'sel', header: <input type="checkbox" aria-label="all" />, render: () => 'x' },
      { key: 'act', header: '', render: () => 'y' },
    ]
    const { container } = render(<Table className="stack" columns={cols} rows={[{ name: 'A' }]} rowKey={(r) => r.name} />)
    expect(container.querySelector('.wm-table__scroll.stack')).not.toBeNull()
    const cells = Array.from(container.querySelectorAll('tbody td'))
    expect(cells.map((c) => c.getAttribute('data-col'))).toEqual(['name', 'sel', 'act'])
    expect(cells.map((c) => c.getAttribute('data-label'))).toEqual(['Name', null, null])
  })

  describe('keyboard access to a scroller that overflows', () => {
    const rows = [{ name: 'A' }]
    afterEach(() => { vi.unstubAllGlobals(); delete (HTMLElement.prototype as { scrollWidth?: number }).scrollWidth })
    const stub = (scrollWidth: number): void => {
      vi.stubGlobal('ResizeObserver', class { observe(): void {} disconnect(): void {} })
      Object.defineProperty(HTMLElement.prototype, 'scrollWidth', { configurable: true, get: () => scrollWidth })
      Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 100 })
    }
    it('is a named, focusable region only while the table is wider than its room', () => {
      stub(300)
      const { container } = render(<Table caption="Months" columns={columns} rows={rows} rowKey={(r) => r.name} />)
      const scroller = container.querySelector('.wm-table__scroll')!
      expect(scroller.getAttribute('tabindex')).toBe('0')
      expect(scroller.getAttribute('role')).toBe('region')
      expect(scroller.getAttribute('aria-label')).toBe('Months')
    })
    it('adds no Tab stop when the table fits', () => {
      stub(100)
      const { container } = render(<Table caption="Months" columns={columns} rows={rows} rowKey={(r) => r.name} />)
      const scroller = container.querySelector('.wm-table__scroll')!
      expect(scroller.hasAttribute('tabindex')).toBe(false)
      expect(scroller.hasAttribute('role')).toBe(false)
    })
  })

  describe('groupHeader', () => {
    const days = [{ name: 'A', day: 'Mon' }, { name: 'B', day: 'Mon' }, { name: 'C', day: 'Tue' }]
    it('puts a full-width heading row above the first row of each group', () => {
      const { container } = render(
        <Table columns={columns} rows={days} rowKey={(r) => r.name}
          groupHeader={(r, prev) => (prev?.day === r.day ? null : r.day)} />,
      )
      const trs = Array.from(container.querySelectorAll('tbody tr'))
      expect(trs.map((t) => t.className)).toEqual(['wm-table__group', '', '', 'wm-table__group', ''])
      const heading = trs[0]?.querySelector('th')
      expect(heading?.textContent).toBe('Mon')
      expect(heading?.getAttribute('colspan')).toBe('2')
      expect(heading?.getAttribute('scope')).toBe('colgroup')
    })
    it('adds nothing when the prop is absent', () => {
      const { container } = render(<Table columns={columns} rows={days} rowKey={(r) => r.name} />)
      expect(container.querySelectorAll('.wm-table__group')).toHaveLength(0)
    })
  })

  describe('rowDetail', () => {
    const rows = [{ name: 'A' }, { name: 'B' }]
    it('renders nothing extra when the prop is absent or returns an empty value', () => {
      const { container, rerender } = render(<Table columns={columns} rows={rows} rowKey={(r) => r.name} />)
      expect(container.querySelectorAll('tbody tr')).toHaveLength(2)
      for (const none of [null, undefined, false] as const) {
        rerender(<Table columns={columns} rows={rows} rowKey={(r) => r.name} rowDetail={() => none} />)
        expect(container.querySelectorAll('tbody tr')).toHaveLength(2)
        expect(container.querySelector('.wm-table__row--open')).toBeNull()
      }
    })
    it('renders a full-width row under the row it belongs to and marks that row', () => {
      const { container } = render(
        <Table columns={columns} rows={rows} rowKey={(r) => r.name}
          rowDetail={(r) => (r.name === 'A' ? <p>Detail of {r.name}</p> : null)} />,
      )
      const trs = Array.from(container.querySelectorAll('tbody tr'))
      expect(trs).toHaveLength(3)
      expect(trs[0]?.className).toBe('wm-table__row--open')
      expect(trs[1]?.className).toBe('wm-table__detail')
      expect(trs[2]?.className).toBe('')
      const cell = trs[1]?.querySelector('td')
      expect(cell?.getAttribute('colspan')).toBe('2')
      expect(cell?.hasAttribute('data-col')).toBe(false)
      expect(screen.getByText('Detail of A')).toBeDefined()
    })
    it('keeps the detail content mounted when the rows are re-rendered', () => {
      const detail = (r: { name: string }) => (r.name === 'A' ? <input aria-label="note" /> : null)
      const { rerender } = render(<Table columns={columns} rows={rows} rowKey={(r) => r.name} rowDetail={detail} />)
      const input = screen.getByLabelText('note')
      rerender(<Table columns={columns} rows={[...rows]} rowKey={(r) => r.name} rowDetail={detail} />)
      expect(screen.getByLabelText('note')).toBe(input)
    })
  })
})
