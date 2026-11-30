import type { Query } from '@wickermoney/plugin-sdk/server'
import { QueryReportsRepository } from './repository/QueryReportsRepository.js'
import type { ExportedAccountRole, ExportedCategoryRole, ExportedMerchantAlias } from './repository/ReportsRepository.js'

export type { ExportedAccountRole, ExportedCategoryRole, ExportedMerchantAlias } from './repository/ReportsRepository.js'

/**
 * Reads everything this plugin stores for the calling user, for the host's
 * "export all data" feature.
 *
 * The host does not know the `plugin_reports` schema exists, so this function
 * is the only place that defines the shape of the export's reports data. It
 * runs inside `runAsPlugin`, so row-level security has already narrowed every
 * row to the calling user. The keys are `accountRoles`, `categoryRoles` and
 * `merchantAliases`, each a list (empty for someone who has none).
 *
 * @param q - A query runner already bound to the current user.
 * @returns The person's report roles and merchant aliases.
 */
export async function exportReportsData(
  q: Query,
): Promise<{
  accountRoles: readonly ExportedAccountRole[]
  categoryRoles: readonly ExportedCategoryRole[]
  merchantAliases: readonly ExportedMerchantAlias[]
}> {
  return new QueryReportsRepository(q).exportAll()
}
