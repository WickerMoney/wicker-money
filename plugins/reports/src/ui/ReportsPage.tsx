import { useCallback } from 'react'
import type { PluginPageProps } from '@wickermoney/plugin-sdk/runtime'
import { Alert, PageHeader, Spinner } from '@wickermoney/ui-kit'
import './styles.js'
import { MerchantsView } from './components/MerchantsView.js'
import { PeriodPicker } from './components/PeriodPicker.js'
import { PurchasesView } from './components/PurchasesView.js'
import { SetupView } from './components/SetupView.js'
import { SharePanel } from './components/SharePanel.js'
import type { HostDownload } from './share/hostDownload.js'
import type { CardCanvas } from './share/renderPng.js'
import { SummaryView } from './components/SummaryView.js'
import { ViewActions, ViewSwitch } from './components/ViewSwitch.js'
import { useReports } from './hooks/useReports.js'

/**
 * Period reports: where the money came from and went, what was saved, which
 * merchants and purchases were biggest, and how long the emergency fund lasts.
 *
 * Five views (Summary, Merchants and Largest purchases as tabs; Share and Setup as header buttons) share one
 * period control. The arithmetic is the server's; this page asks and shows. Everything
 * is reachable by keyboard in reading order, controls stay focusable and say
 * "Still working" while a report loads, and the results are announced through a
 * live region that is always mounted.
 *
 * Exposed to the host as a default export.
 */
/**
 * What a page in a sandboxed frame is given besides `ctx`: the host's `download` (see `HostDownload`), which the frame passes
 * as a prop because `PluginContext` has no such member. A test may also pass `createCanvas`.
 */
export type ReportsPageProps = PluginPageProps & { readonly download?: HostDownload; readonly createCanvas?: () => CardCanvas }

export default function ReportsPage({ ctx, download, createCanvas }: ReportsPageProps) {
  const r = useReports(ctx)
  const { formatMoney: hostMoney, formatDate: hostDate } = ctx
  const formatMoney = useCallback((value: string) => hostMoney(value), [hostMoney])
  const formatDate = useCallback((value: string) => hostDate(value), [hostDate])

  return (
    <div className="page rp" aria-busy={r.busy}>
      <PageHeader title="Reports" actions={<ViewActions value={r.view} busy={r.busy} onChange={r.setView} />} />
      {r.message !== null ? <Alert>{r.message}</Alert> : null}
      {/* Always mounted, so a screen reader is already watching it when a result lands. */}
      <div className="wm-visually-hidden" role="status" aria-live="polite" aria-atomic="true">{r.status}</div>

      <ViewSwitch value={r.view} busy={r.busy} onChange={r.setView} />
      {r.view !== 'setup' ? (
        <PeriodPicker draft={r.draft} errors={r.dateErrors} busy={r.busy} onChange={r.setDraft} onApply={r.applyPeriod} />
      ) : null}

      {r.view === 'summary' ? (
        r.summary === null ? <Spinner label="Working out your summary" /> : (
          <SummaryView summary={r.summary} formatMoney={formatMoney} formatDate={formatDate} onOpenSetup={() => r.setView('setup')} />
        )
      ) : null}
      {r.view === 'merchants' ? (
        r.merchants === null ? <Spinner label="Grouping your merchants" /> : (
          <MerchantsView
            merchants={r.merchants}
            busy={r.busy}
            formatMoney={formatMoney}
            onMerge={(s) => r.addAlias(s.from.key, 'exact', s.into.name)}
          />
        )
      ) : null}
      {r.view === 'purchases' ? (
        r.purchases === null ? <Spinner label="Finding your largest purchases" /> : (
          <PurchasesView
            purchases={r.purchases}
            limit={r.limit}
            excludeRecurring={r.excludeRecurring}
            busy={r.busy}
            formatMoney={formatMoney}
            formatDate={formatDate}
            onLimit={r.setLimit}
            onExcludeRecurring={r.setExcludeRecurring}
          />
        )
      ) : null}
      {r.view === 'share' ? (
        r.summary === null ? <Spinner label="Working out your share view" /> : (
          <SharePanel
            summary={r.summary}
            merchants={r.merchants}
            settings={r.shareSettings}
            onSettings={r.setShareSettings}
            busy={r.busy}
            formatMoney={formatMoney}
            download={download}
            announce={r.announce}
            {...(createCanvas === undefined ? {} : { createCanvas })}
          />
        )
      ) : null}
      {r.view === 'setup' ? (
        <SetupView
          roles={r.roles}
          aliases={r.aliases}
          busy={r.busy}
          onAccountRole={(id, name, role) => void r.setAccountRole(id, name, role)}
          onCategoryRole={(id, name, role) => void r.setCategoryRole(id, name, role)}
          onAddAlias={r.addAlias}
          onRemoveAlias={(id, canonical) => void r.removeAlias(id, canonical)}
        />
      ) : null}
    </div>
  )
}
