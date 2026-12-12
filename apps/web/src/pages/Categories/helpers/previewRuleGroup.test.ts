import { describe, expect, it } from 'vitest'
import type { Rule, RuleCondition } from '../../../models/index.js'
import { previewRuleGroup } from './previewRuleGroup.js'

const cond = (over: Partial<RuleCondition>): RuleCondition => ({
  id: 'c', condition_type: 'merchant_contains', text_value: 'Starbucks', is_case_sensitive: false,
  direction: null, amount_value: null, amount_min: null, amount_max: null, ...over,
})
const rule = (...conditions: RuleCondition[]): Rule => ({ id: 'r', category_id: 'k', priority: 0, conditions })

describe('previewRuleGroup', () => {
  it('shortens a merchant condition', () => {
    expect(previewRuleGroup([rule(cond({}))])).toBe('contains “Starbucks”')
  })

  it('joins a rule’s conditions with "and"', () => {
    const r = rule(cond({}), cond({ condition_type: 'amount_exact', direction: 'out', amount_value: '4.50' }))
    expect(previewRuleGroup([r])).toMatch(/^contains “Starbucks” and .*4\.50/)
  })

  it('names two rules and counts the rest', () => {
    const rules = ['A', 'B', 'C', 'D'].map((t) => rule(cond({ text_value: t })))
    expect(previewRuleGroup(rules)).toBe('contains “A”, contains “B” +2 more')
  })

  it('is empty for no rules', () => {
    expect(previewRuleGroup([])).toBe('')
  })
})
