import type { ReactNode } from 'react'

/** Props for {@link Surface}. */
export interface SurfaceProps {
  /** Heading shown at the top of the surface. */
  readonly title?: string
  /** Rendered right beside the title, such as a Help button. */
  readonly titleAside?: ReactNode
  /** A line of explanation under the title. */
  readonly description?: ReactNode
  /** Rendered opposite the title: actions, a filter, a total. */
  readonly action?: ReactNode
  /** The surface content. */
  readonly children?: ReactNode
  /**
   * Heading level for the title. Defaults to `2`, since a surface normally sits
   * under its page's own heading; pass `1` when the surface is the page.
   */
  readonly level?: 1 | 2
}

/** A titled panel. The container that widgets and pages sit inside. */
export function Surface({ title, titleAside, description, action, children, level = 2 }: SurfaceProps) {
  const Heading = level === 1 ? 'h1' : 'h2'
  const hasHeader = title !== undefined || action !== undefined
  return (
    <section className="wm-surface">
      {hasHeader ? (
        <div className="wm-surface__header">
          {title === undefined ? <span /> : titleAside === undefined && description === undefined ? (
            <Heading className="wm-surface__title">{title}</Heading>
          ) : (
            <div className="wm-surface__heading">
              <div className="wm-surface__heading-row">
                <Heading className="wm-surface__title">{title}</Heading>
                {titleAside}
              </div>
              {description === undefined ? null : <div className="wm-surface__description">{description}</div>}
            </div>
          )}
          {action}
        </div>
      ) : null}
      <div className="wm-surface__body">{children}</div>
    </section>
  )
}
