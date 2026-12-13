import { useState } from 'react'
import { counterpart } from '../helpers/counterpart.js'
import { rollUpEntries, type EntryRow } from '../helpers/rollUpEntries.js'
import type { ForecastDay, ForecastEntry } from '../models/index.js'

/** How many rows show before "Show all". */
export const VISIBLE_ROWS = 10

/** Props for {@link EntryList}. */
export interface EntryListProps {
  readonly accountId: string
  readonly entries: readonly ForecastEntry[]
  /** The projected days, to show the balance each entry leaves behind. */
  readonly days: readonly ForecastDay[]
  readonly accountName: (id: string) => string
  readonly formatMoney: (value: string) => string
  readonly formatDate: (value: string) => string
}

/**
 * What moves the line, in date order, with the balance at the end of each
 * day. Only money coming in is green; money out is plain, and transfers
 * between the user's own accounts stay neutral with their direction spelled
 * out: moving money to savings is neither earned nor spent.
 *
 * An item that repeats (a daily charge) is one row with a count. The list
 * shows the first {@link VISIBLE_ROWS} rows and a "Show all" button for the
 * rest. On a phone each row stacks: name and amount, then date and the
 * balance after it.
 *
 * An occurrence that already arrived stays listed, tagged and with no
 * amount, since it no longer moves the line; a late one is tagged on the
 * day it is now expected.
 */
export function EntryList({ accountId, entries, days, accountName, formatMoney, formatDate }: EntryListProps) {
  const [all, setAll] = useState(false)
  const endOf = new Map(days.map((d) => [d.date, d.balance]))
  const rows = rollUpEntries(entries)
  const shown = all ? rows : rows.slice(0, VISIBLE_ROWS)
  const startOf = (r: EntryRow): string => (r.kind === 'one' ? r.entry.date : r.first.date)
  const endDate = (r: EntryRow): string => (r.kind === 'one' ? r.entry.date : r.last.date)
  return (
    <>
      <table className="fc-entries">
        <caption className="wm-visually-hidden">What moves the line</caption>
        <thead>
          <tr>
            <th scope="col">Date</th>
            <th scope="col">Item</th>
            <th scope="col" className="fc-num">Amount</th>
            <th scope="col" className="fc-num">End of day</th>
          </tr>
        </thead>
        <tbody>
          {shown.map((r, i) => {
            const e = r.kind === 'one' ? r.entry : r.first
            const amount = r.kind === 'one' ? r.entry.amount : r.total
            const tone = e.kind === 'transfer' || amount.startsWith('-') ? '' : 'fc-pos'
            const next = shown[i + 1]
            const lastOfDay = next === undefined ? true : startOf(next) !== endDate(r)
            const other = counterpart(e, accountId, accountName)
            return (
              <tr key={`${e.itemId}:${e.nominalDate ?? e.date}:${r.kind}`}>
                <td className="fc-date">
                  {r.kind === 'one' ? formatDate(e.date) : `${formatDate(r.first.date)} to ${formatDate(r.last.date)}`}
                </td>
                <th scope="row">
                  {e.name}
                  {r.kind === 'repeat' ? <span className="fc-muted"> ×{r.count}</span> : null}
                  {other !== '' ? <span className="fc-muted"> {other}</span> : null}
                  {e.status === 'cleared' ? <span className="fc-tag">Arrived</span> : null}
                  {e.status === 'late' || e.status === 'due'
                    ? <span className="fc-tag fc-tag--warn">{e.status === 'late' ? `Late, due ${formatDate(e.nominalDate ?? e.date)}` : 'Not in yet'}</span>
                    : null}
                </th>
                <td className={`fc-num ${e.status === 'cleared' ? 'fc-muted' : tone}`}>
                  {e.status === 'cleared' ? '—' : formatMoney(amount)}
                </td>
                <td className="fc-num fc-eod" data-label="Balance">{lastOfDay ? formatMoney(endOf.get(endDate(r)) ?? '0') : ''}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
      {rows.length > VISIBLE_ROWS ? (
        <button type="button" className="fc-link fc-more" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? 'Show fewer' : `Show all ${rows.length}`}
        </button>
      ) : null}
    </>
  )
}
