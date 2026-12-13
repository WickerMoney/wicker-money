import type { ReactNode } from 'react'

/** Props for {@link Help}. */
export interface HelpProps {
  /** The accessible name of the "?" control, for example "How rolling over works". */
  readonly label: string
  /** The explanation. */
  readonly children: ReactNode
}

/**
 * A "?" beside a heading that reveals a longer explanation in place, so help text does not sit under every
 * table. It opens inline (it does not float), which keeps it inside a plugin frame and on a phone.
 */
export function Help({ label, children }: HelpProps) {
  return (
    <details className="wm-help">
      <summary className="wm-help__button" aria-label={label} title={label}>?</summary>
      <div className="wm-help__body">{children}</div>
    </details>
  )
}
