import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { PluginPageProps } from '@wickermoney/plugin-sdk/runtime'
import { Alert, Button, EmptyState, Disclosure, PageHeader, Spinner, Surface } from '@wickermoney/ui-kit'
import './styles.js'
import { Assumptions } from './components/Assumptions.js'
import { CustomOrderList } from './components/CustomOrderList.js'
import { DebtDialog } from './components/DebtDialog.js'
import { LumpSumDialog } from './components/LumpSumDialog.js'
import { LumpSumsSection } from './components/LumpSumsSection.js'
import { DebtsTable } from './components/DebtsTable.js'
import { ExtraPaymentForm } from './components/ExtraPaymentForm.js'
import { PayoffChart } from './components/PayoffChart.js'
import { PlanNotices } from './components/PlanNotices.js'
import { PayoffOrderTable } from './components/PayoffOrderTable.js'
import { PlanHeadline } from './components/PlanHeadline.js'
import { MinimumsNote } from './components/MinimumsNote.js'
import { StrategyToggle } from './components/StrategyToggle.js'
import { debtPagePath } from './helpers/DEBT_PAGE_PATH.js'
import { EMPTY_DRAFT } from './helpers/EMPTY_DRAFT.js'
import { EMPTY_LUMP_DRAFT } from './helpers/EMPTY_LUMP_DRAFT.js'
import { draftFromLumpSum } from './helpers/draftFromLumpSum.js'
import { draftFromDebt } from './helpers/draftFromDebt.js'
import { durationText } from './helpers/durationText.js'
import { excludingText } from './helpers/excludingText.js'
import { useDebtPayoff } from './hooks/useDebtPayoff.js'
import type { AccountSuggestion, Debt, DebtDraft, LumpSum, LumpSumDraft } from './models/index.js'

/** The dialog being shown: a blank or prefilled form, or a saved debt. */
interface DialogState {
  readonly editing: Debt | null
  readonly initial: DebtDraft
}

/** The lump sum dialog being shown. */
interface LumpDialogState {
  readonly editing: LumpSum | null
  readonly initial: LumpSumDraft
}

/**
 * "When will I be debt free?"
 *
 * The person lists their debts (balance, rate, minimum), picks snowball,
 * avalanche or their own order, and an extra amount to pay each month, and the page shows the
 * result: the date the last debt is cleared, the interest, what it saves against
 * paying only the minimums, a chart of what is owed month by month, and the
 * order the debts fall in. The arithmetic is the server's
 * (`GET /plan`); this page only asks and shows.
 *
 * The rules behind the numbers are written on the page, because a payoff date
 * is only as good as its assumptions.
 *
 * Exposed to the host as a default export.
 */
