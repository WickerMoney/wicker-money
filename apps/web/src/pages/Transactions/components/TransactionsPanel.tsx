import { useCallback, useState } from 'react'
import { Surface, tabPanelProps } from '@wickermoney/ui-kit'
import type { ActionStatus } from '../../../hooks/useActionStatus.js'
import type { ReferenceData } from '../hooks/useReferenceData.js'
import type { TransactionList } from '../hooks/useTransactionList.js'
import { useTransactionMatches } from '../hooks/useTransactionMatches.js'
import { categoryOptionsFor } from '../helpers/categoryOptionsFor.js'
import { TransactionFiltersForm } from './TransactionFiltersForm.js'
import { TransactionPager } from './TransactionPager.js'
import { TransactionTable } from './TransactionTable.js'
import { TriageBar, type TransactionView } from './TriageBar.js'

/** Props for {@link TransactionsPanel}. */
export interface TransactionsPanelProps {
  /** The transaction list state and actions. */
  readonly list: TransactionList
  /** The accounts and categories the pickers offer. */
  readonly reference: ReferenceData
  /** Busy flag and error message shared with the page. */
  readonly status: ActionStatus
}

/** The filterable, pageable transaction list: filters, triage controls, table and pager. */
export function TransactionsPanel({ list, reference, status }: TransactionsPanelProps) {
  const { accounts, categories, enabledCategories } = reference
  const { filters, items } = list
  const matches = useTransactionMatches(items, status, list.revision)
  // Row checkboxes only exist while selecting: a column of empty boxes is clutter when nobody is bulk-editing.
  const [selecting, setSelecting] = useState(false)
  const toggleSelecting = () => { if (selecting) list.clearSelection(); setSelecting(!selecting) }

  const optionsFor = useCallback(
    (currentId: string | null) => categoryOptionsFor(categories, enabledCategories, currentId),
    [categories, enabledCategories],
  )

  const view: TransactionView = filters.onlySuggested ? 'suggested' : filters.onlyUncategorized ? 'uncategorized' : 'all'

  return (
    <Surface>
      <TransactionFiltersForm
        filters={filters}
        accounts={accounts}
        enabledCategories={enabledCategories}
        busy={status.busy}
        onChange={list.changeFilters}
        onClear={list.clearFilters}
      />

      <TriageBar
        view={view}
        onViewChange={(next) => list.changeFilters({ onlyUncategorized: next === 'uncategorized', onlySuggested: next === 'suggested' })}
        selecting={selecting}
        onToggleSelecting={toggleSelecting}
        selectedIds={list.selected}
        enabledCategories={enabledCategories}
        status={status}
        onApplied={async () => { list.clearSelection(); setSelecting(false); await list.reload() }}
      />

      {/* The panel the All / Uncategorized tabs in the triage bar control. */}
      <div {...tabPanelProps('txn-view', view)}>
      <TransactionTable
        items={items}
        selected={list.selected}
        selectable={selecting}
        onlyUncategorized={filters.onlyUncategorized}
        categoryOptionsFor={optionsFor}
        status={status}
        matches={matches}
        onToggleSelected={list.toggleSelected}
        onToggleAllSelected={list.toggleAllSelected}
        onChanged={list.reload}
      />

      <TransactionPager
        total={list.total}
        limit={list.limit}
        pageNumber={list.pageNumber}
        hasPrevious={list.hasPrevious}
        hasNext={list.hasNext}
        busy={status.busy}
        onPageSizeChange={list.changePageSize}
        onPrevious={list.goToPreviousPage}
        onNext={list.goToNextPage}
      />
      </div>
    </Surface>
  )
}
