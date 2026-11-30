/** A category a debt's payments can come from. */
export interface PaymentCategoryRow {
  id: string
  name: string
  /** The parent category's name for a child, else `null`. */
  parent_name: string | null
}

/** A recurring bill a debt's payments can come from. */
export interface PaymentBillRow {
  id: string
  name: string
  frequency: string
  /** The item's amount as a four-place string (negative: money out), or `null` if it has no legs. */
  amount: string | null
  category_name: string | null
  /** The day the series ends, `YYYY-MM-DD`, or `null`. */
  end_date: string | null
}

/**
 * One payment-sized piece of a transaction: a transaction's own amount less its
 * splits, or one split line, in one category; or a whole transaction matched to
 * a recurring bill.
 */
export interface PaymentPartRow {
  transaction_id: string
  /** Tells the pieces of one split transaction apart: `'main'` or the split's id. */
  part: string
  /** `YYYY-MM-DD`. */
  transaction_date: string
  merchant: string
  /** The category (for a category read) or the recurring item (for a bill read) the piece belongs to. */
  source_id: string
  /** Money paid to the debt, as a four-place string: positive is a payment, negative a refund. */
  paid: string
  /** The recurring item whose occurrence this transaction settles, or `null`. */
  recurring_item_id: string | null
}

/** A recurring bill's schedule, as the SDK reads it. */
export interface BillScheduleRow {
  id: string
  frequency: string
  series_start_date: string
  end_date: string | null
  semimonthly_day_1: number | null
  semimonthly_day_2: number | null
}

/** What was recorded about one occurrence of a bill, and whether a transaction settles it. */
export interface BillOccurrenceRow {
  recurring_item_id: string
  nominal_date: string
  skipped: boolean
  expected_date: string | null
  /** How many transactions are matched to it. */
  matched: number
}

/**
 * Read access to what the estimate counts, through the plugin's read grants on
 * `transactions`, `transaction_splits`, `categories` and `recurring_items`
 * (with its occurrences). Every method sees only the signed-in user's rows.
 */
export interface PaymentRepository {
  /** @returns The user's enabled expense category with that id, or `undefined`. */
  findCategory(id: string): Promise<PaymentCategoryRow | undefined>

  /** @returns The user's recurring bill (kind `bill`) with that id, or `undefined`. */
  findBill(id: string): Promise<PaymentBillRow | undefined>

  /** @returns The user's enabled expense categories, by name. */
  listCategories(): Promise<PaymentCategoryRow[]>

  /** @returns The user's recurring bills, by name. */
  listBills(): Promise<PaymentBillRow[]>

  /**
   * The pieces of the user's transactions in these categories, dated after
   * `after` and up to and including `through`. A split transaction counts by its
   * lines. Transfer legs are left out. Oldest first, at most `limit` rows.
   */
  categoryParts(categoryIds: readonly string[], after: string, through: string, limit: number): Promise<PaymentPartRow[]>

  /** The transactions matched to these recurring items, dated after `after` and up to and including `through`. Oldest first, at most `limit` rows. */
  billTransactions(itemIds: readonly string[], after: string, through: string, limit: number): Promise<PaymentPartRow[]>

  /** The schedules of these recurring items. */
  billSchedules(itemIds: readonly string[]): Promise<BillScheduleRow[]>

  /** What is recorded about the occurrences of these items with a nominal date on or after `from`. */
  billOccurrences(itemIds: readonly string[], from: string): Promise<BillOccurrenceRow[]>
}