export default function DebtPayoffPage({ ctx }: PluginPageProps) {
  const payoff = useDebtPayoff(ctx)
  const { debts, plan, settings, suggestions, colors } = payoff
  const [dialog, setDialog] = useState<DialogState | null>(null)
  const [lumpDialog, setLumpDialog] = useState<LumpDialogState | null>(null)
  const addRef = useRef<HTMLSpanElement>(null)
  // Bumped when the debt a dialog was opened from is gone, so focus has somewhere to land.
  const [refocus, setRefocus] = useState(0)

  useEffect(() => { if (refocus > 0) addRef.current?.querySelector('button')?.focus() }, [refocus])

  const { formatMoney: hostMoney, formatDate: hostDate } = ctx
  const formatMoney = useCallback((value: string) => hostMoney(value), [hostMoney])
  const formatDate = useCallback((value: string) => hostDate(value), [hostDate])

  const accountNames = useMemo(() => new Map(suggestions.map((a) => [a.id, a.name] as const)), [suggestions])
  const payoffDates = useMemo(
    () => new Map((plan?.debts ?? []).map((d) => [d.id, d.payoffDate] as const)),
    [plan],
  )
  // The list follows the plan's payoff order; debts with no place in it (left out, archived) keep their order after.
  const orderedDebts = useMemo(() => {
    if (debts === null || plan === null) return debts
    const rank = new Map(plan.debts.map((d, i) => [d.id, i] as const))
    const end = plan.debts.length
    return debts
      .map((d, i) => ({ d, i, r: rank.get(d.id) ?? end }))
      .sort((a, b) => a.r - b.r || a.i - b.i)
      .map((x) => x.d)
  }, [debts, plan])
  const { setIncluded } = payoff
  // Stable, so the memoised debt list is not redrawn when something else on the page changes.
  const toggleIncluded = useCallback((debt: Debt, included: boolean) => { void setIncluded(debt, included) }, [setIncluded])
  const open = useCallback((debt: Debt) => ctx.navigate(debtPagePath(debt.id)), [ctx])
  const edit = useCallback((debt: Debt) => setDialog({ editing: debt, initial: draftFromDebt(debt) }), [])
  const add = (from?: AccountSuggestion) => setDialog({
    editing: null,
    initial: from === undefined ? EMPTY_DRAFT : { ...EMPTY_DRAFT, name: from.name, accountId: from.id },
  })

  const outcomes = useMemo(
    () => new Map((plan?.lumpSums ?? []).map((o) => [o.id, o] as const)),
    [plan],
  )
  const { removeLumpSum, saveLumpSum, previewLumpSum } = payoff

  const active = (debts ?? []).filter((d) => !d.archived)
  const nothingInPlan = plan !== null && plan.debts.length === 0
  const nothingOwed = plan !== null && plan.debts.length > 0 && plan.schedule.length === 0
  const leftOut = plan === null ? '' : excludingText(plan.excludedDebts.map((d) => d.name))
  const excluding = leftOut === '' ? '' : ` (excluding ${leftOut})`
  const hasEstimates = (debts ?? []).some((d) => d.estimate !== null)
  const tableNote = hasEstimates
    ? 'Listed in payoff order. Select a debt to see its schedule, payments and lump sums. Balances that follow your payments are estimates, counted forward from the date you last set each balance; open a debt to see the date.'
    : 'Listed in payoff order. Select a debt to see its schedule, payments and lump sums.'
  const untracked = suggestions.filter((a) => a.debtId === null)

  return (
    <div className="page dp">
      <PageHeader
        title="Debt payoff"
        actions={(
          <span ref={addRef}>
            <Button variant="primary" onClick={() => add()}>Add a debt</Button>
          </span>
        )}
      />
      {payoff.message !== null ? <Alert>{payoff.message}</Alert> : null}
      {/* Always mounted, so a screen reader is already watching it when a save lands. */}
      <div className="wm-visually-hidden" role="status" aria-live="polite" aria-atomic="true">{payoff.status}</div>

      {/* The result comes first; the list of debts that feeds it follows. */}
      {settings !== null && active.length > 0 ? (
        <Surface action={payoff.planLoading && plan !== null ? <span className="dp-muted" role="status">Updating…</span> : undefined}>
          <h2 className="wm-visually-hidden">Payoff plan</h2>
          {plan !== null && !nothingInPlan && !nothingOwed ? (
            <PlanHeadline plan={plan} leftOut={leftOut} formatMoney={formatMoney} formatDate={formatDate} />
          ) : null}
          <div className="dp-controls">
            <StrategyToggle value={settings.strategy} busy={payoff.busy} onChange={(s) => void payoff.chooseStrategy(s)} />
            <ExtraPaymentForm saved={settings.extraPayment} busy={payoff.busy} onApply={payoff.applyExtra} />
          </div>

          {settings.strategy === 'custom' ? (
            <CustomOrderList
              debts={active}
              colors={colors}
              busy={payoff.busy}
              formatMoney={formatMoney}
              onMove={payoff.moveDebt}
            />
          ) : null}

          {plan === null ? <Spinner label="Working out the plan" /> : nothingInPlan ? (
            <p className="dp-muted" role="status">
              Nothing is in the plan. Tick "In plan" on a debt above to see when you will be free of it.
            </p>
          ) : nothingOwed ? (
            <p className="dp-muted" role="status">Every debt on the list is already at zero, so there is nothing to pay off.</p>
          ) : (
            <>
              {/* The same result as a sentence, for screen readers: it is announced when the plan changes. */}
              <p className="dp-headline wm-visually-hidden" role="status">
                {plan.debtFreeDate === null
                  ? `Not debt free${excluding} within ${durationText(plan.monthLimit)} at these payments.`
                  : `Debt free${excluding} on ${formatDate(plan.debtFreeDate)}, ${durationText(plan.months)} from now.`}
              </p>
              {Number(plan.earmarked) > 0 ? (
                <p className="dp-muted">
                  Each month: {formatMoney(plan.monthlyBudget)} pooled + {formatMoney(plan.earmarked)} earmarked for
                  single debts, until each is paid off.
                </p>
              ) : null}
              <PlanNotices plan={plan} formatMoney={formatMoney} formatDate={formatDate} />
              <MinimumsNote plan={plan} formatMoney={formatMoney} formatDate={formatDate} />
            </>
          )}
        </Surface>
      ) : null}

      {settings !== null && active.length > 0 && plan !== null && !nothingInPlan && !nothingOwed ? (
        <Surface>
          <PayoffChart plan={plan} colors={colors} formatMoney={formatMoney} formatDate={formatDate} />
          <Disclosure title="Order of payoff, and interest by debt">
            <PayoffOrderTable plan={plan} colors={colors} formatMoney={formatMoney} formatDate={formatDate} />
          </Disclosure>
        </Surface>
      ) : null}

      <Surface
        title="Your debts"
        description={debts !== null && debts.length > 0 ? tableNote : undefined}
        action={(
          <div className="dp-actions">
            {plan !== null && !nothingInPlan ? (
              <span className="dp-muted">Total owed <strong>{formatMoney(plan.startingBalance)}</strong></span>
            ) : null}
            <label className="check">
              <input
                type="checkbox"
                checked={payoff.showArchived}
                onChange={(e) => payoff.setShowArchived(e.target.checked)}
              />
              <span>Show archived</span>
            </label>
          </div>
        )}
      >
        {debts === null ? <Spinner label="Loading your debts" /> : debts.length === 0 ? (
          <EmptyState
            title="No debts yet"
            hint="Add the loans and cards you want to pay off and see the date you will be free of them."
            action={
              untracked.length > 0 ? (
                <div className="dp-start">
                  <p className="dp-muted">Start from one of your accounts:</p>
                  <div className="dp-start__list">
                    {untracked.map((a) => (
                      <Button key={a.id} onClick={() => add(a)}>Add {a.name}</Button>
                    ))}
                  </div>
                </div>
              ) : undefined
            }
          />
        ) : (
          <DebtsTable
            debts={orderedDebts ?? debts}
            colors={colors}
            payoffDates={payoffDates}
            accountNames={accountNames}
            formatMoney={formatMoney}
            formatDate={formatDate}
            busy={payoff.busy}
            onEdit={edit}
            onOpen={open}
            onToggleIncluded={toggleIncluded}
          />
        )}
      </Surface>

      {active.length > 0 ? (
        <LumpSumsSection
          lumpSums={payoff.lumpSums}
          outcomes={outcomes}
          debts={active}
          busy={payoff.busy}
          formatMoney={formatMoney}
          formatDate={formatDate}
          onAdd={() => setLumpDialog({ editing: null, initial: EMPTY_LUMP_DRAFT })}
          onEdit={(lump) => setLumpDialog({ editing: lump, initial: draftFromLumpSum(lump) })}
          onRemove={(lump) => { void removeLumpSum(lump) }}
          onPreview={previewLumpSum}
          onSaveWhatIf={(draft) => saveLumpSum(null, draft)}
        />
      ) : null}

      <Disclosure title="How this is worked out">
        <Assumptions plan={plan} formatDate={formatDate} />
      </Disclosure>

      {dialog !== null ? (
        <DebtDialog
          editing={dialog.editing}
          initial={dialog.initial}
          suggestions={suggestions}
          busy={payoff.busy}
          onSave={(draft) => payoff.saveDebt(dialog.editing?.id ?? null, draft)}
          onRemove={async (debt) => {
            const removed = await payoff.removeDebt(debt)
            if (removed) setRefocus((n) => n + 1)
            return removed
          }}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {lumpDialog !== null ? (
        <LumpSumDialog
          editing={lumpDialog.editing}
          initial={lumpDialog.initial}
          debts={active}
          busy={payoff.busy}
          onSave={(draft) => saveLumpSum(lumpDialog.editing?.id ?? null, draft)}
          onRemove={removeLumpSum}
          onClose={() => setLumpDialog(null)}
        />
      ) : null}
    </div>
  )
}
