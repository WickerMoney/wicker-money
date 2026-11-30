import { z } from 'zod'
import { isUuid } from '@wickermoney/plugin-sdk/server'
import { isTimeZone } from '../../service/isTimeZone.js'
import { dateField } from './dateField.js'
import { moneyField } from './moneyField.js'
import { positiveMoneyField } from './positiveMoneyField.js'
import { strategyField } from './strategyField.js'

const shared = {
  debtId: z.string({ error: 'Choose a debt.' }).refine(isUuid, 'Choose a debt.'),
  amount: positiveMoneyField,
  strategy: strategyField.optional(),
  extra: moneyField.optional(),
  tz: z.string().refine(isTimeZone, 'Send an IANA time zone such as America/New_York.').optional(),
}

/**
 * The body of `POST /plan/put-here`: the `debtId` and `amount` to try, either
 * `mode: "monthly"` (no date) or `mode: "once"` with the `onDate` it is paid, and,
 * optionally, the `strategy`, `extra` and `tz` to plan with; any left out come
 * from the saved settings and UTC. A date with `monthly`, or none with `once`,
 * is refused rather than ignored.
 */
export const putHereBody = z.discriminatedUnion('mode', [
  z.strictObject({ mode: z.literal('monthly'), ...shared }),
  z.strictObject({ mode: z.literal('once'), onDate: dateField, ...shared }),
])
