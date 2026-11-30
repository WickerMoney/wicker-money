import { addDays, addMonths } from '@wickermoney/plugin-sdk/date'
import { moneyToUnits, unitsToMoney } from '@wickermoney/plugin-sdk/money'
import { occurrences, type RecurrenceFrequency, type RecurrenceSchedule } from '@wickermoney/plugin-sdk/recurrence'
import { estimateBalance, normalizeMerchant, type DebtInput } from '../../shared/index.js'
import { daysBetween } from '../../shared/strategy/daysBetween.js'
import type { BillScheduleRow, PaymentPartRow, PaymentRepository } from '../repository/PaymentRepository.js'
import type { DebtRow } from '../repository/DebtRow.js'
import type {
  CountedPayment, DebtEstimate, EstimateWarning, UnmatchedExpected,
} from './DebtEstimate.js'

/** The most payment rows one request reads; past it the page says the estimate is partial. */
export const MAX_PAYMENT_ROWS = 20_000
/** An anchor older than this many days earns a "reconcile" nudge. */
export const STALE_ANCHOR_DAYS = 45
/** How many months without a counted payment make the source look wrong. */
export const QUIET_MONTHS = 2
/** The most unmatched occurrences listed on a debt's own page; the count is always whole. */
const MAX_UNMATCHED_LISTED = 50

/** One debt's counted payments while the sources are resolved. */
interface Counting {
  readonly row: DebtRow
  /** Transaction id to the units counted on it and its date. */
  readonly byTransaction: Map<string, { date: string; units: bigint }>
  /** Other debts that also matched payments counted elsewhere, with how many. */
  readonly overlaps: Map<string, number>
}

/**
 * Estimates the balance of every active debt that has a payment source.
 *
 * Decisions the rules rest on (each is in the plugin README):
 *
 * - **One payment, one debt.** A transaction counts toward at most one debt. A
 *   recurring-item source wins over a category source: a transaction matched to
 *   a bill that some debt uses as its source belongs to that debt. Two debts
 *   that match the same payment (the same bill, or the same category and
 *   merchant filter): the one earlier in the person's own order (`sort_order`,
 *   then oldest, the order of `rows`) wins, whatever strategy is active, and
 *   both debts get an `overlap` warning.
 * - **Archived debts** have no estimate and claim nothing. A debt switched out
 *   of the plan ("In plan" off) is still estimated, and still claims its
 *   payments, so what its page shows does not depend on the switch.
 * - **A source that lost its category or item** (deleted) is treated as no
 *   source, with a `source_deleted` warning: the stored balance stands.
 * - **Payments before the anchor** are not counted (the stored balance already
 *   includes them); neither is one on the anchor date, nor one after today.
 *
 * Reads at most four statements however many debts there are: the category
 * pieces, the bill transactions and, for bill sources, their schedules and
 * occurrences. It reads none for a person with no payment source.
 *
 * @param payments - Read access to the ledger and recurring items.
 * @param rows - The user's debts that are not archived, in their own order.
 * @param today - The person's today, `YYYY-MM-DD`.
 * @param detail - Whether to list the counted payments and unmatched occurrences, or only count them.
 * @returns An estimate for each debt with a source, by debt id; debts with source `none` and archived debts are absent.
 */
