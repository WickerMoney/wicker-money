import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { PluginContext } from '@wickermoney/plugin-sdk/runtime'
import { REPORTS_API_BASE } from '../../server/constants.js'
import {
  DEFAULT_PRESET, DEFAULT_SHARE_SETTINGS, type ShareSettings, type AccountRole, type AliasesResponse, type AliasMatchType, type CategoryRole, type MerchantsResponse,
  type PurchasesResponse, type RolesResponse, type SummaryResponse,
} from '../../shared/index.js'
import { checkPeriod, periodQuery, type PeriodDraft, type PeriodRequest } from '../helpers/periodSpec.js'

/** The five views. */
export type View = 'summary' | 'merchants' | 'purchases' | 'share' | 'setup'

/** What {@link useReports} returns. */
export interface Reports {
  readonly view: View
  readonly setView: (view: View) => void
  readonly draft: PeriodDraft
  readonly setDraft: (draft: PeriodDraft) => void
  /** Problems with the custom dates, by field. */
  readonly dateErrors: Readonly<Record<'from' | 'to', string | undefined>>
  /** Applies the controls: a preset at once, a custom range after it is checked. */
  readonly applyPeriod: (draft?: PeriodDraft) => void
  readonly summary: SummaryResponse | null
  readonly merchants: MerchantsResponse | null
  readonly purchases: PurchasesResponse | null
  readonly roles: RolesResponse | null
  readonly aliases: AliasesResponse | null
  readonly limit: number
  readonly setLimit: (limit: number) => void
  readonly excludeRecurring: boolean
  readonly setExcludeRecurring: (value: boolean) => void
  /** What the Share view shows. Kept in the frame's memory only: nothing about a share is stored. */
  readonly shareSettings: ShareSettings
  readonly setShareSettings: (settings: ShareSettings) => void
  /** Says something through the page's live region. */
  readonly announce: (text: string) => void
  /** Whether anything is loading or saving: controls stay focusable and ignore a click. */
  readonly busy: boolean
  /** A failure to show above the page, or `null`. */
  readonly message: string | null
  /** What just happened, for the page's live region. */
  readonly status: string
  readonly setAccountRole: (id: string, name: string, role: AccountRole | 'default') => Promise<void>
  readonly setCategoryRole: (id: string, name: string, role: CategoryRole) => Promise<void>
  /** Adds an alias. Resolves to a message for the form, or `null` once saved. */
  readonly addAlias: (pattern: string, matchType: AliasMatchType, canonical: string) => Promise<string | null>
  readonly removeAlias: (id: string, canonical: string) => Promise<void>
}

const INITIAL_DRAFT: PeriodDraft = { preset: DEFAULT_PRESET, from: '', to: '' }

/**
 * Loads what the open view needs for the chosen period, and provides the
 * actions that change roles and aliases.
 *
 * Each load carries an `AbortController`, so a slow answer for an earlier
 * period can never replace a newer one. A view is read when it is first opened
 * and again when the period changes; the figures for the other views are not
 * fetched until they are asked for. While a read runs, `busy` is true; nothing
 * is disabled, so keyboard focus stays where it was.
 *
 * @param ctx - The plugin context.
 */
