import { sql } from 'kysely'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDb, type Db } from '../client.js'
import { createHarness, TEST_ADMIN_DATABASE_URL, type Harness } from '../../testing/harness.js'
import { withOwnerBackfillAccess, type Executor } from './support/index.js'
import { down, up } from './040_plugin_reports.js'

/**
 * Migration 040: the period reports plugin's tables.
 *
 * Behaviour through the API (roles, aliases, the reports, isolation between two
 * people, the plugin role's grant boundary) is covered in
 * `plugins/reports.integration.test.ts`. This covers what only the migration
 * does: the shape and the constraints, the policy form, the composite keys that
 * keep a role row from naming another person's account or category, the
 * cascades, and a `down` that drops the schema and nothing else. `down` runs in
 * a rolled-back transaction so the shared test database keeps the schema other
 * suites rely on.
 */

let h: Harness
let owner: Db

class Rollback extends Error {}

const ACCOUNT_ROLES = 'plugin_reports.report_account_roles'
const CATEGORY_ROLES = 'plugin_reports.report_category_roles'
const ALIASES = 'plugin_reports.report_merchant_aliases'
const TABLES = [ACCOUNT_ROLES, CATEGORY_ROLES, ALIASES] as const
const CORE = ['core.accounts', 'core.categories'] as const

const exists = async (db: Executor, table: string): Promise<boolean> =>
  (await sql<{ found: boolean }>`SELECT to_regclass(${table}) IS NOT NULL AS found`.execute(db)).rows[0]?.found === true

const constraintDef = async (db: Executor, table: string, name: string): Promise<string | undefined> =>
  (await sql<{ def: string }>`
    SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = ${name} AND conrelid = ${table}::regclass
  `.execute(db)).rows[0]?.def

async function newUser(trx: Executor, tag: string): Promise<string> {
  const user = (await sql<{ id: string }>`
    INSERT INTO core.users (email, password_hash) VALUES (${`m040-${tag}-${Math.random()}@example.test`}, 'x') RETURNING id
  `.execute(trx)).rows[0]
  if (user === undefined) throw new Error('no user')
  return user.id
}

/** Runs `work` as the owner with the transient backfill policy on every table touched. */
const asOwner = <T>(trx: Executor, work: (t: Executor) => Promise<T>): Promise<T> =>
  withOwnerBackfillAccess(trx, [...TABLES, ...CORE], work)

const accountFor = async (t: Executor, userId: string, name: string): Promise<string> =>
  (await sql<{ id: string }>`
    INSERT INTO core.accounts (user_id, name, account_type) VALUES (${userId}::uuid, ${name}, 'savings') RETURNING id
  `.execute(t)).rows[0]?.id ?? ''

const categoryFor = async (t: Executor, userId: string, slug: string): Promise<string> =>
  (await sql<{ id: string }>`
    INSERT INTO core.categories (user_id, name, slug) VALUES (${userId}::uuid, ${slug}, ${slug}) RETURNING id
  `.execute(t)).rows[0]?.id ?? ''

const countOf = async (t: Executor, table: string, userId: string): Promise<number> =>
  (await sql<{ n: number }>`SELECT count(*)::int AS n FROM ${sql.raw(table)} WHERE user_id = ${userId}::uuid`.execute(t)).rows[0]?.n ?? -1

/** Runs `statement` expecting a refusal, inside a savepoint so the transaction survives. */
async function refused(t: Executor, statement: () => Promise<unknown>, pattern: RegExp): Promise<void> {
  await sql`SAVEPOINT s`.execute(t)
  await expect(statement()).rejects.toThrow(pattern)
  await sql`ROLLBACK TO SAVEPOINT s`.execute(t)
}

const rollsBack = async (work: (trx: Executor) => Promise<void>): Promise<void> => {
  const run = owner.transaction().execute(async (trx) => {
    await work(trx)
    throw new Rollback()
  })
  await expect(run).rejects.toBeInstanceOf(Rollback)
}

beforeAll(async () => {
  h = await createHarness()
  owner = createDb(TEST_ADMIN_DATABASE_URL)
})

afterAll(async () => {
  await owner.destroy()
  await h.close()
})

