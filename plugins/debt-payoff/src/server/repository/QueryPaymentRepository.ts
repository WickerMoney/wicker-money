import type { Query } from '@wickermoney/plugin-sdk/server'
import type {
  BillOccurrenceRow, BillScheduleRow, PaymentBillRow, PaymentCategoryRow, PaymentPartRow, PaymentRepository,
} from './PaymentRepository.js'

/**
 * {@link PaymentRepository} over a user-bound query runner.
 *
 * Every grant behind these queries is read-only and row-level security applies
 * to each table, so another person's transactions, categories and items are
 * simply not there. Money is selected as `::numeric(19,4)::text` so
 * PostgreSQL's exact decimal reaches TypeScript as a string.
 *
 * The category read uses the rule core's monthly summary and Reports use: a
 * transaction's own piece is its amount less the sum of its splits, and each
 * split adds its own amount in its own category. A payment is money out, so
 * `paid` is the negated amount: a refund (a positive amount) comes back
 * negative and reduces what is counted.
 */
export class QueryPaymentRepository implements PaymentRepository {
  /** @param q - A query runner already bound to the current user. */
  constructor(private readonly q: Query) {}

  /** @inheritdoc */
  async findCategory(id: string): Promise<PaymentCategoryRow | undefined> {
    const rows = await this.q<PaymentCategoryRow>`
      SELECT c.id, c.name, p.name AS parent_name
      FROM core.categories c
      LEFT JOIN core.categories p ON p.id = c.parent_id
      WHERE c.id = ${id}::uuid AND c.kind = 'expense' AND c.is_enabled
    `
    return rows[0]
  }

  /** @inheritdoc */
  async findBill(id: string): Promise<PaymentBillRow | undefined> {
    const rows = await this.q<PaymentBillRow>`
      SELECT i.id, i.name, i.frequency::text AS frequency,
             (SELECT SUM(l.amount) FROM core.recurring_item_legs l WHERE l.recurring_item_id = i.id)::numeric(19,4)::text AS amount,
             c.name AS category_name, i.end_date::text AS end_date
      FROM core.recurring_items i
      LEFT JOIN core.categories c ON c.id = i.category_id
      WHERE i.id = ${id}::uuid AND i.kind = 'bill'
    `
    return rows[0]
  }

  /** @inheritdoc */
  listCategories(): Promise<PaymentCategoryRow[]> {
    return this.q<PaymentCategoryRow>`
      SELECT c.id, c.name, p.name AS parent_name
      FROM core.categories c
      LEFT JOIN core.categories p ON p.id = c.parent_id
      WHERE c.kind = 'expense' AND c.is_enabled
      ORDER BY COALESCE(p.name, c.name), (p.id IS NOT NULL), c.name, c.id
    `
  }

  /** @inheritdoc */
  listBills(): Promise<PaymentBillRow[]> {
    return this.q<PaymentBillRow>`
      SELECT i.id, i.name, i.frequency::text AS frequency,
             (SELECT SUM(l.amount) FROM core.recurring_item_legs l WHERE l.recurring_item_id = i.id)::numeric(19,4)::text AS amount,
             c.name AS category_name, i.end_date::text AS end_date
      FROM core.recurring_items i
      LEFT JOIN core.categories c ON c.id = i.category_id
      WHERE i.kind = 'bill'
      ORDER BY i.name, i.id
    `
  }

  /** @inheritdoc */
  categoryParts(categoryIds: readonly string[], after: string, through: string, limit: number): Promise<PaymentPartRow[]> {
    const ids = [...categoryIds]
    return this.q<PaymentPartRow>`
      WITH base AS (
        SELECT t.id, t.transaction_date, t.merchant, t.category_id, t.amount, ro.recurring_item_id
        FROM core.transactions t
        LEFT JOIN core.recurring_occurrences ro ON ro.id = t.recurring_occurrence_id
        WHERE t.transaction_date > ${after}::date
          AND t.transaction_date <= ${through}::date
          AND t.transfer_id IS NULL
          AND t.transfer_account_id IS NULL
          AND (t.category_id = ANY(${ids}::uuid[])
               OR EXISTS (SELECT 1 FROM core.transaction_splits s WHERE s.transaction_id = t.id AND s.category_id = ANY(${ids}::uuid[])))
      ),
      split_totals AS (
        SELECT s.transaction_id, SUM(s.amount) AS split_sum
        FROM core.transaction_splits s
        JOIN base b ON b.id = s.transaction_id
        GROUP BY s.transaction_id
      ),
      parts AS (
        SELECT b.id AS transaction_id, 'main'::text AS part, b.transaction_date, b.merchant, b.category_id,
               b.amount - COALESCE(st.split_sum, 0) AS amount, b.recurring_item_id
        FROM base b
        LEFT JOIN split_totals st ON st.transaction_id = b.id
        UNION ALL
        SELECT b.id, s.id::text, b.transaction_date, b.merchant, s.category_id, s.amount, b.recurring_item_id
        FROM core.transaction_splits s
        JOIN base b ON b.id = s.transaction_id
      )
      SELECT transaction_id, part, transaction_date::text AS transaction_date, merchant,
             category_id AS source_id, (-amount)::numeric(19,4)::text AS paid, recurring_item_id
      FROM parts
      WHERE category_id = ANY(${ids}::uuid[]) AND amount <> 0
      ORDER BY transaction_date, transaction_id, part
      LIMIT ${limit}::integer
    `
  }

  /** @inheritdoc */
  billTransactions(itemIds: readonly string[], after: string, through: string, limit: number): Promise<PaymentPartRow[]> {
    const ids = [...itemIds]
    return this.q<PaymentPartRow>`
      SELECT t.id AS transaction_id, 'main'::text AS part, t.transaction_date::text AS transaction_date, t.merchant,
             ro.recurring_item_id AS source_id, (-t.amount)::numeric(19,4)::text AS paid,
             ro.recurring_item_id AS recurring_item_id
      FROM core.transactions t
      JOIN core.recurring_occurrences ro ON ro.id = t.recurring_occurrence_id
      WHERE ro.recurring_item_id = ANY(${ids}::uuid[])
        AND t.transaction_date > ${after}::date
        AND t.transaction_date <= ${through}::date
        AND t.amount <> 0
      ORDER BY t.transaction_date, t.id
      LIMIT ${limit}::integer
    `
  }

  /** @inheritdoc */
  billSchedules(itemIds: readonly string[]): Promise<BillScheduleRow[]> {
    return this.q<BillScheduleRow>`
      SELECT i.id, i.frequency::text AS frequency, i.series_start_date::text AS series_start_date,
             i.end_date::text AS end_date, i.semimonthly_day_1::int AS semimonthly_day_1,
             i.semimonthly_day_2::int AS semimonthly_day_2
      FROM core.recurring_items i
      WHERE i.id = ANY(${[...itemIds]}::uuid[]) AND i.kind = 'bill'
    `
  }

  /** @inheritdoc */
  billOccurrences(itemIds: readonly string[], from: string): Promise<BillOccurrenceRow[]> {
    return this.q<BillOccurrenceRow>`
      SELECT ro.recurring_item_id, ro.nominal_date::text AS nominal_date, ro.skipped, ro.expected_date::text AS expected_date,
             (SELECT count(*)::int FROM core.transactions t WHERE t.recurring_occurrence_id = ro.id) AS matched
      FROM core.recurring_occurrences ro
      WHERE ro.recurring_item_id = ANY(${[...itemIds]}::uuid[]) AND ro.nominal_date >= ${from}::date
      ORDER BY ro.recurring_item_id, ro.nominal_date
    `
  }
}
