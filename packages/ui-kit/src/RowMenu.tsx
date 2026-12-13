import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { guardBusy } from './busy.js'

/** One entry of a {@link RowMenu}: an action. */
export interface RowMenuAction {
  /** Stable identifier. */
  readonly id: string
  /** The action's text, such as "Edit" or "Match to recurring…". */
  readonly label: string
  /** Called after the menu has closed and focus is back on the trigger. */
  readonly onSelect: () => void
  /** Colours the action as destructive. Put it last, after a separator. */
  readonly danger?: boolean
  /** Greys the action out and skips it with the arrow keys. */
  readonly disabled?: boolean
}

/** A divider between groups of actions in a {@link RowMenu}. */
export interface RowMenuSeparator {
  /** Stable identifier. */
  readonly id: string
  /** Marks this entry as a divider. */
  readonly separator: true
}

/** An entry of a {@link RowMenu}. */
export type RowMenuItem = RowMenuAction | RowMenuSeparator

/** Props for {@link RowMenu}. */
export interface RowMenuProps {
  /**
   * The accessible name of the "⋯" button and of the menu, naming the row: "Actions for Whole Foods". Also the
   * hover tooltip.
   */
  readonly label: string
  /** The entries, in order. */
  readonly items: readonly RowMenuItem[]
  /** `true` while an action on this row is running; the trigger stays focusable and ignores the click. */
  readonly busy?: boolean
}

interface Position {
  readonly top: number
  readonly right: number
}

/** Space kept between the menu and the edge of the window, and between the trigger and the menu. */
const EDGE = 8
const GAP = 4

/** Whether this engine has the Popover API (jsdom does not, and would hide an element carrying the attribute). */
const SUPPORTS_POPOVER = typeof HTMLElement !== 'undefined' && 'showPopover' in HTMLElement.prototype

function isAction(item: RowMenuItem): item is RowMenuAction {
  return !('separator' in item)
}

/**
 * The "⋯" button at the end of a row, opening a short menu of that row's actions. It keeps a table from showing
 * an Edit and a Delete button on every row.
 *
 * Keyboard: Enter, Space or Arrow Down open it and move focus to the first action; Arrow Up and Down, Home and
 * End move between actions; Escape closes it and returns focus to the button; Tab closes it and moves on. A
 * click outside closes it, and so does scrolling the page. The menu is a popover (top layer) positioned against
 * the window, so neither a table's scroller nor a container-query wrapper clips or re-anchors it. It opens
 * upward when there is no room below.
 */
export function RowMenu({ label, items, busy = false }: RowMenuProps) {
  const [open, setOpen] = useState(false)
  const [position, setPosition] = useState<Position | null>(null)
  const wrapRef = useRef<HTMLSpanElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)

  const close = useCallback((restoreFocus: boolean) => {
    setOpen(false)
    setPosition(null)
    if (restoreFocus) triggerRef.current?.focus()
  }, [])

  const enabledItems = useCallback((): HTMLButtonElement[] => {
    const menu = menuRef.current
    if (menu === null) return []
    return Array.from(menu.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]:not(:disabled)'))
  }, [])

  // Place the menu once it is in the document and can be measured: under the trigger, right edges aligned,
  // flipped above it when it would run off the bottom and there is room above.
  useLayoutEffect(() => {
    if (!open) return
    const trigger = triggerRef.current
    const menu = menuRef.current
    if (trigger === null || menu === null) return
    // The top layer, so no scroller or container-query wrapper around the row clips or re-anchors the menu.
    // (Older engines and jsdom lack the Popover API; the menu is then simply a fixed-position element.)
    if (typeof menu.showPopover === 'function' && !menu.matches(':popover-open')) menu.showPopover()
    const box = trigger.getBoundingClientRect()
    const height = menu.offsetHeight
    const below = box.bottom + GAP
    const fitsBelow = below + height <= window.innerHeight - EDGE
    const above = box.top - GAP - height
    const top = fitsBelow || above < EDGE ? below : above
    setPosition({ top, right: Math.max(EDGE, window.innerWidth - box.right) })
  }, [open])

  // Focus the first action once the menu has a place.
  useEffect(() => {
    if (open && position !== null && !menuRef.current?.contains(document.activeElement)) {
      enabledItems()[0]?.focus()
    }
  }, [open, position, enabledItems])

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      const inside = event.target instanceof Node
        && (wrapRef.current?.contains(event.target) === true || menuRef.current?.contains(event.target) === true)
      if (!inside) close(false)
    }
    const onDismiss = () => { close(false) }
    document.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('scroll', onDismiss, true)
    window.addEventListener('resize', onDismiss)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('scroll', onDismiss, true)
      window.removeEventListener('resize', onDismiss)
    }
  }, [open, close])

  function onTriggerKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key === 'ArrowDown' && !open && !busy) {
      event.preventDefault()
      setOpen(true)
    }
  }

  function onMenuKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      close(true)
      return
    }
    if (event.key === 'Tab') {
      close(false)
      return
    }
    const buttons = enabledItems()
    if (buttons.length === 0) return
    const current = buttons.findIndex((b) => b === document.activeElement)
    let next = -1
    if (event.key === 'ArrowDown') next = (current + 1) % buttons.length
    else if (event.key === 'ArrowUp') next = (current - 1 + buttons.length) % buttons.length
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = buttons.length - 1
    if (next < 0) return
    event.preventDefault()
    buttons[next]?.focus()
  }

  function choose(action: RowMenuAction) {
    close(true)
    action.onSelect()
  }

  return (
    <span className="wm-row-menu" ref={wrapRef}>
      <button
        ref={triggerRef}
        type="button"
        className="wm-btn wm-icon-btn wm-row-menu__trigger"
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={open}
        {...(busy ? { 'aria-disabled': true } : {})}
        onClick={guardBusy(busy, () => { if (open) close(false); else setOpen(true) })}
        onKeyDown={onTriggerKeyDown}
      >
        <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true" focusable="false">
          <circle cx="5" cy="12" r="1.6" />
          <circle cx="12" cy="12" r="1.6" />
          <circle cx="19" cy="12" r="1.6" />
        </svg>
      </button>
      {open ? (
        <div
          {...(SUPPORTS_POPOVER ? { popover: 'manual' as const } : {})}
          ref={menuRef}
          role="menu"
          aria-label={label}
          className="wm-row-menu__menu"
          style={position === null ? { top: 0, right: 0, visibility: 'hidden' } : { top: position.top, right: position.right }}
          onKeyDown={onMenuKeyDown}
        >
          {items.map((item) => isAction(item) ? (
            <button
              key={item.id}
              type="button"
              role="menuitem"
              tabIndex={-1}
              disabled={item.disabled === true}
              className={['wm-row-menu__item', item.danger === true ? 'wm-row-menu__item--danger' : ''].filter(Boolean).join(' ')}
              onClick={() => { choose(item) }}
            >
              {item.label}
            </button>
          ) : (
            <div key={item.id} role="separator" className="wm-row-menu__sep" />
          ))}
        </div>
      ) : null}
    </span>
  )
}
