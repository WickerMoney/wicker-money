import type { Query } from '@wickermoney/plugin-sdk/server'
import type {
  AccountRole, AliasMatchType, CategoryRole, MerchantAlias, MerchantRow, PartRow, Purchase, SavedRow,
} from '../../shared/index.js'
import type {
  AccountInfo, CategoryInfo, ExportedAccountRole, ExportedCategoryRole, ExportedMerchantAlias, ReportsRepository,
} from './ReportsRepository.js'

/** The most stored merchants one report reads; the rest are the long tail of small spends. */
const MAX_MERCHANT_ROWS = 5000

interface AliasRow { id: string; pattern: string; match_type: AliasMatchType; canonical: string }

const toAlias = (r: AliasRow): MerchantAlias => ({ id: r.id, pattern: r.pattern, matchType: r.match_type, canonical: r.canonical })

/**
 * {@link ReportsRepository} over a user-bound query runner.
 *
 * Money is selected as `::numeric(19,4)::text` so PostgreSQL's exact decimal
 * reaches TypeScript as a four-place string, never a `number`; writes never
 * carry money.
 *
 * Every ledger query is one statement that reads `transactions` with its
 * `transaction_splits`: a parent contributes `amount - COALESCE(sum of its
 * splits, 0)` and each split adds its own amount to its own category, the rule
 * core's monthly summary and Budgets use, so the figures here reconcile with
 * them. Transfer legs (a transfer id or a counterpart account) and categories of
 * kind `transfer` are left out. A part with no category is income when it is
 * positive and spending when it is not, as in core.
 *
 * The grants behind these queries are read-only (`transactions`,
 * `transaction_splits`, `categories`, `accounts`, `recurring_items` and its
 * occurrences), and row-level security applies to every table, so another
 * person's rows are simply not there.
 */
export class QueryReportsRepository implements ReportsRepository {
  /** @param q - A query runner already bound to the current user. */
  constructor(private readonly q: Query) {}

  /** @inheritdoc */
  async partRows(from: string, to: string): Promise<PartRow[]> {
    const rows = await this.q<{
      month: string; category_id: string | null; category_name: string | null; bucket: PartRow['bucket']; total: string
    }>`
      WITH base AS (
        SELECT t.id, t.category_id, t.amount, t.transaction_date
        FROM core.transactions t
        LEFT JOIN core.categories c ON c.id = t.category_id
        WHERE t.transaction_date >= ${from}::date
          AND t.transaction_date <  ${to}::date
          AND t.transfer_id IS NULL
          AND t.transfer_account_id IS NULL
          AND (c.kind IS NULL OR c.kind <> 'transfer')
      ),
      split_totals AS (
        SELECT s.transaction_id, SUM(s.amount) AS split_sum
        FROM core.transaction_splits s
        JOIN base b ON b.id = s.transaction_id
        GROUP BY s.transaction_id
      ),
      parts AS (
        SELECT b.category_id, b.transaction_date, b.amount - COALESCE(st.split_sum, 0) AS amount
        FROM base b
        LEFT JOIN split_totals st ON st.transaction_id = b.id
        UNION ALL
        SELECT s.category_id, b.transaction_date, s.amount
        FROM core.transaction_splits s
        JOIN base b ON b.id = s.transaction_id
      ),
      classified AS (
        SELECT p.category_id, c.name AS category_name, p.transaction_date, p.amount,
          CASE
            WHEN c.kind IS NOT NULL THEN c.kind::text
            WHEN p.amount > 0 THEN 'income'
            ELSE 'expense'
          END AS kind
        FROM parts p
        LEFT JOIN core.categories c ON c.id = p.category_id
        WHERE p.amount <> 0
      ),
      bucketed AS (
        SELECT cl.category_id, cl.category_name, cl.transaction_date,
          CASE
            WHEN cl.kind = 'income' THEN 'income'
            WHEN r.role = 'debt_payment' THEN 'debt'
            ELSE 'spending'
          END AS bucket,
          -- Income is money in; spending and debt payments are money out, so a
          -- refund against them reduces the figure instead of adding to it.
          CASE WHEN cl.kind = 'income' THEN cl.amount ELSE -cl.amount END AS signed
        FROM classified cl
        LEFT JOIN plugin_reports.report_category_roles r ON r.category_id = cl.category_id
        WHERE cl.kind <> 'transfer'
      )
      SELECT to_char(transaction_date, 'YYYY-MM') AS month, category_id, category_name, bucket,
             SUM(signed)::numeric(19,4)::text AS total
      FROM bucketed
      GROUP BY to_char(transaction_date, 'YYYY-MM'), category_id, category_name, bucket
      HAVING SUM(signed) <> 0
      ORDER BY 1, 4, 3
    `
    return rows.map((r) => ({
      month: r.month, categoryId: r.category_id, categoryName: r.category_name, bucket: r.bucket, total: r.total,
    }))
  }

