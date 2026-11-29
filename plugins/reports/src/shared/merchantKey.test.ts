import { describe, expect, it } from 'vitest'
import { merchantKey, merchantLabel, normalizeMerchant } from './merchantKey.js'

describe('normalizeMerchant (a copy of the Import CSV one)', () => {
  it('lower-cases, turns runs of other characters into one space and trims', () => {
    expect(normalizeMerchant('  AMAZON.COM*  Mktp--US ')).toBe('amazon com mktp us')
    expect(normalizeMerchant('')).toBe('')
    expect(normalizeMerchant('***')).toBe('')
  })
})

describe('merchantKey', () => {
  it.each([
    ['AMZN Mktp US*2K4', 'amzn mktp us'],
    ['AMZN Mktp US*9X1QW', 'amzn mktp us'],
    ['Amazon.com*2K4', 'amazon com'],
    ['SQ *BLUE BOTTLE #123', 'blue bottle'],
    ['SQ*Blue Bottle', 'blue bottle'],
    ['TST* TACO PLACE 0042', 'taco place'],
    ['PAYPAL *SPOTIFY', 'spotify'],
    ['PP*Etsy', 'etsy'],
    ['COSTCO WHSE #1234', 'costco whse'],
    ['Wendys Store 5678', 'wendys'],
    ['Maple Store', 'maple store'],
    ['Ace Hardware No 12', 'ace hardware'],
    ['SHELL OIL 57444212345', 'shell oil'],
    ['Trader Joe\'s #552', 'trader joe s'],
    ['7-Eleven 33201', '7 eleven'],
    ['Whole Foods Market', 'whole foods market'],
  ])('%s -> %s', (raw, key) => {
    expect(merchantKey(raw)).toBe(key)
  })

  it('gives different spellings of one merchant one key', () => {
    const keys = new Set(['AMZN Mktp US*2K4', 'AMZN MKTP US*A1B2C', 'amzn mktp us*77ZZ'].map(merchantKey))
    expect(keys.size).toBe(1)
  })

  it('does not strip a processor name that is only part of a merchant, or a first word', () => {
    expect(merchantKey('Square Deal Hardware')).toBe('square deal hardware')
    expect(merchantKey('Sq Foot Fitness')).toBe('sq foot fitness')
    expect(merchantKey('2K Games')).toBe('2k games')
  })

  it('falls back to the plain form, or to nothing, instead of inventing a key', () => {
    expect(merchantKey('SQ *')).toBe('sq')
    expect(merchantKey('')).toBe('')
    expect(merchantKey('###')).toBe('')
  })
})

describe('merchantLabel', () => {
  it.each([
    ['AMZN Mktp US*2K4', 'AMZN Mktp US'],
    ['SQ *BLUE BOTTLE #123', 'BLUE BOTTLE'],
    ['tst* Taco Place 0042', 'Taco Place'],
    ['COSTCO WHSE #1234', 'COSTCO WHSE'],
    ['Wendys Store 5678', 'Wendys'],
    ['Maple Store', 'Maple Store'],
    ['7-Eleven 33201', '7-Eleven'],
    ['  Trader Joe\'s  ', 'Trader Joe\'s'],
    ['12345', '12345'],
    ['', ''],
  ])('%s -> %s', (raw, label) => {
    expect(merchantLabel(raw)).toBe(label)
  })
})
