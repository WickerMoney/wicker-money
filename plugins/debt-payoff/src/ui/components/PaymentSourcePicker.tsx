import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Button, Field, FormError, SelectField, hasFormErrors, useFormErrors, type FormErrors } from '@wickermoney/ui-kit'
import { sourceChanged, sourceDraftFrom, sourceProblem } from '../helpers/sourceDraft.js'
import type { Debt, PaymentOptions, PaymentSource, PaymentSourceDraft } from '../models/index.js'

/** Props for {@link PaymentSourcePicker}. */
export interface PaymentSourcePickerProps {
  readonly debt: Debt
  /** The categories and bills to choose from, or `null` while they load. */
  readonly options: PaymentOptions | null
  /** Whether a change is already being saved: the button shows it and ignores presses, keeping focus. */
  readonly busy: boolean
  readonly formatMoney: (value: string) => string
  /** Saves the source; resolves to the problems by field, or no errors once saved. */
  readonly onSave: (draft: PaymentSourceDraft) => Promise<FormErrors>
}

const SOURCES: ReadonlyArray<readonly [PaymentSource, string]> = [
  ['none', 'Nowhere: use the balance I enter'],
  ['category', 'A category (and optionally a merchant)'],
  ['recurring_item', 'A recurring bill'],
]

/**
 * Where a debt's payments are counted from.
 *
 * Choosing a source makes the balance an estimate: what was set, plus interest, less what was paid since. The list
 * names who already uses each category or bill so an overlap is chosen on purpose, not found later. A bill that has
 * ended is still listed (it may be the one that paid this debt) and says so.
 */
export function PaymentSourcePicker({ debt, options, busy, formatMoney, onSave }: PaymentSourcePickerProps) {
  const [draft, setDraft] = useState<PaymentSourceDraft>(() => sourceDraftFrom(debt))
  const { errors, ref, show, clearField } = useFormErrors<HTMLFormElement>()
  const saved = useRef(sourceDraftFrom(debt))
  // A save (or a change from elsewhere) that moves what is stored resets the form to it.
  const key = `${debt.paymentSource}|${debt.paymentCategoryId}|${debt.paymentMerchantContains}|${debt.paymentRecurringItemId}`
  useEffect(() => {
    saved.current = sourceDraftFrom(debt)
    setDraft(sourceDraftFrom(debt))
    // Keyed on the stored source, not the debt object, so a reload of the same answer does not discard typing.
  }, [key])
  const [problem, setProblem] = useState<string | null>(null)

  const change = (patch: Partial<PaymentSourceDraft>, field?: string) => {
    setDraft((d) => ({ ...d, ...patch }))
    setProblem(null)
    if (field !== undefined) clearField(field)
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    const bad = sourceProblem(draft)
    if (bad !== null) {
      show({ fields: { [bad.field]: bad.message }, form: null })
      return
    }
    if (!sourceChanged(draft, debt)) {
      setProblem('That is already how this debt counts payments.')
      return
    }
    const result = await onSave(draft)
    if (hasFormErrors(result)) show(result)
  }

  const categoryName = (id: string) => {
    const c = options?.categories.find((x) => x.id === id)
    return c === undefined ? 'a category that was removed' : c.name
  }

  return (
    <form ref={ref} onSubmit={(e) => void submit(e)} noValidate aria-label={`Where ${debt.name} counts payments from`} className="dp-source">
      <SelectField
        label="Count payments from"
        hint="Pick where this debt's payments are recorded and the balance follows them."
        value={draft.source}
        onChange={(e) => change({ source: e.target.value as PaymentSource })}
      >
        {SOURCES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </SelectField>

      {draft.source === 'category' ? (
        <>
          <SelectField
            label="Category"
            hint="Money you move between your own accounts is never counted, only spending coded to this category."
            value={draft.categoryId}
            error={errors.fields['categoryId']}
            onChange={(e) => change({ categoryId: e.target.value }, 'categoryId')}
          >
            <option value="">{options === null ? 'Loading categories…' : 'Choose a category'}</option>
            {draft.categoryId !== '' && options?.categories.every((c) => c.id !== draft.categoryId) === true ? (
              <option value={draft.categoryId}>{categoryName(draft.categoryId)}</option>
            ) : null}
            {(options?.categories ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.parentName === null ? c.name : `${c.parentName} › ${c.name}`}
                {c.usedBy.filter((u) => u.debtId !== debt.id).length > 0
                  ? ` (also counted by ${c.usedBy.filter((u) => u.debtId !== debt.id).map((u) => u.name).join(', ')})`
                  : ''}
              </option>
            ))}
          </SelectField>
          <Field
            label="Merchant contains (optional)"
            hint="Only count payments whose merchant has this text, such as the lender's name. Leave blank to count the whole category."
            autoComplete="off"
            value={draft.merchant}
            error={errors.fields['merchant']}
            onChange={(e) => change({ merchant: e.target.value }, 'merchant')}
          />
        </>
      ) : null}

      {draft.source === 'recurring_item' ? (
        <SelectField
          label="Recurring bill"
          hint="Counts the transactions matched to this bill's occurrences. A bill occurrence nothing matched is listed, not counted."
          value={draft.billId}
          error={errors.fields['billId']}
          onChange={(e) => change({ billId: e.target.value }, 'billId')}
        >
          <option value="">{options === null ? 'Loading bills…' : 'Choose a bill'}</option>
          {(options?.bills ?? []).map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}{b.amount === null ? '' : `, ${formatMoney(b.amount)}`}, {b.frequency}
              {b.endDate !== null ? ' (ended)' : ''}
              {b.usedBy.filter((u) => u.debtId !== debt.id).length > 0
                ? ` (also counted by ${b.usedBy.filter((u) => u.debtId !== debt.id).map((u) => u.name).join(', ')})`
                : ''}
            </option>
          ))}
        </SelectField>
      ) : null}

      <p className="dp-muted dp-source__copy">
        This is for paying a debt down. A new charge coded to the payment category would be counted as a payment, so
        use it for loans and for cards you are paying off, not cards you still spend on. Extra principal paid from
        somewhere the source cannot see, and a mortgage's escrow, are not known here: Reconcile with your statement
        to correct them.
      </p>

      <div className="dp-source__actions">
        <FormError message={errors.form ?? problem} />
        <Button type="submit" variant="primary" busy={busy}>Save payment source</Button>
      </div>
    </form>
  )
}
