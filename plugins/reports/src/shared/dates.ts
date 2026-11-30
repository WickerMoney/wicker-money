const MS_PER_DAY = 86_400_000

/**
 * Whole days from `from` to `to`, both `YYYY-MM-DD` calendar dates.
 *
 * @param from - The earlier date.
 * @param to - The later date.
 * @returns How many days later `to` is (negative when it is earlier).
 */
export function daysBetween(from: string, to: string): number {
  return Math.round((toUtc(to) - toUtc(from)) / MS_PER_DAY)
}

function toUtc(date: string): number {
  const [y, m, d] = date.split('-').map(Number)
  return Date.UTC(y ?? 0, (m ?? 1) - 1, d ?? 1)
}

/**
 * The calendar date in a time zone, as `YYYY-MM-DD`.
 *
 * The plugin cannot read the user's saved time zone (it lives on the user row,
 * which no plugin is granted), so the page sends the one the host gave it in
 * `ctx.session.timezone`. An unknown zone falls back to UTC; the route
 * validates the zone first, so the fallback is only a guard.
 *
 * @param timezone - An IANA zone such as `America/New_York`.
 * @param now - The instant to convert.
 * @returns The date there.
 */
export function todayIn(timezone: string, now: Date): string {
  try {
    const formatted = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
    }).format(now)
    return /^\d{4}-\d{2}-\d{2}$/.test(formatted) ? formatted : now.toISOString().slice(0, 10)
  } catch {
    return now.toISOString().slice(0, 10)
  }
}

/**
 * Tests whether a string names a time zone this runtime knows.
 *
 * @param value - Candidate IANA zone name.
 * @returns `true` if `Intl` accepts it.
 */
export function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: value })
    return true
  } catch {
    return false
  }
}

/** `true` for a real calendar date written `YYYY-MM-DD`. */
export function isCalendarDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (match === null) return false
  const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])]
  const date = new Date(Date.UTC(y, m - 1, d))
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d
}