export async function estimateDebts(
  payments: PaymentRepository,
  rows: readonly DebtRow[],
  today: string,
  detail: boolean,
): Promise<Map<string, DebtEstimate>> {
  const out = new Map<string, DebtEstimate>()
  const sourced = rows.filter((row) => !row.archived && row.payment_source !== 'none')
  if (sourced.length === 0) return out

  const usable: DebtRow[] = []
  for (const row of sourced) {
    const missing = row.payment_source === 'category' ? row.payment_category_id === null : row.payment_recurring_item_id === null
    if (missing) out.set(row.id, sourceDeleted(row))
    else if (row.balance_as_of > today) out.set(row.id, anchorInFuture(row))
    else usable.push(row)
  }
  if (usable.length === 0) return out

  const after = usable.reduce((min, row) => (row.balance_as_of < min ? row.balance_as_of : min), today)
  const categoryIds = unique(usable.flatMap((r) => (r.payment_category_id !== null && r.payment_source === 'category' ? [r.payment_category_id] : [])))
  const itemIds = unique(usable.flatMap((r) => (r.payment_recurring_item_id !== null && r.payment_source === 'recurring_item' ? [r.payment_recurring_item_id] : [])))
  const categoryRows = categoryIds.length === 0 ? [] : await payments.categoryParts(categoryIds, after, today, MAX_PAYMENT_ROWS + 1)
  const billRows = itemIds.length === 0 ? [] : await payments.billTransactions(itemIds, after, today, MAX_PAYMENT_ROWS + 1)
  const truncated = categoryRows.length > MAX_PAYMENT_ROWS || billRows.length > MAX_PAYMENT_ROWS

  const counting = new Map<string, Counting>(usable.map((row) => [row.id, { row, byTransaction: new Map(), overlaps: new Map() }]))
  const winnerNames = new Map<string, Set<string>>()
  const note = (loser: string, winner: string): void => {
    const c = counting.get(loser)
    if (c !== undefined) c.overlaps.set(winner, (c.overlaps.get(winner) ?? 0) + 1)
    const w = winnerNames.get(winner) ?? new Set<string>()
    w.add(loser)
    winnerNames.set(winner, w)
  }
  const count = (debtId: string, part: PaymentPartRow): void => {
    const c = counting.get(debtId)
    if (c === undefined) return
    const seen = c.byTransaction.get(part.transaction_id)
    const units = moneyToUnits(part.paid, 'payment')
    c.byTransaction.set(part.transaction_id, { date: part.transaction_date, units: (seen?.units ?? 0n) + units })
  }

  // The debt earlier in the person's order owns a bill that two debts share.
  const itemOwner = new Map<string, DebtRow>()
  for (const row of usable) {
    if (row.payment_source === 'recurring_item' && row.payment_recurring_item_id !== null && !itemOwner.has(row.payment_recurring_item_id)) {
      itemOwner.set(row.payment_recurring_item_id, row)
    }
  }
  const itemUsers = new Map<string, DebtRow[]>()
  for (const row of usable) {
    if (row.payment_source !== 'recurring_item' || row.payment_recurring_item_id === null) continue
    itemUsers.set(row.payment_recurring_item_id, [...(itemUsers.get(row.payment_recurring_item_id) ?? []), row])
  }

  for (const part of billRows) {
    const owner = itemOwner.get(part.source_id)
    if (owner === undefined) continue
    if (part.transaction_date > owner.balance_as_of) count(owner.id, part)
    for (const other of itemUsers.get(part.source_id) ?? []) {
      if (other.id !== owner.id && part.transaction_date > other.balance_as_of) note(other.id, owner.id)
    }
  }

  const claimed = new Map<string, string>()
  for (const row of usable) {
    if (row.payment_source !== 'category' || row.payment_category_id === null) continue
    const wanted = row.payment_merchant_contains === null ? '' : normalizeMerchant(row.payment_merchant_contains)
    for (const part of categoryRows) {
      if (part.source_id !== row.payment_category_id || part.transaction_date <= row.balance_as_of) continue
      if (wanted !== '' && !normalizeMerchant(part.merchant).includes(wanted)) continue
      const bill = part.recurring_item_id === null ? undefined : itemOwner.get(part.recurring_item_id)
      if (bill !== undefined) {
        note(row.id, bill.id)
        continue
      }
      const key = `${part.transaction_id}:${part.part}`
      const winner = claimed.get(key)
      if (winner !== undefined) {
        note(row.id, winner)
        continue
      }
      claimed.set(key, row.id)
      count(row.id, part)
    }
  }

  const unmatched = itemIds.length === 0 ? new Map<string, UnmatchedExpected[]>() : await unmatchedByItem(payments, itemIds, usable, after, today)
  const names = new Map(rows.map((r) => [r.id, r.name]))

  for (const row of usable) {
    const c = counting.get(row.id)
    if (c === undefined) continue
    const list: CountedPayment[] = [...c.byTransaction.entries()]
      .map(([transactionId, v]) => ({ date: v.date, amount: unitsToMoney(v.units), transactionId }))
      .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.transactionId < b.transactionId ? -1 : 1))
    const input: DebtInput = {
      id: row.id, name: row.name, balance: row.balance, apr: row.apr, minimumPayment: row.minimum_payment,
      extraPayment: row.extra_payment, repaymentStartsOn: row.repayment_starts_on, promoApr: row.promo_apr,
      promoEndsOn: row.promo_ends_on, promoDeferredInterest: row.promo_deferred_interest,
      promoInterestBase: row.promo_interest_base, compounding: row.compounding,
    }
    const result = estimateBalance(input, row.balance_as_of, today, list.map((p) => ({ date: p.date, amount: p.amount })))

    const warnings: EstimateWarning[] = []
    const age = daysBetween(row.balance_as_of, today)
    if (age > STALE_ANCHOR_DAYS) {
      warnings.push({ code: 'anchor_old', message: `The balance was last set ${age} days ago, so the estimate has had that long to drift. Reconcile it with your statement.` })
    }
    for (const [winner, n] of c.overlaps) {
      warnings.push({
        code: 'overlap', otherDebtId: winner,
        message: `${n} payment${n === 1 ? '' : 's'} also match${n === 1 ? 'es' : ''} ${names.get(winner) ?? 'another debt'} and ${n === 1 ? 'is' : 'are'} counted there, not here. A payment counts toward one debt: a recurring item wins over a category, and then the debt earlier in your order does.`,
      })
    }
    for (const loser of winnerNames.get(row.id) ?? []) {
      warnings.push({
        code: 'overlap', otherDebtId: loser,
        message: `${names.get(loser) ?? 'Another debt'} also matches some of these payments. They are counted here because this debt comes first in your order or uses a recurring item.`,
      })
    }
    const quietFrom = addMonths(today, -QUIET_MONTHS)
    if (row.balance_as_of <= quietFrom && !list.some((p) => p.date > quietFrom)) {
      warnings.push({ code: 'no_recent_payments', message: `No payments were found in the last ${QUIET_MONTHS} months. If you did pay, check the category, merchant or recurring item this debt counts.` })
    }
    if (result.clamped) {
      warnings.push({ code: 'paid_off', message: 'More was paid than this debt was estimated to owe, so it looks paid off. Reconcile to set the real balance.' })
    }
    if (result.deferredInterestPending !== '0.0000') {
      warnings.push({
        code: 'deferred_interest_pending',
        message: `Interest of ${result.deferredInterestPending} is being tracked and will be charged back if this promotion ends unpaid. It is not in the estimate yet, and the plan starts from today so it does not count it either.`,
      })
    }
    if (truncated) {
      warnings.push({ code: 'payments_truncated', message: `Only the first ${MAX_PAYMENT_ROWS} payments were read, so the estimate is partial. Reconcile to set a recent balance.` })
    }

    const missed = unmatched.get(row.payment_recurring_item_id ?? '') ?? []
    out.set(row.id, {
      estimated: true,
      estimatedBalance: result.estimatedBalance,
      balanceAsOf: row.balance_as_of,
      interestAccrued: result.interestAccrued,
      paymentsTotal: result.paymentsTotal,
      paymentsCount: list.length,
      paymentsCounted: detail ? list : null,
      unmatchedCount: row.payment_source === 'recurring_item' ? missed.length : 0,
      unmatchedExpected: detail && row.payment_source === 'recurring_item' ? missed.slice(-MAX_UNMATCHED_LISTED) : null,
      warnings,
    })
  }
  return out
}

