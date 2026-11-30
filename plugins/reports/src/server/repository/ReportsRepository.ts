import type {
  AccountRole, CategoryRole, MerchantAlias, MerchantRow, PartRow, Purchase, SavedRow,
} from '../../shared/index.js'
import type { AliasMatchType } from '../../shared/index.js'

/** An account as the role screens read it. */
export interface AccountInfo {
  readonly id: string
  readonly name: string
  readonly accountType: string
  /** The role stored for the account, or `null` for none. */
  readonly storedRole: AccountRole | null
}

/** A category as the role screens read it. */
export interface CategoryInfo {
  readonly id: string
  readonly name: string
  readonly parentId: string | null
  readonly kind: string
  /** The role stored for the category, `spending` when none is. */
  readonly role: CategoryRole
}

/** A row of the data export: the stored columns, in the database's own names. */
export interface ExportedAccountRole {
  account_id: string
  role: AccountRole
  created_at: Date
  updated_at: Date
}
/** A row of the data export. */
export interface ExportedCategoryRole {
  category_id: string
  role: CategoryRole
  created_at: Date
  updated_at: Date
}
/** A row of the data export. */
export interface ExportedMerchantAlias {
  id: string
  pattern: string
  match_type: AliasMatchType
  canonical: string
  created_at: Date
  updated_at: Date
}

/**
 * Everything the plugin reads and writes, over one user-bound transaction.
 *
 * Row-level security has already narrowed every table to the calling user, so
 * nothing here takes a user id. Money leaves as decimal strings.
 */
export interface ReportsRepository {
  /** Income, spending and debt payments for each month and category in `[from, to)`, transfers excluded, splits by line. */
  partRows(from: string, to: string): Promise<PartRow[]>
  /** Every checking and savings account with its balances and movements in `[from, to)`. */
  savedRows(from: string, to: string): Promise<SavedRow[]>
  /** Net spending per stored merchant in `[from, to)`, debt payments and transfers left out. */
  merchantRows(from: string, to: string): Promise<MerchantRow[]>
  /** The `limit` largest single purchases (split transactions by line) in `[from, to)`. */
  purchases(from: string, to: string, limit: number, excludeRecurring: boolean): Promise<Purchase[]>
  /** How many Emergency fund accounts there are and their combined balance before `asOf`. */
  emergencyFund(asOf: string): Promise<{ accounts: number; balance: string }>
  /** The date of the person's first transaction, or `null`. */
  firstTransactionDate(): Promise<string | null>

  /** Accounts that are not archived, with their stored roles. */
  listAccounts(): Promise<AccountInfo[]>
  /** One account, or `undefined` if the person has none with that id. */
  findAccount(id: string): Promise<AccountInfo | undefined>
  /** Stores a role for an account, or removes it when `role` is `null`. */
  setAccountRole(id: string, role: AccountRole | null): Promise<void>
  /** Enabled expense categories with their roles. */
  listCategories(): Promise<CategoryInfo[]>
  /** One category, or `undefined` if the person has none with that id. */
  findCategory(id: string): Promise<CategoryInfo | undefined>
  /** Stores a role for a category; `spending` removes the stored row. */
  setCategoryRole(id: string, role: CategoryRole): Promise<void>

  /** The person's aliases, oldest first. */
  listAliases(): Promise<MerchantAlias[]>
  /** How many aliases the person has. */
  countAliases(): Promise<number>
  /** Adds an alias. Throws the driver's unique violation for a pattern and match type already there. */
  createAlias(pattern: string, matchType: AliasMatchType, canonical: string): Promise<MerchantAlias>
  /** Removes an alias; `false` when the person has none with that id. */
  deleteAlias(id: string): Promise<boolean>

  /** Everything the plugin stores for the person, for the data export. */
  exportAll(): Promise<{
    accountRoles: ExportedAccountRole[]
    categoryRoles: ExportedCategoryRole[]
    merchantAliases: ExportedMerchantAlias[]
  }>
}

/** Runs work against the repository in one transaction as one user. */
export interface ReportsUnitOfWork {
  run<T>(userId: string, work: (repo: ReportsRepository) => Promise<T>): Promise<T>
}
