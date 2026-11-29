import { QueryReportsUnitOfWork } from '../repository/QueryReportsUnitOfWork.js'
import { ReportsService } from '../service/ReportsService.js'
import {
  registerCreateAlias, registerDeleteAlias, registerLargestPurchases, registerListAliases, registerMerchants,
  registerRoles, registerSetAccountRole, registerSetCategoryRole, registerSummary,
} from './handlers.js'
import type { ReportsRouteDeps } from './helpers/ReportsRouteDeps.js'

export { ReportsError } from '../service/ReportsError.js'
export type { ReportsRouteDeps } from './helpers/ReportsRouteDeps.js'

/**
 * Registers every reports endpoint through the host-supplied `route` function.
 *
 * Nothing derived is stored: totals, balances, runway and merchant groups are
 * computed from the ledger and the person's roles and aliases on every request,
 * so a report cannot disagree with the transactions it summarises. Every route
 * but the writes (`PUT /account-roles/:id`, `PUT /category-roles/:id`,
 * `POST /aliases`, `DELETE /aliases/:id`) only reads.
 *
 * @param deps - The host-supplied `route` registrar and `runAsPlugin` runner,
 *   and optionally a clock.
 */
export function registerReportsRoutes(deps: ReportsRouteDeps): void {
  const service = new ReportsService(new QueryReportsUnitOfWork(deps.runAsPlugin), deps.now)
  registerSummary(deps, service)
  registerMerchants(deps, service)
  registerLargestPurchases(deps, service)
  registerRoles(deps, service)
  registerSetAccountRole(deps, service)
  registerSetCategoryRole(deps, service)
  registerListAliases(deps, service)
  registerCreateAlias(deps, service)
  registerDeleteAlias(deps, service)
}
