import { useState, type FormEvent } from 'react'
import { Button, Field, FormError, SelectField, hasFormErrors, useFormErrors, type FormErrors } from '@wickermoney/ui-kit'
import type { PutHereResult } from '../../shared/index.js'
import { EMPTY_PUT_HERE_DRAFT } from '../helpers/EMPTY_PUT_HERE_DRAFT.js'
import type { PutHereDraft } from '../models/index.js'

/** Props for {@link PutHereForm}. */
export interface PutHereFormProps {
  readonly debtName: string
  readonly busy: boolean
  /** Works the question out; resolves to the problems by field, or the answer's sentence. */
  readonly onPreview: (draft: PutHereDraft) => Promise<{ readonly errors: FormErrors; readonly result: PutHereResult | null; readonly sentence: string }>
}

/**
 * "What if I put $X here?": an amount for this debt, every month or once on a date, and what it does to the
 * debt-free date and the interest against the plan as it stands. Nothing is saved: it is a question, and the page
 * says how to make the answer real (the debt's own extra, or a lump sum).
 *
 * The answer is a sentence under the button, and the page's live region says the same. Focus stays on the button
 * that asked, which stays focusable while it works (`busy`, not `disabled`).
 */
export function PutHereForm({ debtName, busy, onPreview }: PutHereFormProps) {
  const [draft, setDraft] = useState<PutHereDraft>(EMPTY_PUT_HERE_DRAFT)
  const [shown, setShown] = useState<{ sentence: string; stale: boolean } | null>(null)
  const { errors, ref, show, clearField } = useFormErrors<HTMLFormElement>()

  const change = (patch: Partial<PutHereDraft>, field?: string) => {
    setDraft((d) => ({ ...d, ...patch }))
    if (field !== undefined) clearField(field)
    // What was shown answers the numbers that were typed, not these.
    setShown((s) => (s === null ? s : { ...s, stale: true }))
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const { errors: problems, result, sentence } = await onPreview(draft)
    if (hasFormErrors(problems)) { setShown(null); show(problems); return }
    if (result !== null) setShown({ sentence, stale: false })
  }

  return (
    <form className="dp-whatif dp-puthere" onSubmit={(e) => void submit(e)} ref={ref} noValidate aria-label={`Put money on ${debtName}`}>
      <SelectField
        label="How"
        value={draft.mode}
        busy={busy}
        onChange={(e) => change({ mode: e.target.value === 'once' ? 'once' : 'monthly' }, 'onDate')}
      >
        <option value="monthly">Every month, from the next payment</option>
        <option value="once">Once, on a date</option>
      </SelectField>
      {draft.mode === 'once' ? (
        <Field
          label="Date paid"
          hint="A date that has passed, or is after the plan ends, changes nothing."
          type="date"
          value={draft.onDate}
          error={errors.fields['onDate']}
          onChange={(e) => change({ onDate: e.target.value }, 'onDate')}
        />
      ) : null}
      <Field
        label={draft.mode === 'monthly' ? 'Extra each month' : 'Amount'}
        hint={draft.mode === 'monthly'
          ? 'On top of what the plan already pays this debt. It stops when the debt is paid off.'
          : 'Money this debt cannot take goes to the next debt in the plan.'}
        inputMode="decimal"
        autoComplete="off"
        value={draft.amount}
        error={errors.fields['amount']}
        onChange={(e) => change({ amount: e.target.value }, 'amount')}
      />
      <div className="dp-whatif__actions">
        <Button type="submit" busy={busy}>Show what it changes</Button>
        <FormError message={errors.form} />
      </div>
      {shown !== null ? (
        <p className={shown.stale ? 'dp-whatif__result dp-muted' : 'dp-whatif__result'} data-testid="put-here-result">
          {shown.stale ? 'Out of date, because you changed the numbers. Run it again. ' : ''}{shown.sentence}
        </p>
      ) : null}
      <p className="dp-muted">
        This changes nothing you have saved. To make it real, set the debt's own extra amount (Edit this debt), or add a
        lump sum on the Debt payoff page.
      </p>
    </form>
  )
}
