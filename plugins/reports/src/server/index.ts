/**
 * The plugin's server half.
 *
 * It is compiled by tsc and imported by the API as a workspace dependency, so
 * it lives in the plugin package rather than in the API: a plugin that owns a
 * database schema is not purely a frontend, and splitting its halves across
 * two packages would make uninstalling the plugin mean editing core.
 *
 * Bundled plugins ship inside the image, so their server code is as trusted as
 * the API itself. Every query still runs through the host's `runAsPlugin`,
 * which switches to this plugin's PostgreSQL role for the transaction, so a
 * query against a table its manifest never asked for is refused by PostgreSQL
 * rather than depending on this code's good behaviour. This plugin is granted
 * read access to core transactions, splits, categories, accounts and recurring
 * items, and its own schema, and nothing else: it cannot write to the ledger
 * and cannot read another plugin's tables.
 */
export { registerReportsRoutes, ReportsError } from './routes/index.js'
export type { ReportsRouteDeps } from './routes/index.js'
export { REPORTS_PLUGIN_ID, REPORTS_API_BASE, MAX_ALIASES, DEFAULT_PURCHASES, MAX_PURCHASES } from './constants.js'
export { exportReportsData } from './export.js'
export type { ExportedAccountRole, ExportedCategoryRole, ExportedMerchantAlias } from './export.js'
export { ReportsService } from './service/ReportsService.js'
export type { PeriodQuery } from './service/ReportsService.js'
export type { Clock } from './service/Clock.js'
export type { ReportsRepository, ReportsUnitOfWork, AccountInfo, CategoryInfo } from './repository/ReportsRepository.js'
