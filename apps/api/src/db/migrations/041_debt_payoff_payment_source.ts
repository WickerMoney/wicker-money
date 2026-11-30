import { sql, type Kysely } from 'kysely'
import {
  addColumnIfMissing,
  addConstraintIfMissing,
  columnExists,
  createIndexIfMissing,
  inTransaction,
  withOwnerBackfillAccess,
} from './support/index.js'

/**
 * @module
 * The estimated balance for the debt payoff plugin: where a debt's payments
 * come from, and the date its stored balance was true.
 *
 * On `plugin_debt_payoff.debts`:
 *
 * - `balance_as_of`: the date the stored `balance` is true, the anchor the
 *   estimate counts forward from. Existing debts get the date of `updated_at`
 *   *in the person's time zone* (`core.users.timezone`, UTC when that is not a
 *   zone PostgreSQL knows), because the stored balance was last typed in on
 *   that day for them, not on the UTC day. New debts and every Reconcile set
 *   it to the person's today in the service.
 * - `payment_source`: `none` (every existing debt: the balance is what was
 *   typed, nothing is estimated), `category` or `recurring_item`.
 * - `payment_category_id` and `payment_merchant_contains`: for `category`, the
 *   category whose transactions are payments and an optional filter compared
 *   with the normalized merchant.
 * - `payment_recurring_item_id`: for `recurring_item`, a recurring item whose
 *   matched transactions are the payments.
 *
 * **Checks.** The columns a source does not use must be empty: `none` has
 * none, `category` has no item, `recurring_item` has no category or merchant.
 * A source's own id is allowed to be empty on purpose, see below.
 *
 * **Ownership and deletion.** Both ids are composite `(user_id, ...)` foreign
 * keys, like `fk_debts_account_owned`, so a debt cannot name another person's
 * category or recurring item whoever writes it. They are `ON DELETE SET NULL`
 * on the id column only, as the account link is: deleting the category or item
 * does not delete the debt. The source then names nothing, which the checks
 * allow, and the plugin treats it as no source, with a warning (the stored
 * balance is used as it is). That is why the checks cannot demand an id.
 *
 * Nothing derived is stored: the estimate, the payments and the warnings are
 * worked out on every read. Every existing debt keeps `payment_source =
 * 'none'`, so every plan is byte-for-byte what it was.
 *
 * Row-level security is untouched (FORCE, same policy): these are columns on a
 * table whose policy already filters by `user_id`. Grants need nothing new in
 * the database: the plugin role's access to core's `transactions`,
 * `transaction_splits`, `categories` and `recurring_items` comes from its
 * manifest and is applied by `pnpm migrate`, not by a migration.
 *
 * Safe to re-run: columns, constraints and indexes are added only if missing,
 * and the backfill runs only in the run that adds `balance_as_of`.
 */

/** Each step is its own short transaction, so the foreign keys can be added `NOT VALID` and validated without blocking writes. */
export const transactional = false

const TABLE = 'plugin_debt_payoff.debts'
const SOURCE_COLUMNS = ['payment_source', 'payment_category_id', 'payment_merchant_contains', 'payment_recurring_item_id'] as const

/**
 * Adds the five columns, their checks, keys and indexes, and backfills `balance_as_of`.
 *
 * @param db - Migration connection (database owner).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  if (!(await columnExists(db, TABLE, 'balance_as_of'))) {
    // Add, backfill and tighten in one transaction: an interrupted run must not
    // leave the column present and empty, because a re-run would then skip the backfill.
    await inTransaction(db, async (trx) => {
      await sql`ALTER TABLE ${sql.raw(TABLE)} ADD COLUMN balance_as_of date`.execute(trx)
      await withOwnerBackfillAccess(trx, [TABLE], async (t) => {
        await sql`
          UPDATE ${sql.raw(TABLE)} AS d
          SET balance_as_of = (d.updated_at AT TIME ZONE
            CASE WHEN EXISTS (SELECT 1 FROM pg_timezone_names z WHERE z.name = u.timezone) THEN u.timezone ELSE 'UTC' END)::date
          FROM core.users u
          WHERE u.id = d.user_id
        `.execute(t)
      })
      await sql`ALTER TABLE ${sql.raw(TABLE)} ALTER COLUMN balance_as_of SET DEFAULT CURRENT_DATE`.execute(trx)
      await sql`ALTER TABLE ${sql.raw(TABLE)} ALTER COLUMN balance_as_of SET NOT NULL`.execute(trx)
    })
  }

  await addColumnIfMissing(db, TABLE, 'payment_source', "text NOT NULL DEFAULT 'none'")
  await addColumnIfMissing(db, TABLE, 'payment_category_id', 'uuid')
  await addColumnIfMissing(db, TABLE, 'payment_merchant_contains', 'text')
  await addColumnIfMissing(db, TABLE, 'payment_recurring_item_id', 'uuid')

  await addConstraintIfMissing(
    db, TABLE, 'ck_debts_payment_source', "CHECK (payment_source IN ('none', 'category', 'recurring_item'))",
  )
  await addConstraintIfMissing(
    db, TABLE, 'ck_debts_payment_columns',
    `CHECK (
      (payment_source = 'none' AND payment_category_id IS NULL AND payment_merchant_contains IS NULL AND payment_recurring_item_id IS NULL)
      OR (payment_source = 'category' AND payment_recurring_item_id IS NULL)
      OR (payment_source = 'recurring_item' AND payment_category_id IS NULL AND payment_merchant_contains IS NULL)
    )`,
  )
  await addConstraintIfMissing(
    db, TABLE, 'ck_debts_payment_merchant',
    'CHECK (payment_merchant_contains IS NULL OR (length(btrim(payment_merchant_contains)) > 0 AND length(payment_merchant_contains) <= 200))',
  )
  await addConstraintIfMissing(
    db, TABLE, 'fk_debts_payment_category_owned',
    'FOREIGN KEY (user_id, payment_category_id) REFERENCES core.categories (user_id, id) ON DELETE SET NULL (payment_category_id)',
  )
  await addConstraintIfMissing(
    db, TABLE, 'fk_debts_payment_recurring_item_owned',
    'FOREIGN KEY (user_id, payment_recurring_item_id) REFERENCES core.recurring_items (user_id, id) ON DELETE SET NULL (payment_recurring_item_id)',
  )

  // Deleting a category or recurring item looks the debts that name it up by these.
  await createIndexIfMissing(
    db, 'plugin_debt_payoff.ix_debts_payment_category',
    `ON ${TABLE} (payment_category_id) WHERE payment_category_id IS NOT NULL`,
  )
  await createIndexIfMissing(
    db, 'plugin_debt_payoff.ix_debts_payment_recurring_item',
    `ON ${TABLE} (payment_recurring_item_id) WHERE payment_recurring_item_id IS NOT NULL`,
  )
}

/**
 * Drops the five columns, which discards every person's anchor dates and
 * payment sources; the debts and their stored balances are kept, so each plan
 * goes back to starting from the stored balance. The checks, keys and indexes
 * go with their columns.
 *
 * @param db - Migration connection (database owner).
 */
export async function down(db: Kysely<unknown>): Promise<void> {
  for (const column of [...SOURCE_COLUMNS].reverse()) {
    await sql.raw(`ALTER TABLE ${TABLE} DROP COLUMN IF EXISTS ${column}`).execute(db)
  }
  await sql.raw(`ALTER TABLE ${TABLE} DROP COLUMN IF EXISTS balance_as_of`).execute(db)
}
