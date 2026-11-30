import type { DebtEstimate } from '../models/index.js'

/** Props for {@link PaymentsDisclosure}. */
export interface PaymentsDisclosureProps {
  readonly estimate: DebtEstimate
  readonly formatMoney: (value: string) => string
  readonly formatDate: (value: string) => string
}

/**
 * "3 payments since Oct 1: $1,200", opening to the payments behind the sum, and any expected payment no
 * transaction matched.
 *
 * A native disclosure, so Enter and Space open it and a screen reader announces whether it is open. The list is
 * only there once the per-debt answer has loaded (the table's answer carries the count and the total, not the rows).
 */
export function PaymentsDisclosure({ estimate, formatMoney, formatDate }: PaymentsDisclosureProps) {
  const since = formatDate(estimate.balanceAsOf)
  const n = estimate.paymentsCount
  const summary = n === 0
    ? `No payments counted since ${since}`
    : `${n} payment${n === 1 ? '' : 's'} since ${since}: ${formatMoney(estimate.paymentsTotal)}`
  const rows = estimate.paymentsCounted ?? []
  const missed = estimate.unmatchedExpected ?? []

  return (
    <details className="dp-more dp-payments" data-testid="payments-disclosure">
      <summary>{summary}</summary>
      {rows.length > 0 ? (
        <ul className="dp-payments__list" aria-label="Payments counted">
          {rows.map((p) => (
            <li key={p.transactionId}>
              <span>{formatDate(p.date)}</span>
              <span className="dp-payments__amount">{formatMoney(p.amount)}{p.amount.startsWith('-') ? ' (refund)' : ''}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="dp-muted">Nothing has been paid since then, as far as the source can tell.</p>
      )}
      {estimate.interestAccrued !== '0.0000' ? (
        <p className="dp-muted">Interest added since then: {formatMoney(estimate.interestAccrued)}.</p>
      ) : null}
      {missed.length > 0 ? (
        <>
          <h4 className="dp-h4">Expected, with no matching transaction</h4>
          <ul className="dp-payments__list" aria-label="Expected payments with no match">
            {missed.map((m) => <li key={m.date}><span>{formatDate(m.date)}</span></li>)}
          </ul>
          <p className="dp-muted">These are not counted. Match the transaction to the bill, or Reconcile.</p>
        </>
      ) : null}
    </details>
  )
}
