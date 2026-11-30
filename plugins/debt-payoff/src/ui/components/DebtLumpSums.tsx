import { Table, type Column } from '@wickermoney/ui-kit'
import type { LumpSumOutcome } from '../../shared/index.js'
import { lumpSumStatus } from '../helpers/lumpSumStatus.js'
import type { LumpSum } from '../models/index.js'

/** Props for {@link DebtLumpSums}. */
export interface DebtLumpSumsProps {
  readonly debtId: string
  /** The lump sums with a part aimed at this debt. */
  readonly aimed: readonly LumpSum[]
  /** How many lump sums have no part aimed anywhere and follow the strategy, which may send money here too. */
  readonly followingStrategy: number
  /** What the plan did with each, by id. */
  readonly outcomes: ReadonlyMap<string, LumpSumOutcome>
  readonly formatMoney: (value: string) => string
  readonly formatDate: (value: string) => string
}

/** The lump sums aimed at this debt, with the part that is for it and what the plan did with the whole. */
export function DebtLumpSums({ debtId, aimed, followingStrategy, outcomes, formatMoney, formatDate }: DebtLumpSumsProps) {
  const columns: readonly Column<LumpSum>[] = [
    { key: 'date', header: 'Date', render: (l) => formatDate(l.onDate) },
    {
      key: 'part',
      header: 'Aimed here',
      numeric: true,
      render: (l) => formatMoney(l.allocations.find((a) => a.debtId === debtId)?.amount ?? '0'),
    },
    { key: 'amount', header: 'Whole lump sum', numeric: true, render: (l) => formatMoney(l.amount) },
    {
      key: 'what',
      header: 'What the plan does',
      render: (l) => (
        <span>
          {l.note === '' ? '' : `${l.note}. `}
          {lumpSumStatus(outcomes.get(l.id), formatMoney, formatDate)}
        </span>
      ),
    },
  ]
  return (
    <>
      {aimed.length === 0 ? (
        <p className="dp-muted" data-testid="debt-lumps-none">No lump sum is aimed at this debt.</p>
      ) : (
        <Table caption="Lump sums aimed at this debt" className="dp-debts" columns={columns} rows={aimed} rowKey={(l) => l.id} />
      )}
      {followingStrategy > 0 ? (
        <p className="dp-muted">
          {followingStrategy === 1 ? '1 other lump sum has' : `${followingStrategy} other lump sums have`} no part aimed
          at a debt, so the strategy decides where {followingStrategy === 1 ? 'it goes' : 'they go'}, and that can be here.
        </p>
      ) : null}
    </>
  )
}
