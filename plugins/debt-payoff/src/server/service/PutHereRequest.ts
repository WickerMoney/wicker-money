import type { Strategy } from '../../shared/index.js'

/** The plan settings a what-if may override; any left out come from the person's saved ones. */
interface PlanChoices {
  readonly strategy?: Strategy
  readonly extraPayment?: string
  /** The IANA time zone that decides what today is. */
  readonly timezone: string
}

/** What "put $X here" is asked for: an amount on one debt, every month or once on a date. */
export type PutHereRequest =
  | (PlanChoices & { readonly mode: 'monthly'; readonly debtId: string; readonly amount: string })
  | (PlanChoices & { readonly mode: 'once'; readonly debtId: string; readonly amount: string; readonly onDate: string })
