import { useState } from 'react'
import { Button, RowMenu, type RowMenuItem } from '@wickermoney/ui-kit'
import type { MonthLine } from '../models/index.js'

/** Props for {@link RemoveCell}. */
export interface RemoveCellProps {
  readonly line: MonthLine
  readonly busy: boolean
  readonly onRemove: (line: MonthLine) => void
  /** Opens a window in the window form. Only windows get an Edit action. */
  readonly onEdit?: (line: MonthLine) => void
  /** Turns "roll over what is left" on or off. Not offered for a window, which already carries its balance. */
  readonly onToggleRollover?: (line: MonthLine) => void
}

/**
 * A line's "⋯" menu. A draft line has nothing stored to remove, so it shows none. A window also gets
 * Edit, and Remove takes the whole window away, not just this month. A plain line can switch rolling over
 * on and off here; its state is written under the category name.
 *
 * Removing a window takes its funding and its whole history of spending with it, so it asks first, in
 * place of the menu, with the safe choice (Keep) focused. A plain line is removed at once.
 */
export function RemoveCell({ line, busy, onRemove, onEdit, onToggleRollover }: RemoveCellProps) {
  const [confirming, setConfirming] = useState(false)
  if (line.draft) return null
  const isWindow = line.window != null
  const canRoll = !isWindow && onToggleRollover !== undefined
  const items: RowMenuItem[] = [
    ...(isWindow && onEdit !== undefined ? [{ id: 'edit', label: 'Edit', onSelect: () => { onEdit(line) } }] : []),
    ...(canRoll
      ? [{
        id: 'rollover',
        label: line.rollover ? 'Stop rolling over' : 'Roll over what is left',
        onSelect: () => { onToggleRollover(line) },
      }]
      : []),
    ...(isWindow && onEdit !== undefined || canRoll ? [{ id: 'sep', separator: true as const }] : []),
    { id: 'remove', label: isWindow ? 'Remove window' : 'Remove', danger: true, onSelect: () => { if (isWindow) setConfirming(true); else onRemove(line) } },
  ]
  if (confirming) {
    return (
      <span className="bud-confirm" role="group" aria-label={`Remove the ${line.categoryName} window?`}>
        <span className="bud-confirm__text">Remove this window?</span>
        <Button autoFocus onClick={() => { setConfirming(false) }}>Keep</Button>
        <Button variant="danger" busy={busy} onClick={() => { setConfirming(false); onRemove(line) }}>Remove</Button>
      </span>
    )
  }
  return <RowMenu label={`Actions for ${line.categoryName}`} busy={busy} items={items} />
}
