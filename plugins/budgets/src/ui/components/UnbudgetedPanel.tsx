import { useState } from 'react'
import { Button, Disclosure, FormError, Help, Surface, Table, type FormErrors } from '@wickermoney/ui-kit'
import type { MonthResponse, Unbudgeted } from '../models/index.js'

/** Props for {@link UnbudgetedPanel}. */
export interface UnbudgetedPanelProps {
  readonly month: MonthResponse
  readonly formatMoney: (value: string) => string
  readonly busy?: boolean
  /** Starts a budget line for a category; resolves to what went wrong, if anything. Omit for a read-only list. */
  readonly onBudget?: (categoryId: string) => Promise<FormErrors>
}

/** How many categories show before the rest fold away. */
const SHOWN = 5

/**
 * Lists categories that had spending but no budget line.
 *
 * Without it, a category that was forgotten and a category with nothing spent
 * look identical, since both are simply absent from the lines. The biggest few show; the rest are one
 * disclosure away, with the total always in view.
 */
export function UnbudgetedPanel({ month, formatMoney: money, busy = false, onBudget }: UnbudgetedPanelProps) {
  const [error, setError] = useState<string | null>(null)
  const table = (rows: readonly Unbudgeted[], caption: string) => (
    <Table
      caption={caption}
      columns={[
        { key: 'name', header: 'Category', render: (u: Unbudgeted) => u.categoryName },
        {
          key: 'spent', header: 'Spent', numeric: true,
          render: (u: Unbudgeted) => <span className="bud__num">{money(u.spent)}</span>,
        },
        ...(onBudget === undefined ? [] : [{
          key: 'budget',
          header: '',
          render: (u: Unbudgeted) => (
            <Button
              busy={busy}
              aria-label={`Budget this: ${u.categoryName}`}
              onClick={() => { void onBudget(u.categoryId).then((errors) => { setError(errors.form ?? errors.fields['categoryId'] ?? null) }) }}
            >
              Budget this
            </Button>
          ),
        }]),
      ]}
      rows={[...rows]}
      rowKey={(u) => u.categoryId}
    />
  )
  const first = month.unbudgeted.slice(0, SHOWN)
  const rest = month.unbudgeted.slice(SHOWN)
  return (
    <Surface
      title="Spent with no budget"
      action={(
        <Help label="What this list is">
          <p className="bud__note">
            Money left these categories this month and none of them has a line. A category you
            forgot to budget and one you spent nothing in look identical otherwise: both are
            simply absent.
          </p>
        </Help>
      )}
    >
      <FormError message={error} />
      {table(first, 'Spent with no budget')}
      {rest.length > 0 ? (
        <Disclosure title={`${rest.length} more`}>{table(rest, 'More spent with no budget')}</Disclosure>
      ) : null}
      <p className="bud__note">
        Total unbudgeted: <strong>{money(month.summary.unbudgetedSpent)}</strong>
      </p>
    </Surface>
  )
}
