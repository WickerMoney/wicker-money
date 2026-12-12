import { useLocation, useNavigate } from 'react-router'
import { PageHeader, Tabs, tabPanelProps } from '@wickermoney/ui-kit'
import { useAuth } from '../../auth/index.js'
import { AboutSection } from './components/AboutSection.js'
import { ConfigSection } from './components/ConfigSection.js'
import { DangerZone } from './components/DangerZone.js'
import { ExportSection } from './components/ExportSection.js'
import { PeopleSection } from './components/PeopleSection.js'
import { PluginsSection } from './components/PluginsSection.js'
import { TimezoneSection } from './components/TimezoneSection.js'

const ID_PREFIX = 'settings'

type TabId = 'system' | 'people' | 'plugins' | 'data'

/** The URL fragment that selects each tab, as in `/settings#plugins`. */
const FRAGMENTS: Record<TabId, string> = { system: 'system', people: 'people', plugins: 'plugins', data: 'data' }

/**
 * The settings page as four tabbed views, chosen by the URL fragment so each is
 * linkable and the browser's Back button steps between them:
 *
 * - System settings (`#system`, the default): time zone, version and contact,
 *   server configuration.
 * - People (`#people`): every account and its role. Owners only, so members see
 *   no tab for it and `#people` falls back to System settings.
 * - Plugins (`#plugins`): turn bundled plugins on and off.
 * - Data management (`#data`): export, and the erase actions.
 *
 * Only the selected view is mounted, so the owner-only people listing is not
 * requested until it is opened. Plugin-contributed settings pages do not render
 * inside this component; they are ordinary routed plugin pages that the app
 * shell groups into the same navigation section as this one.
 */
export function SettingsPage() {
  const { user } = useAuth()
  const location = useLocation()
  const navigate = useNavigate()
  const isOwner = user?.role === 'owner'

  const items: { id: TabId; label: string }[] = [
    { id: 'system', label: 'System settings' },
    ...(isOwner ? [{ id: 'people' as const, label: 'People' }] : []),
    { id: 'plugins', label: 'Plugins' },
    { id: 'data', label: 'Data management' },
  ]
  const wanted = items.find((item) => `#${FRAGMENTS[item.id]}` === location.hash)
  const active: TabId = wanted?.id ?? 'system'

  return (
    <div className="page">
      <PageHeader title="Settings" />
      <Tabs
        label="Settings"
        idPrefix={ID_PREFIX}
        items={items}
        value={active}
        onChange={(id) => { void navigate({ hash: FRAGMENTS[id as TabId] }) }}
      />
      <div {...tabPanelProps(ID_PREFIX, active)} className="settings-panel">
        {active === 'system' ? (
          <>
            <TimezoneSection />
            <AboutSection />
            <ConfigSection />
          </>
        ) : null}
        {active === 'people' ? <PeopleSection /> : null}
        {active === 'plugins' ? <PluginsSection /> : null}
        {active === 'data' ? (
          <>
            <ExportSection />
            <DangerZone />
          </>
        ) : null}
      </div>
    </div>
  )
}
