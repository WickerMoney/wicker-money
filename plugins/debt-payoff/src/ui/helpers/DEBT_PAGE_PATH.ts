import { DEBT_PAYOFF_PLUGIN_ID } from '../../server/constants.js'

/**
 * The host route of the per-debt page, for `ctx.navigate`: a second page of the plugin, mounted
 * under the first one's address (`debt-payoff/debt` in the manifest). The debt's id follows it.
 */
export const DEBT_PAGE_PATH = `/p/${DEBT_PAYOFF_PLUGIN_ID}/debt-payoff/debt`

/**
 * The address of one debt's page.
 *
 * @param debtId - The debt's id.
 */
export function debtPagePath(debtId: string): string {
  return `${DEBT_PAGE_PATH}/${encodeURIComponent(debtId)}`
}
