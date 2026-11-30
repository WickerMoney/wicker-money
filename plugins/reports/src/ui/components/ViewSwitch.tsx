import { guardBusy } from '@wickermoney/ui-kit'
import type { View } from '../hooks/useReports.js'

const VIEWS: readonly { readonly id: View; readonly label: string }[] = [
  { id: 'summary', label: 'Summary' },
  { id: 'merchants', label: 'Merchants' },
  { id: 'purchases', label: 'Largest purchases' },
  { id: 'share', label: 'Share' },
  { id: 'setup', label: 'Setup' },
]

/** Props for {@link ViewSwitch}. */
export interface ViewSwitchProps {
  readonly value: View
  readonly busy: boolean
  readonly onChange: (view: View) => void
}

/** The five views as toggle buttons: a labelled group, with the open one `aria-pressed`. Tab moves between them. */
export function ViewSwitch({ value, busy, onChange }: ViewSwitchProps) {
  return (
    <div className="rp-seg" role="group" aria-label="Report view">
      {VIEWS.map((v) => (
        <button
          key={v.id}
          type="button"
          className="rp-seg__btn"
          aria-pressed={v.id === value}
          aria-disabled={busy ? true : undefined}
          onClick={guardBusy(busy, () => onChange(v.id))}
        >
          {v.label}
        </button>
      ))}
    </div>
  )
}
