/** Props for {@link EstimatedChip}. */
export interface EstimatedChipProps {
  /** The day the balance it counts forward from was true, `YYYY-MM-DD`. */
  readonly balanceAsOf: string
  readonly formatDate: (value: string) => string
}

/**
 * The small tag that says a balance is worked out, not typed, and from when.
 *
 * Text, never colour alone: "Estimated from Oct 1".
 */
export function EstimatedChip({ balanceAsOf, formatDate }: EstimatedChipProps) {
  return <span className="dp-chip" data-testid="estimated-chip">Estimated from {formatDate(balanceAsOf)}</span>
}
