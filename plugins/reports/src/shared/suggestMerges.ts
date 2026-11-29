import { moneyToUnits } from '@wickermoney/plugin-sdk/money'
import type { MerchantGroup } from './merchants.js'

/** Why two groups look like one business. */
export type MergeReason = 'prefix' | 'spacing' | 'typo'

/** One group named in a suggestion. */
export interface MergeSide {
  readonly key: string
  readonly name: string
  readonly total: string
  readonly count: number
}

/** A pair of groups the person may want to treat as one. */
export interface MergeSuggestion {
  /** The smaller group; accepting adds an alias from its key. */
  readonly from: MergeSide
  /** The larger group, whose name the merged group keeps. */
  readonly into: MergeSide
  readonly reason: MergeReason
}

/** The most suggestions returned. */
export const MAX_SUGGESTIONS = 20
/** Only the largest groups are compared, which bounds the pairs checked (150 x 150 / 2). */
const MAX_COMPARED = 150
/** A prefix or a spacing match needs at least this many characters, so `a` and `abc` are never offered. */
const MIN_KEY_LENGTH = 4
/** A one-letter difference is only credible in a name this long. */
const MIN_TYPO_LENGTH = 8

/** `true` when `a` and `b` differ by at most one inserted, deleted or changed letter. */
function withinOneEdit(a: string, b: string): boolean {
  if (a === b) return true
  if (Math.abs(a.length - b.length) > 1) return false
  let i = 0
  while (i < a.length && i < b.length && a[i] === b[i]) i += 1
  if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1)
  const [short, long] = a.length < b.length ? [a, b] : [b, a]
  return short.slice(i) === long.slice(i + 1)
}

function reasonFor(a: string, b: string): MergeReason | null {
  if (a.length >= MIN_KEY_LENGTH && b.length >= MIN_KEY_LENGTH && a.replace(/ /g, '') === b.replace(/ /g, '')) return 'spacing'
  const [short, long] = a.length <= b.length ? [a, b] : [b, a]
  if (short.length >= MIN_KEY_LENGTH && long.startsWith(`${short} `)) return 'prefix'
  if (a.length >= MIN_TYPO_LENGTH && b.length >= MIN_TYPO_LENGTH && withinOneEdit(a, b)) return 'typo'
  return null
}

const side = (g: MerchantGroup): MergeSide => ({ key: g.key, name: g.name, total: g.total, count: g.count })

/**
 * Suggests merging groups that look like one business (tier 3).
 *
 * Two groups are offered when their keys differ only in spacing (`mc donalds`,
 * `mcdonalds`), when one key is the other followed by more words
 * (`starbucks`, `starbucks coffee`), or, for names of eight characters or
 * more, by one letter (`walgreens`, `walgreen`). Only the 150 largest groups
 * are compared. The smaller group is the one that moves (`from`), and it must
 * not already be grouped by an alias, so a choice the person made is never
 * undone. A group appears in at most one suggestion, so accepting one cannot
 * change what another says. The list is the 20 pairs with the largest combined
 * total.
 *
 * @param groups - Merchant groups from `foldMerchants`.
 * @returns The suggestions, largest combined total first.
 */
export function suggestMerges(groups: readonly MerchantGroup[]): MergeSuggestion[] {
  const compared = groups.slice(0, MAX_COMPARED)
  const candidates: { suggestion: MergeSuggestion; combined: bigint }[] = []
  for (let i = 0; i < compared.length; i += 1) {
    for (let j = i + 1; j < compared.length; j += 1) {
      const a = compared[i]
      const b = compared[j]
      if (a === undefined || b === undefined || a.key === '' || b.key === '') continue
      const reason = reasonFor(a.key, b.key)
      if (reason === null) continue
      // `groups` is sorted by total, so `a` is the larger (or equal): `b` moves into it.
      if (b.viaAlias) continue
      candidates.push({
        suggestion: { from: side(b), into: side(a), reason },
        combined: moneyToUnits(a.total) + moneyToUnits(b.total),
      })
    }
  }
  candidates.sort((x, y) => (x.combined === y.combined ? (x.suggestion.from.key < y.suggestion.from.key ? -1 : 1) : x.combined > y.combined ? -1 : 1))
  const used = new Set<string>()
  const out: MergeSuggestion[] = []
  for (const { suggestion } of candidates) {
    if (used.has(suggestion.from.key) || used.has(suggestion.into.key)) continue
    used.add(suggestion.from.key)
    used.add(suggestion.into.key)
    out.push(suggestion)
    if (out.length === MAX_SUGGESTIONS) break
  }
  return out
}

