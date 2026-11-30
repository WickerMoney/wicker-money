import { useMemo, useRef, useState } from 'react'
import { Alert, Button, EmptyState, SelectField, Surface } from '@wickermoney/ui-kit'
import {
  redactReport, shareSourceOf, SHARE_FIGURES, type FigureMode, type MerchantsResponse, type ShareFigureId, type ShareSettings,
  type ShareView, type SummaryResponse,
} from '../../shared/index.js'
import { saveFailure, type HostDownload } from '../share/hostDownload.js'
import type { CardCanvas } from '../share/renderPng.js'
import { useCardImage } from '../share/useCardImage.js'

/** Props for {@link SharePanel}. */
export interface SharePanelProps {
  readonly summary: SummaryResponse
  readonly merchants: MerchantsResponse | null
  readonly settings: ShareSettings
  readonly onSettings: (settings: ShareSettings) => void
  /** Whether the page is loading: Save and the controls say "Still working" and keep focus. */
  readonly busy: boolean
  readonly formatMoney: (value: string) => string
  /** The host's `download`, from the frame. Absent when the page is not in a sandboxed frame. */
  readonly download: HostDownload | undefined
  readonly announce: (text: string) => void
  /** Makes the canvas; a test passes a stand-in. */
  readonly createCanvas?: () => CardCanvas
}

const LABELS: Readonly<Record<ShareFigureId, string>> = {
  income: 'Income', spending: 'Spending', debtPayments: 'Debt payments', leftOver: 'Left over', saved: 'Saved',
}

const OPTIONS: ReadonlyArray<readonly [FigureMode, string]> = [
  ['hidden', 'Hidden: percentages only'], ['rounded', 'Rounded'], ['exact', 'Exact amount'],
]

function ModeSelect({ label, value, busy, onChange }: { label: string; value: FigureMode; busy: boolean; onChange: (m: FigureMode) => void }) {
  return (
    <SelectField label={label} value={value} busy={busy} onChange={(e) => { onChange(e.target.value as FigureMode) }}>
      {OPTIONS.map(([id, text]) => <option key={id} value={id}>{text}</option>)}
    </SelectField>
  )
}

/**
 * The share view and the content card.
 *
 * Everything here, the preview on the page, the picture of it that is saved, its description, its file name, is made from
 * one redacted view model (`redactReport`), so what the person hid is not on the page, in the image or in its name. The
 * default shows percentages and rankings and no dollar amount, no merchant and no account name.
 */
