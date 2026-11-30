import { sql } from 'kysely'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDb, type Db } from '../client.js'
import { createHarness, TEST_ADMIN_DATABASE_URL, type Harness } from '../../testing/harness.js'
import { withOwnerBackfillAccess, type Executor } from './support/index.js'
import { down, up } from './041_debt_payoff_payment_source.js'

/**
 * Migration 041: the payment source and the balance's as-of date on the debt
 * payoff plugin's debts.
 *
 * Behaviour through the API (estimates, sources, isolation between two people,
 * the plugin role's read grants) is covered in `plugins/debtPayoff.integration.test.ts`.
 * This covers what only the migration does: the column shapes and defaults, the
 * checks, the composite keys that keep a debt from naming another person's
 * category or recurring item, SET NULL on delete, the time-zone backfill, and a
 * `down` that drops the five columns and nothing else. `down` runs in a
 * rolled-back transaction so the shared test database keeps the schema other
 * suites rely on.
 */

let h: Harness
let owner: Db

class Rollback extends Error {}

const DEBTS = 'plugin_debt_payoff.debts'
const NAMES = ['balance_as_of', 'payment_category_id', 'payment_merchant_contains', 'payment_recurring_item_id', 'payment_source']

const columns = async (db: Executor): Promise<Array<{ column: string; type: string; nullable: boolean; def: string | null }>> =>
  (await sql<{ column: string; type: string; nullable: boolean; def: string | null }>`
    SELECT a.attname AS column,
           format_type(a.atttypid, a.atttypmod) AS type,
           NOT a.attnotnull AS nullable,
           pg_get_expr(d.adbin, d.adrelid) AS def
    FROM pg_attribute a
    LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
    WHERE a.attrelid = ${DEBTS}::regclass AND a.attname = ANY(${NAMES}::text[]) AND NOT a.attisdropped
    ORDER BY a.attname
  `.execute(db)).rows

const constraintDef = async (db: Executor, name: string): Promise<string | undefined> =>
  (await sql<{ def: string }>`
    SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = ${name} AND conrelid = ${DEBTS}::regclass
  `.execute(db)).rows[0]?.def

async function newUser(trx: Executor, tag: string, timezone = 'UTC'): Promise<string> {
  const user = (await sql<{ id: string }>`
    INSERT INTO core.users (email, password_hash, timezone) VALUES (${`m041-${tag}-${Math.random()}@example.test`}, 'x', ${timezone}) RETURNING id
  `.execute(trx)).rows[0]
  if (user === undefined) throw new Error('no user')
  return user.id
}

const asOwner = <T>(trx: Executor, work: (t: Executor) => Promise<T>): Promise<T> =>
  withOwnerBackfillAccess(trx, [DEBTS, 'core.categories', 'core.recurring_items', 'core.recurring_item_legs', 'core.accounts'], work)

const categoryFor = async (t: Executor, userId: string, slug: string): Promise<string> =>
  (await sql<{ id: string }>`
    INSERT INTO core.categories (user_id, name, slug) VALUES (${userId}::uuid, ${slug}, ${slug}) RETURNING id
  `.execute(t)).rows[0]?.id ?? ''

const itemFor = async (t: Executor, userId: string, name: string): Promise<string> => {
  const account = (await sql<{ id: string }>`
    INSERT INTO core.accounts (user_id, name, account_type) VALUES (${userId}::uuid, ${name}, 'checking') RETURNING id
  `.execute(t)).rows[0]?.id ?? ''
  const item = (await sql<{ id: string }>`
    INSERT INTO core.recurring_items (user_id, name, frequency, series_start_date, kind)
    VALUES (${userId}::uuid, ${name}, 'monthly', '2026-01-01', 'bill') RETURNING id
  `.execute(t)).rows[0]?.id ?? ''
  await sql`
    INSERT INTO core.recurring_item_legs (user_id, recurring_item_id, account_id, amount)
    VALUES (${userId}::uuid, ${item}::uuid, ${account}::uuid, -10)
  `.execute(t)
  return item
}

const debtFor = async (t: Executor, userId: string): Promise<string> =>
  (await sql<{ id: string }>`
    INSERT INTO plugin_debt_payoff.debts (user_id, name, balance, apr, minimum_payment)
    VALUES (${userId}::uuid, 'm041', 10, 1, 1) RETURNING id
  `.execute(t)).rows[0]?.id ?? ''

