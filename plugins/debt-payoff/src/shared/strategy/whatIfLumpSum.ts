import { moneyToUnits, unitsToMoney } from '@wickermoney/plugin-sdk/money'
import { buildPayoffPlan } from './buildPayoffPlan.js'
import type { DebtInput } from './DebtInput.js'
import type { LumpSumInput } from './LumpSumInput.js'
import type { PayoffPlan } from './PayoffPlan.js'
import type { PlanOptions } from './PlanOptions.js'
import type { LumpSumOutcome } from './LumpSumOutcome.js'
import type { WhatIfResult, WhatIfSummary } from './WhatIfResult.js'

/**
 * Compares the current plan with the same plan plus one more lump sum.
 *
 * Pure and read-only: nothing is saved, and the lump sums already in
 * `options` stay in both scenarios, so the difference is the candidate alone.
 * Everything is computed by {@link buildPayoffPlan}, so a what-if can never
 * disagree with the plan the person would get by saving the lump sum.
 *
 * @param debts - The debts in the plan, as for {@link buildPayoffPlan}.
 * @param options - The plan's options, including the lump sums already saved.
 * @param candidate - The lump sum to try. Its id must differ from every saved one.
 * @returns The two scenarios' headlines and the difference.
 * @throws {RangeError} As {@link buildPayoffPlan}, including for an invalid candidate.
 */
export function whatIfLumpSum(
  debts: readonly DebtInput[],
  options: PlanOptions,
  candidate: LumpSumInput,
): WhatIfResult {
  const { current, proposed, outcome } = lumpSumScenarios(debts, options, candidate)
  const difference = comparePlans(current, proposed)
  return {
    current: difference.current,
    withLumpSum: difference.proposed,
    interestSaved: difference.interestSaved,
    monthsSaved: difference.monthsSaved,
    lumpSum: outcome,
  }
}

/**
 * Builds the plan as it stands and the same plan with one more lump sum, and
 * what the second did with it.
 *
 * The one place a lump sum what-if is set up, so every question of the form
 * "what if this much were paid here" is answered by the same two plans.
 *
 * @param debts - The debts in the plan, as for {@link buildPayoffPlan}.
 * @param options - The plan's options, including the lump sums already saved.
 * @param candidate - The lump sum to try. Its id must differ from every saved one.
 * @throws {RangeError} As {@link buildPayoffPlan}, including for an invalid candidate.
 */
export function lumpSumScenarios(
  debts: readonly DebtInput[],
  options: PlanOptions,
  candidate: LumpSumInput,
): { readonly current: PayoffPlan; readonly proposed: PayoffPlan; readonly outcome: LumpSumOutcome } {
  const saved = options.lumpSums ?? []
  const current = buildPayoffPlan(debts, { ...options, lumpSums: saved })
  const proposed = buildPayoffPlan(debts, { ...options, lumpSums: [...saved, candidate] })
  const outcome = proposed.lumpSums?.find((item) => item.id === candidate.id)
  if (outcome === undefined) throw new RangeError('The candidate lump sum is missing from its own plan.')
  return { current, proposed, outcome }
}

/**
 * The headlines of two plans of the same debts and what the second saves over
 * the first. The savings are `null` when either plan was capped, since a
 * capped plan has no end to compare.
 *
 * @param current - The plan as it stands.
 * @param proposed - The plan with a change.
 */
export function comparePlans(
  current: PayoffPlan,
  proposed: PayoffPlan,
): { readonly current: WhatIfSummary; readonly proposed: WhatIfSummary; readonly interestSaved: string | null; readonly monthsSaved: number | null } {
  const comparable = !current.capped && !proposed.capped
  return {
    current: summaryOf(current),
    proposed: summaryOf(proposed),
    interestSaved: comparable
      ? unitsToMoney(moneyToUnits(current.totalInterest) - moneyToUnits(proposed.totalInterest))
      : null,
    monthsSaved: comparable ? current.months - proposed.months : null,
  }
}

/** The headline of one plan. */
function summaryOf(plan: PayoffPlan): WhatIfSummary {
  return {
    debtFreeDate: plan.debtFreeDate,
    months: plan.months,
    totalInterest: plan.totalInterest,
    capped: plan.capped,
  }
}
