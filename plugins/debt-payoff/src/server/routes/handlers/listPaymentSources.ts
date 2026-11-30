import type { DebtPayoffService } from '../../service/DebtPayoffService.js'
import type { DebtPayoffRouteDeps } from '../helpers/DebtPayoffRouteDeps.js'

/**
 * Registers `GET /payment-sources`: what a debt's payments can be counted from.
 *
 * Responds `200` with `{ categories, bills }`: the user's enabled expense
 * categories (a child carries its `parentName`) and their recurring bills (kind
 * `bill`, with the amount and category that tell two of one name apart), each
 * with `usedBy`, the debts that already count it. Reads core's categories and
 * recurring items through the plugin's read grants; another user's are not there.
 *
 * @param deps - The host's route registrar.
 * @param service - The debt payoff service.
 */
export function registerListPaymentSources({ route }: Pick<DebtPayoffRouteDeps, 'route'>, service: DebtPayoffService): void {
  route('GET', '/payment-sources', async ({ userId }) => service.paymentOptions(userId))
}
