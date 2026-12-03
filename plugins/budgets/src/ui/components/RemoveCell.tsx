import { RowMenu, type RowMenuItem } from '@wickermoney/ui-kit'
import type { MonthLine } from '../models/index.js'

/** Props for {@link RemoveCell}. */
export interface RemoveCellProps {
  readonly line: MonthLine
  readonly busy: boolean
  readonly onRemove: (line: MonthLine) => void
  /** Opens a window in the window form. Only windows get an Edit action. */
  readonly onEdit?: (line: MonthLine) => void
}

/**
 * A line's "⋯" menu. A draft line has nothing stored to remove, so it shows none. A window also gets
 * Edit, and Remove takes the whole window away, not just this month.
 */
export function RemoveCell({ line, busy, onRemove, onEdit }: RemoveCellProps) {
  if (line.draft) return null
  const isWindow = line.window != null
  const items: RowMenuItem[] = [
    ...(isWindow && onEdit !== undefined ? [{ id: 'edit', label: 'Edit', onSelect: () => { onEdit(line) } }] : []),
    ...(isWindow && onEdit !== undefined ? [{ id: 'sep', separator: true as const }] : []),
    { id: 'remove', label: isWindow ? 'Remove window' : 'Remove', danger: true, onSelect: () => { onRemove(line) } },
  ]
  return <RowMenu label={`Actions for ${line.categoryName}`} busy={busy} items={items} />
}
