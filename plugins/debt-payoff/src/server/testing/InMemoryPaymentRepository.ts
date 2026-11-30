import { moneyToUnits, unitsToMoney } from '@wickermoney/plugin-sdk/money'
import type {
  BillOccurrenceRow, BillScheduleRow, PaymentBillRow, PaymentCategoryRow, PaymentPartRow, PaymentRepository,
} from '../repository/PaymentRepository.js'
import type { InMemoryDebtStore, StoredBill, StoredTransaction } from './InMemoryDebtStore.js'

const bill = (b: StoredBill): PaymentBillRow => ({
  id: b.id, name: b.name, frequency: b.frequency, amount: b.amount, category_name: b.categoryName, end_date: b.endDate,
})

/**
 * {@link PaymentRepository} over an {@link InMemoryDebtStore}, scoped to one
 * user the way row-level security is. It follows the SQL of
 * `QueryPaymentRepository` (the integration tests check that SQL against a
 * database): a transaction's own piece is its amount less its splits, each
 * split adds its own amount in its own category, transfers are left out, and a
 * payment is the negated amount.
 */
export class InMemoryPaymentRepository implements PaymentRepository {
  constructor(private readonly store: InMemoryDebtStore, private readonly userId: string) {}

  private mine(): StoredTransaction[] {
    return this.store.transactions.filter((t) => t.userId === this.userId && !t.transfer)
  }

  async findCategory(id: string): Promise<PaymentCategoryRow | undefined> {
    return (await this.listCategories()).find((c) => c.id === id)
  }

  async findBill(id: string): Promise<PaymentBillRow | undefined> {
    const found = this.store.bills.find((b) => b.userId === this.userId && b.id === id && b.kind === 'bill')
    return found === undefined ? undefined : bill(found)
  }

  async listCategories(): Promise<PaymentCategoryRow[]> {
    return this.store.categories
      .filter((c) => c.userId === this.userId && c.kind === 'expense' && c.enabled)
      .map((c) => ({ id: c.id, name: c.name, parent_name: c.parentName }))
  }

  async listBills(): Promise<PaymentBillRow[]> {
    return this.store.bills.filter((b) => b.userId === this.userId && b.kind === 'bill').map(bill)
  }

  async categoryParts(categoryIds: readonly string[], after: string, through: string, limit: number): Promise<PaymentPartRow[]> {
    const wanted = new Set(categoryIds)
    const rows: PaymentPartRow[] = []
    for (const t of this.mine()) {
      if (t.date <= after || t.date > through) continue
      const splitSum = t.splits.reduce((sum, s) => sum + moneyToUnits(s.amount), 0n)
      const parts = [
        { part: 'main', categoryId: t.categoryId, units: moneyToUnits(t.amount) - splitSum },
        ...t.splits.map((s) => ({ part: s.id, categoryId: s.categoryId, units: moneyToUnits(s.amount) })),
      ]
      for (const p of parts) {
        if (p.categoryId === null || !wanted.has(p.categoryId) || p.units === 0n) continue
        rows.push({
          transaction_id: t.id, part: p.part, transaction_date: t.date, merchant: t.merchant, source_id: p.categoryId,
          paid: unitsToMoney(-p.units), recurring_item_id: t.settles?.itemId ?? null,
        })
      }
    }
    return rows.sort((a, b) => a.transaction_date.localeCompare(b.transaction_date) || a.transaction_id.localeCompare(b.transaction_id) || a.part.localeCompare(b.part)).slice(0, limit)
  }

  async billTransactions(itemIds: readonly string[], after: string, through: string, limit: number): Promise<PaymentPartRow[]> {
    const wanted = new Set(itemIds)
    return this.mine()
      .filter((t) => t.settles !== null && wanted.has(t.settles.itemId) && t.date > after && t.date <= through && moneyToUnits(t.amount) !== 0n)
      .map((t) => ({
        transaction_id: t.id, part: 'main', transaction_date: t.date, merchant: t.merchant,
        source_id: t.settles?.itemId ?? '', paid: unitsToMoney(-moneyToUnits(t.amount)), recurring_item_id: t.settles?.itemId ?? null,
      }))
      .sort((a, b) => a.transaction_date.localeCompare(b.transaction_date) || a.transaction_id.localeCompare(b.transaction_id))
      .slice(0, limit)
  }

  async billSchedules(itemIds: readonly string[]): Promise<BillScheduleRow[]> {
    return this.store.bills
      .filter((b) => b.userId === this.userId && b.kind === 'bill' && itemIds.includes(b.id))
      .map((b) => ({
        id: b.id, frequency: b.frequency, series_start_date: b.seriesStartDate, end_date: b.endDate,
        semimonthly_day_1: null, semimonthly_day_2: null,
      }))
  }

  async billOccurrences(itemIds: readonly string[], from: string): Promise<BillOccurrenceRow[]> {
    const rows: BillOccurrenceRow[] = []
    for (const b of this.store.bills) {
      if (b.userId !== this.userId || !itemIds.includes(b.id)) continue
      const nominalDates = new Set([
        ...b.occurrences.map((o) => o.nominalDate),
        ...this.store.transactions.filter((t) => t.settles?.itemId === b.id).map((t) => t.settles?.nominalDate ?? ''),
      ])
      for (const nominalDate of nominalDates) {
        if (nominalDate < from) continue
        const recorded = b.occurrences.find((o) => o.nominalDate === nominalDate)
        rows.push({
          recurring_item_id: b.id, nominal_date: nominalDate, skipped: recorded?.skipped ?? false,
          expected_date: recorded?.expectedDate ?? null,
          matched: this.store.transactions.filter((t) => t.userId === this.userId && t.settles?.itemId === b.id && t.settles.nominalDate === nominalDate).length,
        })
      }
    }
    return rows
  }
}
