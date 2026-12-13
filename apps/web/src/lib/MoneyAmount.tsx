import { withTrueMinus, type AmountTone } from '@wickermoney/ui-kit'

/** Props for {@link MoneyAmount}. */
export interface MoneyAmountProps {
  /** The amount, already formatted for display (for example by `formatMoney`). */
  readonly value: string
  /** `'income'` is the positive colour; `'neutral'` (default) is plain text. */
  readonly tone?: AmountTone
}

/** The minus signs a formatted amount can start with. */
const LEADING_MINUS = /^[−-]/

/**
 * Money for a list row: the same look as the ui-kit `Amount` (monospaced figures, true minus sign, colour only
 * for income), with the minus drawn in its own span so it can hug the number. In the monospace font the true
 * minus sign takes a whole character cell and left a visible gap in "−$3,625.70".
 */
export function MoneyAmount({ value, tone = 'neutral' }: MoneyAmountProps) {
  const text = withTrueMinus(value.trim())
  const classes = tone === 'neutral' ? 'wm-amount' : `wm-amount wm-amount--${tone}`
  if (!LEADING_MINUS.test(text)) return <span className={classes}>{text}</span>
  return (
    <span className={classes}>
      <span className="wm-amount__minus">{'−'}</span>{text.slice(1)}
    </span>
  )
}
