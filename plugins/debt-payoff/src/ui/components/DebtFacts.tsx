import { isZeroMoney } from '@wickermoney/plugin-sdk/money'
import { rateText } from '../helpers/rateText.js'
import type { Debt } from '../models/index.js'
import { BalanceValue } from './BalanceValue.js'

/** Props for {@link DebtFacts}. */
export interface DebtFactsProps {
  readonly debt: Debt
  /** The name of the account it tracks, or `null` when it is not linked or the account is not known. */
  readonly accountName: string | null
  readonly formatMoney: (value: string) => string
  readonly formatDate: (value: string) => string
}

const COMPOUNDING: Readonly<Record<Debt['compounding'], string>> = {
  monthly: 'Monthly (the rate divided by 12, on what it owed at the start of the month)',
  daily: 'Daily, compounding',
  daily_simple: 'Simple daily interest',
}

/** What the person told the plugin about one debt, as a description list. */
export function DebtFacts({ debt, accountName, formatMoney, formatDate }: DebtFactsProps) {
  return (
    <dl className="dp-facts">
      <div><dt>Balance</dt><dd><BalanceValue debt={debt} formatMoney={formatMoney} formatDate={formatDate} /></dd></div>
      <div><dt>Rate</dt><dd>{rateText(debt.apr)} a year</dd></div>
      <div><dt>Minimum a month</dt><dd>{formatMoney(debt.minimumPayment)}</dd></div>
      <div>
        <dt>Extra a month for this debt</dt>
        <dd>{isZeroMoney(debt.extraPayment) ? 'None' : formatMoney(debt.extraPayment)}</dd>
      </div>
      <div><dt>Linked account</dt><dd>{debt.accountId === null ? 'Not linked' : (accountName ?? 'An account')}</dd></div>
      <div><dt>Interest</dt><dd>{COMPOUNDING[debt.compounding]}</dd></div>
      {debt.repaymentStartsOn !== null ? (
        <div><dt>Repayment starts</dt><dd>{formatDate(debt.repaymentStartsOn)}</dd></div>
      ) : null}
      {debt.promoApr !== null && debt.promoEndsOn !== null ? (
        <div>
          <dt>Promotional rate</dt>
          <dd>
            {rateText(debt.promoApr)} until {formatDate(debt.promoEndsOn)}
            {debt.promoDeferredInterest ? ', with interest charged back if it is not paid off by then' : ''}
          </dd>
        </div>
      ) : null}
    </dl>
  )
}
