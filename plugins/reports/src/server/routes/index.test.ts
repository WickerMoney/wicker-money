import type { RegisterRoute, RouteContext, RouteMethod, RunAsPlugin } from '@wickermoney/plugin-sdk/server'
import { PluginRouteError } from '@wickermoney/plugin-sdk/server'
import { describe, expect, it } from 'vitest'
import { registerReportsRoutes } from './index.js'

const USER = 'user-1'
const ID = '00000000-0000-4000-8000-000000000001'

type Handler = (ctx: RouteContext) => Promise<unknown>

/** Registers the routes against a recorder, with a database that must never be reached. */
function register() {
  const routes = new Map<string, Handler>()
  const route: RegisterRoute = (method: RouteMethod, path, handler) => {
    routes.set(`${method} ${path}`, handler)
  }
  let opened = 0
  const runAsPlugin: RunAsPlugin = async () => {
    opened += 1
    throw new Error('The database must not be reached.')
  }
  registerReportsRoutes({ route, runAsPlugin })
  const call = (key: string, ctx: Partial<RouteContext>) =>
    routes.get(key)!({ userId: USER, body: undefined, params: {}, query: {}, ...ctx })
  return { routes, call, opened: () => opened }
}

async function refusal(work: Promise<unknown>): Promise<PluginRouteError> {
  try {
    await work
  } catch (error) {
    if (error instanceof PluginRouteError) return error
    throw error
  }
  throw new Error('Expected the request to be refused.')
}

describe('the routes', () => {
  it('are exactly these: five reads and the four writes, and no PATCH (the SDK has none)', () => {
    expect([...register().routes.keys()].sort()).toEqual([
      'DELETE /aliases/:id',
      'GET /aliases',
      'GET /largest-purchases',
      'GET /merchants',
      'GET /roles',
      'GET /summary',
      'POST /aliases',
      'PUT /account-roles/:id',
      'PUT /category-roles/:id',
    ])
  })
})

describe('a request that is not valid is refused before the database is touched', () => {
  const cases: [string, string, Partial<RouteContext>, string, string?][] = [
    ['an unknown preset', 'GET /summary', { query: { preset: 'decade' } }, 'validation_failed', 'preset'],
    ['a custom range without its dates', 'GET /summary', { query: { preset: 'custom' } }, 'bad_period', 'from'],
    ['a date that does not exist', 'GET /merchants', { query: { preset: 'custom', from: '2026-02-30', to: '2026-03-01' } }, 'validation_failed', 'from'],
    ['an unknown time zone', 'GET /summary', { query: { tz: 'Mars/Olympus' } }, 'validation_failed', 'tz'],
    ['a limit that is not a number', 'GET /largest-purchases', { query: { limit: 'ten' } }, 'validation_failed', 'limit'],
    ['a limit of zero', 'GET /largest-purchases', { query: { limit: '0' } }, 'bad_limit', 'limit'],
    ['a limit over the maximum', 'GET /largest-purchases', { query: { limit: '51' } }, 'bad_limit', 'limit'],
    ['excludeRecurring that is not a boolean', 'GET /largest-purchases', { query: { excludeRecurring: 'yes' } }, 'validation_failed', 'excludeRecurring'],
    ['a malformed account id', 'PUT /account-roles/:id', { params: { id: 'nope' }, body: { role: 'savings' } }, 'bad_id', 'id'],
    ['an unknown account role', 'PUT /account-roles/:id', { params: { id: ID }, body: { role: 'checking' } }, 'validation_failed', 'role'],
    ['a category role sent as an account role', 'PUT /account-roles/:id', { params: { id: ID }, body: { role: 'debt_payment' } }, 'validation_failed', 'role'],
    ['an unknown category role', 'PUT /category-roles/:id', { params: { id: ID }, body: { role: 'savings' } }, 'validation_failed', 'role'],
    ['no body on a role', 'PUT /category-roles/:id', { params: { id: ID } }, 'bad_body'],
    ['an array body', 'POST /aliases', { body: [] }, 'bad_body'],
    ['an empty pattern', 'POST /aliases', { body: { pattern: '  ', matchType: 'exact', canonical: 'X' } }, 'validation_failed', 'pattern'],
    ['an unknown match type', 'POST /aliases', { body: { pattern: 'a', matchType: 'regex', canonical: 'X' } }, 'validation_failed', 'matchType'],
    ['an empty name', 'POST /aliases', { body: { pattern: 'a', matchType: 'exact', canonical: '' } }, 'validation_failed', 'canonical'],
    ['a pattern over 300 characters', 'POST /aliases', { body: { pattern: 'a'.repeat(301), matchType: 'exact', canonical: 'X' } }, 'validation_failed', 'pattern'],
    ['a malformed alias id', 'DELETE /aliases/:id', { params: { id: '../x' } }, 'bad_id', 'id'],
  ]
  it.each(cases)('%s', async (_name, key, ctx, code, field) => {
    const r = register()
    const error = await refusal(r.call(key, ctx))
    expect(error.statusCode).toBe(400)
    expect(error.code).toBe(code)
    if (field !== undefined) expect(error.issues?.[0]?.path).toEqual([field])
    expect(r.opened()).toBe(0)
  })

  it('a pattern made only of punctuation is refused by the service, after the shape check, with the pattern named', async () => {
    const r = register()
    const error = await refusal(r.call('POST /aliases', { body: { pattern: '***', matchType: 'contains', canonical: 'X' } }))
    expect([error.statusCode, error.code, error.issues?.[0]?.path]).toEqual([400, 'bad_pattern', ['pattern']])
    expect(r.opened()).toBe(0)
  })
})
