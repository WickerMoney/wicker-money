import { Segmented } from '@wickermoney/ui-kit'
import { HORIZONS } from '../helpers/HORIZONS.js'
import type { ForecastHorizon } from '../models/index.js'

/** Props for {@link HorizonPicker}. */
export interface HorizonPickerProps {
  readonly value: ForecastHorizon
  readonly onChange: (value: ForecastHorizon) => void
}

const ITEMS = HORIZONS.map((h) => ({ id: h.value, label: h.label }))

/** How far ahead to look: the ui-kit's Segmented in one row, given the full width on a phone by `.fc-horizon`. */
export function HorizonPicker({ value, onChange }: HorizonPickerProps) {
  return (
    <div className="fc-horizon">
      <Segmented
        label="How far ahead"
        items={ITEMS}
        value={value}
        onChange={(id) => {
          const next = HORIZONS.find((h) => h.value === id)
          if (next !== undefined) onChange(next.value)
        }}
      />
    </div>
  )
}
