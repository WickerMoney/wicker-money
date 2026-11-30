/**
 * Reduces a merchant string to the form used to compare merchants.
 *
 * A copy of `normalizeMerchant` in the Import CSV plugin (plugins cannot import
 * each other, and promoting it to the SDK was decided against for 0.9.0):
 * lower-cases, replaces every run of other characters with one space and trims.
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

/**
 * Card processors and wallets that put their own name in front of the merchant,
 * as in `SQ *BLUE BOTTLE`, `TST* TACO PLACE` or `PAYPAL *SPOTIFY`. Only a prefix
 * followed by an asterisk counts, so a merchant that is merely called "Square
 * Deal" is left alone.
 */
const PROCESSOR_PREFIX = /^(sq|tst|paypal|pp|sp|dd|pos)\s*\*\s*/
const PROCESSOR_PREFIX_ANY_CASE = /^(sq|tst|paypal|pp|sp|dd|pos)\s*\*\s*/i

/** Words that only introduce a store number, such as `STORE 1234` or `NO 12`; removed only when a number follows. */
const NUMBER_WORDS = new Set(['store', 'no', 'number', 'nr', 'loc', 'location'])

/**
 * The key two spellings of one merchant share (tier 1 of the merchant report).
 *
 * Starts from {@link normalizeMerchant}, after taking off a processor prefix
 * (`SQ *`, `TST*`, `PAYPAL *`, ...), and then drops every word after the first
 * that contains a digit (store numbers, terminal and reference codes such as
 * `2K4`, `#1234`) and the word that introduced it (`store 1234`, `no 12`). The
 * first word is always kept, so `7-Eleven` stays `7 eleven`.
 *
 * Nothing is rewritten in the ledger; the key is computed when a report is read.
 * If stripping would leave nothing, the plain normalized form is used, and an
 * empty merchant has the empty key.
 *
 * @param merchant - The merchant exactly as stored on the transaction.
 * @returns The comparison key.
 * @example
 * merchantKey('AMZN Mktp US*2K4') // 'amzn mktp us'
 * merchantKey('SQ *BLUE BOTTLE #123') // 'blue bottle'
 */
export function merchantKey(merchant: string): string {
  const lowered = merchant.toLowerCase().trim()
  const stripped = normalizeMerchant(lowered.replace(PROCESSOR_PREFIX, ''))
  const words = stripped.split(' ').filter((w) => w !== '')
  const kept: string[] = []
  words.forEach((word, index) => {
    if (index > 0 && /\d/.test(word)) {
      // A number after a word that only introduces one (`store 1234`) takes that word with it.
      if (kept.length > 1 && NUMBER_WORDS.has(kept[kept.length - 1] ?? '')) kept.pop()
      return
    }
    kept.push(word)
  })
  const key = kept.join(' ')
  return key !== '' ? key : normalizeMerchant(merchant)
}

/**
 * The name to show for a spelling of a merchant: the text as stored, without
 * the processor prefix and without trailing store numbers and reference codes.
 *
 * Capitalisation and wording are kept (`AMZN Mktp US*2K4` is shown as
 * `AMZN Mktp US`); only what {@link merchantKey} ignores is dropped. Used for
 * the name of a group that no alias has named. If nothing would be left, the
 * trimmed original is shown.
 *
 * @param merchant - The merchant exactly as stored.
 * @returns A display name.
 */
export function merchantLabel(merchant: string): string {
  const tokens = merchant.trim().replace(PROCESSOR_PREFIX_ANY_CASE, '').split(/[\s*#]+/).filter((t) => t !== '')
  let dropped = false
  while (tokens.length > 1 && /\d/.test(tokens[tokens.length - 1] ?? '')) {
    tokens.pop()
    dropped = true
  }
  while (dropped && tokens.length > 1 && NUMBER_WORDS.has((tokens[tokens.length - 1] ?? '').toLowerCase())) tokens.pop()
  return tokens.join(' ') || merchant.trim()
}
