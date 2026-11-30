import type { PayoffPlan } from './PayoffPlan.js'

/** A debt left out of the plan, named so the page can say what the date leaves out. */
export interface ExcludedDebt {
  readonly id: string
  readonly name: string
}

/** A debt whose plan started from an estimate instead of the stored balance. */
export interface EstimatedBalanceNote {
  readonly debtId: string
  /** The balance the person last set, the anchor. */
  readonly storedBalance: string
  /** What the plan started from: the anchor plus interest less the payments counted. */
  readonly estimatedBalance: string
  /** The date the stored balance was true, `YYYY-MM-DD`. */
  readonly balanceAsOf: string
}

/**
 * What `GET /plan` returns: the engine's plan plus the debts that were not in
 * it because the person turned "In plan" off. Archived debts are not listed;
 * they are retired, not left out.
 */
export interface PlanResponse extends PayoffPlan {
  /** Debts that are active but excluded from the plan, in the person's order. */
  readonly excludedDebts: readonly ExcludedDebt[]
  /**
   * The debts whose starting balance is an estimate from payments. Absent when
   * none is, so the plan of someone who has not chosen a payment source is
   * byte-for-byte what it was before the estimate existed.
   */
  readonly estimatedBalances?: readonly EstimatedBalanceNote[]
}
