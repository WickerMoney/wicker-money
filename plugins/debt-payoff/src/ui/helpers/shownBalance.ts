import type { Debt } from '../models/index.js'

/**
 * What a debt owes today, as the page shows it: the estimate when payments are counted, and the balance the
 * person set otherwise. The one place that decides, so the table, the facts, the form and the order list agree.
 */
export function shownBalance(debt: Debt): string {
  return debt.estimate?.estimatedBalance ?? debt.balance
}
