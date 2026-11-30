import type { DebtPayoffService } from '../../service/DebtPayoffService.js'
import type { DebtPayoffRouteDeps } from '../helpers/DebtPayoffRouteDeps.js'
import { parseBody } from '../helpers/parseBody.js'
import { createDebtBody } from '../schemas/createDebtBody.js'

/**
 * Registers `POST /debts`: adds a debt.
 *
 * Body: `name` (1 to 100 characters), `balance`, `apr` (a percentage, such as
 * `"24.99"`) and `minimumPayment` as decimal strings, and optionally
 * `accountId` (one of the user's loan or credit card accounts, or `null`),
 * `sortOrder`, `archived`, `included` (whether the debt is part of the
 * payoff plan; default `true`) and `extraPayment` (an amount paid toward this
 * debt every month above its minimum; default `"0"`). Amounts are strings with at most four decimal
 * places; a JSON number is refused. The balance is true as of today, in the zone
 * `tz` names (default `UTC`). A payment source is `paymentSource` (`none`,
 * `category` or `recurring_item`) with the fields it uses: `paymentCategoryId`
 * and optionally `paymentMerchantContains`, or `paymentRecurringItemId`.
 *
 * Responds `200` with the created debt (plugin routes answer 200 for every success). Responds `400` (`validation_failed`,
 * `bad_body`, `bad_account`, `bad_category`, `bad_recurring_item`, `bad_merchant`, `unused_field`), or `409` (`account_already_linked`,
 * `too_many_debts`).
 *
 * @param deps - The host's route registrar.
 * @param service - The debt payoff service.
 */
export function registerCreateDebt({ route }: Pick<DebtPayoffRouteDeps, 'route'>, service: DebtPayoffService): void {
  route('POST', '/debts', async ({ userId, body }) => {
    const { tz, ...debt } = parseBody(createDebtBody, body)
    return service.createDebt(userId, debt, tz ?? 'UTC')
  })
}
