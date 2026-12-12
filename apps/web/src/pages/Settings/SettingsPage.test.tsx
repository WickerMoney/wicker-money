// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { SettingsPage } from './SettingsPage.js'

const auth = vi.hoisted(() => ({ role: 'owner' as 'owner' | 'member' }))
vi.mock('../../auth/index.js', () => ({ useAuth: () => ({ user: { id: 'u1', role: auth.role } }) }))
vi.mock('./components/TimezoneSection.js', () => ({ TimezoneSection: () => <p>timezone section</p> }))
vi.mock('./components/AboutSection.js', () => ({ AboutSection: () => <p>about section</p> }))
vi.mock('./components/ConfigSection.js', () => ({ ConfigSection: () => <p>config section</p> }))
vi.mock('./components/PeopleSection.js', () => ({ PeopleSection: () => <p>people section</p> }))
vi.mock('./components/PluginsSection.js', () => ({ PluginsSection: () => <p>plugins section</p> }))
vi.mock('./components/ExportSection.js', () => ({ ExportSection: () => <p>export section</p> }))
vi.mock('./components/DangerZone.js', () => ({ DangerZone: () => <p>danger zone</p> }))

afterEach(() => { cleanup(); auth.role = 'owner' })

const mount = (entry: string) => render(<MemoryRouter initialEntries={[entry]}><SettingsPage /></MemoryRouter>)

describe('SettingsPage tabs', () => {
  it('opens on System settings and mounts only the selected view', () => {
    mount('/settings')
    expect(screen.getByRole('tab', { name: 'System settings' }).getAttribute('aria-selected')).toBe('true')
    expect(screen.getByText('timezone section')).toBeTruthy()
    expect(screen.queryByText('plugins section')).toBeNull()
    expect(screen.queryByText('people section')).toBeNull()
  })

  it('switches views with the tabs', async () => {
    mount('/settings')
    await userEvent.click(screen.getByRole('tab', { name: 'Data management' }))
    expect(screen.getByText('export section')).toBeTruthy()
    expect(screen.getByText('danger zone')).toBeTruthy()
    await userEvent.click(screen.getByRole('tab', { name: 'People' }))
    expect(screen.getByText('people section')).toBeTruthy()
  })

  it.each([['#plugins', 'plugins section'], ['#people', 'people section'], ['#data', 'export section']])(
    'still opens %s directly',
    (hash, text) => {
      mount(`/settings${hash}`)
      expect(screen.getByText(text)).toBeTruthy()
    },
  )

  it('gives a member no People tab and falls back from #people', () => {
    auth.role = 'member'
    mount('/settings#people')
    expect(screen.queryByRole('tab', { name: 'People' })).toBeNull()
    expect(screen.getByText('timezone section')).toBeTruthy()
  })
})