describe('up', () => {
  it('creates every table under forced row-level security with the scalar-subquery isolation policy', async () => {
    for (const table of TABLES) {
      const { rows } = await sql<{ enabled: boolean; forced: boolean }>`
        SELECT relrowsecurity AS enabled, relforcerowsecurity AS forced FROM pg_class WHERE oid = to_regclass(${table})
      `.execute(owner)
      expect(rows[0], table).toEqual({ enabled: true, forced: true })
      const policy = await sql<{ qual: string; check: string }>`
        SELECT pg_get_expr(polqual, polrelid) AS qual, pg_get_expr(polwithcheck, polrelid) AS check
        FROM pg_policy WHERE polrelid = to_regclass(${table})
      `.execute(owner)
      expect(policy.rows, table).toHaveLength(1)
      expect(policy.rows[0]?.qual, table).toMatch(/user_id = \(\s*SELECT\s+(core\.)?current_user_id\(\)/)
      expect(policy.rows[0]?.check, table).toBe(policy.rows[0]?.qual)
    }
  })

  it('keys a role row on (user_id, account or category) into the owned parents', async () => {
    expect(await constraintDef(owner, ACCOUNT_ROLES, 'fk_report_account_roles_account_owned')).toBe(
      'FOREIGN KEY (user_id, account_id) REFERENCES core.accounts(user_id, id) ON DELETE CASCADE',
    )
    expect(await constraintDef(owner, CATEGORY_ROLES, 'fk_report_category_roles_category_owned')).toBe(
      'FOREIGN KEY (user_id, category_id) REFERENCES core.categories(user_id, id) ON DELETE CASCADE',
    )
  })

  it('refuses a role row that names another person\'s account or category, and an unknown role', async () => {
    await rollsBack(async (trx) => {
      const alice = await newUser(trx, 'alice')
      const bob = await newUser(trx, 'bob')
      await asOwner(trx, async (t) => {
        const aliceAccount = await accountFor(t, alice, 'm040 alice')
        const bobAccount = await accountFor(t, bob, 'm040 bob')
        const bobCategory = await categoryFor(t, bob, 'm040-bob')
        await sql`INSERT INTO plugin_reports.report_account_roles (user_id, account_id, role) VALUES (${alice}::uuid, ${aliceAccount}::uuid, 'emergency_fund')`.execute(t)

        await refused(t, () => sql`
          INSERT INTO plugin_reports.report_account_roles (user_id, account_id, role) VALUES (${alice}::uuid, ${bobAccount}::uuid, 'savings')
        `.execute(t), /fk_report_account_roles_account_owned/)
        await refused(t, () => sql`
          INSERT INTO plugin_reports.report_category_roles (user_id, category_id, role) VALUES (${alice}::uuid, ${bobCategory}::uuid, 'debt_payment')
        `.execute(t), /fk_report_category_roles_category_owned/)
        await refused(t, () => sql`
          INSERT INTO plugin_reports.report_account_roles (user_id, account_id, role) VALUES (${bob}::uuid, ${bobAccount}::uuid, 'checking')
        `.execute(t), /ck_report_account_roles_role/)
        await refused(t, () => sql`
          INSERT INTO plugin_reports.report_category_roles (user_id, category_id, role) VALUES (${bob}::uuid, ${bobCategory}::uuid, 'income')
        `.execute(t), /ck_report_category_roles_role/)
        // One role per account.
        await refused(t, () => sql`
          INSERT INTO plugin_reports.report_account_roles (user_id, account_id, role) VALUES (${alice}::uuid, ${aliceAccount}::uuid, 'savings')
        `.execute(t), /pk_report_account_roles/)
      })
    })
  })

  it('refuses a blank pattern or name, an unknown match type and a duplicate pattern', async () => {
    await rollsBack(async (trx) => {
      const user = await newUser(trx, 'alias')
      await asOwner(trx, async (t) => {
        const insert = (pattern: string, type: string, canonical: string) => sql`
          INSERT INTO plugin_reports.report_merchant_aliases (user_id, pattern, match_type, canonical)
          VALUES (${user}::uuid, ${pattern}, ${type}, ${canonical})
        `.execute(t)
        await insert('amzn mktp', 'contains', 'Amazon')
        await refused(t, () => insert('  ', 'exact', 'Amazon'), /ck_report_merchant_aliases_pattern/)
        await refused(t, () => insert('amzn', 'exact', ' '), /ck_report_merchant_aliases_canonical/)
        await refused(t, () => insert('amzn', 'regex', 'Amazon'), /ck_report_merchant_aliases_match_type/)
        await refused(t, () => insert('amzn mktp', 'contains', 'Other'), /ux_report_merchant_aliases_user_pattern/)
        // The same pattern as the other match type is a different alias.
        await insert('amzn mktp', 'exact', 'Amazon Marketplace')
        await refused(t, () => sql`
          INSERT INTO plugin_reports.report_merchant_aliases (user_id, pattern, match_type, canonical)
          VALUES (${user}::uuid, ${'x'.repeat(201)}, 'exact', 'Long')
        `.execute(t), /value too long/)
      })
    })
  })

  it('removes a role row with its account or category, and everything with the person', async () => {
    await rollsBack(async (trx) => {
      const user = await newUser(trx, 'cascade')
      await asOwner(trx, async (t) => {
        const account = await accountFor(t, user, 'm040 cascade')
        const kept = await accountFor(t, user, 'm040 kept')
        const category = await categoryFor(t, user, 'm040-cascade')
        for (const id of [account, kept]) {
          await sql`INSERT INTO plugin_reports.report_account_roles (user_id, account_id, role) VALUES (${user}::uuid, ${id}::uuid, 'sinking_fund')`.execute(t)
        }
        await sql`INSERT INTO plugin_reports.report_category_roles (user_id, category_id, role) VALUES (${user}::uuid, ${category}::uuid, 'debt_payment')`.execute(t)
        await sql`INSERT INTO plugin_reports.report_merchant_aliases (user_id, pattern, match_type, canonical) VALUES (${user}::uuid, 'a', 'exact', 'A')`.execute(t)

        await sql`DELETE FROM core.accounts WHERE id = ${account}::uuid`.execute(t)
        expect(await countOf(t, ACCOUNT_ROLES, user)).toBe(1)
        await sql`DELETE FROM core.categories WHERE id = ${category}::uuid`.execute(t)
        expect(await countOf(t, CATEGORY_ROLES, user)).toBe(0)

        await sql`DELETE FROM core.users WHERE id = ${user}::uuid`.execute(t)
        for (const table of TABLES) expect(await countOf(t, table, user), table).toBe(0)
      })
    })
  })

  it('stores money nowhere: no numeric column in any of the three tables', async () => {
    const { rows } = await sql<{ rel: string; col: string }>`
      SELECT c.relname AS rel, a.attname AS col
      FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid
      WHERE a.attrelid = ANY(ARRAY[to_regclass(${ACCOUNT_ROLES}), to_regclass(${CATEGORY_ROLES}), to_regclass(${ALIASES})])
        AND a.attnum > 0 AND NOT a.attisdropped AND format_type(a.atttypid, a.atttypmod) LIKE 'numeric%'
    `.execute(owner)
    expect(rows).toEqual([])
  })

  it('is a no-op on a second run', async () => {
    await up(owner)
    for (const table of TABLES) expect(await exists(owner, table), table).toBe(true)
  })
})

describe('down', () => {
  it('drops the schema and nothing else, and up puts the tables back', async () => {
    await rollsBack(async (trx) => {
      const user = await newUser(trx, 'down')
      await asOwner(trx, async (t) => {
        const account = await accountFor(t, user, 'm040 down')
        await sql`INSERT INTO plugin_reports.report_account_roles (user_id, account_id, role) VALUES (${user}::uuid, ${account}::uuid, 'savings')`.execute(t)
      })

      await down(trx)
      for (const table of TABLES) expect(await exists(trx, table), table).toBe(false)
      const schema = await sql<{ found: boolean }>`SELECT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'plugin_reports') AS found`.execute(trx)
      expect(schema.rows[0]?.found).toBe(false)
      // The account the role pointed at is still there.
      const kept = await withOwnerBackfillAccess(trx, ['core.accounts'], async (t) => countOf(t, 'core.accounts', user))
      expect(kept).toBe(1)

      await down(trx) // a second run has nothing to do
      await up(trx)
      for (const table of TABLES) expect(await exists(trx, table), table).toBe(true)
    })
    expect(await exists(owner, ACCOUNT_ROLES)).toBe(true)
  })
})
