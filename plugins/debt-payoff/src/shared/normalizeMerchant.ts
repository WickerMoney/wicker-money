/**
 * Reduces a merchant string to the form used to compare merchants.
 *
 * A copy of `normalizeMerchant` in the Reports and Import CSV plugins (plugins
 * cannot import each other, and promoting it to the SDK was decided against for
 * 0.9.0): lower-cases, replaces every run of other characters with one space and
 * trims. A debt's merchant filter and a transaction's merchant are both reduced
 * with it, so `Toyota Financial` matches `TOYOTA FINANCIAL SVCS #1234`.
 *
 * @param s - The merchant text.
 * @returns The comparison form of `s`.
 */
export function normalizeMerchant(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}