async function refused(t: Executor, statement: () => Promise<unknown>, pattern: RegExp): Promise<void> {
  await sql`SAVEPOINT s`.execute(t)
  await expect(statement(), String(pattern)).rejects.toThrow(pattern)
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
  it('adds the anchor date and the four source columns, with today\'s behaviour as the default', async () => {
    expect(await columns(owner)).toEqual([
      { column: 'balance_as_of', type: 'date', nullable: false, def: 'CURRENT_DATE' },
      { column: 'payment_category_id', type: 'uuid', nullable: true, def: null },
      { column: 'payment_merchant_contains', type: 'text', nullable: true, def: null },
      { column: 'payment_recurring_item_id', type: 'uuid', nullable: true, def: null },
      { column: 'payment_source', type: 'text', nullable: false, def: "'none'::text" },
    ])
  })

  it('keeps forced row-level security and the same policy on the table', async () => {
    const { rows } = await sql<{ enabled: boolean; forced: boolean }>`
      SELECT relrowsecurity AS enabled, relforcerowsecurity AS forced FROM pg_class WHERE oid = to_regclass(${DEBTS})
    `.execute(owner)
    expect(rows[0]).toEqual({ enabled: true, forced: true })
    const policy = await sql<{ qual: string }>`SELECT pg_get_expr(polqual, polrelid) AS qual FROM pg_policy WHERE polrelid = to_regclass(${DEBTS})`.execute(owner)
    expect(policy.rows).toHaveLength(1)
    expect(policy.rows[0]?.qual).toMatch(/user_id = \(\s*SELECT\s+(core\.)?current_user_id\(\)/)
  })

  it('keys both ids on (user_id, id) into the owned parents and nulls only the id on delete', async () => {
    expect(await constraintDef(owner, 'fk_debts_payment_category_owned')).toBe(
      'FOREIGN KEY (user_id, payment_category_id) REFERENCES core.categories(user_id, id) ON DELETE SET NULL (payment_category_id)',
    )
    expect(await constraintDef(owner, 'fk_debts_payment_recurring_item_owned')).toBe(
      'FOREIGN KEY (user_id, payment_recurring_item_id) REFERENCES core.recurring_items(user_id, id) ON DELETE SET NULL (payment_recurring_item_id)',
    )
  })

  it('refuses a source that does not match its columns, an unknown source and a blank or long filter', async () => {
    await rollsBack(async (trx) => {
      const user = await newUser(trx, 'checks')
      await asOwner(trx, async (t) => {
        const category = await categoryFor(t, user, 'm041-checks')
        const item = await itemFor(t, user, 'm041 checks')
        const insert = (cols: string, vals: string) => sql.raw(
          `INSERT INTO ${DEBTS} (user_id, name, balance, apr, minimum_payment, ${cols}) VALUES ('${user}'::uuid, 'x', 10, 1, 1, ${vals})`,
        ).execute(t)
        await insert('payment_source', "'none'")
        await insert('payment_source, payment_category_id, payment_merchant_contains', `'category', '${category}'::uuid, 'toyota'`)
        await insert('payment_source, payment_recurring_item_id', `'recurring_item', '${item}'::uuid`)
        // A source whose id was deleted is allowed: SET NULL leaves it empty on purpose.
        await insert('payment_source', "'category'")
        await insert('payment_source', "'recurring_item'")

        // An unknown source also matches no branch of the columns check; PostgreSQL names whichever it evaluates first.
        await refused(t, () => insert('payment_source', "'account'"), /ck_debts_payment_(source|columns)/)
        await refused(t, () => insert('payment_category_id', `'${category}'::uuid`), /ck_debts_payment_columns/)
        await refused(t, () => insert('payment_merchant_contains', "'toyota'"), /ck_debts_payment_columns/)
        await refused(t, () => insert('payment_source, payment_recurring_item_id', `'category', '${item}'::uuid`), /ck_debts_payment_columns/)
        await refused(t, () => insert('payment_source, payment_category_id', `'recurring_item', '${category}'::uuid`), /ck_debts_payment_columns/)
        await refused(t, () => insert('payment_source, payment_merchant_contains', "'recurring_item', 'toyota'"), /ck_debts_payment_columns/)
        await refused(t, () => insert('payment_source, payment_merchant_contains', "'category', '   '"), /ck_debts_payment_merchant/)
        await refused(t, () => insert('payment_source, payment_merchant_contains', `'category', '${'x'.repeat(201)}'`), /ck_debts_payment_merchant/)
      })
    })
  })

  it('refuses a debt that names another person\'s category or recurring item', async () => {
    await rollsBack(async (trx) => {
      const alice = await newUser(trx, 'alice')
      const bob = await newUser(trx, 'bob')
      await asOwner(trx, async (t) => {
        const bobCategory = await categoryFor(t, bob, 'm041-bob')
        const bobItem = await itemFor(t, bob, 'm041 bob')
        await refused(t, () => sql`
          INSERT INTO plugin_debt_payoff.debts (user_id, name, balance, apr, minimum_payment, payment_source, payment_category_id)
          VALUES (${alice}::uuid, 'x', 10, 1, 1, 'category', ${bobCategory}::uuid)
        `.execute(t), /fk_debts_payment_category_owned/)
        await refused(t, () => sql`
          INSERT INTO plugin_debt_payoff.debts (user_id, name, balance, apr, minimum_payment, payment_source, payment_recurring_item_id)
          VALUES (${alice}::uuid, 'x', 10, 1, 1, 'recurring_item', ${bobItem}::uuid)
        `.execute(t), /fk_debts_payment_recurring_item_owned/)
      })
    })
  })

  it('keeps the debt and nulls only the id when the category or recurring item is deleted', async () => {
    await rollsBack(async (trx) => {
      const user = await newUser(trx, 'setnull')
      await asOwner(trx, async (t) => {
        const category = await categoryFor(t, user, 'm041-setnull')
        const item = await itemFor(t, user, 'm041 setnull')
        const byCategory = (await sql<{ id: string }>`
          INSERT INTO plugin_debt_payoff.debts (user_id, name, balance, apr, minimum_payment, payment_source, payment_category_id, payment_merchant_contains)
          VALUES (${user}::uuid, 'c', 10, 1, 1, 'category', ${category}::uuid, 'toyota') RETURNING id
        `.execute(t)).rows[0]?.id
        const byItem = (await sql<{ id: string }>`
          INSERT INTO plugin_debt_payoff.debts (user_id, name, balance, apr, minimum_payment, payment_source, payment_recurring_item_id)
          VALUES (${user}::uuid, 'i', 10, 1, 1, 'recurring_item', ${item}::uuid) RETURNING id
        `.execute(t)).rows[0]?.id
        await sql`DELETE FROM core.categories WHERE id = ${category}::uuid`.execute(t)
        await sql`DELETE FROM core.recurring_items WHERE id = ${item}::uuid`.execute(t)
        const rows = (await sql<Record<string, unknown>>`
          SELECT id, payment_source, payment_category_id, payment_merchant_contains, payment_recurring_item_id, user_id
          FROM plugin_debt_payoff.debts WHERE id = ANY(${[byCategory, byItem]}::uuid[]) ORDER BY name
        `.execute(t)).rows
        expect(rows).toEqual([
          { id: byCategory, payment_source: 'category', payment_category_id: null, payment_merchant_contains: 'toyota', payment_recurring_item_id: null, user_id: user },
          { id: byItem, payment_source: 'recurring_item', payment_category_id: null, payment_merchant_contains: null, payment_recurring_item_id: null, user_id: user },
        ])
      })
    })
  })

  it('is a no-op on a second run', async () => {
    await up(owner)
    expect(await columns(owner)).toHaveLength(5)
  })
})

