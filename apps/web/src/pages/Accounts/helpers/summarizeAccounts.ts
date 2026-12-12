import type { Account } from '../../../models/index.js'

/** Account types whose balance is money owed rather than money held. */
const DEBT_TYPES: readonly string[] = ['credit_card', 'loan']

/** Money is kept to four decimal places (`numeric(19,4)`). */
const SCALE = 4

/** What {@link summarizeAccounts} returns. */
export interface AccountsSummary {
  /** The one currency every summed account uses. */
  readonly currencyCode: string
  /** Decimal string: the balances of checking, savings and investment accounts. */
  readonly assets: string
  /** Decimal string: the balances of credit cards and loans (negative when owed). */
  readonly debts: string
}

/** Parses a plain decimal string to an integer count of 1/10,000ths, or `null`. */
function toScaled(value: string): bigint | null {
  const m = /^([+-])?(\d*)(?:\.(\d*))?$/.exec(value.trim())
  if (m === null || (m[2] === '' && (m[3] ?? '') === '')) return null
  const digits = `${m[2] === '' ? '0' : m[2] ?? '0'}${(m[3] ?? '').padEnd(SCALE, '0').slice(0, SCALE)}`
  const n = BigInt(digits)
  return m[1] === '-' ? -n : n
}

/** Formats 1/10,000ths back to a decimal string. */
function fromScaled(n: bigint): string {
  const negative = n < 0n
  const digits = (negative ? -n : n).toString().padStart(SCALE + 1, '0')
  const split = digits.length - SCALE
  return `${negative ? '-' : ''}${digits.slice(0, split)}.${digits.slice(split)}`
}

/**
 * Totals the active accounts into Assets and Debts, exactly (no `number`).
 *
 * Returns `null` when there is nothing to total, when the accounts use more
 * than one currency (a sum across currencies would be meaningless), or when a
 * balance is not a plain decimal.
 *
 * @param accounts - The listed accounts; archived ones are skipped.
 * @returns The two totals, or `null`.
 */
export function summarizeAccounts(accounts: readonly Account[]): AccountsSummary | null {
  const active = accounts.filter((a) => a.archivedAt === null)
  if (active.length === 0) return null
  const currencies = new Set(active.map((a) => a.currencyCode))
  if (currencies.size !== 1) return null
  let assets = 0n
  let debts = 0n
  for (const a of active) {
    const n = toScaled(a.balance)
    if (n === null) return null
    if (DEBT_TYPES.includes(a.accountType)) debts += n
    else assets += n
  }
  return { currencyCode: active[0]!.currencyCode, assets: fromScaled(assets), debts: fromScaled(debts) }
}

/**
 * The currency most accounts use, which the phone cards leave unsaid.
 *
 * @param accounts - The listed accounts.
 * @returns The most common code (ties go to the first seen), or `null` for none.
 */
export function dominantCurrency(accounts: readonly Account[]): string | null {
  const counts = new Map<string, number>()
  for (const a of accounts) counts.set(a.currencyCode, (counts.get(a.currencyCode) ?? 0) + 1)
  let best: string | null = null
  let bestCount = 0
  for (const [code, count] of counts) {
    if (count > bestCount) { best = code; bestCount = count }
  }
  return best
}
