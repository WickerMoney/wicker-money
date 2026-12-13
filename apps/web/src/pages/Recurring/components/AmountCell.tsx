import { formatMoney } from '../../../lib/formatMoney.js'
import { MoneyAmount } from '../../../lib/MoneyAmount.js'
import type { RecurringItem } from '../../../models/index.js'

/** Props for {@link AmountCell}. */
export interface AmountCellProps {
  readonly value: string
  readonly kind: RecurringItem['kind']
  readonly currency: string
}

/**
 * An amount shown by what it means for the household: income is coloured; bills, debt payments and transfers are
 * plain text (a transfer is money moving between your own accounts, neither earned nor spent).
 */
export function AmountCell({ value, kind, currency }: AmountCellProps) {
  // A debt payment's headline is what it moves (positive); shown as the
  // outgoing it is from the household's point of view.
  const shown = kind === 'debt_payment' && !value.startsWith('-') ? `-${value}` : value
  return <MoneyAmount value={formatMoney(shown, currency)} tone={kind === 'income' ? 'income' : 'neutral'} />
}
