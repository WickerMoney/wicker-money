import { addMoney } from '@wickermoney/plugin-sdk/money'
import type { ForecastEntry } from '../models/index.js'

/** An occurrence that repeats at least this often is shown as one line ("Parking Meter ×90"). */
export const MIN_REPEATS = 4

/** One line of the "what moves the line" list: a single occurrence, or an item that repeats rolled into one. */
export type EntryRow =
  | { readonly kind: 'one'; readonly entry: ForecastEntry }
  | {
      readonly kind: 'repeat'
      readonly first: ForecastEntry
      readonly last: ForecastEntry
      readonly count: number
      /** The sum of every occurrence's amount. */
      readonly total: string
    }

/** Whether an occurrence still moves the line as scheduled, so folding it into a count loses nothing worth a tag. */
const plain = (e: ForecastEntry): boolean => e.status === undefined || e.status === 'upcoming' || e.status === 'assumed'

/**
 * Rolls an item that repeats many times into a single row at its first date, so a daily charge does not bury the
 * rest of the list. Occurrences that carry a tag (arrived, late, due, skipped) stay on their own rows.
 *
 * @param entries - The occurrences in date order.
 * @returns The rows, still in date order of their first occurrence.
 */
export function rollUpEntries(entries: readonly ForecastEntry[]): EntryRow[] {
  const byItem = new Map<string, ForecastEntry[]>()
  for (const e of entries) {
    if (!plain(e)) continue
    byItem.set(e.itemId, [...(byItem.get(e.itemId) ?? []), e])
  }
  const rolled = new Map([...byItem].filter(([, list]) => list.length >= MIN_REPEATS))
  const rows: EntryRow[] = []
  const done = new Set<string>()
  for (const e of entries) {
    const list = plain(e) ? rolled.get(e.itemId) : undefined
    if (list === undefined) { rows.push({ kind: 'one', entry: e }); continue }
    if (done.has(e.itemId)) continue
    done.add(e.itemId)
    rows.push({
      kind: 'repeat', first: list[0]!, last: list[list.length - 1]!, count: list.length,
      total: list.reduce((sum, x) => addMoney(sum, x.amount), '0.0000'),
    })
  }
  return rows
}
