import type { FormEvent } from 'react'
import { Button, Field, SelectField } from '@wickermoney/ui-kit'
import { PERIOD_PRESETS, type PeriodPreset } from '../../shared/index.js'
import type { PeriodDraft } from '../helpers/periodSpec.js'

const LABELS: Readonly<Record<PeriodPreset, string>> = {
  'last-month': 'Last month', 'this-month': 'This month', 'last-quarter': 'Last quarter', 'this-quarter': 'This quarter',
  ytd: 'Year to date', 'last-year': 'Last year', 'this-year': 'This year', custom: 'Custom range',
}

/** Props for {@link PeriodPicker}. */
export interface PeriodPickerProps {
  readonly draft: PeriodDraft
  readonly errors: Readonly<Record<'from' | 'to', string | undefined>>
  readonly busy: boolean
  readonly onChange: (draft: PeriodDraft) => void
  /** Applies the controls; given the draft when a preset was just chosen, so it does not wait for state. */
  readonly onApply: (draft?: PeriodDraft) => void
}

/**
 * Which period to report on: a preset, applied as soon as it is chosen, or a
 * custom range of first and last day, applied with the button.
 *
 * The last day is included, as people say it; the page turns it into the API's
 * half-open range. Nothing here is disabled while a report loads: the select
 * and the button stay focusable and ignore a change until the answer is in.
 */
export function PeriodPicker({ draft, errors, busy, onChange, onApply }: PeriodPickerProps) {
  const submit = (event: FormEvent) => { event.preventDefault(); onApply() }
  return (
    <form className="rp-period" onSubmit={submit} noValidate>
      <SelectField
        label="Period"
        value={draft.preset}
        busy={busy}
        onChange={(e) => {
          const next = { ...draft, preset: e.target.value as PeriodPreset }
          onChange(next)
          if (next.preset !== 'custom') onApply(next)
        }}
      >
        {PERIOD_PRESETS.map((p) => <option key={p} value={p}>{LABELS[p]}</option>)}
      </SelectField>
      {draft.preset === 'custom' ? (
        <>
          <Field
            label="First day"
            hint="Year-month-day"
            autoComplete="off"
            value={draft.from}
            error={errors.from}
            onChange={(e) => onChange({ ...draft, from: e.target.value })}
          />
          <Field
            label="Last day (included)"
            hint="Year-month-day"
            autoComplete="off"
            value={draft.to}
            error={errors.to}
            onChange={(e) => onChange({ ...draft, to: e.target.value })}
          />
          <div className="rp-period__action">
            <Button type="submit" busy={busy}>Show report</Button>
          </div>
        </>
      ) : null}
    </form>
  )
}
