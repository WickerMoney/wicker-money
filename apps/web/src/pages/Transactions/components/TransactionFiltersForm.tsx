import { useState } from 'react'
import { Button, CategoryOptions, Disclosure, Field, SelectField } from '@wickermoney/ui-kit'
import type { AccountOption, Category } from '../../../models/index.js'
import type { SortDirection } from '../state/SortDirection.js'
import type { SortField } from '../state/SortField.js'
import type { TransactionFilters } from '../state/TransactionFilters.js'

/** Props for {@link TransactionFiltersForm}. */
export interface TransactionFiltersFormProps {
  /** The current filter values. */
  readonly filters: TransactionFilters
  /** Accounts offered in the account filter. */
  readonly accounts: readonly AccountOption[]
  /** Only enabled categories are offered, like every other picker on the page. */
  readonly enabledCategories: readonly Category[]
  /** `true` while a request is in flight; disables the controls. */
  readonly busy: boolean
  /** Merges a change into the filters and returns to the first page. */
  readonly onChange: (patch: Partial<TransactionFilters>) => void
  /** Restores the default filters. */
  readonly onClear: () => void
}

/** The longest search the API accepts. */
const MAX_SEARCH = 200

/**
 * The search, date, account, category and sort controls above the transaction list.
 *
 * A search longer than the API accepts is named under the field and not
 * applied. A "To" before "From" is applied as chosen (it simply matches
 * nothing) but says so under "To", so an empty list is not a mystery.
 */
export function TransactionFiltersForm({
  filters, accounts, enabledCategories, busy, onChange, onClear,
}: TransactionFiltersFormProps) {
  // Typed text is held locally and only applied on submit, so each keystroke
  // does not trigger a request.
  const [search, setSearch] = useState(filters.search)
  const [searchError, setSearchError] = useState<string | undefined>(undefined)
  const rangeError = filters.from !== '' && filters.to !== '' && filters.to < filters.from
    ? 'Must be on or after From.'
    : undefined

  // Anything besides the search text and the default order is a filter in use.
  const narrowed = filters.from !== '' || filters.to !== '' || filters.accountId !== '' || filters.categoryId !== ''
    || filters.sort !== 'date' || filters.direction !== 'desc'

  // Clear only offers itself when there is something to clear: an applied or typed search, or a narrowed filter.
  const clearable = narrowed || filters.search !== '' || search !== ''

  return (
    <form
      className="txn__filters"
      onSubmit={(e) => {
        e.preventDefault()
        if (search.trim().length > MAX_SEARCH) {
          setSearchError(`Must be ${MAX_SEARCH} characters or fewer.`)
          return
        }
        onChange({ search })
      }}
    >
      <div className="txn__search-row">
      <Field
        label="Search merchant"
        value={search}
        placeholder="Search merchant…"
        error={searchError}
        onChange={(e) => { setSearch(e.target.value); setSearchError(undefined) }}
      />
      <div className="txn__filter-actions">
        <Button type="submit" busy={busy}>Search</Button>
        {clearable ? (
          <Button
            type="button"
            busy={busy}
            onClick={() => { setSearch(''); setSearchError(undefined); onClear() }}
          >
            Clear
          </Button>
        ) : null}
      </div>
      </div>
      {/* Search is always there; the rest waits behind "Filters" until it is in use. */}
      <Disclosure
        key={String(narrowed)}
        title="Filters"
        description={narrowed ? 'Narrowed' : 'Dates, account, category, sort'}
        defaultOpen={narrowed}
      >
        <div className="txn__filter-grid">
      <Field label="From" type="date" value={filters.from}
             onChange={(e) => onChange({ from: e.target.value })} />
      <Field label="To" type="date" value={filters.to} error={rangeError}
             onChange={(e) => onChange({ to: e.target.value })} />
      <SelectField label="Account" value={filters.accountId}
                   onChange={(e) => onChange({ accountId: e.target.value })}>
        <option value="">All accounts</option>
        {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
      </SelectField>
      <SelectField label="Category" value={filters.categoryId}
                   onChange={(e) => onChange({ categoryId: e.target.value })}>
        <CategoryOptions
          categories={enabledCategories}
          placeholder={{ value: '', label: 'All categories' }}
          includesChildren
        />
      </SelectField>
      <SelectField label="Sort by" value={`${filters.sort}:${filters.direction}`}
                   onChange={(e) => {
                     const [s, d] = e.target.value.split(':')
                     onChange({ sort: s as SortField, direction: d as SortDirection })
                   }}>
        <option value="date:desc">Newest first</option>
        <option value="date:asc">Oldest first</option>
        <option value="amount:asc">Largest spend</option>
        <option value="amount:desc">Largest income</option>
        <option value="merchant:asc">Merchant A–Z</option>
      </SelectField>
        </div>
      </Disclosure>
    </form>
  )
}
