import type { LumpSumOutcome } from './LumpSumOutcome.js'
import type { WhatIfSummary } from './WhatIfResult.js'

/** What is put on one debt: so much every month, or so much once on a date. */
export type PutHere =
  | {
    readonly kind: 'monthly'
    /** The debt that gets it. */
    readonly debtId: string
    /** Added to the debt's own extra every month from the first payment, a decimal string above zero. */
    readonly amount: string
  }
  | {
    readonly kind: 'once'
    readonly debtId: string
    /** Paid once, a decimal string above zero. */
    readonly amount: string
    /** The day it is paid, `YYYY-MM-DD`; it is paid on the first payment date on or after it. */
    readonly onDate: string
  }

/** When one debt is cleared, in the plan as it stands and with the change. */
export interface DebtPayoffChange {
  /** The debt's payoff date now, or `null` if it is not cleared within the plan. */
  readonly current: string | null
  /** Its payoff date with the change, or `null`. */
  readonly withChange: string | null
}

/** What putting an amount on one debt would change, worked out without saving anything. */
export interface PutHereResult {
  readonly kind: PutHere['kind']
  /** The plan as it stands, with the lump sums already saved. */
  readonly current: WhatIfSummary
  /** The same plan with the amount on the debt. */
  readonly withChange: WhatIfSummary
  /** Interest it saves; `null` when either plan was capped. */
  readonly interestSaved: string | null
  /** Months sooner the person is debt free; `null` under the same condition. `0` when it makes no difference. */
  readonly monthsSaved: number | null
  /** When this debt is cleared, now and with the change. */
  readonly debt: DebtPayoffChange
  /**
   * What the plan did with a one-time amount: used, ignored because the date has passed, or ignored because it
   * is after the plan ends. `null` for a monthly amount.
   */
  readonly lumpSum: LumpSumOutcome | null
  /**
   * For a monthly amount: whether the debt's extra (its own plus this) is at least what it owes, so it is cleared in
   * the first month and part of the extra goes unused. Always `false` for a one-time amount.
   */
  readonly coversBalance: boolean
}
