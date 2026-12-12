/** A percentage with two decimals, always: `24.9900` is `24.99%`, `6.4` is `6.40%`, `0` is `0.00%`. */
export function rateText(apr: string): string {
  const n = Number(apr)
  return `${(Number.isFinite(n) ? n : 0).toFixed(2)}%`
}
