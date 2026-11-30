/** A debt that already counts a category or bill. */
export interface PaymentSourceUser {
  readonly debtId: string
  readonly name: string
}

/** A category a debt could count payments from. */
export interface PaymentCategoryOption {
  readonly id: string
  readonly name: string
  readonly parentName: string | null
  readonly usedBy: readonly PaymentSourceUser[]
}

/** A recurring bill a debt could count payments from. */
export interface PaymentBillOption {
  readonly id: string
  readonly name: string
  readonly frequency: string
  readonly amount: string | null
  readonly categoryName: string | null
  readonly endDate: string | null
  readonly usedBy: readonly PaymentSourceUser[]
}

/** `GET /payment-sources`. */
export interface PaymentOptions {
  readonly categories: readonly PaymentCategoryOption[]
  readonly bills: readonly PaymentBillOption[]
}

/** Where a debt's payments come from. */
export type PaymentSource = 'none' | 'category' | 'recurring_item'

/** The source picker as typed. */
export interface PaymentSourceDraft {
  readonly source: PaymentSource
  /** The category's id, or `''`. */
  readonly categoryId: string
  /** Only payments whose merchant contains this, or `''` for all in the category. */
  readonly merchant: string
  /** The bill's id, or `''`. */
  readonly billId: string
}