  /** @inheritdoc */
  async savedRows(from: string, to: string): Promise<SavedRow[]> {
    const rows = await this.q<{
      account_id: string; name: string; account_type: string; archived: boolean; stored_role: AccountRole | null
      start_balance: string; end_balance: string; deposits_in: string; withdrawals_out: string
      other_in: string; moved_in: string; moved_out: string; activity: number
    }>`
      WITH eff AS (
        -- Every account with the role it has: the stored one, else savings for a
        -- savings account. A counterpart is looked up in the same list.
        SELECT a.id, a.name, a.account_type::text AS account_type, a.initial_balance, a.archived_at,
               r.role AS stored_role,
               COALESCE(r.role, CASE WHEN a.account_type = 'savings' THEN 'savings' END) AS role
        FROM core.accounts a
        LEFT JOIN plugin_reports.report_account_roles r ON r.account_id = a.id
      ),
      legs AS (
        SELECT t.account_id, t.amount, t.transaction_date, t.transfer_id,
               -- Money moved between a counted account (savings or emergency
               -- fund) and any other account that has a role is not new saving
               -- and not spending, so it is reported apart.
               (e.role IN ('savings', 'emergency_fund') AND c.role IS NOT NULL) AS moved
        FROM core.transactions t
        JOIN eff e ON e.id = t.account_id
        LEFT JOIN eff c ON c.id = t.transfer_account_id
        WHERE t.transaction_date < ${to}::date
          AND e.account_type IN ('savings', 'checking')
      )
      SELECT e.id AS account_id, e.name, e.account_type, e.archived_at IS NOT NULL AS archived, e.stored_role,
        (e.initial_balance + COALESCE(SUM(l.amount) FILTER (WHERE l.transaction_date < ${from}::date), 0))::numeric(19,4)::text AS start_balance,
        (e.initial_balance + COALESCE(SUM(l.amount), 0))::numeric(19,4)::text AS end_balance,
        COALESCE(SUM(l.amount) FILTER (WHERE l.transaction_date >= ${from}::date AND l.amount > 0 AND NOT l.moved AND l.transfer_id IS NOT NULL), 0)::numeric(19,4)::text AS deposits_in,
        COALESCE(-SUM(l.amount) FILTER (WHERE l.transaction_date >= ${from}::date AND l.amount < 0 AND NOT l.moved), 0)::numeric(19,4)::text AS withdrawals_out,
        COALESCE(SUM(l.amount) FILTER (WHERE l.transaction_date >= ${from}::date AND l.amount > 0 AND NOT l.moved AND l.transfer_id IS NULL), 0)::numeric(19,4)::text AS other_in,
        COALESCE(SUM(l.amount) FILTER (WHERE l.transaction_date >= ${from}::date AND l.amount > 0 AND l.moved), 0)::numeric(19,4)::text AS moved_in,
        COALESCE(-SUM(l.amount) FILTER (WHERE l.transaction_date >= ${from}::date AND l.amount < 0 AND l.moved), 0)::numeric(19,4)::text AS moved_out,
        (count(l.amount) FILTER (WHERE l.transaction_date >= ${from}::date))::int AS activity
      FROM eff e
      LEFT JOIN legs l ON l.account_id = e.id
      WHERE e.account_type IN ('savings', 'checking')
      GROUP BY e.id, e.name, e.account_type, e.initial_balance, e.archived_at, e.stored_role
      ORDER BY e.name, e.id
    `
    return rows.map((r) => ({
      accountId: r.account_id, name: r.name, accountType: r.account_type, archived: r.archived, storedRole: r.stored_role,
      startBalance: r.start_balance, endBalance: r.end_balance, depositsIn: r.deposits_in, withdrawalsOut: r.withdrawals_out,
      otherIn: r.other_in, movedIn: r.moved_in, movedOut: r.moved_out, activity: r.activity,
    }))
  }

