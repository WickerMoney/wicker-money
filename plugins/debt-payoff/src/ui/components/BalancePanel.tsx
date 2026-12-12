import { Disclosure, type FormErrors } from '@wickermoney/ui-kit'
import type { Debt, PaymentOptions, PaymentSourceDraft } from '../models/index.js'
import { EstimateWarnings } from './EstimateWarnings.js'
import { PaymentSourcePicker } from './PaymentSourcePicker.js'
import { PaymentsDisclosure } from './PaymentsDisclosure.js'
import { ReconcileForm } from './ReconcileForm.js'

/** Props for {@link BalancePanel}. */
export interface BalancePanelProps {
  readonly debt: Debt
  readonly options: PaymentOptions | null
  readonly busy: boolean
  readonly formatMoney: (value: string) => string
  readonly formatDate: (value: string) => string
  readonly onSaveSource: (draft: PaymentSourceDraft) => Promise<FormErrors>
  readonly onReconcile: (balance: string) => Promise<FormErrors>
}

/**
 * What a debt owes and how that is known: the estimate with how it was worked out, the payments behind it, what
 * to check, Reconcile, and where payments are counted from.
 *
 * With no payment source it says so plainly and offers the picker; the balance stays exactly what was typed.
 */
export function BalancePanel({ debt, options, busy, formatMoney, formatDate, onSaveSource, onReconcile }: BalancePanelProps) {
  const estimate = debt.estimate
  return (
    <div className="dp-balance">
      {estimate !== null ? (
        <>
          <p className="dp-muted" data-testid="balance-how">
            The balance above is worked out from the balance of {formatMoney(debt.balance)} you set on {formatDate(estimate.balanceAsOf)}, plus{' '}
            {formatMoney(estimate.interestAccrued)} interest, less the payments counted below. It is an estimate until you
            reconcile it with a statement.
          </p>
          <EstimateWarnings warnings={estimate.warnings} />
          <PaymentsDisclosure estimate={estimate} formatMoney={formatMoney} formatDate={formatDate} />
        </>
      ) : (
        <p className="dp-muted" data-testid="balance-plain">
          {debt.archived
            ? 'This debt is archived, so its balance is not estimated: it stays as it was set.'
            : 'No payments are counted: the balance is the one you set. Choose where this debt is paid from and it will follow your payments.'}
        </p>
      )}
      {/* What is looked at every visit (the payments) is above; correcting the balance or changing what is counted is not. */}
      {estimate === null && debt.archived ? null : (
        <Disclosure title="Correct the balance or change where payments are counted from">
          {estimate !== null ? <ReconcileForm debtName={debt.name} busy={busy} onReconcile={onReconcile} /> : null}
          {debt.archived ? null : (
            <PaymentSourcePicker key={debt.id} debt={debt} options={options} busy={busy} formatMoney={formatMoney} onSave={onSaveSource} />
          )}
        </Disclosure>
      )}
    </div>
  )
}
