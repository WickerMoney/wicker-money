import { useState } from 'react'
import { addDays } from '@wickermoney/plugin-sdk/date'
import { subtractMoney } from '@wickermoney/plugin-sdk/money'
import { Alert, Button, EmptyState, Stat, Surface, Table, type Column } from '@wickermoney/ui-kit'
import type { CategoryLine, MonthRow, SavedAccount, SinkingFund, SummaryResponse } from '../../shared/index.js'
import { changeText, signedMoney } from '../helpers/changeText.js'
import { runwayBasis, runwayText } from '../helpers/runwayText.js'

/** Props for {@link SummaryView}. */
export interface SummaryViewProps {
  readonly summary: SummaryResponse
  readonly formatMoney: (value: string) => string
  readonly formatDate: (value: string) => string
  /** Opens the Setup view, for the runway line that needs an account marked Emergency fund. */
  readonly onOpenSetup?: () => void
}

/**
 * The period at a glance: income, spending, debt payments, what was left and
 * what was saved, each against the period before; then the months, the
 * categories, the savings accounts and the runway.
 */
export function SummaryView({ summary, formatMoney, formatDate, onOpenSetup }: SummaryViewProps) {
  const [excludeSinking, setExcludeSinking] = useState(false)
  const { current, previous, comparison, sinking, shortfall } = summary
  const prior = previous.period.label
  const leftOver = excludeSinking ? sinking.leftOverExcluding : current.totals.leftOver
  const spending = excludeSinking ? subtractMoney(current.totals.spending, sinking.adjustment) : current.totals.spending

  if (!summary.hasData) {
    return (
      <Surface title={current.period.label}>
        <EmptyState title="Nothing to report yet" hint={`There are no transactions in ${current.period.label} or in ${prior}. Pick another period, or add transactions.`} />
      </Surface>
    )
  }

  const months: Column<MonthRow>[] = [
    { key: 'month', header: 'Month', render: (m) => m.month },
    { key: 'income', header: 'Income', numeric: true, render: (m) => formatMoney(m.income) },
    { key: 'spending', header: 'Spending', numeric: true, render: (m) => formatMoney(m.spending) },
    { key: 'debt', header: 'Debt payments', numeric: true, render: (m) => formatMoney(m.debtPayments) },
    { key: 'left', header: 'Left over', numeric: true, render: (m) => formatMoney(m.leftOver) },
  ]
  const biggest = Math.max(1, ...summary.categories.map((c) => Number(c.amount)))
  const categories: Column<CategoryLine>[] = [
    { key: 'name', header: 'Category', render: (c) => c.name },
    { key: 'amount', header: current.period.label, numeric: true, render: (c) => formatMoney(c.amount) },
    {
      key: 'share', header: 'Share',
      render: (c) => (
        <span className="rp-bar" aria-hidden="true"><i style={{ width: `${Math.max(2, (Number(c.amount) / biggest) * 100)}%` }} /></span>
      ),
    },
    { key: 'change', header: `Change from ${prior}`, numeric: true, render: (c) => signedMoney(c.change, formatMoney) },
  ]
  const saved: Column<SavedAccount>[] = [
    { key: 'name', header: 'Account', render: (a) => `${a.name} (${a.role === 'savings' ? 'Savings' : 'Emergency fund'})` },
    { key: 'start', header: 'Start', numeric: true, render: (a) => formatMoney(a.startBalance) },
    { key: 'in', header: 'Moved in', numeric: true, render: (a) => formatMoney(a.depositsIn) },
    { key: 'interest', header: 'Interest and other', numeric: true, render: (a) => formatMoney(a.interestAndOther) },
    { key: 'out', header: 'Taken out', numeric: true, render: (a) => formatMoney(a.withdrawalsOut) },
    { key: 'end', header: 'End', numeric: true, render: (a) => formatMoney(a.endBalance) },
    { key: 'net', header: 'Net', numeric: true, render: (a) => signedMoney(a.net, formatMoney) },
  ]
  const sinkingColumns: Column<SinkingFund>[] = [
    { key: 'name', header: 'Sinking fund', render: (f) => f.name },
    { key: 'start', header: 'Start', numeric: true, render: (f) => formatMoney(f.startBalance) },
    { key: 'in', header: 'Money in', numeric: true, render: (f) => formatMoney(f.moneyIn) },
    { key: 'out', header: 'Money out', numeric: true, render: (f) => formatMoney(f.moneyOut) },
    { key: 'end', header: 'End', numeric: true, render: (f) => formatMoney(f.endBalance) },
  ]

  return (
    <>
      <Surface title={`${current.period.label}, ${current.period.days} days`}>
        <p className="rp-muted">{formatDate(current.period.from)} to {formatDate(addDays(current.period.from, current.period.days - 1))}, compared with {prior}.</p>
        <div className="rp-stats">
          <Figure label="Income" value={formatMoney(current.totals.income)} note={changeText(comparison.income, formatMoney)} />
          <Figure label="Spending" value={formatMoney(spending)} note={excludeSinking ? 'without what came out of sinking funds' : changeText(comparison.spending, formatMoney)} />
          <Figure label="Debt payments" value={formatMoney(current.totals.debtPayments)} note={changeText(comparison.debtPayments, formatMoney)} />
          <Figure label="Left over" value={formatMoney(leftOver)} tone="auto" note={excludeSinking ? 'without sinking-fund spending' : changeText(comparison.leftOver, formatMoney)} />
          <Figure label="Saved" value={formatMoney(current.saved.net)} tone="auto" note={changeText(comparison.saved, formatMoney)} />
        </div>
        {Number(sinking.withdrawals) > 0 ? (
          <label className="rp-check">
            <input type="checkbox" checked={excludeSinking} onChange={(e) => setExcludeSinking(e.target.checked)} />
            <span>Leave out {formatMoney(sinking.adjustment)} that came out of sinking funds</span>
          </label>
        ) : null}
        {shortfall !== null ? (
          <Alert>
            More went out than came in: {formatMoney(shortfall.amount)} short.
            {' '}{formatMoney(shortfall.coveredFromSavings)} of it left a savings account;
            {' '}{formatMoney(shortfall.otherSources)} came from somewhere the ledger does not show, such as cards, cash or income not recorded.
          </Alert>
        ) : null}
        <p className="rp-note rp-runway">
          {runwayText(summary.runway, formatMoney)}
          {summary.runway.reason === 'no_emergency_fund' && onOpenSetup !== undefined ? (
            <> <Button onClick={onOpenSetup}>Open Setup</Button></>
          ) : null}
        </p>
        {runwayBasis(summary.runway, formatDate) !== null ? (
          <details className="rp-more">
            <summary>How this is worked out</summary>
            <p className="rp-note">{runwayBasis(summary.runway, formatDate)}</p>
          </details>
        ) : null}
      </Surface>

      {/* One month is the headline row above; a table of one row says nothing new. */}
      {current.months.length > 1 ? (
        <Surface title="By month">
          <Table caption={`Income, spending and what was left, by month, ${current.period.label}`} columns={months} rows={current.months} rowKey={(m) => m.month} />
        </Surface>
      ) : null}

      <Surface title="Spending by category">
        <Table
          caption={`Spending by category, ${current.period.label} against ${prior}`}
          columns={categories}
          rows={summary.categories}
          rowKey={(c) => c.categoryId ?? c.name}
          empty={<p className="rp-muted">No spending in this period.</p>}
        />
      </Surface>

      <Surface title="Saved">
        <Table
          caption={`Savings and emergency fund accounts, ${current.period.label}`}
          columns={saved}
          rows={current.saved.accounts}
          rowKey={(a) => a.accountId}
          empty={<p className="rp-muted">No account is counted as Savings or Emergency fund. Choose some under Setup.</p>}
        />
        {Number(current.saved.movedNet) !== 0 ? (
          <p className="rp-note">
            {formatMoney(current.saved.movedNet.replace('-', ''))} {current.saved.movedNet.startsWith('-') ? 'went to' : 'came from'} a
            sinking fund or another account with a role, so it is {current.saved.movedNet.startsWith('-') ? 'not' : 'also'} counted as saved above.
          </p>
        ) : null}
        {current.sinkingFunds.length > 0 ? (
          <div>
            <h3 className="rp-h3">Sinking funds, not counted as Saved</h3>
            <Table caption="Sinking fund accounts" columns={sinkingColumns} rows={current.sinkingFunds} rowKey={(f) => f.accountId} />
          </div>
        ) : null}
      </Surface>
    </>
  )
}

function Figure({ label, value, note, tone }: { label: string; value: string; note: string; tone?: 'auto' }) {
  return (
    <div>
      <Stat label={label} value={value} {...(tone === undefined ? {} : { tone })} />
      <span className="rp-stat__change">{note}</span>
    </div>
  )
}
