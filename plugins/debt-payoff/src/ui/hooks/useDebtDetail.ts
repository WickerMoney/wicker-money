import { useCallback, useEffect, useMemo, useState } from 'react'
import type { PluginContext } from '@wickermoney/plugin-sdk/runtime'
import { NO_FORM_ERRORS, formErrorsFrom, hasFormErrors, type FormErrors } from '@wickermoney/ui-kit'
import { DEBT_PAYOFF_API_BASE } from '../../server/constants.js'
import type { PlanDebt, PutHereResult } from '../../shared/index.js'
import { checkPutHereDraft } from '../helpers/checkPutHereDraft.js'
import { putHereBody } from '../helpers/putHereBody.js'
import { putHereSentence } from '../helpers/putHereSentence.js'
import type { Debt, LumpSum, PaymentOptions, PutHereDraft } from '../models/index.js'
import { useDebtPayoff, type DebtPayoff } from './useDebtPayoff.js'

const PUT_HERE_FIELDS = ['amount', 'onDate'] as const

/** What the per-debt page shows about one debt, over everything the list page loads. */
export interface DebtDetail extends DebtPayoff {
  /**
   * The debt, or `undefined` while the debts load, or `null` when the person has no such debt (it was deleted, the
   * address is wrong, or it is someone else's: all the same here).
   */
  readonly debt: Debt | null | undefined
  /**
   * The categories and bills a debt could count payments from, or `null` until they load (and when they cannot be
   * read, in which case the picker says so and the rest of the page works).
   */
  readonly paymentOptions: PaymentOptions | null
  /** How the plan treats it, or `null` when it is not in the plan, or the plan has not loaded. */
  readonly planDebt: PlanDebt | null
  /** Its place in the order extra money is aimed: 1-based, with the number of debts in that order, or `null`. */
  readonly place: { readonly position: number; readonly of: number } | null
  /** The debt before and after it in the person's list (archived debts left out), or `null` at an end. */
  readonly neighbours: { readonly previous: Debt | null; readonly next: Debt | null }
  /** The lump sums with a part aimed at this debt, and how many follow the strategy, which may reach it too. */
  readonly lumps: { readonly aimed: readonly LumpSum[]; readonly followingStrategy: number }
  /**
   * Works out what putting an amount on this debt would change, saving nothing, and announces the answer.
   *
   * @returns The problems by field, or the result and the sentence that says it.
   */
  readonly previewPutHere: (draft: PutHereDraft) => Promise<{
    readonly errors: FormErrors
    readonly result: PutHereResult | null
    readonly sentence: string
  }>
}

/**
 * Everything the per-debt page loads, in one place: the list page's own data (debts with the archived ones, the
 * saved settings, the plan, the lump sums), narrowed to one debt, and the "put money here" question.
 *
 * Kept as the one hook the page reads so more about a debt can be added to what it loads in one place, and so
 * the page does not reload when the person steps to another debt: the data is for all of them.
 *
 * @param ctx - The plugin context.
 * @param debtId - The debt the address names, or `null` for none.
 */
