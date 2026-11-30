import { addMoney } from '@wickermoney/plugin-sdk/money'
import type { MerchantsResponse, PeriodSummary, SummaryResponse } from '../../shared/index.js'
import { compare } from '../../shared/index.js'
import { DEFAULT_SHARE_SETTINGS, FIGURE_MODES, SHARE_FIGURES, type FigureMode, type ShareSettings } from '../../shared/index.js'

/** A small deterministic generator, so a failing case can be replayed from its seed. */
export function rng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** A generated report and everything in it that a share must or must not show. */
export interface Generated {
  readonly summary: SummaryResponse
  readonly merchants: MerchantsResponse
  /** Every account name that is anywhere in the response. A share must never contain one. */
  readonly accountNames: readonly string[]
  /** Every merchant name. */
  readonly merchantNames: readonly string[]
}

const WORDS = ['Rent', 'Groceries', 'Dining', 'Fuel', 'Travel', 'Gifts', 'Pets', 'Health', 'Fun', 'Gym', 'Books', 'Tools']

/**
 * A report with distinctive amounts: every amount has at least five whole digits and none repeats, so a search for one
 * in a text cannot be fooled by a percentage or a date.
 */
export function generateReport(seed: number, opts: { withData?: boolean; negativeLeftOver?: boolean } = {}): Generated {
  const r = rng(seed)
  const used = new Set<string>()
  const amount = (): string => {
    for (;;) {
      const whole = 10_000 + Math.floor(r() * 989_999)
      const cents = String(Math.floor(r() * 100)).padStart(2, '0')
      const text = `${whole}.${cents}00`
      if (!used.has(String(whole))) { used.add(String(whole)); return text }
    }
  }
  const token = (): string => `Q${Math.floor(r() * 1e9).toString(36)}X`
  const accountNames = Array.from({ length: 3 }, () => `Acct ${token()} Savings`)
  const merchantNames = Array.from({ length: 7 }, () => `Shop ${token()}`)
  const income = amount()
  const spending = amount()
  const debt = amount()
  const leftOver = opts.negativeLeftOver === true ? `-${amount()}` : amount()
  const saved = amount()
  const priorOf = (): string => amount()
  const period = (label: string, totals: PeriodSummary['totals'], net: string): PeriodSummary => ({
    period: { from: '2026-10-01', to: '2026-11-01', label, days: 31 },
    totals,
    months: [{ month: '2026-10', ...totals }],
    saved: {
      accounts: accountNames.map((name, i) => ({
        accountId: `a${i}`, name, role: 'savings' as const, startBalance: amount(), endBalance: amount(), depositsIn: amount(),
        withdrawalsOut: amount(), interestAndOther: amount(), movedIn: '0.0000', movedOut: '0.0000', net: amount(),
      })),
      depositsIn: '0.0000', withdrawalsOut: '0.0000', interestAndOther: '0.0000', movedNet: '0.0000', net,
    },
    sinkingFunds: [{ accountId: 's1', name: `Fund ${token()} Sinking`, startBalance: amount(), endBalance: amount(), moneyIn: amount(), moneyOut: amount() }],
  })
  const priorTotals = { income: priorOf(), spending: priorOf(), debtPayments: priorOf(), leftOver: priorOf() }
  const priorSaved = priorOf()
  const current = period('October 2026', { income, spending, debtPayments: debt, leftOver }, saved)
  const previous = period('September 2026', priorTotals, priorSaved)
  const categoryAmounts = WORDS.slice(0, 7).map(() => amount())
  const summary: SummaryResponse = {
    preset: 'last-month', today: '2026-11-05', current, previous,
    comparison: {
      income: compare(income, priorTotals.income), spending: compare(spending, priorTotals.spending),
      debtPayments: compare(debt, priorTotals.debtPayments), leftOver: compare(leftOver, priorTotals.leftOver), saved: compare(saved, priorSaved),
    },
    categories: categoryAmounts.map((a, i) => ({ categoryId: `c${i}`, name: WORDS[i]!, amount: a, prior: priorOf(), change: '1.0000' })),
    shortfall: opts.negativeLeftOver === true ? { amount: amount(), coveredFromSavings: amount(), otherSources: amount() } : null,
    sinking: { withdrawals: amount(), adjustment: amount(), leftOverExcluding: amount() },
    runway: { months: '3.4', reason: null, balance: amount(), averageMonthly: amount(), from: '2025-10-01', to: '2026-11-01', days: 396, basis: 'full' },
    hasData: opts.withData !== false,
  }
  const totals = merchantNames.map(() => amount())
  const merchants: MerchantsResponse = {
    period: current.period,
    total: totals.reduce((s, t) => addMoney(s, t), '0.0000'),
    groups: merchantNames.map((name, i) => ({ key: name.toLowerCase(), name, total: totals[i]!, count: 1, viaAlias: false, variants: [{ merchant: name, total: totals[i]!, count: 1 }] })),
    distinctMerchants: merchantNames.length,
    suggestions: [],
  }
  return { summary, merchants, accountNames, merchantNames }
}

/** Random settings, never the defaults every time. */
export function generateSettings(seed: number): ShareSettings {
  const r = rng(seed ^ 0x9e3779b9)
  const mode = (): FigureMode => FIGURE_MODES[Math.floor(r() * FIGURE_MODES.length)]!
  return {
    ...DEFAULT_SHARE_SETTINGS,
    figures: Object.fromEntries(SHARE_FIGURES.map((id) => [id, mode()])) as ShareSettings['figures'],
    categories: mode(),
    showMerchants: r() < 0.5,
    merchants: mode(),
  }
}

/** The forms an amount could take in text: raw, with cents, with a thousands separator. For absence checks only. */
export function formsOf(amountText: string): string[] {
  const abs = amountText.replace('-', '')
  const [whole = '', fraction = ''] = abs.split('.')
  const cents = fraction.slice(0, 2)
  const grouped = Number(whole).toLocaleString('en-US')
  return [whole, `${whole}.${cents}`, grouped, `${grouped}.${cents}`, abs]
}
