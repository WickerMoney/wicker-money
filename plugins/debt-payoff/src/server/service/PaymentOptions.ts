/** A debt that already uses a payment source. */
export interface PaymentSourceUser {
  readonly debtId: string
  readonly name: string
}

/** An expense category a debt's payments can come from. */
export interface PaymentCategoryOption {
  readonly id: string
  readonly name: string
  /** The parent category's name for a child, else `null`. */
  readonly parentName: string | null
  /** The debts that already count this category, so the picker can say so. */
  readonly usedBy: readonly PaymentSourceUser[]
}

/** A recurring bill a debt's payments can come from. */
export interface PaymentBillOption {
  readonly id: string
  readonly name: string
  readonly frequency: string
  /** The bill's amount as a four-place string, negative for money out, or `null`. Tells two bills of one name apart. */
  readonly amount: string | null
  readonly categoryName: string | null
  /** The day the series ends, `YYYY-MM-DD`, or `null`. */
  readonly endDate: string | null
  readonly usedBy: readonly PaymentSourceUser[]
}

/** What `GET /payment-sources` returns. */
export interface PaymentOptions {
  readonly categories: readonly PaymentCategoryOption[]
  readonly bills: readonly PaymentBillOption[]
}
