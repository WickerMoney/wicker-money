import {
  Button, CategoryOptions, FormError, NO_FORM_ERRORS, SelectField, Tabs, formErrorsFrom, useToast, type FormErrors,
} from '@wickermoney/ui-kit'
import { useState } from 'react'
import { api } from '../../../api/client.js'
import type { ActionStatus } from '../../../hooks/useActionStatus.js'
import type { Category } from '../../../models/index.js'

/** The views of the list the tabs choose between. */
export type TransactionView = 'all' | 'uncategorized' | 'suggested'

/** Props for {@link TriageBar}. */
export interface TriageBarProps {
  /** Which view the list is showing. */
  readonly view: TransactionView
  /** Called when the All / Uncategorized / Suggested tab changes. */
  readonly onViewChange: (view: TransactionView) => void
  /** Whether row checkboxes are showing. Without `onToggleSelecting` there is no Select button. */
  readonly selecting?: boolean
  /** Turns selection on or off. */
  readonly onToggleSelecting?: () => void
  /** Ids of the transactions a bulk action applies to. */
  readonly selectedIds: ReadonlySet<string>
  /** Categories offered for bulk assignment. */
  readonly enabledCategories: readonly Category[]
  /** Busy flag shared with the page. */
  readonly status: ActionStatus
  /** Called after a bulk change succeeds, so the selection can be cleared and the list re-read. */
  readonly onApplied: () => Promise<void>
}

/**
 * Controls for working through a backlog of uncategorized transactions.
 *
 * A fresh import leaves everything uncategorized unless a rule matched. Rules
 * cover the bulk of it; this bar handles the tail that no rule fits, by
 * filtering to the uncategorized rows and filing a selection into one category.
 */
export function TriageBar({
  view, onViewChange, selecting = false, onToggleSelecting, selectedIds, enabledCategories, status, onApplied,
}: TriageBarProps) {
  const [bulkCategoryId, setBulkCategoryId] = useState('')
  const [errors, setErrors] = useState<FormErrors>(NO_FORM_ERRORS)
  const toast = useToast()

  const assignSelected = async () => {
    setErrors(NO_FORM_ERRORS)
    status.begin()
    try {
      const r = await api.post<{ updated: number }>('/transactions/categorize', {
        transactionIds: [...selectedIds],
        categoryId: bulkCategoryId === '' ? null : bulkCategoryId,
      })
      await onApplied()
      toast.show(`${r.updated} transaction${r.updated === 1 ? '' : 's'} updated.`, {
        kind: 'success', key: 'transactions:categorize',
      })
    } catch (e) {
      setErrors(formErrorsFrom(e, ['categoryId'], 'Could not update those transactions.'))
    } finally { status.end() }
  }

  return (
    <div className="page__actions txn__triage">
      <Tabs
        label="Which transactions"
        idPrefix="txn-view"
        value={view}
        items={[{ id: 'all', label: 'All' }, { id: 'uncategorized', label: 'Uncategorized' }, { id: 'suggested', label: 'Suggested' }]}
        onChange={(id) => onViewChange(id as TransactionView)}
      />

      {onToggleSelecting === undefined ? null : (
        <Button type="button" aria-pressed={selecting} onClick={onToggleSelecting}>
          {selecting ? 'Done' : 'Select'}
        </Button>
      )}

      {selectedIds.size > 0 ? (
        <>
          <SelectField label={`Set ${selectedIds.size} to`} value={bulkCategoryId}
                       error={errors.fields['categoryId']}
                       onChange={(e) => { setBulkCategoryId(e.target.value); setErrors(NO_FORM_ERRORS) }}>
            <CategoryOptions
              categories={enabledCategories}
              placeholder={{ value: '', label: '— clear category —' }}
            />
          </SelectField>
          <Button variant="primary" busy={status.busy} onClick={() => void assignSelected()}>
            {status.busy ? 'Applying…' : 'Apply'}
          </Button>
          <FormError message={errors.form} />
        </>
      ) : null}
    </div>
  )
}
