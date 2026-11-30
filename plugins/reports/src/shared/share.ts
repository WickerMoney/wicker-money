import { divideUnits, moneyToUnits, unitsToMoney } from '@wickermoney/plugin-sdk/money'
import type { MerchantsResponse, SummaryResponse } from './types.js'

/**
 * The redaction layer for a shared report (phase 4 of the reports plan).
 *
 * `redactReport` is a pure function: report figures and the person's choices go in, a **view model** comes out, and the
 * share view, the content card, the card's alternative text and the file name are all drawn from that view model and
 * from nothing else. A value the person chose to hide is therefore not hidden *in* the view model, it is not *there*:
 * the model holds only text that is allowed to be seen, and no raw amount.
 *
 * Two things make that true by construction rather than by care:
 *
 * 1. `shareSourceOf` copies only what a share may use out of the server's responses. Account names, account balances,
 *    transaction ids, purchases and the roles never enter the source, so no later change can leak one.
 * 2. `redactReport` turns every amount into its final words (`about $1,200`, or nothing) at once; later code only sees
 *    the words.
 *
 * What a share can still reveal is what the percentages and rankings say: see the plugin README.
 */

/** How one figure appears: to the cent, rounded, or not at all. */
export const FIGURE_MODES = ['exact', 'rounded', 'hidden'] as const
/** One of {@link FIGURE_MODES}. */
export type FigureMode = (typeof FIGURE_MODES)[number]

/** The headline figures a share can show. */
export const SHARE_FIGURES = ['income', 'spending', 'debtPayments', 'leftOver', 'saved'] as const
/** One of {@link SHARE_FIGURES}. */
export type ShareFigureId = (typeof SHARE_FIGURES)[number]

/** What the person chose to show. */
export interface ShareSettings {
  /** The amount shown for each headline figure. */
  readonly figures: Readonly<Record<ShareFigureId, FigureMode>>
  /** The amounts beside the category ranking. */
  readonly categories: FigureMode
  /** Whether merchant names appear at all. */
  readonly showMerchants: boolean
  /** The amounts beside the merchant ranking (used only when merchant names are shown). */
  readonly merchants: FigureMode
}

/** Nothing in dollars, no merchant names: percentages and rankings only. */
export const DEFAULT_SHARE_SETTINGS: ShareSettings = {
  figures: { income: 'hidden', spending: 'hidden', debtPayments: 'hidden', leftOver: 'hidden', saved: 'hidden' },
  categories: 'hidden',
  showMerchants: false,
  merchants: 'hidden',
}

/** How many categories and merchants a share ranks. */
export const SHARE_TOP_N = 5
/** The longest a merchant or category name is drawn. */
export const SHARE_NAME_MAX = 36

/** One amount and, for the ones that count, its prior-period twin. The only money the redaction may read. */
interface Pair { readonly current: string; readonly prior: string }

/** Everything a share may be made from. Built by {@link shareSourceOf}; holds no account name and no id. */
export interface ShareSource {
  readonly hasData: boolean
  readonly periodLabel: string
  readonly priorLabel: string
  readonly income: Pair
  readonly spending: Pair
  readonly debtPayments: Pair
  readonly leftOver: Pair
  readonly saved: Pair
  readonly categories: readonly { readonly name: string; readonly amount: string }[]
  /** `null` when merchants were not asked for. */
  readonly merchants: readonly { readonly name: string; readonly total: string }[] | null
}

/** One headline figure in the view model. */
export interface ShareLine {
  readonly id: ShareFigureId
  readonly label: string
  /** The biggest text: the amount when it is shown, else the key percentage or phrase. Never a hidden amount. */
  readonly headline: string
  /** Whether {@link headline} is an amount. */
  readonly amountShown: boolean
  /** Smaller lines: percentages of income and the change from the period before, in words. */
  readonly details: readonly string[]
}

/** One ranked name in the view model. */
export interface ShareRank {
  readonly rank: number
  readonly name: string
  /** `32% of spending`. */
  readonly share: string
  /** The amount, when the person chose to show it. */
  readonly amount: string | null
}

/** The redacted report: the only thing the share view and the card draw. */
export interface ShareView {
  readonly empty: boolean
  readonly title: string
  readonly period: string
  readonly lines: readonly ShareLine[]
  readonly categories: readonly ShareRank[]
  /** `null` when merchant names are off. */
  readonly merchants: readonly ShareRank[] | null
  readonly footer: string
  /** One paragraph for a screen reader, built from the same text. */
  readonly description: string
  /** The suggested file name, without an extension. */
  readonly fileName: string
}

