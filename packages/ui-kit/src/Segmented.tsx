import { useRef, type KeyboardEvent } from 'react'
import { rovingTarget } from './roving.js'

/** One choice of {@link Segmented}. */
export interface SegmentedItem {
  /** Stable identifier. */
  readonly id: string
  /** The choice's text. */
  readonly label: string
}

/** Props for {@link Segmented}. */
export interface SegmentedProps {
  /** The choices, in order. */
  readonly items: readonly SegmentedItem[]
  /** The `id` of the chosen item. */
  readonly value: string
  /** Called with the `id` the person chose. */
  readonly onChange: (id: string) => void
  /** The accessible name of the group, for example "Period". */
  readonly label: string
}

/**
 * A short row of mutually exclusive choices for one setting: a period, a strategy, a range. It is a radio group,
 * so arrow keys move and choose, and only the chosen item is in the Tab order. For switching between views of a
 * page, use {@link Tabs}.
 */
export function Segmented({ items, value, onChange, label }: SegmentedProps) {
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
    <div role="radiogroup" aria-label={label} className="wm-segmented" onKeyDown={onKeyDown}>
      {items.map((item) => {
        const checked = item.id === value
        return (
          <button
            key={item.id}
            ref={(el) => { if (el === null) refs.current.delete(item.id); else refs.current.set(item.id, el) }}
            type="button"
            role="radio"
            aria-checked={checked}
            tabIndex={checked ? 0 : -1}
            className="wm-segmented__item"
            onClick={() => { onChange(item.id) }}
          >
            {item.label}
          </button>
        )
      })}
    </div>
  )
}
