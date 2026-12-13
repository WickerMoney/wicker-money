import type { Rule, RuleCondition } from '../../../models/index.js'
import { describeCondition } from './describeCondition.js'

/** How many rules a group's preview names before it says "+N more". */
const PREVIEW_RULES = 2

/** One condition in a few words: `contains “Starbucks”`. */
function shortCondition(c: RuleCondition): string {
  const text = c.text_value ?? ''
  switch (c.condition_type) {
    case 'merchant_contains': return `contains “${text}”`
    case 'merchant_exact': return `is “${text}”`
    case 'description_contains': return `notes contain “${text}”`
    default: return describeCondition(c)
  }
}

/**
 * A one-line preview of what a group of rules matches, for the closed group's
 * heading: each rule's conditions joined by "and", the first two rules
 * separated by commas, then "+N more".
 *
 * @param rules - The group's rules.
 * @returns The preview, or `''` when no rule has a condition.
 */
export function previewRuleGroup(rules: readonly Rule[]): string {
  const parts = rules
    .map((r) => r.conditions.map(shortCondition).join(' and '))
    .filter((p) => p !== '')
  if (parts.length === 0) return ''
  const shown = parts.slice(0, PREVIEW_RULES).join(', ')
  const rest = parts.length - PREVIEW_RULES
  return rest > 0 ? `${shown} +${rest} more` : shown
}
