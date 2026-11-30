import type { DebtPayoffService } from '../../service/DebtPayoffService.js'
import type { DebtPayoffRouteDeps } from '../helpers/DebtPayoffRouteDeps.js'
import { parseWith } from '../helpers/parseWith.js'
import { requireDebtId } from '../helpers/requireDebtId.js'
import { debtQuery } from '../schemas/debtQuery.js'

/**
 * Registers `GET /debts/:id`: one debt.
 *
 * Query parameter `tz` (an IANA time zone, default `UTC`) decides what today is.
 * A debt with a payment source carries its `estimate` in full: the payments
 * counted, the occurrences of a recurring source that nobody settled, and the
 * warnings.
 *
 * Responds `200` with the debt, `400 bad_id` for an id that is not a UUID, or
 * `404 not_found` when the user has no such debt, which includes a debt that
 * belongs to someone else.
 *
 * @param deps - The host's route registrar.
 * @param service - The debt payoff service.
 */
export function registerGetDebt({ route }: Pick<DebtPayoffRouteDeps, 'route'>, service: DebtPayoffService): void {
  route('GET', '/debts/:id', async ({ userId, params, query }) => {
    const { tz } = parseWith(debtQuery, query)
    return service.getDebt(userId, requireDebtId(params['id']), tz ?? 'UTC')
  })
}
