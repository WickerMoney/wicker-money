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
  it('shows total debt, the monthly payments with earmarks, and the payoff date', () => {
    render(<PlanHeadline plan={plan({})} leftOut="" formatMoney={money} formatDate={(d) => d} />)
    expect(screen.getByText('Total debt').nextElementSibling?.textContent).toBe('$12000')
    expect(screen.getByText('Debt payments a month').nextElementSibling?.textContent).toBe('$450')
    expect(screen.getByText('Debt payoff date').nextElementSibling?.textContent).toBe('2028-03-01')
  })

  it('says so when there is no date, and names a debt left out', () => {
    render(<PlanHeadline plan={plan({ debtFreeDate: null })} leftOut="Mortgage" formatMoney={money} formatDate={(d) => d} />)
    expect(screen.getByText('Debt payoff date').nextElementSibling?.textContent).toBe('Not within the limit')
    expect(screen.getByText('Not counting Mortgage.')).not.toBeNull()
  })
})
