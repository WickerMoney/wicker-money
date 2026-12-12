import type { Debt } from '../models/index.js'
import { shownBalance } from '../helpers/shownBalance.js'

/** Props for {@link BalanceValue}. */
export interface BalanceValueProps {
  readonly debt: Debt
  readonly formatMoney: (value: string) => string
}

/**
 * What a debt owes, shown on the per-debt page and in the table.
 *
 * A debt that counts payments shows what it is estimated to owe today; the "Balance and payments" section says how
 * and from when, once, so no per-value tag repeats it. A debt with no payment source shows the balance the person
 * typed.
 */
export function BalanceValue({ debt, formatMoney }: BalanceValueProps) {
  return (
    <>
      <span data-testid="debt-balance">{formatMoney(shownBalance(debt))}</span>
    </>
  )
}
