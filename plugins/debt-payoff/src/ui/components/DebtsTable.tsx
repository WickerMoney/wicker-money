import { memo, useMemo, type MouseEvent } from 'react'
import { isZeroMoney } from '@wickermoney/plugin-sdk/money'
import { RowMenu, Switch, Table, type Column } from '@wickermoney/ui-kit'
import { shownBalance } from '../helpers/shownBalance.js'
import { EstimatedChip } from './EstimatedChip.js'
import { rateText } from '../helpers/rateText.js'
import type { Debt } from '../models/index.js'

/** Props for {@link DebtsTable}. */
export interface DebtsTableProps {
  readonly debts: readonly Debt[]
  /** Each active debt's chart colour by id. */
  readonly colors: ReadonlyMap<string, string>
  /** The date each debt is paid off in the plan, by id; `null` when it is not within the plan. */
  readonly payoffDates: ReadonlyMap<string, string | null>
  /** The name of each linked account, by account id. */
  readonly accountNames: ReadonlyMap<string, string>
  readonly formatMoney: (value: string) => string
  readonly formatDate: (value: string) => string
  /** Whether a change is already being saved; the "In plan" boxes wait for it. */
  readonly busy: boolean
  readonly onEdit: (debt: Debt) => void
  /** Opens the debt's own page. */
  readonly onOpen: (debt: Debt) => void
  /** Switches a debt into or out of the plan. */
  readonly onToggleIncluded: (debt: Debt, included: boolean) => void
}

/**
 * The person's debts as a table, and as one card per debt on a phone.
 *
 * Wrapped in `memo`: it re-renders only when the debts or the plan's dates
 * change, so typing elsewhere on the page costs it nothing, which matters at the
 * fifty debts the plugin allows. The colour swatch is a second cue next to the
 * name, never the only one.
 */
export const DebtsTable = memo(function DebtsTable({
  debts, colors, payoffDates, accountNames, formatMoney, formatDate, busy, onEdit, onOpen, onToggleIncluded,
}: DebtsTableProps) {
  const showExtra = debts.some((d) => !isZeroMoney(d.extraPayment))
  const columns = useMemo<readonly Column<Debt>[]>(() => [
    {
      key: 'name',
      header: 'Debt',
      render: (d) => (
        <span className={d.included || d.archived ? 'dp-name' : 'dp-name dp-name--out'}>
          <span
            className="dp-swatch"
            aria-hidden="true"
            style={{ background: d.archived || !d.included ? 'transparent' : (colors.get(d.id) ?? 'var(--wm-chart-other)') }}
          />
          <span>
            <button type="button" className="dp-link" aria-label={`Open ${d.name}`} onClick={() => onOpen(d)}>
              {d.name}
              <span className="dp-link__chevron" aria-hidden="true">›</span>
            </button>
            {d.archived ? <span className="dp-tag">Archived</span> : null}
            {!d.archived && !d.included ? <span className="dp-tag">Not in plan</span> : null}
            {d.accountId !== null ? (
              <span className="dp-sub">Linked to {accountNames.get(d.accountId) ?? 'an account'}</span>
            ) : null}
            {d.repaymentStartsOn !== null ? (
              <span className="dp-sub">Repayment starts {formatDate(d.repaymentStartsOn)}</span>
            ) : null}
            {d.promoApr !== null && d.promoEndsOn !== null ? (
              <span className="dp-sub">
                {rateText(d.promoApr)} until {formatDate(d.promoEndsOn)}
                {d.promoDeferredInterest ? ', interest charged back if not paid off' : ''}
              </span>
            ) : null}
            {d.compounding !== 'monthly' ? (
              <span className="dp-sub">{d.compounding === 'daily' ? 'Compounds daily' : 'Simple daily interest'}</span>
            ) : null}
          </span>
        </span>
      ),
    },
    {
      key: 'balance',
      header: 'Balance',
      numeric: true,
      render: (d) => (
        <>
          {formatMoney(shownBalance(d))}
          {d.estimate !== null ? <EstimatedChip balanceAsOf={d.estimate.balanceAsOf} formatDate={formatDate} /> : null}
        </>
      ),
    },
    { key: 'apr', header: 'Rate', numeric: true, render: (d) => rateText(d.apr) },
    { key: 'minimum', header: 'Minimum', numeric: true, render: (d) => formatMoney(d.minimumPayment) },
    // The column is left out while no debt has one: a column of dashes is noise.
    ...(showExtra ? ([
    {
      key: 'extra',
      header: 'Extra a month',
      numeric: true,
      render: (d) => {
        if (isZeroMoney(d.extraPayment)) return '—'
        return (
          <>
            {formatMoney(d.extraPayment)}
            {d.archived || !d.included ? <span className="dp-sub">Not used: not in the plan</span> : null}
          </>
        )
      },
    }
    ] satisfies Column<Debt>[]) : []),
    {
      key: 'payoff',
      header: 'Paid off',
      numeric: true,
      render: (d) => {
        if (d.archived || !d.included) return 'Not in plan'
        const date = payoffDates.get(d.id)
        if (date === undefined) return '…'
        return date === null ? 'Not within the plan' : formatDate(date)
      },
    },
    {
      key: 'included',
      header: 'In plan',
      render: (d) => (
        <Switch
          aria-label={`Include ${d.name} in the payoff plan`}
          checked={d.included && !d.archived}
          disabled={d.archived}
          busy={busy}
          onChange={(next) => { onToggleIncluded(d, next) }}
        />
      ),
    },
    {
      key: 'actions',
      header: '',
      render: (d) => (
        <RowMenu
          label={`Actions for ${d.name}`}
          items={[
            { id: 'open', label: 'Open details', onSelect: () => { onOpen(d) } },
            { id: 'edit', label: 'Edit', onSelect: () => { onEdit(d) } },
          ]}
        />
      ),
    },
  ], [colors, payoffDates, accountNames, formatMoney, formatDate, busy, onEdit, onOpen, onToggleIncluded, showExtra])

  // A click anywhere on a row opens the debt, except on the controls inside it, which do their own thing. The
  // name is still a real button, so the keyboard and a screen reader have a control to use.
  const openFromRow = (event: MouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement
    if (target.closest('button, a, input, label, [role="switch"], [role="menu"], [role="menuitem"]') !== null) return
    const row = target.closest('tbody > tr')
    if (row === null) return
    const debt = debts[(row as HTMLTableRowElement).sectionRowIndex]
    if (debt !== undefined) onOpen(debt)
  }
  return (
    // The row click is a convenience; every control it triggers is reachable without it.
    <div onClick={openFromRow}>
      <Table columns={columns} rows={debts} rowKey={(d) => d.id} className="dp-debts" caption="Your debts" />
    </div>
  )
})
