import { useCallback, useMemo, useState } from 'react'
import type { PluginContext, PluginPageProps } from '@wickermoney/plugin-sdk/runtime'
import { Alert, Button, EmptyState, PageHeader, Spinner, Surface } from '@wickermoney/ui-kit'
import './styles.js'
import { BalancePanel } from './components/BalancePanel.js'
import { DebtDialog } from './components/DebtDialog.js'
import { DebtFacts } from './components/DebtFacts.js'
import { DebtLumpSums } from './components/DebtLumpSums.js'
import { DebtOutcome } from './components/DebtOutcome.js'
import { DebtPlace } from './components/DebtPlace.js'
import { DebtSchedule } from './components/DebtSchedule.js'
import { PutHereForm } from './components/PutHereForm.js'
import { debtPagePath } from './helpers/DEBT_PAGE_PATH.js'
import { DEBT_PAYOFF_PAGE_PATH } from './helpers/DEBT_PAYOFF_PAGE_PATH.js'
import { debtIdFromPath } from './helpers/debtIdFromPath.js'
import { draftFromDebt } from './helpers/draftFromDebt.js'
import { isZeroBalance } from './helpers/isZeroBalance.js'
import { shownBalance } from './helpers/shownBalance.js'
import { useDebtDetail, type DebtDetail } from './hooks/useDebtDetail.js'
import type { Debt } from './models/index.js'

/**
 * What the host gives a page frame: the context and, for a page in a frame, the part of the address under the
 * page's own route (`PluginPageProps` does not declare it; see ADR 0014).
 */
type DebtPageProps = PluginPageProps & { readonly path?: string }

/**
 * One debt on its own page: what it is, where it stands in the plan, its schedule and payoff date, the lump sums
 * aimed at it, and a "put $X here" calculator.
 *
 * The second page of Debt payoff, reached from "Your debts" and not in the navigation. Its address is
 * `/p/wickermoney.debt-payoff/debt-payoff/debt/<debt id>`: the id travels in the address, so a deep link, a
 * reload and the browser's back and forward all land on the same debt (the frame is recreated on back and forward,
 * and the address is all that survives). The page ignores a query it does not know.
 *
 * Exposed to the host as a default export.
 */
export default function DebtPage({ ctx, path }: DebtPageProps) {
  const debtId = debtIdFromPath(path)
  const detail = useDebtDetail(ctx, debtId)
  const { debt } = detail

  return (
    <div className="page dp">
      {detail.message !== null ? <Alert>{detail.message}</Alert> : null}
      {/* Always mounted, so a screen reader is already watching it when an answer lands. */}
      <div className="wm-visually-hidden" role="status" aria-live="polite" aria-atomic="true">{detail.status}</div>
      {debt === undefined ? (
        <>
          <h1 className="page__title">Debt</h1>
          <Spinner label="Loading this debt" />
        </>
      ) : debt === null ? (
        <>
          <h1 className="page__title">Debt not found</h1>
          <Surface>
            <EmptyState
              title="No such debt"
              hint="It may have been removed, or the address is not one of your debts."
              action={<Button variant="primary" onClick={() => ctx.navigate(DEBT_PAYOFF_PAGE_PATH)}>Back to Debt payoff</Button>}
            />
          </Surface>
        </>
      ) : (
        // Keyed by the debt, so stepping to another one starts its calculator, schedule and dialog afresh
        // while the data above stays loaded.
        <DebtView key={debt.id} ctx={ctx} detail={detail} debt={debt} />
      )}
    </div>
  )
}

interface DebtViewProps {
  readonly ctx: PluginContext
  readonly detail: DebtDetail
  readonly debt: Debt
}

