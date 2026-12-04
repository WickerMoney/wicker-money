import type { PluginWidgetProps } from '@wickermoney/plugin-sdk/runtime'
import { subtractMoney, sumMoney } from '@wickermoney/plugin-sdk/money'
import { Alert, Amount, amountTone, Spinner, type AmountTone } from '@wickermoney/ui-kit'
import { monthsInRange } from './helpers/monthsInRange.js'
import { totalsByMonth } from './helpers/totalsByMonth.js'
import { useMonthlySummary } from './hooks/useMonthlySummary.js'
import './styles.js'

/**
 * Three figures for the chosen range: what came in, what went out, and what was left.
 *
 * The first thing on the dashboard, so the answer to "how am I doing" does not depend on reading a chart.
 * Only income is coloured; spending is plain text. The chart below carries the shape of it month by month.
 *
 * Exposed to the host as a default export. The host draws it without a card of its own (a `full` widget),
 * so these are three tiles on the page rather than a card of tiles.
 */
export default function HeadlineWidget({ ctx, range }: PluginWidgetProps) {
  const { rows, loading, error } = useMonthlySummary(ctx, range?.months ?? 12)

  if (loading) return <Spinner label="Loading totals" />
  if (error !== null) return <Alert>{error}</Alert>

  const months = totalsByMonth(rows, range === undefined ? undefined : monthsInRange(range))
  const income = sumMoney(months.map((m) => m.income))
  const expense = sumMoney(months.map((m) => m.expense))
  const net = subtractMoney(income, expense)
  const label = range?.label ?? 'Last 12 months'

  const tiles: { name: string; value: string; tone: AmountTone }[] = [
    { name: 'Income', value: income, tone: amountTone(income) },
    { name: 'Spending', value: expense, tone: 'neutral' },
    { name: 'Left over', value: net, tone: amountTone(net) },
  ]

  return (
    <section className="hl" aria-label={`Totals, ${label}`}>
      {tiles.map((t) => (
        <div className="hl__tile" key={t.name}>
          <div className="hl__label">{t.name}</div>
          <div className="hl__value"><Amount value={ctx.formatMoney(t.value)} tone={t.tone} /></div>
          <div className="hl__range">{label}</div>
        </div>
      ))}
    </section>
  )
}
