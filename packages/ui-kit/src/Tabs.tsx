import { useRef, type KeyboardEvent } from 'react'
import { rovingTarget } from './roving.js'

/** One tab of {@link Tabs}. */
export interface TabItem {
  /** Stable identifier. */
  readonly id: string
  /** The tab's text. */
  readonly label: string
  /** A count shown after the label, such as how many rows the view holds. */
  readonly count?: number
}

/** Props for {@link Tabs}. */
export interface TabsProps {
  /** The tabs, in order. */
  readonly items: readonly TabItem[]
  /** The `id` of the selected tab. */
  readonly value: string
  /** Called with the `id` of the tab the person chose. */
  readonly onChange: (id: string) => void
  /** The accessible name of the tab list. */
  readonly label: string
  /** Prefix for element ids, so a panel can name its tab; see {@link tabPanelProps}. Unique on the page. */
  readonly idPrefix: string
}

/**
 * The attributes for the panel a tab controls: its id, `role="tabpanel"`, the tab that names it, and
 * `tabIndex={0}` so a keyboard user can reach a panel with no focusable content.
 *
 * @param idPrefix - The same `idPrefix` given to {@link Tabs}.
 * @param id - The `id` of the tab the panel belongs to.
 */
export function tabPanelProps(idPrefix: string, id: string) {
  return {
    id: `${idPrefix}-panel-${id}`,
    role: 'tabpanel' as const,
    'aria-labelledby': `${idPrefix}-tab-${id}`,
    tabIndex: 0,
  }
}

/**
 * Tabs that switch between views of a page: an underlined row. Arrow keys, Home and End move between tabs and
 * select as they go; only the selected tab is in the Tab order. For choosing a setting rather than a view, use
 * {@link Segmented}.
 */
export function Tabs({ items, value, onChange, label, idPrefix }: TabsProps) {
  const refs = useRef(new Map<string, HTMLButtonElement>())

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const target = rovingTarget(event.key, items.findIndex((t) => t.id === value), items.length)
    if (target < 0) return
    event.preventDefault()
    const next = items[target]
    if (next === undefined) return
    onChange(next.id)
    refs.current.get(next.id)?.focus()
  }

  return (
    <div role="tablist" aria-label={label} className="wm-tabs" onKeyDown={onKeyDown}>
      {items.map((item) => {
        const selected = item.id === value
        return (
          <button
            key={item.id}
            ref={(el) => { if (el === null) refs.current.delete(item.id); else refs.current.set(item.id, el) }}
            type="button"
            role="tab"
            id={`${idPrefix}-tab-${item.id}`}
            aria-selected={selected}
            aria-controls={`${idPrefix}-panel-${item.id}`}
            tabIndex={selected ? 0 : -1}
            className="wm-tab"
            onClick={() => { onChange(item.id) }}
          >
            {item.label}
            {item.count === undefined ? null : <span className="wm-tab__count"> {item.count}</span>}
          </button>
        )
      })}
    </div>
  )
}