function DebtView({ ctx, detail, debt }: DebtViewProps) {
  const [editing, setEditing] = useState(false)
  const { formatMoney: hostMoney, formatDate: hostDate } = ctx
  const formatMoney = useCallback((value: string) => hostMoney(value), [hostMoney])
  const formatDate = useCallback((value: string) => hostDate(value), [hostDate])
  const { plan, settings, planDebt, place, neighbours, lumps, suggestions } = detail

  const accountName = useMemo(
    () => (debt.accountId === null ? null : (suggestions.find((a) => a.id === debt.accountId)?.name ?? null)),
    [debt.accountId, suggestions],
  )
  const outcomes = useMemo(() => new Map((plan?.lumpSums ?? []).map((o) => [o.id, o] as const)), [plan])
  const inPlan = !debt.archived && debt.included
  const canAsk = inPlan && !isZeroBalance(shownBalance(debt))

  return (
    <>
      <nav className="dp-debtbar" aria-label="Debts">
        <Button className="dp-quiet" onClick={() => ctx.navigate(DEBT_PAYOFF_PAGE_PATH)}>Back to Debt payoff</Button>
        <span className="dp-debtbar__step">
          {neighbours.previous !== null ? (
            <Button className="dp-quiet" onClick={() => ctx.navigate(debtPagePath(neighbours.previous?.id ?? ''))} aria-label={`Previous debt: ${neighbours.previous.name}`}>
              Previous debt
            </Button>
          ) : null}
          {neighbours.next !== null ? (
            <Button className="dp-quiet" onClick={() => ctx.navigate(debtPagePath(neighbours.next?.id ?? ''))} aria-label={`Next debt: ${neighbours.next.name}`}>
              Next debt
            </Button>
          ) : null}
        </span>
      </nav>

      <PageHeader
        title={debt.name}
        subtitle={debt.archived ? 'Archived' : !debt.included ? 'Not in plan' : undefined}
        actions={<Button onClick={() => setEditing(true)}>Edit this debt</Button>}
      />

      <Surface>
        <h2 className="wm-visually-hidden">This debt</h2>
        <DebtFacts debt={debt} accountName={accountName} formatMoney={formatMoney} formatDate={formatDate} />
      </Surface>

      <section className="dp-section" aria-labelledby="dp-h-balance">
        <h2 className="dp-h2" id="dp-h-balance">Balance and payments</h2>
        <BalancePanel
          debt={debt}
          options={detail.paymentOptions}
          busy={detail.busy}
          formatMoney={formatMoney}
          formatDate={formatDate}
          onSaveSource={(draft) => detail.saveSource(debt, draft)}
          onReconcile={(balance) => detail.reconcile(debt, balance)}
        />
      </section>

      <section className="dp-section" aria-labelledby="dp-h-place">
        <h2 className="dp-h2" id="dp-h-place">Its place in the plan</h2>
        <DebtPlace
          debt={debt}
          strategy={settings?.strategy ?? null}
          planDebt={planDebt}
          place={place}
          planLoaded={plan !== null}
          busy={detail.busy}
          formatMoney={formatMoney}
          formatDate={formatDate}
          onPutBack={() => { void detail.setIncluded(debt, true) }}
        />
      </section>

      {inPlan && plan !== null && planDebt !== null && !isZeroBalance(shownBalance(debt)) ? (
        <section className="dp-section" aria-labelledby="dp-h-payoff">
          <h2 className="dp-h2" id="dp-h-payoff">Payoff</h2>
          <DebtOutcome
            planDebt={planDebt}
            monthLimit={plan.monthLimit}
            months={planDebt.payoffMonth}
            formatMoney={formatMoney}
            formatDate={formatDate}
          />
          <h3 className="dp-h3">Month by month</h3>
          <DebtSchedule plan={plan} debtId={debt.id} debtName={debt.name} formatMoney={formatMoney} formatDate={formatDate} />
        </section>
      ) : null}

      <section className="dp-section" aria-labelledby="dp-h-lumps">
        <h2 className="dp-h2" id="dp-h-lumps">Lump sums for this debt</h2>
        <DebtLumpSums
          debtId={debt.id}
          aimed={lumps.aimed}
          followingStrategy={lumps.followingStrategy}
          outcomes={outcomes}
          formatMoney={formatMoney}
          formatDate={formatDate}
        />
      </section>

      <section className="dp-section" aria-labelledby="dp-h-puthere">
        <h2 className="dp-h2" id="dp-h-puthere">Put money here</h2>
        {canAsk ? (
          <PutHereForm debtName={debt.name} busy={detail.busy} onPreview={detail.previewPutHere} />
        ) : (
          <p className="dp-muted" data-testid="put-here-unavailable">
            {debt.archived
              ? 'This debt is archived and in no plan, so there is nothing to compare an amount with.'
              : !debt.included
                ? 'This debt is left out of the plan, so there is no plan to compare an amount with. Put it back in the plan above to try one.'
                : 'Nothing is owed on this debt, so an amount here would change nothing.'}
          </p>
        )}
      </section>

      {editing ? (
        <DebtDialog
          editing={debt}
          initial={draftFromDebt(debt)}
          suggestions={suggestions}
          busy={detail.busy}
          onSave={(draft) => detail.saveDebt(debt.id, draft)}
          onRemove={async (d) => {
            const removed = await detail.removeDebt(d)
            // The page is about a debt that is gone: leave for the list, which is where the person came from.
            if (removed) ctx.navigate(DEBT_PAYOFF_PAGE_PATH)
            return removed
          }}
          onClose={() => setEditing(false)}
        />
      ) : null}
    </>
  )
}