describe('down and the backfill', () => {
  it('drops the five columns and keeps the debts; up puts them back and dates each debt in its person\'s time zone', async () => {
    const run = owner.transaction().execute(async (trx) => {
      // 2026-11-02 03:30 UTC is still 2026-11-01 in New York, already 2026-11-02 in UTC and 2026-11-02 16:30 in Auckland.
      const stamp = '2026-11-02T03:30:00Z'
      const ids: Record<string, string> = {}
      for (const [tag, zone] of [['utc', 'UTC'], ['ny', 'America/New_York'], ['nz', 'Pacific/Auckland'], ['bad', 'Not/AZone']] as const) {
        const user = await newUser(trx, tag, zone)
        ids[tag] = await asOwner(trx, async (t) => {
          const id = await debtFor(t, user)
          await sql`UPDATE plugin_debt_payoff.debts SET updated_at = ${stamp}::timestamptz WHERE id = ${id}::uuid`.execute(t)
          return id
        })
      }

      await down(trx)
      expect(await columns(trx)).toEqual([])
      const kept = await asOwner(trx, async (t) =>
        (await sql<{ n: number }>`SELECT count(*)::int AS n FROM plugin_debt_payoff.debts WHERE id = ANY(${Object.values(ids)}::uuid[])`.execute(t)).rows[0]?.n)
      expect(kept).toBe(4)

      await up(trx)
      const back = await asOwner(trx, async (t) =>
        (await sql<{ id: string; as_of: string; source: string }>`
          SELECT id, balance_as_of::text AS as_of, payment_source AS source
          FROM plugin_debt_payoff.debts WHERE id = ANY(${Object.values(ids)}::uuid[])
        `.execute(t)).rows)
      const asOf = (tag: string) => back.find((r) => r.id === ids[tag])?.as_of
      expect(asOf('utc')).toBe('2026-11-02')
      expect(asOf('ny')).toBe('2026-11-01')
      expect(asOf('nz')).toBe('2026-11-02')
      // An unknown zone name falls back to UTC rather than failing the migration.
      expect(asOf('bad')).toBe('2026-11-02')
      expect(back.every((r) => r.source === 'none')).toBe(true)
      throw new Rollback()
    })
    await expect(run).rejects.toBeInstanceOf(Rollback)
    expect(await columns(owner)).toHaveLength(5)
  })
})
