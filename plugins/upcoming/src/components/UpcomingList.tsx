import type { UpcomingOccurrence } from '../models/index.js'
import { statusTag } from '../helpers/statusTag.js'
import { whereTo } from '../helpers/whereTo.js'

/** Props for {@link UpcomingList}. */
export interface UpcomingListProps {
  readonly occurrences: readonly UpcomingOccurrence[]
  readonly accountName: (id: string) => string
  readonly formatMoney: (value: string) => string
  readonly formatDate: (value: string) => string
}

/**
 * What lands between now and payday, in date order. Income in green, bills
 * and debt payments in red, transfers in a neutral colour with from → to:
 * moving money between your own accounts is neither earned nor spent.
 *
 * Anything that already arrived is tagged and muted (it is in the balance,
 * not still to come); anything late says so, because a missing paycheck is
 * worth chasing.
 */
export function UpcomingList({ occurrences, accountName, formatMoney, formatDate }: UpcomingListProps) {
  // Several things land on one day: say the day once, then list them under it.
  const days: { date: string; items: UpcomingOccurrence[] }[] = []
  for (const o of occurrences) {
    const last = days[days.length - 1]
    if (last !== undefined && last.date === o.date) last.items.push(o)
    else days.push({ date: o.date, items: [o] })
  }
  // "Everyday Checking" under every bill is noise when every bill is from it. It is kept for transfers,
  // splits, and whenever the listed items do not all come from one account.
  const accountsSeen = new Set(occurrences.map((o) => whereTo(o, accountName)))
  const sameAccountThroughout = accountsSeen.size === 1 && occurrences.every((o) => o.kind !== 'transfer' && o.kind !== 'debt_payment' && o.legs.length === 1)

  return (
    // A frame holds a widget to 800 px, so a long list scrolls inside its own region, which is a
    // labelled Tab stop (a scrolling area a keyboard cannot reach is an axe violation).
    <div className="upc-scroll" role="region" aria-label="Coming up" tabIndex={0}>
      {days.map((day) => (
        <section className="upc-day" key={day.date} aria-label={formatDate(day.date)}>
          <h4 className="upc-day__date">{formatDate(day.date)}</h4>
          <ul className="upc-list">
            {day.items.map((o) => {
              const tone = o.kind === 'income' ? 'upc-pos' : 'upc-neutral'
              // A debt payment's headline is what it moves; from the household's
              // point of view it is an outgoing.
              const shown = o.kind === 'debt_payment' && !o.amount.startsWith('-') ? `-${o.amount}` : o.amount
              const tag = statusTag(o, formatDate)
              const arrived = o.status === 'cleared'
              return (
                <li key={`${o.itemId}:${o.nominalDate ?? o.date}`} className={`upc-list__item${arrived ? ' is-arrived' : ''}`}>
                  <span className="upc-list__what">
                    <span className="upc-list__name">
                      {o.name}
                      {tag !== null ? <span className={`upc-tag${tag.tone === 'warn' ? ' upc-tag--warn' : ''}`}>{tag.label}</span> : null}
                    </span>
                    {sameAccountThroughout ? null : <span className="upc-muted">{whereTo(o, accountName)}</span>}
                  </span>
                  <span className={`upc-num ${arrived ? 'upc-muted' : tone}`}>{formatMoney(shown)}</span>
                </li>
              )
            })}
          </ul>
        </section>
      ))}
    </div>
  )
}
