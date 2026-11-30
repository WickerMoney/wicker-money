import type { DebtPayoffService } from '../../service/DebtPayoffService.js'
import type { DebtPayoffRouteDeps } from '../helpers/DebtPayoffRouteDeps.js'
import { parseBody } from '../helpers/parseBody.js'
import { putHereBody } from '../schemas/putHereBody.js'

/**
 * Registers `POST /plan/put-here`: what putting an amount on one debt would
 * change, every month or once, without saving anything.
 *
 * Body: `debtId`, `amount` and `mode` (`"monthly"` or `"once"`; `once` also needs
 * `onDate`), optionally `strategy`, `extra` and `tz`, which default to the saved
 * settings and `UTC`. It is a `POST` only because it takes a body; nothing is
 * written.
 *
 * Responds `200` with `{ kind, current, withChange, interestSaved, monthsSaved,
 * debt: { current, withChange }, lumpSum, coversBalance }`: the headline of the
 * plan as it stands (saved lump sums included) and with the amount on the debt,
 * the difference (`null` when either plan never ends), when that debt is cleared
 * in each, and, for `once`, what the plan did with the amount (a date that has
 * passed reports `status: "past"` and changes nothing). Responds `400` for a body
 * that is not valid, `404 not_found` for a debt the user does not have (another
 * user's included), and `409` (`debt_archived`, `debt_not_in_plan`) for a debt
 * the plan does not contain, since there is no plan to compare against.
 *
 * @param deps - The host's route registrar.
 * @param service - The debt payoff service.
 */
export function registerPutHere({ route }: Pick<DebtPayoffRouteDeps, 'route'>, service: DebtPayoffService): void {
  route('POST', '/plan/put-here', async ({ userId, body }) => {
    const parsed = parseBody(putHereBody, body)
    const choices = {
      timezone: parsed.tz ?? 'UTC',
      ...(parsed.strategy === undefined ? {} : { strategy: parsed.strategy }),
      ...(parsed.extra === undefined ? {} : { extraPayment: parsed.extra }),
    }
    return service.putHere(userId, parsed.mode === 'once'
      ? { ...choices, mode: 'once', debtId: parsed.debtId, amount: parsed.amount, onDate: parsed.onDate }
      : { ...choices, mode: 'monthly', debtId: parsed.debtId, amount: parsed.amount })
  })
}
