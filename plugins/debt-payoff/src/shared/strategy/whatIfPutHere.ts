import { moneyToUnits, unitsToMoney } from '@wickermoney/plugin-sdk/money'
import { buildPayoffPlan } from './buildPayoffPlan.js'
import type { DebtInput } from './DebtInput.js'
import type { PayoffPlan } from './PayoffPlan.js'
import type { PlanOptions } from './PlanOptions.js'
import type { PutHere, PutHereResult } from './PutHereResult.js'
import { comparePlans, lumpSumScenarios } from './whatIfLumpSum.js'

/** The id the one-time candidate carries; a saved lump sum's id is a UUID, so it cannot clash. */
const PUT_HERE_ID = 'put-here'

/**
 * "What if I put this here?": the debt-free date and the interest saved against
 * the plan as it stands, if an amount goes to one debt, every month or once.
 *
 * Pure and read-only, and built on the same engine as the plan and the lump sum
 * what-if, so it cannot disagree with what the person would get by saving the
 * same thing:
 *
 * - **Every month** adds the amount to the debt's own extra (its earmark), so it
 *   is paid after the minimum and before the pooled money, outside the pool,
 *   and stops when the debt is paid off. It starts with the first payment, and
 *   it pays a deferred debt before its repayment starts, as any earmark does.
 * - **Once** is a lump sum aimed wholly at that debt ({@link lumpSumScenarios}),
 *   so a date that has passed or is after the plan ends changes nothing and
 *   says so in `lumpSum.status`.
 *
 * Neither takes the money from anywhere: it is on top of what the plan pays.
 *
 * @param debts - The debts in the plan (not archived, not left out), as for {@link buildPayoffPlan}.
 * @param options - The plan's options, including the lump sums already saved.
 * @param request - What goes where.
 * @returns The two scenarios' headlines, the difference, and when the debt itself is cleared.
 * @throws {RangeError} If the debt is not among `debts`, and as {@link buildPayoffPlan} for anything it cannot read.
 */
export function whatIfPutHere(
  debts: readonly DebtInput[],
  options: PlanOptions,
  request: PutHere,
): PutHereResult {
  const target = debts.find((debt) => debt.id === request.debtId)
  if (target === undefined) throw new RangeError('That debt is not in the plan.')

  if (request.kind === 'once') {
    const { current, proposed, outcome } = lumpSumScenarios(debts, options, {
      id: PUT_HERE_ID,
      onDate: request.onDate,
      amount: request.amount,
      allocations: [{ debtId: request.debtId, amount: request.amount }],
    })
    return result('once', current, proposed, request.debtId, outcome, false)
  }

  const current = buildPayoffPlan(debts, options)
  const raised = debts.map((debt) => debt.id === request.debtId
    ? { ...debt, extraPayment: unitsToMoney(moneyToUnits(debt.extraPayment ?? '0') + moneyToUnits(request.amount)) }
    : debt)
  const proposed = buildPayoffPlan(raised, options)
  return result('monthly', current, proposed, request.debtId, null, proposed.debts.find((d) => d.id === request.debtId)?.earmarkCoversBalance ?? false)
}

function result(
  kind: PutHere['kind'],
  current: PayoffPlan,
  proposed: PayoffPlan,
  debtId: string,
  lumpSum: PutHereResult['lumpSum'],
  coversBalance: boolean,
): PutHereResult {
  const difference = comparePlans(current, proposed)
  return {
    kind,
    current: difference.current,
    withChange: difference.proposed,
    interestSaved: difference.interestSaved,
    monthsSaved: difference.monthsSaved,
    debt: {
      current: current.debts.find((d) => d.id === debtId)?.payoffDate ?? null,
      withChange: proposed.debts.find((d) => d.id === debtId)?.payoffDate ?? null,
    },
    lumpSum,
    coversBalance,
  }
}