export function SharePanel({ summary, merchants, settings, onSettings, busy, formatMoney, download, announce, createCanvas }: SharePanelProps) {
  // Merchants are used only when they are for the same period as the summary (a read for a new period is still on its way).
  const sameMerchants = merchants !== null && merchants.period.from === summary.current.period.from && merchants.period.to === summary.current.period.to
    ? merchants : null
  const view: ShareView = useMemo(
    () => redactReport(shareSourceOf(summary, settings.showMerchants ? sameMerchants : null), settings, formatMoney),
    [summary, sameMerchants, settings, formatMoney],
  )
  const waitingForMerchants = settings.showMerchants && sameMerchants === null
  const card = useCardImage(waitingForMerchants ? EMPTY_WHILE_WAITING(view) : view, announce, createCanvas)

  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState<string | null>(null)
  // A second click while one is in flight is dropped here; the button also says it is busy.
  const inFlight = useRef(false)

  const set = (patch: Partial<ShareSettings>): void => { onSettings({ ...settings, ...patch }); setSaved(null); setError(null) }

  const save = async (): Promise<void> => {
    if (inFlight.current) return
    if (download === undefined) { setError(saveFailure('not_supported')); announce(saveFailure('not_supported')); return }
    inFlight.current = true
    setSaving(true)
    setError(null)
    setSaved(null)
    try {
      // The click is still live: the bytes are drawn already, or are drawn now (at most four seconds).
      const data = await card.take()
      const result = await download({ filename: view.fileName, mime: 'image/png', data })
      setSaved(result.filename)
      announce(`Saved ${result.filename}.`)
    } catch (e: unknown) {
      const code = e instanceof Error && e.message === 'timeout' ? 'timeout' : (e as { code?: string } | null)?.code
      const text = code === 'timeout'
        ? 'The image took too long to draw for this click. It will be ready in a moment: click Save again.'
        : code === undefined && e instanceof Error && e.name === 'CardError'
          ? e.message
          : saveFailure(code)
      setError(text)
      announce(text)
    } finally {
      inFlight.current = false
      setSaving(false)
    }
  }

  if (view.empty) {
    return (
      <Surface title="Share">
        <EmptyState title="Nothing to share yet" hint={`There are no transactions in ${view.period} or the period before it. Pick another period.`} />
      </Surface>
    )
  }

  const hasAmounts = SHARE_FIGURES.some((id) => settings.figures[id] !== 'hidden') || settings.categories !== 'hidden'
    || (settings.showMerchants && settings.merchants !== 'hidden')

  return (
    <>
      <Surface title={`Share ${view.period}`}>
        <p className="rp-lead">Make a picture of this period for 1080 by 1920 video (TikTok and similar). It starts with no dollar amounts, no merchant names and no account names; you choose what to add.</p>
        <fieldset className="rp-fieldset">
          <legend className="rp-h3">What to show</legend>
          <div className="rp-tools">
            {SHARE_FIGURES.map((id) => (
              <ModeSelect key={id} label={LABELS[id]} value={settings.figures[id]} busy={busy}
                onChange={(m) => { set({ figures: { ...settings.figures, [id]: m } }) }} />
            ))}
            <ModeSelect label="Category amounts" value={settings.categories} busy={busy} onChange={(m) => { set({ categories: m }) }} />
          </div>
          <label className="rp-check">
            <input type="checkbox" checked={settings.showMerchants} aria-disabled={busy ? true : undefined}
              onChange={(e) => { if (!busy) set({ showMerchants: e.target.checked }) }} />
            <span>Show my top merchants by name</span>
          </label>
          {settings.showMerchants ? (
            <div className="rp-tools">
              <ModeSelect label="Merchant amounts" value={settings.merchants} busy={busy} onChange={(m) => { set({ merchants: m }) }} />
            </div>
          ) : null}
        </fieldset>
        <p className="rp-note">
          Percentages are of income, and rankings are shares of spending. Account names are never used. {hasAmounts
            ? 'You chose to show some amounts: anyone can work out the others from them and the percentages.'
            : 'Nothing here is an amount, but a percentage and a ranking still say something about your money.'}
        </p>
      </Surface>

      <Surface title="Preview">
        <div className="rp-card" role="group" aria-label="Card preview">
          <p className="rp-card__brand">{view.title}</p>
          <p className="rp-card__period">{view.period}</p>
          {view.lines.map((l) => (
            <div className="rp-card__line" key={l.id}>
              <p className="rp-card__label">{l.label}</p>
              <p className="rp-card__headline">{l.headline}</p>
              {l.details.map((d) => <p className="rp-card__detail" key={d}>{d}</p>)}
            </div>
          ))}
          {view.categories.length > 0 ? <RankList heading="Top categories" rows={view.categories} /> : null}
          {view.merchants !== null && view.merchants.length > 0 ? <RankList heading="Top merchants" rows={view.merchants} /> : null}
          <p className="rp-card__detail">{view.footer}</p>
        </div>
        <details className="rp-note">
          <summary>Description of the picture, for its alt text</summary>
          <p>{view.description}</p>
        </details>
        <div className="rp-save">
          <Button variant="primary" busy={busy || saving} onClick={() => { void save() }}>Save image</Button>
          <span className="rp-muted">
            {card.state === 'drawing' ? 'Drawing the image.' : card.state === 'ready' ? 'The image is ready to save.' : ''}
            {saved !== null ? ` Saved ${saved}.` : ''}
          </span>
        </div>
        {error !== null ? <Alert>{error}</Alert> : null}
        {card.state === 'failed' ? <Alert>{card.failure ?? 'The image could not be made.'}</Alert> : null}
      </Surface>
    </>
  )
}

/** While merchants a share asked for are on their way, nothing is drawn: a card must not appear without them and change. */
const EMPTY_WHILE_WAITING = (view: ShareView): ShareView => ({ ...view, empty: true })

function RankList({ heading, rows }: { heading: string; rows: ShareView['categories'] }) {
  return (
    <div className="rp-card__line">
      <p className="rp-card__label">{heading}</p>
      <ol className="rp-card__ranks">
        {rows.map((r) => (
          <li key={r.rank}>
            <span className="rp-card__name">{r.name}</span>
            <span className="rp-card__detail">{r.amount === null ? r.share : `${r.amount}, ${r.share}`}</span>
          </li>
        ))}
      </ol>
    </div>
  )
}