export function useReports(ctx: PluginContext): Reports {
  const { api } = ctx
  const { timezone } = ctx.session
  const [view, setViewState] = useState<View>('summary')
  const [draft, setDraft] = useState<PeriodDraft>(INITIAL_DRAFT)
  const [request, setRequest] = useState<PeriodRequest>({ preset: DEFAULT_PRESET })
  const [dateErrors, setDateErrors] = useState<Readonly<Record<'from' | 'to', string | undefined>>>({ from: undefined, to: undefined })
  const [summary, setSummary] = useState<SummaryResponse | null>(null)
  const [merchants, setMerchants] = useState<MerchantsResponse | null>(null)
  const [purchases, setPurchases] = useState<PurchasesResponse | null>(null)
  const [roles, setRoles] = useState<RolesResponse | null>(null)
  const [aliases, setAliases] = useState<AliasesResponse | null>(null)
  const [limit, setLimit] = useState(10)
  const [excludeRecurring, setExcludeRecurring] = useState(false)
  const [shareSettings, setShareSettings] = useState<ShareSettings>(DEFAULT_SHARE_SETTINGS)
  const [loading, setLoading] = useState(0)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [status, setStatus] = useState('')
  // Bumped after a role or alias changes, so what depends on it is read again.
  const [version, setVersion] = useState(0)
  // What a change announced, kept for the re-read it causes so that read does not talk over it.
  const afterChange = useRef<string | null>(null)

  const query = useMemo(() => periodQuery(request, timezone), [request, timezone])

  // One read per (view, period, options). `tick` re-reads the open view only.
  const read = useCallback(<T,>(path: string, accept: (value: T) => void, describe: (value: T) => string, failure: string) => {
    const controller = new AbortController()
    const { signal } = controller
    let counted = true
    const release = () => { if (counted) { counted = false; setLoading((n) => n - 1) } }
    setLoading((n) => n + 1)
    api.get<T>(path, { signal })
      .then((value) => {
        if (signal.aborted) return
        accept(value)
        setMessage(null)
        const note = afterChange.current
        afterChange.current = null
        const text = note ?? describe(value)
        if (text !== '') setStatus(text)
      })
      .catch((e: unknown) => {
        if (signal.aborted) return
        setMessage(e instanceof Error && e.message !== '' ? e.message : failure)
      })
      .finally(release)
    return () => { controller.abort(); release() }
  }, [api])

  // The Share view is made from the summary. Its announcement carries no figure: the live region is part of the page a
  // share is made beside, and a figure the person means to hide must not be spoken or written anywhere.
  useEffect(() => {
    if (view !== 'summary' && view !== 'share') return
    return read<SummaryResponse>(
      `${REPORTS_API_BASE}/summary?${query}`, setSummary,
      view === 'share'
        ? (s) => `Share view for ${s.current.period.label} is ready.`
        : (s) => `${s.current.period.label}: ${s.current.totals.income} income, ${s.current.totals.spending} spending, ${s.current.totals.leftOver} left over.`,
      'Could not load the summary.',
    )
  }, [read, view, query, version])

  // Merchant names are fetched for a share only when the person chose to show them.
  const wantMerchants = view === 'merchants' || (view === 'share' && shareSettings.showMerchants)
  useEffect(() => {
    if (!wantMerchants) return
    return read<MerchantsResponse>(
      `${REPORTS_API_BASE}/merchants?${query}`, setMerchants,
      view === 'share' ? () => '' : (m) => `${m.groups.length} merchants for ${m.period.label}.`,
      'Could not load the merchants.',
    )
  }, [read, wantMerchants, view, query, version])

  useEffect(() => {
    if (view !== 'purchases') return
    return read<PurchasesResponse>(
      `${REPORTS_API_BASE}/largest-purchases?${query}&limit=${limit}&excludeRecurring=${excludeRecurring}`, setPurchases,
      (p) => `${p.purchases.length} largest purchases for ${p.period.label}.`,
      'Could not load the largest purchases.',
    )
  }, [read, view, query, limit, excludeRecurring, version])

  useEffect(() => {
    if (view !== 'setup') return
    const stop = read<RolesResponse>(`${REPORTS_API_BASE}/roles`, setRoles, () => '', 'Could not load your roles.')
    const stopAliases = read<AliasesResponse>(`${REPORTS_API_BASE}/aliases`, setAliases, () => '', 'Could not load your merchant aliases.')
    return () => { stop(); stopAliases() }
  }, [read, view, version])

  const applyPeriod = useCallback((next?: PeriodDraft) => {
    const use = next ?? draft
    const checked = checkPeriod(use)
    if (!checked.ok) { setDateErrors(checked.errors); setStatus('Check the dates.'); return }
    setDateErrors({ from: undefined, to: undefined })
    setRequest(checked.request)
  }, [draft])

  const change = useCallback(async (work: () => Promise<void>, done: string, failure: string) => {
    setSaving(true)
    try {
      await work()
      setMessage(null)
      setStatus(done)
      afterChange.current = done
      setVersion((n) => n + 1)
    } catch (e: unknown) {
      setMessage(e instanceof Error && e.message !== '' ? e.message : failure)
    } finally {
      setSaving(false)
    }
  }, [])

  const setAccountRole = useCallback((id: string, name: string, role: AccountRole | 'default') =>
    change(async () => { await api.put(`${REPORTS_API_BASE}/account-roles/${id}`, { role }) },
      `${name} saved as ${role === 'default' ? 'its default' : role.replace('_', ' ')}.`, `Could not save the role for ${name}.`), [api, change])

  const setCategoryRole = useCallback((id: string, name: string, role: CategoryRole) =>
    change(async () => { await api.put(`${REPORTS_API_BASE}/category-roles/${id}`, { role }) },
      `${name} saved as ${role === 'debt_payment' ? 'a debt payment' : 'spending'}.`, `Could not save the role for ${name}.`), [api, change])

  const addAlias = useCallback(async (pattern: string, matchType: AliasMatchType, canonical: string): Promise<string | null> => {
    setSaving(true)
    try {
      await api.post(`${REPORTS_API_BASE}/aliases`, { pattern, matchType, canonical })
      setMessage(null)
      const saved = `Alias saved: ${pattern} is now shown as ${canonical}.`
      setStatus(saved)
      afterChange.current = saved
      setVersion((n) => n + 1)
      return null
    } catch (e: unknown) {
      return e instanceof Error && e.message !== '' ? e.message : 'Could not save that alias.'
    } finally {
      setSaving(false)
    }
  }, [api])

  const removeAlias = useCallback((id: string, canonical: string) =>
    change(async () => { await api.del(`${REPORTS_API_BASE}/aliases/${id}`) },
      `Alias for ${canonical} removed.`, 'Could not remove that alias.'), [api, change])

  const setView = useCallback((next: View) => { setViewState(next); setStatus('') }, [])

  return {
    view, setView, draft, setDraft, dateErrors, applyPeriod, summary, merchants, purchases, roles, aliases,
    limit, setLimit, excludeRecurring, setExcludeRecurring, shareSettings, setShareSettings, announce: setStatus, busy: loading > 0 || saving, message, status,
    setAccountRole, setCategoryRole, addAlias, removeAlias,
  }
}
