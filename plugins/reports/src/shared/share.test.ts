import { describe, expect, it } from 'vitest'
import { formsOf, generateReport, generateSettings, type Generated } from '../ui/testing/generateReport.js'
import {
  DEFAULT_SHARE_SETTINGS, FIGURE_MODES, SHARE_FIGURES, redactReport, roundMoney, roundStep, shareSourceOf, type ShareSettings,
} from './index.js'

const money = (v: string): string => `$${Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

/** Whether `form` is in `text` as a number of its own, not the tail or the head of a longer one (`62,000` is not in `$262,000`). */
const contains = (text: string, form: string): boolean =>
  new RegExp(`(?<![\\d,.])${form.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\d|,\\d)`).test(text)

/** Every string in a view model, and the JSON of the whole of it. */
const allText = (value: unknown): string => JSON.stringify(value)

function hiddenAmounts(g: Generated, s: ShareSettings): string[] {
  const t = g.summary.current.totals
  const own: Record<(typeof SHARE_FIGURES)[number], string> = {
    income: t.income, spending: t.spending, debtPayments: t.debtPayments, leftOver: t.leftOver, saved: g.summary.comparison.saved.current,
  }
  const out: string[] = []
  for (const id of SHARE_FIGURES) if (s.figures[id] === 'hidden') out.push(own[id])
  // A figure's prior-period twin is never shown in any mode.
  const p = g.summary.previous.totals
  out.push(p.income, p.spending, p.debtPayments, p.leftOver, g.summary.comparison.saved.prior)
  if (s.categories === 'hidden') out.push(...g.summary.categories.map((c) => c.amount))
  if (s.merchants === 'hidden' || !s.showMerchants) out.push(...g.merchants.groups.map((m) => m.total))
  // Amounts that no mode ever shows: balances, the shortfall, the runway, the totals of sinking funds.
  for (const a of g.summary.current.saved.accounts) out.push(a.startBalance, a.endBalance, a.net)
  out.push(g.summary.sinking.withdrawals, g.summary.runway.balance, g.summary.runway.averageMonthly)
  return out
}

describe('rounding', () => {
  it('rounds to the nearest 10 below 1,000, 100 below 10,000 and 1,000 from there, half away from zero', () => {
    expect(roundMoney('1234.5600')).toBe('1200.0000')
    expect(roundMoney('1250.0000')).toBe('1300.0000')
    expect(roundMoney('999.9999')).toBe('1000.0000')
    expect(roundMoney('234.5600')).toBe('230.0000')
    expect(roundMoney('4849.0000')).toBe('4800.0000')
    expect(roundMoney('4850.0000')).toBe('4900.0000')
    expect(roundMoney('-4850.0000')).toBe('-4900.0000')
    expect(roundMoney('23456.7800')).toBe('23000.0000')
    expect(roundMoney('23500.0000')).toBe('24000.0000')
    expect(roundMoney('12.3400')).toBe('10.0000')
    expect(roundMoney('5.0000')).toBe('10.0000')
    expect(roundMoney('4.9999')).toBe('0.0000')
    expect(roundMoney('0.0000')).toBe('0.0000')
    expect(roundStep(5_000_000n)).toBe(100_000n)
  })
})

describe('redactReport defaults', () => {
  const g = generateReport(1)
  const view = redactReport(shareSourceOf(g.summary, null), DEFAULT_SHARE_SETTINGS, money)

  it('shows percentages and rankings and no dollar amount', () => {
    const text = allText(view)
    expect(text).not.toMatch(/\$/)
    expect(view.lines.map((l) => l.label)).toEqual(['Income', 'Spending', 'Debt payments', 'Left over', 'Saved'])
    expect(view.lines.every((l) => !l.amountShown)).toBe(true)
    expect(view.lines.find((l) => l.id === 'spending')!.headline).toMatch(/^\d+% of income$/)
    expect(view.categories).toHaveLength(5)
    expect(view.categories[0]!.share).toMatch(/^\d+% of spending$/)
    expect(view.categories.every((c) => c.amount === null)).toBe(true)
    expect(view.merchants).toBeNull()
  })

  it('names no account and no merchant', () => {
    const text = allText(redactReport(shareSourceOf(g.summary, g.merchants), DEFAULT_SHARE_SETTINGS, money))
    for (const name of [...g.accountNames, ...g.merchantNames]) expect(text).not.toContain(name)
  })

  it('has a file name made of the period alone', () => {
    expect(view.fileName).toBe('wicker-money-october-2026-share')
    expect(view.description).toContain('October 2026')
  })
})

describe('modes', () => {
  const g = generateReport(2)
  const source = shareSourceOf(g.summary, g.merchants)
  const settings = (over: Partial<ShareSettings>, figures: Partial<ShareSettings['figures']> = {}): ShareSettings =>
    ({ ...DEFAULT_SHARE_SETTINGS, ...over, figures: { ...DEFAULT_SHARE_SETTINGS.figures, ...figures } })

  it('exact shows the amount as the host formats it, rounded says "about" and drops the empty cents', () => {
    const exact = redactReport(source, settings({}, { income: 'exact' }), money).lines[0]!
    expect(exact.amountShown).toBe(true)
    expect(exact.headline).toBe(money(g.summary.current.totals.income))
    const rounded = redactReport(source, settings({}, { income: 'rounded' }), money).lines[0]!
    expect(rounded.headline).toMatch(/^about \$[\d,]+$/)
    expect(rounded.headline).toBe(`about $${(Math.round(Number(g.summary.current.totals.income) / 1000) * 1000).toLocaleString('en-US')}`)
  })

  it('drops the empty cents of a rounded amount in other locales too', () => {
    const euro = (v: string): string => `${Number(v).toLocaleString('de-DE', { minimumFractionDigits: 2 })} €`
    const line = redactReport(source, settings({}, { income: 'rounded' }), euro).lines[0]!
    expect(line.headline).toMatch(/^about [\d.]+ €$/)
  })

  it('a hidden figure still gets its percentage as the headline, a shown one keeps them as details', () => {
    const hidden = redactReport(source, settings({}), money).lines.find((l) => l.id === 'spending')!
    expect(hidden.headline).toMatch(/% of income/)
    const shown = redactReport(source, settings({}, { spending: 'exact' }), money).lines.find((l) => l.id === 'spending')!
    expect(shown.details.join(' ')).toMatch(/% of income/)
    expect(shown.headline).toBe(money(g.summary.current.totals.spending))
  })

  it('shows merchants only when asked, with their amounts only when asked', () => {
    const off = redactReport(source, settings({ showMerchants: false, merchants: 'exact' }), money)
    expect(off.merchants).toBeNull()
    expect(allText(off)).not.toContain(g.merchantNames[0]!)
    const on = redactReport(source, settings({ showMerchants: true }), money)
    expect(on.merchants).toHaveLength(5)
    expect(on.merchants!.every((m) => m.amount === null)).toBe(true)
    const withAmounts = redactReport(source, settings({ showMerchants: true, merchants: 'rounded' }), money)
    expect(withAmounts.merchants!.every((m) => /^about \$/.test(m.amount ?? ''))).toBe(true)
  })

  it('ranks categories largest first, sharing the positive total, and says "under 1%" for a sliver', () => {
    const big = { ...g.summary, categories: [
      { categoryId: 'a', name: 'Tiny', amount: '1.0000', prior: '0.0000', change: '1.0000' },
      { categoryId: 'b', name: 'Huge', amount: '9999.0000', prior: '0.0000', change: '1.0000' },
      { categoryId: 'c', name: 'Refund', amount: '-50.0000', prior: '0.0000', change: '1.0000' },
    ] }
    const v = redactReport(shareSourceOf(big, null), DEFAULT_SHARE_SETTINGS, money)
    expect(v.categories.map((c) => [c.rank, c.name, c.share])).toEqual([[1, 'Huge', '100% of spending'], [2, 'Tiny', 'under 1% of spending']])
  })
})

describe('periods that went badly or not at all', () => {
  const words = (g: Generated, tweak: (g: Generated) => Generated = (x) => x) =>
    redactReport(shareSourceOf(tweak(g).summary, null), DEFAULT_SHARE_SETTINGS, money).lines.find((l) => l.id === 'leftOver')!.headline

  it('tells a negative left over in words and a percentage of income, with no dollar sign', () => {
    const g = generateReport(3, { negativeLeftOver: true })
    expect(words(g)).toMatch(/^Spent \d+% more than came in$/)
  })

  it('tells zero, and no income, in words alone', () => {
    const g = generateReport(4)
    const withTotals = (t: Partial<Generated['summary']['current']['totals']>) => (x: Generated): Generated =>
      ({ ...x, summary: { ...x.summary, current: { ...x.summary.current, totals: { ...x.summary.current.totals, ...t } } } })
    expect(words(g, withTotals({ leftOver: '0.0000' }))).toBe('Broke even')
    expect(words(g, withTotals({ income: '0.0000', leftOver: '-20000.0000' }))).toBe('Spent more than came in')
    expect(words(g, withTotals({ income: '0.0000', leftOver: '20000.0000' }))).toBe('Kept some of what came in')
  })

  it('tells savings that fell, grew or stood still', () => {
    const g = generateReport(5)
    const saved = (current: string) => redactReport(shareSourceOf({
      ...g.summary, comparison: { ...g.summary.comparison, saved: { ...g.summary.comparison.saved, current } },
    }, null), DEFAULT_SHARE_SETTINGS, money).lines.find((l) => l.id === 'saved')!.headline
    expect(saved('-30000.0000')).toMatch(/^Savings went down by \d+% of income$/)
    expect(saved('30000.0000')).toMatch(/^Savings grew by \d+% of income$/)
    expect(saved('0.0000')).toBe('Savings did not change')
  })

  it('has no debt payments line when there were none in either period', () => {
    const g = generateReport(6)
    const none = { ...g.summary, current: { ...g.summary.current, totals: { ...g.summary.current.totals, debtPayments: '0.0000' } },
      previous: { ...g.summary.previous, totals: { ...g.summary.previous.totals, debtPayments: '0.0000' } } }
    expect(redactReport(shareSourceOf(none, null), DEFAULT_SHARE_SETTINGS, money).lines.map((l) => l.id)).not.toContain('debtPayments')
  })

  it('says there is nothing to share when the period has no data', () => {
    const g = generateReport(7, { withData: false })
    const v = redactReport(shareSourceOf(g.summary, null), DEFAULT_SHARE_SETTINGS, money)
    expect(v.empty).toBe(true)
    expect(v.lines).toEqual([])
    expect(v.description).toContain('nothing to share')
  })

  it('says how a figure moved, in whole percent and words', () => {
    const g = generateReport(8)
    const mk = (income: string, prior: string) => redactReport(shareSourceOf({
      ...g.summary, current: { ...g.summary.current, totals: { ...g.summary.current.totals, income } },
      previous: { ...g.summary.previous, totals: { ...g.summary.previous.totals, income: prior } },
    }, null), DEFAULT_SHARE_SETTINGS, money).lines[0]!.headline
    expect(mk('10500.0000', '10000.0000')).toBe('Up 5% from September 2026')
    expect(mk('9000.0000', '10000.0000')).toBe('Down 10% from September 2026')
    expect(mk('10000.0000', '10000.0000')).toBe('No change from September 2026')
    expect(mk('10000.0000', '0.0000')).toBe('Nothing to compare with in September 2026')
  })
})

describe('what is hidden is not there (generated reports and settings)', () => {
  it('holds for 300 reports with random settings: no hidden amount, no account name, no hidden merchant in the view model', () => {
    for (let seed = 100; seed < 400; seed++) {
      const g = generateReport(seed, { negativeLeftOver: seed % 4 === 0, withData: seed % 17 !== 0 })
      const s = generateSettings(seed)
      const view = redactReport(shareSourceOf(g.summary, g.merchants), s, money)
      const text = allText(view)
      for (const name of g.accountNames) expect(text, `seed ${seed}`).not.toContain(name)
      for (const amount of hiddenAmounts(g, s)) {
        for (const form of formsOf(amount)) expect(contains(text, form), `seed ${seed}, form ${form}`).toBe(false)
      }
      if (!s.showMerchants) for (const name of g.merchantNames) expect(text, `seed ${seed}`).not.toContain(name)
      expect(FIGURE_MODES).toContain(s.categories)
    }
  })

  it('is a pure function: the same input gives the same view, and the input is not changed', () => {
    const g = generateReport(9)
    const source = shareSourceOf(g.summary, g.merchants)
    const before = JSON.stringify(source)
    const s = generateSettings(9)
    expect(redactReport(source, s, money)).toEqual(redactReport(source, s, money))
    expect(JSON.stringify(source)).toBe(before)
  })

  it('the source holds no account name, account balance or id', () => {
    const g = generateReport(10)
    const text = JSON.stringify(shareSourceOf(g.summary, g.merchants))
    for (const name of g.accountNames) expect(text).not.toContain(name)
    for (const a of g.summary.current.saved.accounts) expect(text).not.toContain(a.accountId + '"')
    expect(text).not.toMatch(/Sinking/)
  })
})
