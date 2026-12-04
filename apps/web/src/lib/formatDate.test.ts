import { afterEach, describe, expect, it } from 'vitest'
import { formatDate, formatDateGroup, formatDateShort } from './formatDate.js'

const original = process.env['TZ']
afterEach(() => { process.env['TZ'] = original })

describe('formatDate', () => {
  it('shows a calendar date as that day, even west of UTC', () => {
    // Midnight UTC on Oct 1 is Sep 30 in New York; the day must not slip.
    process.env['TZ'] = 'America/New_York'
    expect(formatDate('2026-10-01')).toBe(new Date(2026, 9, 1).toLocaleDateString())
    expect(formatDate('2026-10-01')).not.toBe(new Date(2026, 8, 30).toLocaleDateString())
  })

  it('formats an instant as given', () => {
    const instant = '2026-10-01T15:00:00Z'
    expect(formatDate(instant)).toBe(new Date(instant).toLocaleDateString())
  })
})

describe('formatDateShort', () => {
  const now = new Date(2026, 11, 1)
  it('leaves the year out for this year', () => {
    expect(formatDateShort('2026-10-22', now)).toBe(new Date(2026, 9, 22).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }))
    expect(formatDateShort('2026-10-22', now)).not.toContain('2026')
  })
  it('adds the year for any other year', () => {
    expect(formatDateShort('2025-10-22', now)).toContain('2025')
  })
  it('keeps the calendar day west of UTC', () => {
    process.env['TZ'] = 'America/New_York'
    expect(formatDateShort('2026-10-01', now)).toBe(new Date(2026, 9, 1).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }))
  })
})

describe('formatDateGroup', () => {
  const now = new Date(2026, 11, 1)
  it('adds the weekday, and the year only when it is not this year', () => {
    const text = formatDateGroup('2026-10-22', now)
    expect(text).toBe(new Date(2026, 9, 22).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }))
    expect(formatDateGroup('2025-10-22', now)).toContain('2025')
  })
})
