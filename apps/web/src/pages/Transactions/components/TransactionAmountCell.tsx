import { memo } from 'react'
import { amountTone } from '@wickermoney/ui-kit'
import { formatMoney } from '../../../lib/formatMoney.js'
import { MoneyAmount } from '../../../lib/MoneyAmount.js'
import type { Transaction } from '../../../models/index.js'

/** Props for {@link TransactionAmountCell}. */
export interface TransactionAmountCellProps {
  /** The row. */
  readonly transaction: Transaction
}

/**
 * A row's amount. Income is coloured, a transfer leg is not (it is money moving, not money earned); spending is plain text with a true minus sign.
 * Editing it happens in the edit dialog. Memoized.
 */
export const TransactionAmountCell = memo(function TransactionAmountCell({ transaction: t }: TransactionAmountCellProps) {
  return <MoneyAmount value={formatMoney(t.amount)} tone={t.transfer_id !== null ? 'neutral' : amountTone(t.amount)} />
})
