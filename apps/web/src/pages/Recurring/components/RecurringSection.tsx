import { useId } from 'react'
import { RowMenu, Table, type RowMenuItem } from '@wickermoney/ui-kit'
import { formatDate } from '../../../lib/formatDate.js'
import type { RecurringItem } from '../../../models/index.js'
import { describeSchedule } from '../helpers/describeSchedule.js'
import { KIND_LABELS } from '../helpers/labels.js'
import { formatMoney } from '../../../lib/formatMoney.js'
import { AmountCell } from './AmountCell.js'
import { LegsCell } from './LegsCell.js'

/** Props for {@link RecurringSection}. */
export interface RecurringSectionProps {
  readonly title: string
  readonly items: readonly RecurringItem[]
  readonly currency: string
  readonly accountName: (id: string) => string
  readonly categoryName: (id: string | null) => string | null
  readonly busy: boolean
  readonly onEdit: (item: RecurringItem) => void
  /** Opens the item's occurrences: what landed, what is late, matching, skipping. */
  readonly onHistory: (item: RecurringItem) => void
  readonly onEnd: (item: RecurringItem) => void
  readonly onDelete: (item: RecurringItem) => void
}

/** The ⋯ menu of one item: history, edit, end (while it still runs), then delete. */
function actionsFor(
  i: RecurringItem,
  on: Pick<RecurringSectionProps, 'onEdit' | 'onHistory' | 'onEnd' | 'onDelete'>,
): readonly RowMenuItem[] {
  return [
    { id: 'history', label: 'History', onSelect: () => { on.onHistory(i) } },
    { id: 'edit', label: 'Edit', onSelect: () => { on.onEdit(i) } },
    ...(i.nextDue !== null && i.frequency !== 'once'
      ? [{ id: 'end', label: 'End', onSelect: () => { on.onEnd(i) } }]
      : []),
    { id: 'sep', separator: true },
    { id: 'delete', label: 'Delete', danger: true, onSelect: () => { on.onDelete(i) } },
  ]
}

/**
 * One group of the list: income, bills and debt payments, or transfers.
 *
 * "Next due" is the date the server derived from the schedule and today, never
 * the anchor the series was started from: showing the anchor as "due" is how
 * the old app came to list a year-old date as upcoming. An item that is
 * matched to transactions also says when an occurrence is late.
 */
export function RecurringSection({
  title, items, currency, accountName, categoryName, busy, onEdit, onHistory, onEnd, onDelete,
}: RecurringSectionProps) {
  const headingId = useId()
  if (items.length === 0) return null
  return (
    <section className="recur-group" aria-labelledby={headingId}>
      <h3 className="recur-group__title" id={headingId}>{title}</h3>
      <Table
        caption={title}
        className="tbl-cards recur-table"
        columns={[
          { key: 'name', header: 'Name', render: (i: RecurringItem) => (
            <div>
              <div>{i.name}</div>
              <div className="wm-muted recur-sub">
                {i.kind === 'debt_payment' ? KIND_LABELS.debt_payment : categoryName(i.categoryId) ?? ''}
              </div>
            </div>
          ) },
          { key: 'due', header: 'Next due', render: (i: RecurringItem) => (
            <div>
              {i.nextDue === null
                ? <span className="wm-muted">Ended</span>
                : <span className="recur-date">{formatDate(i.nextDue)}</span>}
              {i.late.length > 0 ? (
                <div>
                  <button type="button" className="recur-status recur-status--warn recur-status--button"
                          onClick={() => onHistory(i)}>
                    {`Late: ${i.late.map(formatDate).join(', ')}`}
                  </button>
                </div>
              ) : null}
              <div className="wm-muted recur-sub">{describeSchedule(i)}</div>
            </div>
          ) },
          { key: 'where', header: 'Account', render: (i: RecurringItem) => <LegsCell item={i} accountName={accountName} /> },
          { key: 'amount', header: 'Amount', numeric: true,
            render: (i: RecurringItem) => (
              <div>
                <AmountCell value={i.amount} kind={i.kind} currency={currency} />
                <div className="wm-muted recur-sub">
                  {i.frequency === 'once'
                    ? 'one-off'
                    : `${formatMoney(i.monthlyEquivalent, currency)} / month`}
                </div>
              </div>
            ) },
          { key: 'actions', header: '', render: (i: RecurringItem) => (
            <RowMenu label={`Actions for ${i.name}`} busy={busy} items={actionsFor(i, { onEdit, onHistory, onEnd, onDelete })} />
          ) },
        ]}
        rows={items}
        rowKey={(i) => i.id}
      />
    </section>
  )
}
