/** How an {@link Amount} is coloured. */
export type AmountTone = 'neutral' | 'income' | 'over'

/** What is drawn for a minus sign: the true minus (U+2212), not a hyphen. */
const MINUS = '−'

/**
 * Which tone an amount takes by default: `'income'` for a positive, non-zero decimal string, `'neutral'` for
 * everything else (spending, zero, empty).
 *
 * Only money coming in is coloured. Red is kept for "over budget" and is never derived from a sign.
 *
 * @param raw - A decimal string such as `"-12.50"` or `"1850.00"`.
 */
export function amountTone(raw: string): AmountTone {
  const text = raw.trim()
  if (text === '' || text.startsWith('-')) return 'neutral'
  return /[1-9]/.test(text) ? 'income' : 'neutral'
}

/**
 * Swaps the hyphen-minus in a formatted amount for a true minus sign (U+2212), so a minus is not mistaken for
 * a dash. Only the first hyphen is touched, and only when nothing but non-digits (a currency symbol) precedes it.
 *
 * @param formatted - An amount already formatted for display, such as `"-$84.12"`.
 */
export function withTrueMinus(formatted: string): string {
  return formatted.replace(/^(\D*?)-/, (_match, prefix: string) => `${prefix}${MINUS}`)
}

/** Props for {@link Amount}. */
export interface AmountProps {
  /** The amount, already formatted for display (for example by the host's `formatMoney`). */
  readonly value: string
  /**
   * `'neutral'` (default) is normal text. `'income'` is the positive colour. `'over'` is the negative colour and
   * is for "over budget": always write the word "over" beside it, so it does not rely on colour alone.
   */
  readonly tone?: AmountTone
  /** Puts a `+` before a positive amount that has no sign. Defaults to `false`. */
  readonly signed?: boolean
  /** An extra class. */
  readonly className?: string
}

/**
 * Money shown to a person: monospaced figures that line up, a true minus sign, and colour only where it means
 * something. Spending is plain text; income is the positive colour.
 */
export function Amount({ value, tone = 'neutral', signed = false, className }: AmountProps) {
  const withMinus = withTrueMinus(value)
  const text = signed && tone === 'income' && !/^[+−-]/.test(withMinus.trim()) ? `+${withMinus}` : withMinus
  const classes = ['wm-amount', tone === 'neutral' ? '' : `wm-amount--${tone}`, className ?? ''].filter(Boolean).join(' ')
  return <span className={classes}>{text}</span>
}