/**
 * Copies the few fields a share may use out of the server's answers.
 *
 * @param summary - `GET /summary`.
 * @param merchants - `GET /merchants`, or `null` when merchant names are not shown.
 * @returns The source. It has no account name, account balance, id, transaction or role.
 */
export function shareSourceOf(summary: SummaryResponse, merchants: MerchantsResponse | null): ShareSource {
  const { comparison, current, previous } = summary
  return {
    hasData: summary.hasData,
    periodLabel: current.period.label,
    priorLabel: previous.period.label,
    income: { current: current.totals.income, prior: previous.totals.income },
    spending: { current: current.totals.spending, prior: previous.totals.spending },
    debtPayments: { current: current.totals.debtPayments, prior: previous.totals.debtPayments },
    leftOver: { current: current.totals.leftOver, prior: previous.totals.leftOver },
    saved: { current: comparison.saved.current, prior: comparison.saved.prior },
    categories: summary.categories.map((c) => ({ name: c.name, amount: c.amount })),
    merchants: merchants === null ? null : merchants.groups.map((g) => ({ name: g.name, total: g.total })),
  }
}

/** The nearest 10 below 1,000, the nearest 100 below 10,000, the nearest 1,000 from there up (half away from zero). */
export function roundStep(units: bigint): bigint {
  const abs = units < 0n ? -units : units
  const unit = 10_000n
  if (abs < 1_000n * unit) return 10n * unit
  if (abs < 10_000n * unit) return 100n * unit
  return 1_000n * unit
}

/** Rounds an amount to {@link roundStep}, half away from zero. */
export function roundMoney(value: string): string {
  const units = moneyToUnits(value)
  const step = roundStep(units)
  return unitsToMoney(divideUnits(units, step) * step)
}

/** Drops a fractional part that is all zeros from a formatted amount (`$1,200.00` to `$1,200`, `1.200,00 €` to `1.200 €`). */
function trimZeroFraction(text: string): string {
  return text.replace(/[.,]0{2,4}(?=\D*$)/, '')
}

/** A whole percentage of `part` in `whole`, half away from zero; `null` when `whole` is zero or less. */
function percentOf(part: string, whole: string): bigint | null {
  const w = moneyToUnits(whole)
  if (w <= 0n) return null
  return divideUnits(moneyToUnits(part) * 100n, w)
}

/** How a figure moved against the period before, in words and a whole percentage. */
function changePhrase(pair: Pair, priorLabel: string): string {
  const current = moneyToUnits(pair.current)
  const prior = moneyToUnits(pair.prior)
  if (current === prior) return `no change from ${priorLabel}`
  if (prior === 0n) return `nothing to compare with in ${priorLabel}`
  const pct = divideUnits((current - prior) * 100n, prior < 0n ? -prior : prior)
  const size = pct < 0n ? -pct : pct
  if (size === 0n) return `about the same as ${priorLabel}`
  return `${pct < 0n ? 'down' : 'up'} ${size}% from ${priorLabel}`
}

const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1)

const LABELS: Readonly<Record<ShareFigureId, string>> = {
  income: 'Income', spending: 'Spending', debtPayments: 'Debt payments', leftOver: 'Left over', saved: 'Saved',
}

/** The amount as words for a mode, or `null` when it is hidden. */
function amountText(value: string, mode: FigureMode, formatMoney: (value: string) => string): string | null {
  if (mode === 'hidden') return null
  if (mode === 'exact') return formatMoney(value)
  return `about ${trimZeroFraction(formatMoney(roundMoney(value)))}`
}

/** The percentage phrases for one figure, in order of importance. None holds a dollar amount. */
function phrasesFor(id: ShareFigureId, source: ShareSource): string[] {
  const pair = source[id]
  const income = source.income.current
  const ofIncome = percentOf(pair.current, income)
  const change = changePhrase(pair, source.priorLabel)
  const units = moneyToUnits(pair.current)
  switch (id) {
    case 'income':
      return [capital(change)]
    case 'spending':
      return [...(ofIncome === null ? [] : [`${ofIncome}% of income`]), change]
    case 'debtPayments':
      return [...(ofIncome === null ? [] : [`${ofIncome}% of income`]), change]
    case 'leftOver': {
      if (units === 0n) return ['Broke even']
      const size = ofIncome === null ? null : (ofIncome < 0n ? -ofIncome : ofIncome)
      if (units < 0n) return [size === null || size === 0n ? 'Spent more than came in' : `Spent ${size}% more than came in`]
      return [size === null || size === 0n ? 'Kept some of what came in' : `Kept ${size}% of income`]
    }
    case 'saved': {
      if (units === 0n) return ['Savings did not change']
      const size = ofIncome === null ? null : (ofIncome < 0n ? -ofIncome : ofIncome)
      const tail = size === null || size === 0n ? '' : ` by ${size}% of income`
      return [units < 0n ? `Savings went down${tail}` : `Savings grew${tail}`]
    }
  }
}