  /** @inheritdoc */
  async merchantRows(from: string, to: string): Promise<MerchantRow[]> {
    const rows = await this.q<{ merchant: string; total: string; count: number }>`
      WITH base AS (
        SELECT t.id, t.merchant, t.category_id, t.amount
        FROM core.transactions t
        LEFT JOIN core.categories c ON c.id = t.category_id
        WHERE t.transaction_date >= ${from}::date
          AND t.transaction_date <  ${to}::date
          AND t.transfer_id IS NULL
          AND t.transfer_account_id IS NULL
          AND (c.kind IS NULL OR c.kind <> 'transfer')
      ),
      split_totals AS (
        SELECT s.transaction_id, SUM(s.amount) AS split_sum
        FROM core.transaction_splits s
        JOIN base b ON b.id = s.transaction_id
        GROUP BY s.transaction_id
      ),
      parts AS (
        SELECT b.id, b.merchant, b.category_id, b.amount - COALESCE(st.split_sum, 0) AS amount
        FROM base b
        LEFT JOIN split_totals st ON st.transaction_id = b.id
        UNION ALL
        SELECT b.id, b.merchant, s.category_id, s.amount
        FROM core.transaction_splits s
        JOIN base b ON b.id = s.transaction_id
      ),
      classified AS (
        SELECT p.id, p.merchant, p.category_id, p.amount,
          CASE
            WHEN c.kind IS NOT NULL THEN c.kind::text
            WHEN p.amount > 0 THEN 'income'
            ELSE 'expense'
          END AS kind
        FROM parts p
        LEFT JOIN core.categories c ON c.id = p.category_id
        WHERE p.amount <> 0
      )
      SELECT cl.merchant, (-SUM(cl.amount))::numeric(19,4)::text AS total, count(DISTINCT cl.id)::int AS count
      FROM classified cl
      LEFT JOIN plugin_reports.report_category_roles r ON r.category_id = cl.category_id
      WHERE cl.kind = 'expense' AND COALESCE(r.role, 'spending') <> 'debt_payment'
      GROUP BY cl.merchant
      HAVING SUM(cl.amount) < 0
      ORDER BY SUM(cl.amount), cl.merchant
      LIMIT ${MAX_MERCHANT_ROWS}
    `
    return rows
  }

  /** @inheritdoc */
  async purchases(from: string, to: string, limit: number, excludeRecurring: boolean): Promise<Purchase[]> {
    const rows = await this.q<{
      transaction_id: string; transaction_date: string; merchant: string; amount: string
      category_id: string | null; category_name: string | null; account_name: string; split_line: boolean; recurring_name: string | null
    }>`
      WITH base AS (
        SELECT t.id, t.account_id, t.merchant, t.category_id, t.amount, t.transaction_date, t.recurring_occurrence_id
        FROM core.transactions t
        LEFT JOIN core.categories c ON c.id = t.category_id
        WHERE t.transaction_date >= ${from}::date
          AND t.transaction_date <  ${to}::date
          AND t.transfer_id IS NULL
          AND t.transfer_account_id IS NULL
          AND (c.kind IS NULL OR c.kind <> 'transfer')
      ),
      split_totals AS (
        SELECT s.transaction_id, SUM(s.amount) AS split_sum
        FROM core.transaction_splits s
        JOIN base b ON b.id = s.transaction_id
        GROUP BY s.transaction_id
      ),
      parts AS (
        SELECT b.id, b.account_id, b.merchant, b.category_id, b.transaction_date, b.recurring_occurrence_id,
               b.amount - COALESCE(st.split_sum, 0) AS amount, (st.transaction_id IS NOT NULL) AS split_line
        FROM base b
        LEFT JOIN split_totals st ON st.transaction_id = b.id
        UNION ALL
        SELECT b.id, b.account_id, b.merchant, s.category_id, b.transaction_date, b.recurring_occurrence_id,
               s.amount, true AS split_line
        FROM core.transaction_splits s
        JOIN base b ON b.id = s.transaction_id
      ),
      classified AS (
        SELECT p.*, c.name AS category_name,
          CASE
            WHEN c.kind IS NOT NULL THEN c.kind::text
            WHEN p.amount > 0 THEN 'income'
            ELSE 'expense'
          END AS kind
        FROM parts p
        LEFT JOIN core.categories c ON c.id = p.category_id
        WHERE p.amount < 0
      )
      SELECT cl.id AS transaction_id, cl.transaction_date::text AS transaction_date, cl.merchant,
             (-cl.amount)::numeric(19,4)::text AS amount, cl.category_id, cl.category_name,
             a.name AS account_name, cl.split_line, ri.name AS recurring_name
      FROM classified cl
      LEFT JOIN plugin_reports.report_category_roles r ON r.category_id = cl.category_id
      JOIN core.accounts a ON a.id = cl.account_id
      LEFT JOIN core.recurring_occurrences ro ON ro.id = cl.recurring_occurrence_id
      LEFT JOIN core.recurring_items ri ON ri.id = ro.recurring_item_id
      WHERE cl.kind = 'expense'
        AND COALESCE(r.role, 'spending') <> 'debt_payment'
        AND (NOT ${excludeRecurring}::boolean OR cl.recurring_occurrence_id IS NULL)
      ORDER BY cl.amount ASC, cl.transaction_date DESC, cl.id
      LIMIT ${limit}::int
    `
    return rows.map((r) => ({
      transactionId: r.transaction_id, date: r.transaction_date, merchant: r.merchant, amount: r.amount,
      categoryId: r.category_id, categoryName: r.category_name, accountName: r.account_name,
      splitLine: r.split_line, recurringName: r.recurring_name,
    }))
  }

