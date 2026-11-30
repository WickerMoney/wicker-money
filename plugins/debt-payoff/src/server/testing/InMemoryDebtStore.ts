import type { AccountRow } from '../repository/AccountRow.js'
import type { DebtRow } from '../repository/DebtRow.js'
import type { LumpSumRow } from '../repository/LumpSumRow.js'
import type { SettingsRow } from '../repository/SettingsRow.js'

/** A debt in the fake store, with the owner that row-level security would filter on. */
export interface StoredDebt extends DebtRow {
  userId: string
  createdAt: number
}

/** A lump sum in the fake store, with its owner. */
export interface StoredLumpSum extends LumpSumRow {
  userId: string
  createdAt: number
}

/** An account in the fake store. */
export interface StoredAccount extends AccountRow {
  userId: string
}

/** A category in the fake store. */
export interface StoredCategory {
  userId: string
  id: string
  name: string
  parentName: string | null
  kind: 'expense' | 'income' | 'transfer'
  enabled: boolean
}

/** A recurring bill in the fake store. */
export interface StoredBill {
  userId: string
  id: string
  name: string
  kind: 'bill' | 'income' | 'debt_payment' | 'transfer'
  frequency: string
  amount: string | null
  categoryName: string | null
  endDate: string | null
  seriesStartDate: string
  /** Occurrences someone recorded something about. */
  occurrences: Array<{ nominalDate: string; skipped: boolean; expectedDate: string | null }>
}

/** A ledger transaction in the fake store; `amount` is signed, negative is money out. */
export interface StoredTransaction {
  userId: string
  id: string
  date: string
  merchant: string
  categoryId: string | null
  amount: string
  splits: Array<{ id: string; categoryId: string | null; amount: string }>
  transfer: boolean
  /** The occurrence of a bill it settles, if any. */
  settles: { itemId: string; nominalDate: string } | null
}

/** The data every {@link InMemoryDebtUnitOfWork} reads and writes. */
export class InMemoryDebtStore {
  readonly debts: StoredDebt[] = []
  readonly accounts: StoredAccount[] = []
  readonly lumpSums: StoredLumpSum[] = []
  readonly settings = new Map<string, SettingsRow>()
  readonly categories: StoredCategory[] = []
  readonly bills: StoredBill[] = []
  readonly transactions: StoredTransaction[] = []
  private nextId = 1
  private clock = 0

  /** @returns A fresh uuid-shaped id. */
  newId(): string {
    return `00000000-0000-4000-8000-${String(this.nextId++).padStart(12, '0')}`
  }

  /** @returns A strictly increasing stamp standing in for `created_at`. */
  tick(): number {
    return ++this.clock
  }
}
