import type { ReactNode } from 'react'

/** Props for {@link Chip}. */
export interface ChipProps {
  /** Colour family. Defaults to `"neutral"`. Use `"negative"` for a real problem, with text that says so. */
  readonly tone?: 'neutral' | 'accent' | 'positive' | 'warning' | 'negative'
  /** An icon before the text. Hide it from readers (`aria-hidden`) when the text says the same. */
  readonly icon?: ReactNode
  /** The text. A status is always words, never colour alone. */
  readonly children: ReactNode
}

/** A small rounded label that states a status or a link, such as "Alex Paycheck" or "Late". */
export function Chip({ tone = 'neutral', icon, children }: ChipProps) {
  return (
    <span className={['wm-chip', tone === 'neutral' ? '' : `wm-chip--${tone}`].filter(Boolean).join(' ')}>
      {icon === undefined ? null : <span className="wm-chip__icon" aria-hidden="true">{icon}</span>}
      <span className="wm-chip__text">{children}</span>
    </span>
  )
}
