// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { PlanHeadline } from './PlanHeadline.js'
import type { PayoffPlan } from '../../shared/index.js'

afterEach(cleanup)

const money = (v: string) => `$${Number(v).toFixed(0)}`
const plan = (over: Partial<PayoffPlan>) => ({
  startingBalance: '12000.0000', monthlyBudget: '400.0000', earmarked: '50.0000',
  debtFreeDate: '2028-03-01', months: 27, monthLimit: 600, ...over,
}) as PayoffPlan

describe('PlanHeadline', () => {
  it('shows the date, the interest with the monthly payments, and what it saves', () => {
    render(<PlanHeadline plan={plan({ totalInterest: '1500.0000', interestSaved: '4000.0000', monthsSaved: 30 })} leftOut="" formatMoney={money} formatDate={(d) => d} />)
    expect(screen.getByText('Debt free on').nextElementSibling?.textContent).toBe('2028-03-01')
    expect(screen.getByText("Interest you'll pay").nextElementSibling?.textContent).toBe('$1500')
    expect(screen.getByText('$450 a month in total')).not.toBeNull()
    expect(screen.getByText('Saved vs. minimums only').nextElementSibling?.textContent).toBe('$4000')
    expect(screen.getByText('and 2 years 6 months sooner')).not.toBeNull()
  })

  it('says so when there is no date, and names a debt left out', () => {
    render(<PlanHeadline plan={plan({ debtFreeDate: null, interestSaved: null, monthsSaved: null })} leftOut="Mortgage" formatMoney={money} formatDate={(d) => d} />)
    expect(screen.getByText('Debt free on').nextElementSibling?.textContent).toBe('Not within the limit')
    expect(screen.getByText('Not counting Mortgage.')).not.toBeNull()
  })
})
