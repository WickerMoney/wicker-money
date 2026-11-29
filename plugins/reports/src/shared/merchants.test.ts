import { describe, expect, it } from 'vitest'
import { foldMerchants, matchAlias, type MerchantAlias, type MerchantRow } from './merchants.js'
import { suggestMerges } from './suggestMerges.js'

const row = (merchant: string, total: string, count = 1): MerchantRow => ({ merchant, total, count })
const alias = (id: string, pattern: string, matchType: 'exact' | 'contains', canonical: string): MerchantAlias => ({ id, pattern, matchType, canonical })

describe('foldMerchants, tier 1: the normalized key', () => {
  it('groups spellings that share a key, adds exactly and names the group by the spelling used most', () => {
    const groups = foldMerchants([
      row('AMZN Mktp US*2K4', '10.10', 2),
      row('AMZN MKTP US*9X1QW', '20.20', 3),
      row('amzn mktp us', '0.10', 1),
      row('Costco', '50.00', 1),
    ], [])
    expect(groups.map((g) => [g.name, g.total, g.count, g.key, g.viaAlias])).toEqual([
      ['Costco', '50.0000', 1, 'costco', false],
      ['AMZN MKTP US', '30.4000', 6, 'amzn mktp us', false],
    ])
    expect(groups[1]?.variants.map((v) => v.merchant)).toEqual(['AMZN MKTP US*9X1QW', 'AMZN Mktp US*2K4', 'amzn mktp us'])
  })

  it('shows a merchant that is empty as (no merchant)', () => {
    expect(foldMerchants([row('', '5')], [])[0]).toMatchObject({ name: '(no merchant)', key: '' })
  })

  it('sorts by total, then name, so the order never depends on the order of the rows', () => {
    const rows = [row('B Shop', '5'), row('A Shop', '5'), row('C Shop', '9')]
    expect(foldMerchants(rows, []).map((g) => g.name)).toEqual(['C Shop', 'A Shop', 'B Shop'])
    expect(foldMerchants([...rows].reverse(), []).map((g) => g.name)).toEqual(['C Shop', 'A Shop', 'B Shop'])
  })
})

describe('foldMerchants, tier 2: aliases', () => {
  it('sends every merchant an alias matches to its name, whatever the spelling', () => {
    const groups = foldMerchants(
      [row('AMZN Mktp US*2K4', '10'), row('Amazon.com*77', '5'), row('AMAZON PRIME*XY', '7'), row('Target', '3')],
      [alias('1', 'amzn mktp', 'contains', 'Amazon'), alias('2', 'amazon', 'contains', 'Amazon')],
    )
    expect(groups.map((g) => [g.name, g.total, g.count, g.viaAlias])).toEqual([
      ['Amazon', '22.0000', 3, true],
      ['Target', '3.0000', 1, false],
    ])
  })

  it('merges an aliased name with an unaliased merchant whose own key is that name', () => {
    const groups = foldMerchants(
      [row('Starbucks Coffee', '30', 3), row('Starbucks #123', '12', 1)],
      [alias('1', 'starbucks', 'exact', 'Starbucks Coffee')],
    )
    expect(groups).toHaveLength(1)
    expect(groups[0]).toMatchObject({ name: 'Starbucks Coffee', total: '42.0000', count: 4, viaAlias: true })
  })

  it('names the group by the alias, in the capitalisation of the alias with the larger spend', () => {
    const groups = foldMerchants(
      [row('Netflix A', '5'), row('Netflix B', '9')],
      [alias('1', 'netflix a', 'exact', 'NETFLIX'), alias('2', 'netflix b', 'exact', 'Netflix')],
    )
    expect(groups).toHaveLength(1)
    expect(groups[0]?.name).toBe('Netflix')
  })
})