export function useDebtDetail(ctx: PluginContext, debtId: string | null): DebtDetail {
  const payoff = useDebtPayoff(ctx, { includeArchived: true })
  const { api } = ctx
  const { timezone } = ctx.session
  const { debts, plan, lumpSums, settings } = payoff
  const [putBusy, setPutBusy] = useState(false)
  // One live region for the page: what the list hook says (a debt left out of the plan) and the answer to the question.
  const [said, setSaid] = useState('')
  useEffect(() => { if (payoff.status !== '') setSaid(payoff.status) }, [payoff.status])
  const { formatMoney, formatDate } = ctx

  const listed = debts === null ? undefined : (debts.find((d) => d.id === debtId) ?? null)

  // The list's estimate has the count and the total; this debt's own answer also has the payments behind them.
  // It is kept with the list entry it was read for, so a reconcile or a new source never shows the old payments
  // beside the new balance while the new answer is on its way.
  const [full, setFull] = useState<{ readonly of: Debt; readonly debt: Debt } | null>(null)
  const [paymentOptions, setPaymentOptions] = useState<PaymentOptions | null>(null)
  useEffect(() => {
    if (listed === undefined || listed === null || listed.archived) return
    const controller = new AbortController()
    const { signal } = controller
    api.get<Debt>(`${DEBT_PAYOFF_API_BASE}/debts/${listed.id}?tz=${encodeURIComponent(timezone)}`, { signal })
      .then((d) => { if (!signal.aborted) setFull({ of: listed, debt: d }) })
      // The list's own answer is enough to show the estimate; only the payment rows are missing.
      .catch(() => undefined)
    return () => controller.abort()
  }, [api, listed, timezone])
  const haveDebt = listed !== undefined
  useEffect(() => {
    if (!haveDebt) return
    const controller = new AbortController()
    const { signal } = controller
    api.get<PaymentOptions>(`${DEBT_PAYOFF_API_BASE}/payment-sources`, { signal })
      .then((o) => { if (!signal.aborted) setPaymentOptions(o) })
      .catch(() => { if (!signal.aborted) setPaymentOptions(null) })
    return () => controller.abort()
  }, [api, haveDebt, listed?.paymentSource, listed?.paymentCategoryId, listed?.paymentRecurringItemId])

  const debt = useMemo(
    () => (listed !== undefined && listed !== null && full !== null && full.of === listed ? full.debt : listed),
    [listed, full],
  )
  const planDebt = useMemo(() => (plan?.debts.find((d) => d.id === debtId) ?? null), [plan, debtId])
  const place = useMemo(() => {
    if (plan === null || debtId === null) return null
    const index = plan.order.indexOf(debtId)
    return index < 0 ? null : { position: index + 1, of: plan.order.length }
  }, [plan, debtId])
  const neighbours = useMemo(() => {
    const list = (debts ?? []).filter((d) => !d.archived)
    const at = list.findIndex((d) => d.id === debtId)
    return { previous: at > 0 ? (list[at - 1] ?? null) : null, next: at >= 0 ? (list[at + 1] ?? null) : null }
  }, [debts, debtId])
  const lumps = useMemo(() => {
    const all = lumpSums ?? []
    return {
      aimed: all.filter((l) => l.allocations.some((a) => a.debtId === debtId)),
      followingStrategy: all.filter((l) => l.allocations.length === 0).length,
    }
  }, [lumpSums, debtId])

  const strategy = settings?.strategy
  const extra = settings?.extraPayment
  const previewPutHere = useCallback(async (draft: PutHereDraft) => {
    const problems = checkPutHereDraft(draft)
    if (hasFormErrors(problems) || debtId === null) return { errors: problems, result: null, sentence: '' }
    const body = {
      ...putHereBody(debtId, draft),
      ...(strategy === undefined ? {} : { strategy }),
      ...(extra === undefined ? {} : { extra }),
      tz: timezone,
    }
    setPutBusy(true)
    try {
      const result = await api.post<PutHereResult>(`${DEBT_PAYOFF_API_BASE}/plan/put-here`, body)
      const name = debt?.name ?? 'this debt'
      const sentence = putHereSentence(
        result, name, draft.amount.trim(), formatMoney, formatDate, draft.mode === 'once' ? draft.onDate.trim() : undefined,
      )
      setSaid(sentence)
      return { errors: NO_FORM_ERRORS, result, sentence }
    } catch (e: unknown) {
      return { errors: formErrorsFrom(e, PUT_HERE_FIELDS, 'Could not work that out.'), result: null, sentence: '' }
    } finally {
      setPutBusy(false)
    }
  }, [api, debt?.name, debtId, extra, formatDate, formatMoney, strategy, timezone])

  return {
    ...payoff,
    busy: payoff.busy || putBusy,
    status: said,
    debt, paymentOptions, planDebt, place, neighbours, lumps, previewPutHere,
  }
}
