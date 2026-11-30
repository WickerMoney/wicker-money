/** The "put money here" form as typed. */
export interface PutHereDraft {
  /** `monthly` is every month from the first payment; `once` is paid on `onDate`. */
  readonly mode: 'monthly' | 'once'
  /** The amount as typed. */
  readonly amount: string
  /** `YYYY-MM-DD`, as a date input gives it, or `''`. Used only for `once`. */
  readonly onDate: string
}
