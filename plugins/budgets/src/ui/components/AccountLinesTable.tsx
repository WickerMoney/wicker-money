import { isZeroMoney } from '@wickermoney/plugin-sdk/money'
import { Amount, Disclosure, RowMenu, Table } from '@wickermoney/ui-kit'
import { hasNoBudget } from '../helpers/noBudget.js'
import type { AccountLine } from '../models/index.js'
import { HEALTH_TEXT } from './HealthDot.js'
import { LineBar } from './LineBar.js'

/** Props for {@link AccountLinesTable}. */
export interface AccountLinesTableProps {
  readonly lines: readonly AccountLine[]
  /** The month being shown, `YYYY-MM`. */
  readonly monthKey: string
  /** Today's date, `YYYY-MM-DD`. */
  readonly today: string
  readonly busy: boolean
  /** Names a category id, for the "not counting" line under an allowance. */
  readonly categoryName: (categoryId: string) => string
  readonly formatMoney: (value: string) => string
  /** Opens the allowance in the form. */
  readonly onEdit: (line: AccountLine) => void
  readonly onRemove: (line: AccountLine) => void
}

/**
 * The month's account allowances: what each has to spend, what has gone, and
 * what is left. Nothing here is edited in place; the form below it is where an
 * allowance's amount, rollover and exclusions change.
 */
export function AccountLinesTable({
  lines, monthKey, today, busy, categoryName, formatMoney: money, onEdit, onRemove,
}: AccountLinesTableProps) {
  return (
    <Table
      className="bud__cards"
      caption="Account allowances"
      columns={[
        {
          key: 'account',
          header: 'Account',
          render: (l: AccountLine) => (
            <span>
              {l.accountName}
              {l.rollover && !isZeroMoney(l.carriedIn) ? (
                <>
                  <br />
                  <span className={`bud__carry${l.carriedIn.startsWith('-') ? ' is-negative' : ''}`}>
                    {l.carriedIn.startsWith('-') ? 'overdrawn ' : 'carried in '}
                    {money(l.carriedIn)}
                  </span>
                </>
              ) : null}
              {l.excludedCategoryIds.length > 0 ? (
                <Disclosure
                  title={`Not counting ${l.excludedCategoryIds.length} ${l.excludedCategoryIds.length === 1 ? 'category' : 'categories'}`}
                >
                  <span className="bud__carry">
                    not counting {l.excludedCategoryIds.map(categoryName).join(', ')}
                  </span>
                </Disclosure>
              ) : null}
            </span>
          ),
        },
        {
          key: 'planned',
          header: 'Allowance',
          numeric: true,
          render: (l: AccountLine) => <span className="bud__num">{money(l.planned)}</span>,
        },
        {
          key: 'spent',
          header: 'Spent',
          numeric: true,
          render: (l: AccountLine) => <span className="bud__num">{money(l.spent)}</span>,
        },
        {
          key: 'left',
          header: 'Left',
          numeric: true,
          render: (l: AccountLine) => hasNoBudget(l)
            ? <span className="bud__nobudget">No budget set</span>
            : l.health === 'over'
              ? <span className="bud__num"><Amount tone="over" value={money(l.remaining.replace('-', ''))} /> over</span>
              : <span className="bud__num">{money(l.remaining)}</span>,
        },
        {
          key: 'bar',
          header: 'Pace',
          render: (l: AccountLine) => (
            <LineBar
              neutral={hasNoBudget(l)}
              used={l.used}
              health={l.health}
              monthKey={monthKey}
              today={today}
              label={hasNoBudget(l)
                ? `${l.accountName}: ${money(l.spent)} spent, no budget set`
                : `${l.accountName}: ${money(l.spent)} of ${money(l.available)}, ${HEALTH_TEXT[l.health].toLowerCase()}`}
            />
          ),
        },
        {
          key: 'actions',
          header: '',
          render: (l: AccountLine) => (
            <RowMenu
              label={`Actions for ${l.accountName}`}
              busy={busy}
              items={[
                { id: 'edit', label: 'Edit', onSelect: () => { onEdit(l) } },
                ...(l.draft ? [] : [
                  { id: 'sep', separator: true as const },
                  { id: 'remove', label: 'Remove', danger: true, onSelect: () => { onRemove(l) } },
                ]),
              ]}
            />
          ),
        },
      ]}
      rows={[...lines]}
      rowKey={(l) => l.accountId}
    />
  )
}