/** The estimate of a debt whose category or item was deleted: none, the stored balance stands. */
function sourceDeleted(row: DebtRow): DebtEstimate {
  const what = row.payment_source === 'category' ? 'category' : 'recurring item'
  return plain(row, {
    code: 'source_deleted',
    message: `The ${what} this debt counted payments from was deleted, so nothing is being counted. The balance shown is the one you last set. Choose a new source.`,
  })
}

/** The estimate of a debt whose anchor date is after today: the stored balance, with a warning. */
function anchorInFuture(row: DebtRow): DebtEstimate {
  return plain(row, {
    code: 'anchor_in_future',
    message: `The balance is dated ${row.balance_as_of}, which is after today, so no payments are counted yet. Reconcile to set the date.`,
  })
}

function plain(row: DebtRow, warning: EstimateWarning): DebtEstimate {
  return {
    estimated: false,
    estimatedBalance: row.balance,
    balanceAsOf: row.balance_as_of,
    interestAccrued: unitsToMoney(0n),
    paymentsTotal: unitsToMoney(0n),
    paymentsCount: 0,
    paymentsCounted: null,
    unmatchedCount: 0,
    unmatchedExpected: null,
    warnings: [warning],
  }
}

/** Past occurrences (before today) of each bill, after each using debt's anchor, that no transaction settles. */
async function unmatchedByItem(
  payments: PaymentRepository,
  itemIds: readonly string[],
  usable: readonly DebtRow[],
  after: string,
  today: string,
): Promise<Map<string, UnmatchedExpected[]>> {
  const schedules = await payments.billSchedules(itemIds)
  const recorded = await payments.billOccurrences(itemIds, after)
  const anchors = new Map<string, string>()
  for (const row of usable) {
    if (row.payment_source === 'recurring_item' && row.payment_recurring_item_id !== null && !anchors.has(row.payment_recurring_item_id)) {
      anchors.set(row.payment_recurring_item_id, row.balance_as_of)
    }
  }
  const out = new Map<string, UnmatchedExpected[]>()
  for (const item of schedules) {
    const anchor = anchors.get(item.id)
    if (anchor === undefined) continue
    const byNominal = new Map(recorded.filter((o) => o.recurring_item_id === item.id).map((o) => [o.nominal_date, o]))
    const missed: UnmatchedExpected[] = []
    // Nothing is past yet when the anchor is today: the range would be empty, which the SDK refuses as backwards.
    const first = addDays(anchor, 1)
    for (const nominal of first >= today ? [] : occurrences(toSchedule(item), first, today)) {
      const o = byNominal.get(nominal)
      if (o?.skipped === true) continue
      const date = o?.expected_date ?? nominal
      if (date >= today || date <= anchor) continue
      if ((o?.matched ?? 0) > 0) continue
      missed.push({ date, nominalDate: nominal })
    }
    out.set(item.id, missed)
  }
  return out
}

/** The SDK's view of a stored item's schedule. */
function toSchedule(row: BillScheduleRow): RecurrenceSchedule {
  return {
    frequency: row.frequency as RecurrenceFrequency,
    seriesStartDate: row.series_start_date,
    endDate: row.end_date,
    semimonthlyDays: row.semimonthly_day_1 === null || row.semimonthly_day_2 === null ? null : [row.semimonthly_day_1, row.semimonthly_day_2],
  }
}

function unique<T>(values: readonly T[]): T[] {
  return [...new Set(values)]
}
