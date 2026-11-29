import { moneyToUnits, unitsToMoney } from '@wickermoney/plugin-sdk/money'
import { merchantKey, merchantLabel } from './merchantKey.js'

/** How an alias's pattern is compared with a merchant's key. */
export type AliasMatchType = 'exact' | 'contains'

/** A person's own grouping: merchants whose key matches `pattern` are shown as `canonical`. */
export interface MerchantAlias {
  readonly id: string
  /** The comparison form of the pattern (see {@link merchantKey}). */
  readonly pattern: string
  readonly matchType: AliasMatchType
  readonly canonical: string
}

/** What the database returns per distinct stored merchant: money out minus refunds, and how many transactions. */
export interface MerchantRow {
  /** The merchant exactly as stored. */
  readonly merchant: string
  /** Net spending at this merchant, a decimal string; money out is positive. */
  readonly total: string
  /** Distinct transactions behind it. */
  readonly count: number
}

/** One spelling of a merchant inside a group. */
export interface MerchantVariant {
  readonly merchant: string
  readonly total: string
  readonly count: number
}

/** Merchants that are the same business once spelling, store numbers and the person's aliases are accounted for. */
export interface MerchantGroup {
  /** The group's key: the shared comparison key, or the key of the alias's canonical name. */
  readonly key: string
  /** What the group is called: the alias's name, or the spelling used most often. */
  readonly name: string
  /** Net spending, a decimal string. */
  readonly total: string
  /** Transactions in the group. */
  readonly count: number
  /** `true` when at least one stored spelling was grouped by one of the person's aliases. */
  readonly viaAlias: boolean
  /** The stored spellings, largest first. */
  readonly variants: readonly MerchantVariant[]
}

/**
 * Finds the alias that applies to a merchant key.
 *
 * Precedence, so the answer never depends on the order rows came back in:
 * an `exact` alias beats a `contains` alias; among `contains` aliases the
 * longest pattern wins (the most specific); a tie goes to the pattern that sorts
 * first, then the lower id.
 *
 * @param key - The merchant's {@link merchantKey}.
 * @param aliases - The person's aliases.
 * @returns The alias that applies, or `undefined`.
 */
export function matchAlias(key: string, aliases: readonly MerchantAlias[]): MerchantAlias | undefined {
  let best: MerchantAlias | undefined
  for (const alias of aliases) {
    const hit = alias.matchType === 'exact' ? alias.pattern === key : alias.pattern !== '' && key.includes(alias.pattern)
    if (hit && (best === undefined || beats(alias, best))) best = alias
  }
  return best
}

function beats(a: MerchantAlias, b: MerchantAlias): boolean {
  if (a.matchType !== b.matchType) return a.matchType === 'exact'
  if (a.pattern.length !== b.pattern.length) return a.pattern.length > b.pattern.length
  if (a.pattern !== b.pattern) return a.pattern < b.pattern
  return a.id < b.id
}

interface Accumulator {
  total: bigint
  count: number
  viaAlias: boolean
  variants: Map<string, { total: bigint; count: number }>
  names: Map<string, bigint>
}

/**
 * Groups merchants in three tiers: the key, the person's aliases, nothing else.
 *
 * Tier 1 groups spellings that share a {@link merchantKey}. Tier 2 sends a key
 * to the name of the alias that matches it ({@link matchAlias}); aliases that
 * give the same name, in any capitalisation, meet in one group, and so does an
 * unaliased merchant whose own key equals that name's key. Suggested merges are
 * a separate step (`suggestMerges`).
 *
 * Money is added in exact integer units.
 *
 * @param rows - Net spending per stored merchant.
 * @param aliases - The person's aliases.
 * @returns The groups, largest total first (ties by name).
 */
export function foldMerchants(rows: readonly MerchantRow[], aliases: readonly MerchantAlias[]): MerchantGroup[] {
  const groups = new Map<string, Accumulator>()
  for (const row of rows) {
    const key = merchantKey(row.merchant)
    const alias = matchAlias(key, aliases)
    const groupKey = alias === undefined ? key : merchantKey(alias.canonical) || alias.canonical.toLowerCase()
    const units = moneyToUnits(row.total)
    let group = groups.get(groupKey)
    if (group === undefined) {
      group = { total: 0n, count: 0, viaAlias: false, variants: new Map(), names: new Map() }
      groups.set(groupKey, group)
    }
    group.total += units
    group.count += row.count
    if (alias !== undefined) {
      group.viaAlias = true
      group.names.set(alias.canonical, (group.names.get(alias.canonical) ?? 0n) + units)
    }
    const variant = group.variants.get(row.merchant) ?? { total: 0n, count: 0 }
    variant.total += units
    variant.count += row.count
    group.variants.set(row.merchant, variant)
  }

  const out: MerchantGroup[] = []
  for (const [key, group] of groups) {
    const variants: MerchantVariant[] = [...group.variants].map(([merchant, v]) => ({
      merchant, total: unitsToMoney(v.total), count: v.count,
    }))
    // The spelling used most often names an unaliased group; ties go to the larger spend, then to text order.
    const byUse = [...variants].sort((a, b) => b.count - a.count || largerFirst(a.total, b.total) || compareText(a.merchant, b.merchant))
    const named = [...group.names]
      .sort((a, b) => (a[1] === b[1] ? compareText(a[0], b[0]) : a[1] > b[1] ? -1 : 1))[0]?.[0]
    const spelled = merchantLabel(byUse[0]?.merchant ?? '')
    out.push({
      key,
      name: named ?? (spelled === '' ? '(no merchant)' : spelled),
      total: unitsToMoney(group.total),
      count: group.count,
      viaAlias: group.viaAlias,
      variants: variants.sort((a, b) => largerFirst(a.total, b.total) || compareText(a.merchant, b.merchant)),
    })
  }
  return out.sort((a, b) => largerFirst(a.total, b.total) || compareText(a.name, b.name))
}

/** Sort order for amounts, largest first: negative when `a` is the larger. */
function largerFirst(a: string, b: string): number {
  const d = moneyToUnits(b) - moneyToUnits(a)
  return d === 0n ? 0 : d > 0n ? 1 : -1
}

/** Locale-independent string order, so the same input always sorts the same way. */
function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}
