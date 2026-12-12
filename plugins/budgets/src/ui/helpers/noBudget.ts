import { isZeroMoney } from '@wickermoney/plugin-sdk/money'

/**
 * True when a line has nothing to spend (a $0 plan and nothing carried in) but money has gone from it.
 * "Over by the whole amount" is true and unhelpful there; the honest statement is that no budget was set.
 */
export function hasNoBudget(line: { readonly available: string; readonly spent: string }): boolean {
  return isZeroMoney(line.available) && !isZeroMoney(line.spent)
}
