import type { ReactNode } from 'react'

/** Props for {@link Disclosure}. */
export interface DisclosureProps {
  /** The heading of the closed row, such as "Add a window". */
  readonly title: string
  /** One muted line beside the title. */
  readonly description?: string
  /** Start open. Defaults to closed. */
  readonly defaultOpen?: boolean
  /** Called when it opens or closes. */
  readonly onToggle?: (open: boolean) => void
  /** What is revealed: a form, a longer explanation. */
  readonly children: ReactNode
}

/**
 * A section that stays closed until the person asks for it, so a form that is rarely used does not sit open
 * under a table. Built on the native `<details>`, so the keyboard, Find in page and screen readers work with no
 * script, and it works inside a plugin frame.
 */
export function Disclosure({ title, description, defaultOpen = false, onToggle, children }: DisclosureProps) {
  return (
    <details
      className="wm-disclosure"
      open={defaultOpen}
      onToggle={onToggle === undefined ? undefined : (event) => { onToggle(event.currentTarget.open) }}
    >
      <summary className="wm-disclosure__summary">
        <span className="wm-disclosure__title">{title}</span>
        {description === undefined ? null : <span className="wm-disclosure__desc">{description}</span>}
        <span className="wm-disclosure__chev" aria-hidden="true" />
      </summary>
      <div className="wm-disclosure__body">{children}</div>
    </details>
  )
}
