import { useState, type FormEvent } from 'react'
import { Button, Field, hasFormErrors, useFormErrors, type FormErrors } from '@wickermoney/ui-kit'
import { moneyProblem } from '../helpers/moneyProblem.js'

/** Props for {@link ReconcileForm}. */
export interface ReconcileFormProps {
  readonly debtName: string
  readonly busy: boolean
  /** Sets the balance as of today; resolves to the problems by field, or no errors once saved. */
  readonly onReconcile: (balance: string) => Promise<FormErrors>
}

/**
 * Replaces the estimate with the real balance from a statement.
 *
 * It sets the balance as of today and starts counting from there, so payments before today stop counting. The
 * field keeps focus and the button stays pressable-looking while it saves (it shows busy and ignores presses).
 */
export function ReconcileForm({ debtName, busy, onReconcile }: ReconcileFormProps) {
  const [text, setText] = useState('')
  const { errors, ref, show, clearField } = useFormErrors<HTMLFormElement>()

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    const problem = moneyProblem(text)
    if (problem !== null) {
      show({ fields: { balance: problem }, form: null })
      return
    }
    const result = await onReconcile(text.trim())
    if (hasFormErrors(result)) show(result)
    else setText('')
  }

  return (
    <form ref={ref} onSubmit={(e) => void submit(e)} noValidate aria-label={`Reconcile ${debtName}`} className="dp-reconcile">
      <Field
        label="Balance on your statement"
        hint="What the lender says you owe today. This replaces the estimate and counts payments from today on."
        inputMode="decimal"
        autoComplete="off"
        value={text}
        error={errors.fields['balance']}
        onChange={(e) => { setText(e.target.value); clearField('balance') }}
      />
      <Button type="submit" busy={busy}>Reconcile</Button>
    </form>
  )
}
