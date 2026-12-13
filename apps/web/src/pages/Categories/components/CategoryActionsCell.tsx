import { Button, FormError, RowMenu } from '@wickermoney/ui-kit'
import type { Category } from '../../../models/index.js'
import type { CategoryEditing } from '../state/CategoryEditing.js'

/** Props for {@link CategoryActionsCell}. */
export interface CategoryActionsCellProps {
  /** The row. */
  readonly category: Category
  /** The table's editing state. */
  readonly row: CategoryEditing
  /** `true` while a request is in flight; disables the buttons. */
  readonly busy: boolean
}

/**
 * A row's "⋯" menu: Edit, Disable/Enable and Delete, or Save and Cancel
 * while the row is being edited.
 */
export function CategoryActionsCell({ category: c, row, busy }: CategoryActionsCellProps) {
  if (row.editing?.id === c.id) {
    return (
      <>
        <div className="wm-row-actions">
          <Button variant="primary" busy={busy} onClick={() => void row.save()}>Save</Button>
          <Button busy={busy} onClick={row.cancel}>Cancel</Button>
        </div>
        <FormError message={row.errors.form} />
      </>
    )
  }
  return (
    <RowMenu
      label={`Actions for ${c.name}`}
      busy={busy}
      items={[
        { id: 'edit', label: 'Edit', onSelect: () => { row.start(c) } },
        { id: 'enabled', label: c.is_enabled ? 'Disable' : 'Enable', onSelect: () => { void row.setEnabled(c, !c.is_enabled) } },
        { id: 'sep', separator: true },
        { id: 'delete', label: 'Delete', danger: true, onSelect: () => { void row.remove(c) } },
      ]}
    />
  )
}
