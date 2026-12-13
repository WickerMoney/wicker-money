import { Button, guardBusy } from '@wickermoney/ui-kit'
import type { View } from '../hooks/useReports.js'

const VIEWS: readonly { readonly id: View; readonly label: string }[] = [
  { id: 'summary', label: 'Summary' },
  { id: 'merchants', label: 'Merchants' },
  { id: 'purchases', label: 'Largest purchases' },
]

/** Props for {@link ViewSwitch}. */
export interface ViewSwitchProps {
  readonly value: View
  readonly busy: boolean
  readonly onChange: (view: View) => void
}

/** The three report views as toggle buttons: a labelled group, with the open one `aria-pressed`. Tab moves between them. */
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

/** Share and Setup are not reports, so they sit in the page header; each is a toggle that returns to Summary when pressed again. */
export function ViewActions({ value, busy, onChange }: ViewSwitchProps) {
  return (
    <>
      {([['share', 'Share'], ['setup', 'Setup']] as const).map(([id, label]) => (
        <Button
          key={id}
          aria-pressed={value === id}
          busy={busy}
          onClick={() => onChange(value === id ? 'summary' : id)}
        >
          {label}
        </Button>
      ))}
    </>
  )
}
