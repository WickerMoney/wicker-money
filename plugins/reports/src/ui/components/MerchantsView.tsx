import { Button, EmptyState, Surface, Table, type Column } from '@wickermoney/ui-kit'
import type { MergeSuggestion, MerchantGroup, MerchantsResponse } from '../../shared/index.js'

/** Props for {@link MerchantsView}. */
export interface MerchantsViewProps {
  readonly merchants: MerchantsResponse
  readonly busy: boolean
  readonly formatMoney: (value: string) => string
  /** Saves an alias that folds the smaller group into the larger. Resolves to a problem or `null`. */
  readonly onMerge: (suggestion: MergeSuggestion) => Promise<string | null>
}

const REASONS: Readonly<Record<MergeSuggestion['reason'], string>> = {
  prefix: 'one name starts with the other',
  spacing: 'the same letters with different spacing',
  typo: 'one letter apart',
}

/**
 * Where the money went, by merchant, with the merges worth making.
 *
 * Names are grouped by a normalized key, then by the person's own aliases, and
 * nothing about a stored transaction is changed. A suggestion is a button, not
 * an action taken: accepting one saves an alias, which Setup can remove.
 */
export function MerchantsView({ merchants, busy, formatMoney, onMerge }: MerchantsViewProps) {
  const columns: Column<MerchantGroup>[] = [
    {
      key: 'name', header: 'Merchant',
      render: (g) => (
        <>
          {g.name}
          {g.viaAlias ? <span className="rp-muted"> (grouped by your alias)</span> : null}
          {g.variants.length > 1 ? (
            <span className="rp-muted"> includes {g.variants.map((v) => v.merchant).join(', ')}</span>
          ) : null}
        </>
      ),
    },
    { key: 'count', header: 'Transactions', numeric: true, render: (g) => g.count },
    { key: 'total', header: 'Spent', numeric: true, render: (g) => formatMoney(g.total) },
  ]
  return (
    <>
      <Surface title={`Merchants, ${merchants.period.label}`}>
        <p className="rp-muted">
          {formatMoney(merchants.total)} across {merchants.groups.length} merchants, written
          {' '}{merchants.distinctMerchants} different ways. Debt payments and transfers are left out.
        </p>
        <Table
          caption={`Spending by merchant, ${merchants.period.label}`}
          columns={columns}
          rows={merchants.groups}
          rowKey={(g) => g.key}
          empty={<EmptyState title="No spending at merchants" hint="There is nothing to group in this period." />}
        />
      </Surface>
      {merchants.suggestions.length > 0 ? (
        <Surface title="Names that may be the same business">
          <Table
            caption="Suggested merges"
            columns={[
              { key: 'from', header: 'Name', render: (s: MergeSuggestion) => `${s.from.name} (${formatMoney(s.from.total)})` },
              { key: 'into', header: 'Looks like', render: (s) => `${s.into.name} (${formatMoney(s.into.total)}), because ${REASONS[s.reason]}` },
              {
                key: 'do', header: 'Action',
                render: (s) => (
                  <Button busy={busy} onClick={() => void onMerge(s)}>
                    Show {s.from.name} as {s.into.name}
                  </Button>
                ),
              },
            ]}
            rows={merchants.suggestions}
            rowKey={(s) => `${s.from.key}>${s.into.key}`}
          />
        </Surface>
      ) : null}
    </>
  )
}
