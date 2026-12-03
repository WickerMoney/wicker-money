import type { ButtonHTMLAttributes } from 'react'
import { guardBusy } from './busy.js'

/** Props for {@link Switch}. */
export interface SwitchProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onChange' | 'role' | 'aria-checked' | 'children' | 'onClick'> {
  /** Whether the setting is on. */
  readonly checked: boolean
  /** Called with the new value when the person flips it. */
  readonly onChange: (checked: boolean) => void
  /** Visible text beside the switch. Without it, pass `aria-label`. */
  readonly label?: string
  /** `true` while the change is being saved; see `Button`. The switch stays focusable and ignores the click. */
  readonly busy?: boolean
}

/** An on/off setting that takes effect at once. For a choice that is submitted later, use a checkbox in a form. */
export function Switch({ checked, onChange, label, busy = false, className, ...rest }: SwitchProps) {
  return (
    <button
      type="button"
      {...rest}
      role="switch"
      aria-checked={checked}
      {...(busy ? { 'aria-disabled': true } : {})}
      className={['wm-switch', className ?? ''].filter(Boolean).join(' ')}
      onClick={guardBusy(busy, () => { onChange(!checked) })}
    >
      <span className="wm-switch__track" aria-hidden="true"><span className="wm-switch__thumb" /></span>
      {label === undefined ? null : <span className="wm-switch__label">{label}</span>}
    </button>
  )
}
