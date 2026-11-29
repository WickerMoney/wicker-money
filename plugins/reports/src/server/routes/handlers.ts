import type { ReportsService } from '../service/ReportsService.js'
import type { ReportsRouteDeps } from './helpers/ReportsRouteDeps.js'
import { parseBody } from './helpers/parseBody.js'
import { parseWith } from './helpers/parseWith.js'
import { requireId } from './helpers/requireId.js'
import { aliasBody } from './schemas/aliasBody.js'
import { purchasesQuery, periodQuery } from './schemas/periodQuery.js'
import { accountRoleBody, categoryRoleBody } from './schemas/roleBodies.js'

type Deps = Pick<ReportsRouteDeps, 'route'>

/** The period part of a parsed query, in the shape the service takes. */
function periodOf(q: { preset: Parameters<ReportsService['summary']>[1]['preset']; from?: string | undefined; to?: string | undefined; tz?: string | undefined }) {
  return {
    preset: q.preset,
    ...(q.from === undefined ? {} : { from: q.from }),
    ...(q.to === undefined ? {} : { to: q.to }),
    timezone: q.tz ?? 'UTC',
  }
}

/**
 * Registers `GET /summary`: income, spending, debt payments, left over, Saved,
 * Sinking funds and the emergency runway for a period, with the same figures
 * for the period before.
 *
 * Query: `preset`, `from`, `to`, `tz` (see `periodQuery`). Responds `200` with
 * the summary or `400 validation_failed` / `400 bad_period`.
 */
export function registerSummary({ route }: Deps, service: ReportsService): void {
  route('GET', '/summary', async ({ userId, query }) => service.summary(userId, periodOf(parseWith(periodQuery, query))))
}

/**
 * Registers `GET /merchants`: spending grouped by merchant (normalized key, then
 * the person's aliases) with suggested merges. Same query as `/summary`.
 */
export function registerMerchants({ route }: Deps, service: ReportsService): void {
  route('GET', '/merchants', async ({ userId, query }) => service.merchants(userId, periodOf(parseWith(periodQuery, query))))
}

/**
 * Registers `GET /largest-purchases`: the largest single purchases, split
 * transactions by line. Query: as `/summary` plus `limit` (1 to 50, default 10)
 * and `excludeRecurring` (`true` to leave out transactions matched to a
 * recurring item).
 */
export function registerLargestPurchases({ route }: Deps, service: ReportsService): void {
  route('GET', '/largest-purchases', async ({ userId, query }) => {
    const q = parseWith(purchasesQuery, query)
    return service.purchases(userId, periodOf(q), q.limit, q.excludeRecurring === 'true')
  })
}

/** Registers `GET /roles`: accounts and expense categories with the role each has. */
export function registerRoles({ route }: Deps, service: ReportsService): void {
  route('GET', '/roles', async ({ userId }) => service.roles(userId))
}

/**
 * Registers `PUT /account-roles/:id`: body `{ role }` with a role or `default`.
 * Responds `200` with the account, `400 role_not_allowed` for a card, loan or
 * investment account, or `404 not_found` (another person's account included).
 */
export function registerSetAccountRole({ route }: Deps, service: ReportsService): void {
  route('PUT', '/account-roles/:id', async ({ userId, params, body }) =>
    service.setAccountRole(userId, requireId(params['id']), parseBody(accountRoleBody, body).role))
}

/**
 * Registers `PUT /category-roles/:id`: body `{ role }` with `spending` or
 * `debt_payment`. Responds `200` with the category, `400 role_not_allowed` for
 * debt payment on an income or transfer category, or `404 not_found`.
 */
export function registerSetCategoryRole({ route }: Deps, service: ReportsService): void {
  route('PUT', '/category-roles/:id', async ({ userId, params, body }) =>
    service.setCategoryRole(userId, requireId(params['id']), parseBody(categoryRoleBody, body).role))
}

/** Registers `GET /aliases`: the person's merchant aliases, oldest first, as `{ aliases }`. */
export function registerListAliases({ route }: Deps, service: ReportsService): void {
  route('GET', '/aliases', async ({ userId }) => ({ aliases: await service.listAliases(userId) }))
}

/**
 * Registers `POST /aliases`: body `{ pattern, matchType, canonical }`. Responds
 * `200` with the alias, `409 alias_exists` or `409 too_many_aliases`.
 */
export function registerCreateAlias({ route }: Deps, service: ReportsService): void {
  route('POST', '/aliases', async ({ userId, body }) => {
    const b = parseBody(aliasBody, body)
    return service.createAlias(userId, b.pattern, b.matchType, b.canonical)
  })
}

/** Registers `DELETE /aliases/:id`: responds `200` with `{ removed: 1 }` or `404 not_found`. */
export function registerDeleteAlias({ route }: Deps, service: ReportsService): void {
  route('DELETE', '/aliases/:id', async ({ userId, params }) => service.deleteAlias(userId, requireId(params['id'])))
}
