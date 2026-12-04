import { Disclosure, PageHeader } from '@wickermoney/ui-kit'
import { AboutSection } from './components/AboutSection.js'
import { ConfigSection } from './components/ConfigSection.js'
import { DangerZone } from './components/DangerZone.js'
import { ExportSection } from './components/ExportSection.js'
import { PeopleSection } from './components/PeopleSection.js'
import { PluginsSection } from './components/PluginsSection.js'
import { TimezoneSection } from './components/TimezoneSection.js'

/**
 * The settings page: Time zone, Plugins, People (owners only), Export, a
 * Details disclosure (About, Config) and the danger zone. Plugins and People are
 * reachable directly as `/settings#plugins` and `/settings#people`.
 *
 * Plugin-contributed settings pages do not render inside this component. They
 * are ordinary routed plugin pages that the app shell groups into the same
 * navigation section as this one.
 */
export function SettingsPage() {
  return (
    <div className="page">
      <PageHeader title="Settings" />
      <TimezoneSection />
      <PluginsSection />
      <PeopleSection />
      <ExportSection />
      {/* Version, contact and server config are for support requests, not for every visit. */}
      <Disclosure title="Details" description="Version, contact and server configuration">
        <AboutSection />
        <ConfigSection />
      </Disclosure>
      <DangerZone />
    </div>
  )
}