  /** @inheritdoc */
  async emergencyFund(asOf: string): Promise<{ accounts: number; balance: string }> {
    const rows = await this.q<{ accounts: number; balance: string }>`
      SELECT count(*)::int AS accounts, COALESCE(SUM(x.balance), 0)::numeric(19,4)::text AS balance
      FROM (
        SELECT a.initial_balance + COALESCE((
          SELECT SUM(t.amount) FROM core.transactions t
          WHERE t.account_id = a.id AND t.transaction_date < ${asOf}::date
        ), 0) AS balance
        FROM core.accounts a
        JOIN plugin_reports.report_account_roles r ON r.account_id = a.id AND r.role = 'emergency_fund'
        WHERE a.archived_at IS NULL AND a.account_type IN ('savings', 'checking')
      ) x
    `
    return rows[0] ?? { accounts: 0, balance: '0.0000' }
  }

  /** @inheritdoc */
  async firstTransactionDate(): Promise<string | null> {
    const rows = await this.q<{ first: string | null }>`SELECT min(transaction_date)::text AS first FROM core.transactions`
    return rows[0]?.first ?? null
  }

  /** @inheritdoc */
  async listAccounts(): Promise<AccountInfo[]> {
    const rows = await this.q<{ id: string; name: string; account_type: string; stored_role: AccountRole | null }>`
      SELECT a.id, a.name, a.account_type::text AS account_type, r.role AS stored_role
      FROM core.accounts a
      LEFT JOIN plugin_reports.report_account_roles r ON r.account_id = a.id
      WHERE a.archived_at IS NULL
      ORDER BY a.name, a.id
    `
    return rows.map((r) => ({ id: r.id, name: r.name, accountType: r.account_type, storedRole: r.stored_role }))
  }

  /** @inheritdoc */
  async findAccount(id: string): Promise<AccountInfo | undefined> {
    const rows = await this.q<{ id: string; name: string; account_type: string; stored_role: AccountRole | null }>`
      SELECT a.id, a.name, a.account_type::text AS account_type, r.role AS stored_role
      FROM core.accounts a
      LEFT JOIN plugin_reports.report_account_roles r ON r.account_id = a.id
      WHERE a.id = ${id}::uuid
    `
    const r = rows[0]
    return r === undefined ? undefined : { id: r.id, name: r.name, accountType: r.account_type, storedRole: r.stored_role }
  }

  /** @inheritdoc */
  async setAccountRole(id: string, role: AccountRole | null): Promise<void> {
    if (role === null) {
      await this.q`DELETE FROM plugin_reports.report_account_roles WHERE account_id = ${id}::uuid`
      return
    }
    await this.q`
      INSERT INTO plugin_reports.report_account_roles (user_id, account_id, role)
      VALUES (core.current_user_id(), ${id}::uuid, ${role})
      ON CONFLICT (user_id, account_id) DO UPDATE SET (role, updated_at) = (EXCLUDED.role, now())
    `
  }

