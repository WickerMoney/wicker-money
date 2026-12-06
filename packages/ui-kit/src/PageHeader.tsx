import type { ReactNode } from 'react'

/** Props for {@link PageHeader}. */
export interface PageHeaderProps {
  /** The page's heading. */
  readonly title: string
  /** One muted line under the title: a period, a count, a reminder. */
  readonly subtitle?: ReactNode
  /** A control that belongs to the title, shown beside it (a month stepper, say). */
  readonly titleAside?: ReactNode
  /** Buttons on the right. Put the one primary action last. */
  readonly actions?: ReactNode
  /** Heading level. Defaults to `1`: a page has one. */
  readonly level?: 1 | 2
}

/** A page's header: title and one muted line on the left, actions on the right, wrapping on a narrow window. */
export function PageHeader({ title, subtitle, titleAside, actions, level = 1 }: PageHeaderProps) {
  const Heading = level === 1 ? 'h1' : 'h2'
  return (
    <header className="wm-page-header">
      <div className="wm-page-header__text">
        {titleAside === undefined ? (
          <Heading className="wm-page-header__title">{title}</Heading>
        ) : (
          <div className="wm-page-header__row">
            <Heading className="wm-page-header__title">{title}</Heading>
            {titleAside}
          </div>
        )}
        {subtitle === undefined ? null : <p className="wm-page-header__sub">{subtitle}</p>}
      </div>
      {actions === undefined ? null : <div className="wm-page-header__actions">{actions}</div>}
    </header>
  )
}
