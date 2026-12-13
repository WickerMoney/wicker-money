import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Surface } from './Surface.js'

describe('Surface', () => {
  it('renders its children', () => {
    render(<Surface>content</Surface>)
    expect(screen.getByText('content')).toBeDefined()
  })

  it('renders a heading when given a title', () => {
    render(<Surface title="Net worth">body</Surface>)
    expect(screen.getByRole('heading', { name: 'Net worth' })).toBeDefined()
  })

  it('omits the heading when no title is given', () => {
    render(<Surface>body</Surface>)
    expect(screen.queryByRole('heading')).toBeNull()
  })

  it('renders the title as an h2 by default', () => {
    render(<Surface title="Net worth">body</Surface>)
    expect(screen.getByRole('heading', { level: 2, name: 'Net worth' })).toBeDefined()
  })

  it('renders the title as an h1 when it is the page', () => {
    render(<Surface title="Sign in" level={1}>body</Surface>)
    expect(screen.getByRole('heading', { level: 1, name: 'Sign in' })).toBeDefined()
  })

  it('shows a description under the title and an aside beside it', () => {
    render(<Surface title="Windows" description="Set money aside." titleAside={<button type="button">?</button>}>x</Surface>)
    expect(screen.getByRole('heading', { level: 2, name: 'Windows' })).toBeTruthy()
    expect(screen.getByText('Set money aside.')).toBeTruthy()
    expect(screen.getByRole('button', { name: '?' })).toBeTruthy()
  })
})
