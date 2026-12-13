import { Button, FormError, RowMenu, type RowMenuItem } from '@wickermoney/ui-kit'
import type { Account } from '../../../models/index.js'
import type { AccountEditing } from '../state/AccountEditing.js'

/** Props for {@link AccountActionsCell}. */
export interface AccountActionsCellProps {
  /** The row. */
  readonly account: Account
  /** The table's editing state. */
  readonly row: AccountEditing
  /** `true` while a request is in flight; disables the buttons. */
  readonly busy: boolean
  /** Called to open the opening-balance correction for the account. */
  readonly onFixOpeningBalance: (account: Account) => void
  /** Called to archive the account. */
  readonly onArchive: (account: Account) => void
  /** Called to start deleting the account. */
  readonly onDelete: (account: Account) => void
}

/** A row's "⋯" menu, or Save and Cancel while the row is being edited. */
export function AccountActionsCell({
  account: a, row, busy, onFixOpeningBalance, onArchive, onDelete,
}: AccountActionsCellProps) {
  if (row.editing?.id === a.id) {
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
  const items: RowMenuItem[] = [
    { id: 'edit', label: 'Edit', onSelect: () => { row.start(a) } },
    { id: 'balance', label: 'Fix opening balance', onSelect: () => { onFixOpeningBalance(a) } },
    ...(a.archivedAt === null ? [{ id: 'archive', label: 'Archive', onSelect: () => { onArchive(a) } }] : []),
    { id: 'sep', separator: true },
    { id: 'delete', label: 'Delete', danger: true, onSelect: () => { onDelete(a) } },
  ]
  return (
    <RowMenu label={`Actions for ${a.name}`} busy={busy} items={items} />
  )
}
