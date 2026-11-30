import type { Debt } from '../models/index.js'
import { shownBalance } from '../helpers/shownBalance.js'
import { EstimatedChip } from './EstimatedChip.js'

/** Props for {@link BalanceValue}. */
export interface BalanceValueProps {
  readonly debt: Debt
  readonly formatMoney: (value: string) => string
  readonly formatDate: (value: string) => string
}

/**
 * What a debt owes, shown on the per-debt page and in the table.
 *
 * A debt that counts payments shows what it is estimated to owe today with an "Estimated from <date>" tag. A debt
 * with no payment source shows the balance the person typed and nothing else: no tag and no date, because nothing
 * is worked out and a date would suggest it is.
 */
export function BalanceValue({ debt, formatMoney, formatDate }: BalanceValueProps) {
  return (
    <>
      <span data-testid="debt-balance">{formatMoney(shownBalance(debt))}</span>
      {debt.estimate !== null ? <EstimatedChip balanceAsOf={debt.estimate.balanceAsOf} formatDate={formatDate} /> : null}
    </>
  )
}
