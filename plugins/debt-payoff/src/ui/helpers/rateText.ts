/** A percentage with its trailing zeros trimmed: `24.9900` is `24.99%`. */
export function rateText(apr: string): string {
  return `${apr.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '')}%`
}
