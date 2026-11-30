import { isZeroMoney } from '@wickermoney/plugin-sdk/money'

/** Whether nothing is owed: the plan takes no part of a debt at zero, and an amount put on it changes nothing. */
export function isZeroBalance(balance: string): boolean {
  return isZeroMoney(balance)
}
