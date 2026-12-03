import { memo } from 'react'
import { Amount, amountTone } from '@wickermoney/ui-kit'
import { formatMoney } from '../../../lib/formatMoney.js'
import type { Transaction } from '../../../models/index.js'

/** Props for {@link TransactionAmountCell}. */
export interface TransactionAmountCellProps {
  /** The row. */
  readonly transaction: Transaction
}

/**
 * A row's amount. Income is coloured; spending is plain text with a true minus sign.
 * Editing it happens in the edit dialog. Memoized.
 */
export const TransactionAmountCell = memo(function TransactionAmountCell({ transaction: t }: TransactionAmountCellProps) {
  return <Amount value={formatMoney(t.amount)} tone={amountTone(t.amount)} />
})
