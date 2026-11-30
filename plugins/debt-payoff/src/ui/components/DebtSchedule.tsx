import { useMemo, useState } from 'react'
import { Button, Table, type Column } from '@wickermoney/ui-kit'
import type { PayoffPlan } from '../../shared/index.js'

/** One month of one debt's own schedule. */
interface Row {
  readonly month: number
  readonly date: string
  readonly interest: string
  readonly payment: string
  readonly balance: string
}

/** Props for {@link DebtSchedule}. */
export interface DebtScheduleProps {
  readonly plan: PayoffPlan
  readonly debtId: string
  readonly debtName: string
  readonly formatMoney: (value: string) => string
  readonly formatDate: (value: string) => string
}

const PAGE = 12

/**
 * One debt's schedule, month by month: what is paid to it, the interest added and what is left. Taken from the
 * plan that starts from the balance the page shows, so the two cannot disagree. Two years at a time, with the
 * rest one button away, because a plan can run to 600 months.
 */
export function DebtSchedule({ plan, debtId, debtName, formatMoney, formatDate }: DebtScheduleProps) {
  const [shown, setShown] = useState(PAGE)
  const all = useMemo<readonly Row[]>(() => plan.schedule.flatMap((m) => {
    const d = m.debts.find((entry) => entry.debtId === debtId)
    return d === undefined ? [] : [{ month: m.month, date: m.date, interest: d.interest, payment: d.payment, balance: d.balance }]
  }), [plan.schedule, debtId])
  const rows = useMemo(() => all.slice(0, shown), [all, shown])
  const columns = useMemo<readonly Column<Row>[]>(() => [
    { key: 'month', header: 'Month', numeric: true, render: (r) => String(r.month) },
    { key: 'date', header: 'Date', render: (r) => formatDate(r.date) },
    { key: 'payment', header: 'Paid', numeric: true, render: (r) => formatMoney(r.payment) },
    { key: 'interest', header: 'Interest added', numeric: true, render: (r) => formatMoney(r.interest) },
    { key: 'balance', header: 'Still owed', numeric: true, render: (r) => formatMoney(r.balance) },
  ], [formatMoney, formatDate])

  if (all.length === 0) return <p className="dp-muted">Nothing is paid to this debt in the plan.</p>
  return (
    <div className="dp-schedule">
      <Table columns={columns} rows={rows} rowKey={(r) => String(r.month)} className="dp-schedule__table" caption={`${debtName}, month by month`} />
      <div className="dp-schedule__more">
        <span className="dp-muted" role="status">Showing {rows.length} of {all.length} months.</span>
        {shown < all.length ? (
          <>
            <Button onClick={() => setShown((n) => n + PAGE)}>Show {Math.min(PAGE, all.length - shown)} more</Button>
            <Button onClick={() => setShown(all.length)}>Show all {all.length}</Button>
          </>
        ) : null}
      </div>
    </div>
  )
}
