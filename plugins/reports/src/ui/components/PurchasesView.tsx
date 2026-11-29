import { EmptyState, SelectField, Surface, Table, type Column } from '@wickermoney/ui-kit'
import type { Purchase, PurchasesResponse } from '../../shared/index.js'

/** Props for {@link PurchasesView}. */
export interface PurchasesViewProps {
  readonly purchases: PurchasesResponse
  readonly limit: number
  readonly excludeRecurring: boolean
  readonly busy: boolean
  readonly formatMoney: (value: string) => string
  readonly formatDate: (value: string) => string
  readonly onLimit: (limit: number) => void
  readonly onExcludeRecurring: (value: boolean) => void
}

const LIMITS = [5, 10, 20, 50] as const

/**
 * The biggest single purchases in the period. A split transaction appears once
 * per line, so a large grocery-and-furniture receipt is not one furniture line.
 */
export function PurchasesView({ purchases, limit, excludeRecurring, busy, formatMoney, formatDate, onLimit, onExcludeRecurring }: PurchasesViewProps) {
  const columns: Column<Purchase>[] = [
    { key: 'date', header: 'Date', render: (p) => formatDate(p.date) },
    { key: 'merchant', header: 'Merchant', render: (p) => <>{p.merchant}{p.splitLine ? <span className="rp-muted"> (one part of a split)</span> : null}</> },
    { key: 'category', header: 'Category', render: (p) => p.categoryName ?? 'Uncategorized' },
    { key: 'account', header: 'Account', render: (p) => p.accountName },
    { key: 'recurring', header: 'Recurring', render: (p) => p.recurringName ?? '' },
    { key: 'amount', header: 'Amount', numeric: true, render: (p) => formatMoney(p.amount) },
  ]
  return (
    <Surface title={`Largest purchases, ${purchases.period.label}`}>
      <div className="rp-tools">
        <SelectField label="How many" value={String(limit)} busy={busy} onChange={(e) => onLimit(Number(e.target.value))}>
          {LIMITS.map((n) => <option key={n} value={n}>{n}</option>)}
        </SelectField>
        <label className="rp-check">
          <input type="checkbox" checked={excludeRecurring} aria-disabled={busy ? true : undefined}
            onChange={(e) => { if (!busy) onExcludeRecurring(e.target.checked) }} />
          <span>Leave out bills and other recurring payments</span>
        </label>
      </div>
      <Table
        caption={`The ${purchases.limit} largest purchases, ${purchases.period.label}`}
        columns={columns}
        rows={purchases.purchases}
        rowKey={(p) => `${p.transactionId}:${p.amount}:${p.categoryId ?? ''}`}
        empty={<EmptyState title="No purchases" hint="There is no spending in this period." />}
      />
    </Surface>
  )
}
