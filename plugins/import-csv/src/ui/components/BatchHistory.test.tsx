import { render, screen, waitFor } from '@testing-library/react'
import type { PluginContext } from '@wickermoney/plugin-sdk'
import { describe, expect, it, vi } from 'vitest'
import type { Batch } from '../models/index.js'
import { BatchHistory } from './BatchHistory.js'

const batch = (over: Partial<Batch>): Batch => ({
  id: 'b1', sourceName: 'Chase', fileName: 'march-statement-2026.csv', accountName: 'Checking',
  rowsTotal: 5, rowsImported: 4, rowsSkipped: 1, rowsFlagged: 0,
  createdAt: '2026-03-04T10:00:00Z', revertedAt: null, ...over,
})

function renderHistory(batches: Batch[]) {
  const ctx = {
    api: { get: vi.fn(async () => ({ batches })), post: vi.fn() },
    formatDate: (d: string) => d.slice(0, 10),
  } as unknown as PluginContext
  return render(<BatchHistory ctx={ctx} refreshKey={0} onReverted={() => undefined} />)
}

describe('BatchHistory', () => {
  it('labels each cell so the stacked phone layout can name its values', async () => {
    renderHistory([batch({})])
    await waitFor(() => expect(screen.getByRole('table')).toBeTruthy())
    const labels = [...document.querySelectorAll('tbody td[data-label]')].map((td) => td.getAttribute('data-label'))
    expect(labels).toEqual(['When', 'Source', 'Account', 'Imported', 'Skipped'])
    expect(screen.getByText('2026-03-04').className).toContain('imp__nowrap')
    expect(screen.getByRole('button', { name: 'Undo' })).toBeTruthy()
  })

  it('keeps the "Undone" label in a cell the strikethrough rule does not cover', async () => {
    renderHistory([batch({ revertedAt: '2026-03-05T10:00:00Z' })])
    const label = await screen.findByText('Undone')
    expect(label.closest('td')?.classList.contains('imp__act')).toBe(true)
    expect(label.closest('tr')?.classList.contains('imp__reverted')).toBe(true)
  })
})
