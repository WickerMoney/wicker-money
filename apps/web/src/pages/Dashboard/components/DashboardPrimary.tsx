import { useState } from 'react'
import type {
  DashboardRange, PluginContext, PluginManifest, WidgetContribution,
} from '@wickermoney/plugin-sdk'
import { Surface, Tabs, tabPanelProps } from '@wickermoney/ui-kit'
import { MountedWidget } from '../../../plugins/MountedWidget.js'
import { useCachedContextFor } from '../../../plugins/useCachedContextFor.js'

/** Props for {@link DashboardPrimary}. */
export interface DashboardPrimaryProps {
  /** Loaded plugins to draw widgets from. */
  readonly plugins: readonly PluginManifest[]
  /** Builds the context handed to a plugin's widgets. */
  readonly contextFor: (manifest: PluginManifest) => PluginContext
  /** The dashboard range, handed to every widget unchanged. */
  readonly range: DashboardRange
}

interface Entry { readonly manifest: PluginManifest; readonly contribution: WidgetContribution }

/**
 * The main area of the dashboard, laid out by what a widget says its size is.
 *
 * - `full` widgets are headline figures: drawn bare, on the page, first.
 * - `sm` and `md` widgets are cards in a two-column grid.
 * - `lg` widgets are the charts. Two big charts stacked is a long scroll, so they share one card and the
 *   person picks the view with tabs. Only the chosen one is mounted, so an unseen chart costs nothing.
 *
 * The host still does not know what the widgets are: only their size, from the manifest.
 */
export function DashboardPrimary({ plugins, contextFor, range }: DashboardPrimaryProps) {
  const contextOf = useCachedContextFor(contextFor)
  const entries: Entry[] = plugins
    .flatMap((manifest) =>
      manifest.contributes.widgets
        .filter((w) => w.slot === 'dashboard.primary')
        .map((contribution) => ({ manifest, contribution })),
    )
    .sort((a, b) => a.contribution.order - b.contribution.order)

  const headlines = entries.filter((e) => e.contribution.defaultSize === 'full')
  const cards = entries.filter((e) => e.contribution.defaultSize === 'sm' || e.contribution.defaultSize === 'md')
  const charts = entries.filter((e) => e.contribution.defaultSize === 'lg')

  const key = (e: Entry): string => `${e.manifest.id}:${e.contribution.id}`
  const [chosen, setChosen] = useState<string | null>(null)
  const active = charts.find((e) => key(e) === chosen) ?? charts[0]

  return (
    <>
      {headlines.map((e) => (
        <div className="slot-item slot-item--full" key={key(e)}>
          <MountedWidget bare manifest={e.manifest} contribution={e.contribution} ctx={contextOf(e.manifest)} range={range} />
        </div>
      ))}

      {cards.map((e) => (
        <MountedWidget key={key(e)} manifest={e.manifest} contribution={e.contribution} ctx={contextOf(e.manifest)} range={range} />
      ))}

      {charts.length === 1 && active !== undefined ? (
        <MountedWidget manifest={active.manifest} contribution={active.contribution} ctx={contextOf(active.manifest)} range={range} />
      ) : null}

      {charts.length > 1 && active !== undefined ? (
        <div className="slot-item slot-item--lg">
          <Surface>
            <Tabs
              label="Charts"
              idPrefix="dash-chart"
              items={charts.map((e) => ({ id: key(e), label: e.contribution.title }))}
              value={key(active)}
              onChange={setChosen}
            />
            <div {...tabPanelProps('dash-chart', key(active))}>
              <MountedWidget
                bare key={key(active)} manifest={active.manifest} contribution={active.contribution}
                ctx={contextOf(active.manifest)} range={range}
              />
            </div>
          </Surface>
        </div>
      ) : null}
    </>
  )
}
