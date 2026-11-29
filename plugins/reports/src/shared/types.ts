import type { Change, Runway, Shortfall } from './figures.js'
import type { MerchantGroup, MerchantAlias } from './merchants.js'
import type { Period, PeriodPreset } from './period.js'
import type { MergeSuggestion } from './suggestMerges.js'

/** What a person says an account is for in a report. */
export const ACCOUNT_ROLES = ['savings', 'emergency_fund', 'sinking_fund'] as const
export type AccountRole = (typeof ACCOUNT_ROLES)[number]

/** Whether a category's money counts as everyday spending or as a debt payment. */
export const CATEGORY_ROLES = ['spending', 'debt_payment'] as const
export type CategoryRole = (typeof CATEGORY_ROLES)[number]

/** Account types a role can be given to; a card, loan or investment account has none. */
export const ROLE_ACCOUNT_TYPES = ['savings', 'checking'] as const

/** The role an account has when none is stored: a savings account is `savings`, any other has none. */
export function defaultAccountRole(accountType: string): AccountRole | null {
  return accountType === 'savings' ? 'savings' : null
}

/** Money in, money out and what was left, for one month (or part of one at the edges of a custom range). */
export interface MonthRow {
  /** `YYYY-MM`. */
  readonly month: string
  readonly income: string
  readonly spending: string
  readonly debtPayments: string
  readonly leftOver: string
}

/** Income, spending, debt payments and what was left, for a whole period. Spending and debt payments are positive amounts. */
export interface Totals {
  readonly income: string
  readonly spending: string
  readonly debtPayments: string
  readonly leftOver: string
}

/** One account counted toward Saved (Savings or Emergency fund) and what moved in it. */
export interface SavedAccount {
  readonly accountId: string
  readonly name: string
  readonly role: Exclude<AccountRole, 'sinking_fund'>
  readonly startBalance: string
  readonly endBalance: string
  /** Money moved in from outside the savings accounts (transfers). */
  readonly depositsIn: string
  /** Money that left (transfers out, withdrawals, fees): the money "used to cover expenses". */
  readonly withdrawalsOut: string
  /** Interest and other money in that was not a transfer. */
  readonly interestAndOther: string
  /** Moved in from another account that has a role (Savings, Emergency fund or Sinking fund); not new savings. */
  readonly movedIn: string
  /** Moved out to another account that has a role. */
  readonly movedOut: string
  /** The net change in the balance over the period. */
  readonly net: string
}

/** What was saved across the counted accounts. */
export interface SavedSection {
  readonly accounts: readonly SavedAccount[]
  readonly depositsIn: string
  readonly withdrawalsOut: string
  readonly interestAndOther: string
  /** Moved in less moved out between accounts that have a role; zero between two counted accounts, not zero to a Sinking fund. */
  readonly movedNet: string
  /** Net change in the balance of every counted account: the headline "Saved" figure. */
  readonly net: string
}

/** A Sinking fund account: money in, money out and where it ended. Not part of Saved. */
export interface SinkingFund {
  readonly accountId: string
  readonly name: string
  readonly startBalance: string
  readonly endBalance: string
  readonly moneyIn: string
  readonly moneyOut: string
}

/** Everything the summary says about one period. */
export interface PeriodSummary {
  readonly period: Period
  readonly totals: Totals
  readonly months: readonly MonthRow[]
  readonly saved: SavedSection
  readonly sinkingFunds: readonly SinkingFund[]
}

/** Spending in one category in the period and in the prior one. */
export interface CategoryLine {
  readonly categoryId: string | null
  readonly name: string
  readonly amount: string
  readonly prior: string
  readonly change: string
}

/** `GET /summary`. */
export interface SummaryResponse {
  readonly preset: PeriodPreset
  readonly today: string
  readonly current: PeriodSummary
  /** The same figures for the period before, for the comparison. */
  readonly previous: PeriodSummary
  readonly comparison: {
    readonly income: Change
    readonly spending: Change
    readonly debtPayments: Change
    readonly leftOver: Change
    readonly saved: Change
  }
  /** Spending by category in the period, with the prior amount beside it. */
  readonly categories: readonly CategoryLine[]
  /** Set when left over is negative: how much of it left a savings account. */
  readonly shortfall: Shortfall | null
  readonly sinking: {
    /** Money that left Sinking fund accounts in the period. */
    readonly withdrawals: string
    /** What the "excluding sinking-fund spending" view takes off spending: the withdrawals, but never more than spending. */
    readonly adjustment: string
    /** Left over with that adjustment. */
    readonly leftOverExcluding: string
  }
  readonly runway: Runway
  /** `false` when neither the period nor the prior one has a single transaction. */
  readonly hasData: boolean
}

/** One of the largest purchases: a transaction, or one line of a split transaction. */
export interface Purchase {
  readonly transactionId: string
  readonly date: string
  readonly merchant: string
  /** What was spent, a positive amount. For a split transaction, the line's share. */
  readonly amount: string
  readonly categoryId: string | null
  readonly categoryName: string | null
  readonly accountName: string
  /** `true` when this is one line of a split transaction (or the part of it that no split took). */
  readonly splitLine: boolean
  /** The recurring item the transaction was matched to, if any. */
  readonly recurringName: string | null
}

/** `GET /largest-purchases`. */
export interface PurchasesResponse {
  readonly period: Period
  /** How many were asked for. */
  readonly limit: number
  readonly excludeRecurring: boolean
  readonly purchases: readonly Purchase[]
}

/** `GET /merchants`. */
export interface MerchantsResponse {
  readonly period: Period
  /** Net spending at merchants with a positive total. */
  readonly total: string
  readonly groups: readonly MerchantGroup[]
  /** Distinct stored spellings against the groups they became. */
  readonly distinctMerchants: number
  readonly suggestions: readonly MergeSuggestion[]
}

/** An account as `GET /roles` lists it. */
export interface RoleAccount {
  readonly id: string
  readonly name: string
  readonly accountType: string
  /** The role in effect, stored or default; `null` for none. */
  readonly role: AccountRole | null
  /** `true` when the role comes from the account's type and nothing is stored. */
  readonly isDefault: boolean
  /** `false` for a card, loan or investment account, which cannot have a role. */
  readonly canHaveRole: boolean
}

/** A category as `GET /roles` lists it. */
export interface RoleCategory {
  readonly id: string
  readonly name: string
  readonly parentId: string | null
  readonly kind: string
  readonly role: CategoryRole
}

/** `GET /roles`. */
export interface RolesResponse {
  readonly accounts: readonly RoleAccount[]
  readonly categories: readonly RoleCategory[]
}

/** `GET /aliases`. */
export interface AliasesResponse {
  readonly aliases: readonly MerchantAlias[]
}
