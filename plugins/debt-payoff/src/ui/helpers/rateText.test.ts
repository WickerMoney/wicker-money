import { describe, expect, it } from 'vitest'
import { rateText } from './rateText.js'

describe('rateText', () => {
  it('always shows two decimals', () => {
    expect(rateText('24.9900')).toBe('24.99%')
    expect(rateText('6.4')).toBe('6.40%')
    expect(rateText('5.05')).toBe('5.05%')
    expect(rateText('0')).toBe('0.00%')
    expect(rateText('21')).toBe('21.00%')
  })
})
