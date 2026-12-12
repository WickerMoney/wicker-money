import { Amount, EmptyState, Table } from '@wickermoney/ui-kit'
import { hasNoBudget } from '../helpers/noBudget.js'
import type { MonthLine, MonthResponse } from '../models/index.js'
import { CategoryCell } from './CategoryCell.js'
import { PaceCell } from './PaceCell.js'
import { PlannedCell } from './PlannedCell.js'
import { RemoveCell } from './RemoveCell.js'

/** Props for {@link BudgetLinesTable}. */
export interface BudgetLinesTableProps {
  readonly month: MonthResponse
  /** Plans being typed and not yet saved, keyed by category id. */
  readonly edits: Readonly<Record<string, string>>
  /** Why a line's plan was refused, keyed by category id. Optional so a read-only table needs none. */
  readonly planErrors?: Readonly<Record<string, string>>
  readonly busy: boolean
  readonly formatMoney: (value: string) => string
  /** Formats a `YYYY-MM-DD` date for display. */
  readonly formatDate: (value: string) => string
  /** Records what the user is typing in a line's plan field. */
  readonly onEditPlan: (categoryId: string, value: string) => void
  /** Saves a line's plan and rollover setting. */
  readonly onSave: (line: MonthLine, planned: string, rollover: boolean) => void
  readonly onRemove: (line: MonthLine) => void
  /** Opens a window in the window form. */
  readonly onEditWindow: (line: MonthLine) => void
}

/**
 * The month's budget lines as an editable table: plan, spend, what is left and a pace bar. Rolling
 * over is switched in the row's menu and written under the category.
 */
export function BudgetLinesTable({
  month, edits, planErrors = {}, busy, formatMoney: money, formatDate, onEditPlan, onSave, onRemove, onEditWindow,
}: BudgetLinesTableProps) {
  if (month.lines.length === 0) {
    return (
      <EmptyState
        title="Nothing budgeted yet"
        hint="Use Add line above to add a category. Next month will start from whatever you set here."
      />
    )
  }

  // The currency mark for the plan field, taken from the host's own formatter so it is not assumed to be "$".
  const symbol = money('0').replace(/[\d.,\s\u2212-]/g, '') || '$'

  return (
    <Table
      className="bud__cards"
      caption="Budget lines"
      columns={[
        {
          key: 'name',
          header: 'Category',
          render: (l: MonthLine) => <CategoryCell line={l} formatMoney={money} formatDate={formatDate} />,
        },
        {
          key: 'planned',
          header: 'Planned',
          numeric: true,
          render: (l: MonthLine) => (
            <PlannedCell
              line={l} draftValue={edits[l.categoryId]} error={planErrors[l.categoryId]} currencySymbol={symbol}
              onEditPlan={onEditPlan} onSave={onSave}
            />
          ),
        },
        {
          key: 'spent',
          header: 'Spent',
          numeric: true,
          render: (l: MonthLine) => <span className="bud__num">{money(l.spent)}</span>,
        },
        {
          key: 'left',
          header: 'Left',
          numeric: true,
          // Only "over" is said, in words and colour. A line that is fine has nothing to announce, and a line
          // with no budget at all is not "over" by its whole spend: it says that no budget is set.
          render: (l: MonthLine) => {
            if (l.window == null && hasNoBudget(l)) return <span className="bud__nobudget">No budget set</span>
            return l.health === 'over'
              ? <span className="bud__num"><Amount tone="over" value={money(l.remaining.replace('-', ''))} /> over</span>
              : <span className="bud__num">{money(l.remaining)}</span>
          },
        },
        {
          key: 'bar',
          header: 'Pace',
          render: (l: MonthLine) => (
            <PaceCell line={l} monthKey={month.monthKey} today={month.today} formatMoney={money} />
          ),
        },
        {
          key: 'del',
          header: '',
          render: (l: MonthLine) => (
            <RemoveCell
              line={l} busy={busy} onRemove={onRemove} onEdit={onEditWindow}
              onToggleRollover={(line) => onSave(line, edits[line.categoryId] ?? line.planned, !line.rollover)}
            />
          ),
        },
      ]}
      rows={[...month.lines]}
      // A category can have two windows in one month (one ending, the next
      // starting), so a stored line is keyed by its id.
      rowKey={(l) => l.id ?? l.categoryId}
    />
  )
}