  /** @inheritdoc */
  async listCategories(): Promise<CategoryInfo[]> {
    const rows = await this.q<{ id: string; name: string; parent_id: string | null; kind: string; role: CategoryRole }>`
      SELECT c.id, c.name, c.parent_id, c.kind::text AS kind, COALESCE(r.role, 'spending') AS role
      FROM core.categories c
      LEFT JOIN plugin_reports.report_category_roles r ON r.category_id = c.id
      WHERE c.is_enabled AND c.kind = 'expense'
      ORDER BY c.sort_order, c.name, c.id
    `
    return rows.map((r) => ({ id: r.id, name: r.name, parentId: r.parent_id, kind: r.kind, role: r.role }))
  }

  /** @inheritdoc */
  async findCategory(id: string): Promise<CategoryInfo | undefined> {
    const rows = await this.q<{ id: string; name: string; parent_id: string | null; kind: string; role: CategoryRole }>`
      SELECT c.id, c.name, c.parent_id, c.kind::text AS kind, COALESCE(r.role, 'spending') AS role
      FROM core.categories c
      LEFT JOIN plugin_reports.report_category_roles r ON r.category_id = c.id
      WHERE c.id = ${id}::uuid
    `
    const r = rows[0]
    return r === undefined ? undefined : { id: r.id, name: r.name, parentId: r.parent_id, kind: r.kind, role: r.role }
  }

  /** @inheritdoc */
  async setCategoryRole(id: string, role: CategoryRole): Promise<void> {
    if (role === 'spending') {
      await this.q`DELETE FROM plugin_reports.report_category_roles WHERE category_id = ${id}::uuid`
      return
    }
    await this.q`
      INSERT INTO plugin_reports.report_category_roles (user_id, category_id, role)
      VALUES (core.current_user_id(), ${id}::uuid, ${role})
      ON CONFLICT (user_id, category_id) DO UPDATE SET (role, updated_at) = (EXCLUDED.role, now())
    `
  }

  /** @inheritdoc */
  async listAliases(): Promise<MerchantAlias[]> {
    const rows = await this.q<AliasRow>`
      SELECT id, pattern, match_type, canonical
      FROM plugin_reports.report_merchant_aliases
      ORDER BY created_at, id
    `
    return rows.map(toAlias)
  }

  /** @inheritdoc */
  async countAliases(): Promise<number> {
    const rows = await this.q<{ n: number }>`SELECT count(*)::int AS n FROM plugin_reports.report_merchant_aliases`
    return rows[0]?.n ?? 0
  }

  /** @inheritdoc */
  async createAlias(pattern: string, matchType: AliasMatchType, canonical: string): Promise<MerchantAlias> {
    const rows = await this.q<AliasRow>`
      INSERT INTO plugin_reports.report_merchant_aliases (user_id, pattern, match_type, canonical)
      VALUES (core.current_user_id(), ${pattern}, ${matchType}, ${canonical})
      RETURNING id, pattern, match_type, canonical
    `
    const row = rows[0]
    if (row === undefined) throw new Error('The alias was not stored.')
    return toAlias(row)
  }

  /** @inheritdoc */
  async deleteAlias(id: string): Promise<boolean> {
    const rows = await this.q<{ id: string }>`
      DELETE FROM plugin_reports.report_merchant_aliases WHERE id = ${id}::uuid RETURNING id
    `
    return rows.length > 0
  }

  /** @inheritdoc */
  async exportAll() {
    const accountRoles = await this.q<ExportedAccountRole>`
      SELECT account_id, role, created_at, updated_at FROM plugin_reports.report_account_roles ORDER BY created_at, account_id
    `
    const categoryRoles = await this.q<ExportedCategoryRole>`
      SELECT category_id, role, created_at, updated_at FROM plugin_reports.report_category_roles ORDER BY created_at, category_id
    `
    const merchantAliases = await this.q<ExportedMerchantAlias>`
      SELECT id, pattern, match_type, canonical, created_at, updated_at FROM plugin_reports.report_merchant_aliases ORDER BY created_at, id
    `
    return { accountRoles, categoryRoles, merchantAliases }
  }
}
