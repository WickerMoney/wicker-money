import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { AmountCell } from './AmountCell.js'

/** Only income is coloured; outgoing amounts are plain text and carry a minus sign. */
describe('AmountCell', () => {
  it('shows a minus sign on a bill, in plain ink', () => {
    const { container } = render(<AmountCell value="-2100.0000" kind="bill" currency="USD" />)
    expect(container.textContent).toMatch(/^[-\u2212]/)
    expect(container.querySelector('.wm-amount--income')).toBeNull()
    expect(container.querySelector('.wm-neg')).toBeNull()
  })
  it('signs a debt payment as outgoing even though it is stored positive', () => {
    const { container } = render(<AmountCell value="150.0000" kind="debt_payment" currency="USD" />)
    expect(container.textContent).toMatch(/^[-\u2212]/)
    expect(container.querySelector('.wm-amount--income')).toBeNull()
  })
  it('colours income and leaves it unsigned', () => {
    const { container } = render(<AmountCell value="3000.0000" kind="income" currency="USD" />)
    expect(container.textContent).not.toMatch(/^[-\u2212]/)
    expect(container.querySelector('.wm-amount--income')).not.toBeNull()
  })
  it('leaves a transfer plain', () => {
    const { container } = render(<AmountCell value="500.0000" kind="transfer" currency="USD" />)
    expect(container.querySelector('.wm-amount--income')).toBeNull()
  })

  it('draws the minus in its own span so it can hug the number', () => {
    const { container } = render(<AmountCell value="-3625.70" kind="bill" currency="USD" />)
    expect(container.querySelector('.wm-amount__minus')?.textContent).toBe('\u2212')
    expect(container.textContent).toBe('\u2212$3,625.70')
  })
})
