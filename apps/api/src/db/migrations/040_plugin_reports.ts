import { sql, type Kysely } from 'kysely'
import {
  addConstraintIfMissing,
  createIndexIfMissing,
  ensurePolicy,
  ensureRowSecurity,
} from './support/index.js'

/**
 * @module
 * The period reports plugin's own tables, in the `plugin_reports` schema.
 *
 * - `report_account_roles`: what a person says an account is *for* in a report,
 *   one row per account that has been given a role: `savings`, `emergency_fund`
 *   or `sinking_fund`. An account with no row has the default role for its type
 *   (a savings account is `savings`, anything else has no role), which the
 *   plugin works out on every read, so nothing about the default is stored.
 * - `report_category_roles`: whether a category's spending counts as everyday
 *   `spending` or as a `debt_payment`, which the report shows on its own line.
 *   A category with no row is `spending`.
 * - `report_merchant_aliases`: a person's own merchant groupings, a pattern and
 *   how to match it (`exact` or `contains`) and the name the merchants it
 *   matches are shown under. The stored `merchant` of a transaction is never
 *   rewritten; aliases are applied when a report is read.
 *
 * Nothing derived is stored. Totals, balances, runway and the merchant groups
 * are computed on every read from the ledger and these rows.
 *
 * **Ownership.** Every table carries `user_id`, has row-level security
 * *forced*, and uses the policy shape every table since migration 018 uses
 * (`user_id = (SELECT core.current_user_id())`, evaluated once per statement).
 * A role row's link to an account or a category is a composite
 * `(user_id, ...)` foreign key against `core.accounts (user_id, id)` and
 * `core.categories (user_id, id)` (the `UNIQUE (user_id, id)` constraints are
 * from migration 009). PostgreSQL checks a foreign key without row-level
 * security, so a plain key would let one person's role row name another
 * person's account. With the composite key that is impossible for every
 * writer, this plugin included.
 *
 * **Deleting an account or a category** deletes its role row (`ON DELETE
 * CASCADE`): a role is a fact about the account, so it has no meaning without
 * it. Deleting a user removes everything.
 *
 * Grants need nothing new: the plugin's database role already has data access
 * to every table in its schema, including tables added later (see
 * `plugin-roles.ts`). The plugin's *core* grants (transactions, splits,
 * categories, accounts, recurring items; all read-only) come from its manifest
 * and are applied by `pnpm migrate`, not by a migration.
 *
 * Purely additive and safe to re-run: existing objects are left as they are.
 */

const SCHEMA = 'plugin_reports'
const ACCOUNT_ROLES = `${SCHEMA}.report_account_roles`
const CATEGORY_ROLES = `${SCHEMA}.report_category_roles`
const ALIASES = `${SCHEMA}.report_merchant_aliases`

/** The tables that carry `user_id`, each under the same isolation policy. */
const TABLES = ['report_account_roles', 'report_category_roles', 'report_merchant_aliases'] as const

/**
 * Creates the schema, the three tables with their constraints, indexes and policies.
 *
 * @param db - Migration connection (database owner).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`CREATE SCHEMA IF NOT EXISTS plugin_reports`.execute(db)

  await sql`
    CREATE TABLE IF NOT EXISTS plugin_reports.report_account_roles (
      user_id     uuid NOT NULL REFERENCES core.users(id) ON DELETE CASCADE,
      account_id  uuid NOT NULL,
      -- A CHECK rather than an enum: adding a role later is a constraint swap,
      -- not an ALTER TYPE.
      role        varchar(16) NOT NULL,
      created_at  timestamptz NOT NULL DEFAULT now(),
      updated_at  timestamptz NOT NULL DEFAULT now(),

      CONSTRAINT pk_report_account_roles PRIMARY KEY (user_id, account_id),
      CONSTRAINT ck_report_account_roles_role CHECK (role IN ('savings', 'emergency_fund', 'sinking_fund'))
    )
  `.execute(db)

  await sql`
    CREATE TABLE IF NOT EXISTS plugin_reports.report_category_roles (
      user_id      uuid NOT NULL REFERENCES core.users(id) ON DELETE CASCADE,
      category_id  uuid NOT NULL,
      role         varchar(16) NOT NULL,
      created_at   timestamptz NOT NULL DEFAULT now(),
      updated_at   timestamptz NOT NULL DEFAULT now(),

      CONSTRAINT pk_report_category_roles PRIMARY KEY (user_id, category_id),
      CONSTRAINT ck_report_category_roles_role CHECK (role IN ('spending', 'debt_payment'))
    )
  `.execute(db)

  await sql`
    CREATE TABLE IF NOT EXISTS plugin_reports.report_merchant_aliases (
      id          uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
      user_id     uuid NOT NULL REFERENCES core.users(id) ON DELETE CASCADE,
      -- The comparison form of the pattern (lower case, letters, digits and
      -- single spaces), which is what it is matched against; see the plugin's
      -- merchant key.
      pattern     varchar(200) NOT NULL,
      match_type  varchar(8) NOT NULL,
      -- The name the matching merchants are shown under.
      canonical   varchar(200) NOT NULL,
      created_at  timestamptz NOT NULL DEFAULT now(),
      updated_at  timestamptz NOT NULL DEFAULT now(),

      CONSTRAINT ck_report_merchant_aliases_pattern CHECK (length(btrim(pattern)) > 0),
      CONSTRAINT ck_report_merchant_aliases_canonical CHECK (length(btrim(canonical)) > 0),
      CONSTRAINT ck_report_merchant_aliases_match_type CHECK (match_type IN ('exact', 'contains'))
    )
  `.execute(db)

  await addConstraintIfMissing(
    db, ACCOUNT_ROLES, 'fk_report_account_roles_account_owned',
    'FOREIGN KEY (user_id, account_id) REFERENCES core.accounts (user_id, id) ON DELETE CASCADE',
  )
  await addConstraintIfMissing(
    db, CATEGORY_ROLES, 'fk_report_category_roles_category_owned',
    'FOREIGN KEY (user_id, category_id) REFERENCES core.categories (user_id, id) ON DELETE CASCADE',
  )

  // One alias per pattern and match type for a person; a second would make
  // the precedence between the two arbitrary.
  await createIndexIfMissing(
    db, `${SCHEMA}.ux_report_merchant_aliases_user_pattern`,
    `ON ${ALIASES} (user_id, match_type, pattern)`,
    { unique: true },
  )

  // FORCE: no SECURITY DEFINER function touches these tables, so nothing needs
  // the owner exemption that core.users and core.sessions need.
  for (const table of TABLES) {
    await ensureRowSecurity(db, `${SCHEMA}.${table}`, true)
    await ensurePolicy(db, `${SCHEMA}.${table}`, `${table}_isolation`, 'user_id = (SELECT core.current_user_id())')
  }
}

/**
 * Drops the schema and everything in it: every person's report roles and
 * merchant aliases. Nothing outside the schema is touched.
 *
 * The plugin's database role is left in place. Roles are cluster-wide and are
 * created and revoked by `pnpm migrate` from the plugin manifests, not by a
 * migration.
 *
 * @param db - Migration connection (database owner).
 */
export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP SCHEMA IF EXISTS plugin_reports CASCADE`.execute(db)
}