describe('matchAlias precedence', () => {
  it('an exact alias beats a contains alias, however long the contains pattern is', () => {
    const hit = matchAlias('amazon prime', [
      alias('a', 'amazon prime video', 'contains', 'X'), alias('b', 'amazon prime', 'contains', 'Long'), alias('c', 'amazon prime', 'exact', 'Exact'),
    ])
    expect(hit?.canonical).toBe('Exact')
  })

  it('among contains aliases the longest pattern wins, then the pattern that sorts first, then the lower id', () => {
    const key = 'amazon prime video'
    expect(matchAlias(key, [alias('1', 'amazon', 'contains', 'Short'), alias('2', 'amazon prime', 'contains', 'Longer')])?.canonical).toBe('Longer')
    expect(matchAlias(key, [alias('2', 'prime video', 'contains', 'P'), alias('1', 'amazon prime', 'contains', 'A')])?.canonical).toBe('A')
    expect(matchAlias(key, [alias('9', 'amazon', 'contains', 'Nine'), alias('3', 'amazon', 'contains', 'Three')])?.canonical).toBe('Three')
  })

  it('gives the same answer whatever order the aliases are listed in', () => {
    const list = [alias('1', 'am', 'contains', 'A'), alias('2', 'amazon', 'contains', 'B'), alias('3', 'amazon prime', 'exact', 'C')]
    for (const order of [list, [...list].reverse(), [list[1]!, list[2]!, list[0]!]]) {
      expect(matchAlias('amazon prime', order)?.canonical).toBe('C')
      expect(matchAlias('amazon smile', order)?.canonical).toBe('B')
    }
  })

  it('finds nothing when nothing matches, and an exact alias needs the whole key', () => {
    expect(matchAlias('target', [alias('1', 'targ', 'exact', 'T')])).toBeUndefined()
    expect(matchAlias('target', [alias('1', 'targ', 'contains', 'T')])?.canonical).toBe('T')
    expect(matchAlias('x', [alias('1', '', 'contains', 'Empty')])).toBeUndefined()
  })
})

describe('suggestMerges, tier 3', () => {
  const groups = (...pairs: [string, string][]) => foldMerchants(pairs.map(([m, t]) => row(m, t)), [])

  it('offers a prefix, a spacing difference and a one-letter typo, the smaller group moving into the larger', () => {
    const s = suggestMerges(groups(
      ['Starbucks Coffee', '100'], ['Starbucks', '40'],
      ['McDonalds', '90'], ['Mc Donalds', '10'],
      ['Walgreens', '80'], ['Walgreen', '5'],
    ))
    expect(s.map((x) => [x.from.name, x.into.name, x.reason])).toEqual([
      ['Starbucks', 'Starbucks Coffee', 'prefix'],
      ['Mc Donalds', 'McDonalds', 'spacing'],
      ['Walgreen', 'Walgreens', 'typo'],
    ].sort((a, b) => ['Starbucks', 'McDonalds', 'Walgreens'].indexOf(a[1]!.split(' ')[0]!) - ['Starbucks', 'McDonalds', 'Walgreens'].indexOf(b[1]!.split(' ')[0]!)))
  })

  it('does not offer unrelated names, short keys, or a prefix that is not a whole word', () => {
    expect(suggestMerges(groups(['Target', '10'], ['Tar', '9'], ['Target Optical', '8'].map(String) as [string, string]))).toEqual([
      expect.objectContaining({ from: expect.objectContaining({ name: 'Target Optical' }), into: expect.objectContaining({ name: 'Target' }), reason: 'prefix' }),
    ])
    expect(suggestMerges(groups(['Shell', '10'], ['Shelly Salon', '9']))).toEqual([])
    expect(suggestMerges(groups(['abc', '10'], ['abcd', '9']))).toEqual([])
    expect(suggestMerges(groups(['Netflix', '10'], ['Spotify', '9']))).toEqual([])
  })

  it('never moves a group the person already grouped by an alias, and puts each group in at most one suggestion', () => {
    const folded = foldMerchants(
      [row('Starbucks Coffee', '100'), row('Starbucks', '40'), row('Starbucks Coffee Reserve', '30')],
      [alias('1', 'starbucks', 'exact', 'Starbucks Coffee')],
    )
    // `Starbucks` is in the aliased group, so it is not offered again; the unaliased one still is.
    expect(suggestMerges(folded).map((x) => [x.from.name, x.into.name])).toEqual([['Starbucks Coffee Reserve', 'Starbucks Coffee']])

    const three = suggestMerges(groups(['Starbucks Coffee', '100'], ['Starbucks Cafe', '50'], ['Starbucks', '40']))
    const names = three.flatMap((x) => [x.from.key, x.into.key])
    expect(new Set(names).size).toBe(names.length)
  })

  it('returns at most 20, largest combined first', () => {
    const words = [
      'maple', 'cedar', 'birch', 'aspen', 'willow', 'poplar', 'spruce', 'hazel', 'alder', 'beech', 'hickory', 'walnut', 'cypress', 'sequoia',
      'juniper', 'laurel', 'magnolia', 'sycamore', 'dogwood', 'redwood', 'chestnut', 'mahogany', 'teak', 'ebony', 'banyan', 'baobab',
      'acacia', 'rowan', 'elder', 'linden',
    ]
    const many = words.flatMap((w, i): [string, string][] => [[`${w} store`, String(1000 - i)], [w, '1']])
    const s = suggestMerges(groups(...many))
    expect(s).toHaveLength(20)
    const combined = s.map((x) => Number(x.from.total) + Number(x.into.total))
    expect(combined).toEqual([...combined].sort((a, b) => b - a))
  })
})