function lineOf(id: ShareFigureId, source: ShareSource, mode: FigureMode, formatMoney: (value: string) => string): ShareLine {
  const phrases = phrasesFor(id, source)
  const amount = amountText(source[id].current, mode, formatMoney)
  if (amount !== null) return { id, label: LABELS[id], headline: amount, amountShown: true, details: phrases }
  const [first = 'No figure', ...rest] = phrases
  return { id, label: LABELS[id], headline: first, amountShown: false, details: rest }
}

const clip = (name: string): string => {
  const clean = name.replace(/\s+/g, ' ').trim()
  return clean.length > SHARE_NAME_MAX ? `${clean.slice(0, SHARE_NAME_MAX - 1).trimEnd()}…` : clean
}

/** Ranks names by amount, largest first, with each one's share of the positive total. */
function rank(
  rows: readonly { readonly name: string; readonly amount: string }[], of: string, mode: FigureMode,
  formatMoney: (value: string) => string,
): ShareRank[] {
  const positive = rows.filter((r) => moneyToUnits(r.amount) > 0n)
  const total = positive.reduce((sum, r) => sum + moneyToUnits(r.amount), 0n)
  if (total === 0n) return []
  return [...positive]
    .sort((a, b) => {
      const d = moneyToUnits(b.amount) - moneyToUnits(a.amount)
      return d > 0n ? 1 : d < 0n ? -1 : a.name.localeCompare(b.name)
    })
    .slice(0, SHARE_TOP_N)
    .map((r, i) => {
      const pct = divideUnits(moneyToUnits(r.amount) * 100n, total)
      return {
        rank: i + 1,
        name: clip(r.name),
        share: pct === 0n ? `under 1% of ${of}` : `${pct}% of ${of}`,
        amount: amountText(r.amount, mode, formatMoney),
      }
    })
}

/** `november-2026`: lower case letters, digits and hyphens. The period's name, never a figure or a person's name. */
function slug(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
}

/**
 * Turns a report and the person's choices into the redacted view model.
 *
 * Defaults ({@link DEFAULT_SHARE_SETTINGS}) show no dollar amount and no merchant name. A negative or zero period
 * is told in words with a percentage of income when income is positive ("Spent 8% more than came in"), and in words
 * alone when it is not.
 *
 * @param source - From {@link shareSourceOf}.
 * @param settings - What the person chose to show.
 * @param formatMoney - The host's money formatter; called only for an amount that is shown.
 * @returns The view model: text only, nothing hidden in it.
 */
export function redactReport(
  source: ShareSource, settings: ShareSettings, formatMoney: (value: string) => string,
): ShareView {
  const title = 'Money recap'
  const footer = 'Made with Wicker Money'
  const fileName = `wicker-money-${slug(source.periodLabel) || 'report'}-share`
  if (!source.hasData) {
    return {
      empty: true, title, period: source.periodLabel, lines: [], categories: [], merchants: null, footer,
      description: `${title}, ${source.periodLabel}. There is nothing to share for this period.`, fileName,
    }
  }
  const ids = SHARE_FIGURES.filter((id) => id !== 'debtPayments'
    || moneyToUnits(source.debtPayments.current) !== 0n || moneyToUnits(source.debtPayments.prior) !== 0n)
  const lines = ids.map((id) => lineOf(id, source, settings.figures[id], formatMoney))
  const categories = rank(source.categories, 'spending', settings.categories, formatMoney)
  const merchants = settings.showMerchants && source.merchants !== null
    ? rank(source.merchants.map((m) => ({ name: m.name, amount: m.total })), 'merchant spending', settings.merchants, formatMoney)
    : null

  const say = (items: readonly ShareRank[]): string =>
    items.map((r) => `${r.rank}. ${r.name}, ${r.share}${r.amount === null ? '' : `, ${r.amount}`}`).join('; ')
  const description = [
    `${title}, ${source.periodLabel}.`,
    ...lines.map((l) => `${l.label}: ${[l.headline, ...l.details].join('; ')}.`),
    categories.length > 0 ? `Top categories: ${say(categories)}.` : '',
    merchants !== null && merchants.length > 0 ? `Top merchants: ${say(merchants)}.` : '',
    footer,
  ].filter((s) => s !== '').join(' ')

  return { empty: false, title, period: source.periodLabel, lines, categories, merchants, footer, description, fileName }
}
