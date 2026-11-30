/** Props for {@link BalanceValue}. */
export interface BalanceValueProps {
  /** What is owed, as a decimal string. */
  readonly amount: string
  readonly formatMoney: (value: string) => string
}

/**
 * What a debt owes, shown on the per-debt page.
 *
 * The one place the page says "the balance", on purpose: it is a small component with the amount handed in, so
 * that a balance that is worked out rather than typed (with a note of when, and how) can replace the stored
 * number here without the page, the schedule or the calculator changing.
 */
export function BalanceValue({ amount, formatMoney }: BalanceValueProps) {
  return <span data-testid="debt-balance">{formatMoney(amount)}</span>
}
