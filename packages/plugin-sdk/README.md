# @wickermoney/plugin-sdk

The contract between [Wicker Money](https://github.com/WickerMoney/wicker-money)
and its plugins. The host and every plugin build against this package: it
defines the plugin manifest and validates it, and it declares the props and
context a plugin's React components receive.

Wicker Money is self-hostable personal finance built as a thin core plus
installable plugins. Budgets, insights, importers and forecasting are all
plugins. Full documentation lives at [wickermoney.dev](https://wickermoney.dev).

> **Pre-1.0.** `SDK_MAJOR_VERSION` is `0`, so the contract can still change
> between minor releases. A host refuses any manifest built against a different
> SDK major version.

## Install

```sh
npm install @wickermoney/plugin-sdk
# or: pnpm add @wickermoney/plugin-sdk
```

Browser-side plugin code also needs `react` 19, which the host shares with every
plugin as a Module Federation singleton.

## Entry points

| Import | Use it for | Contents |
|---|---|---|
| `@wickermoney/plugin-sdk/runtime` | Plugin UI code (browser) | Types for the React components a plugin exports (`PluginWidgetProps`, `PluginPageProps`, `PluginContext`, ...), and `adoptPluginStyles` |
| `@wickermoney/plugin-sdk/isolated` | Plugin UI code that runs in a sandboxed frame (browser), and the host's broker | The message protocol between a plugin frame and the host, validators for it, and the in-frame client: `connectToHost`, `PluginApiError`, `applyHostTheme`. Experimental |
| `@wickermoney/plugin-sdk/date` | Anything (browser or Node) | Calendar-date arithmetic on `YYYY-MM-DD` strings: `addDays` and `addMonths` |
| `@wickermoney/plugin-sdk/recurrence` | Anything (browser or Node) | Recurring-item date maths and projections: `occurrences`, `nextOccurrence`, `scheduledOccurrences`, `nextScheduledOccurrence`, `nextPayday`, `monthlyEquivalent`, `dailyBalances`, `flowTotals`, the calendar helpers `addDays` and `addMonths`, with per-occurrence overrides (skip, move, change the legs) |
| `@wickermoney/plugin-sdk/money` | Anything (browser or Node) | Exact money arithmetic on decimal strings: `addMoney`, `sumMoney`, `compareMoney`, `equalMoney`, `moneyToUnits`, `divideUnits`, ... |
| `@wickermoney/plugin-sdk/server` | Bundled plugins' server code, and the host (Node) | The server-side contract: `RouteContext`, `RegisterRoute`, `Query`, `RunAsPlugin`, `PluginRouteError`, `isUuid`, and the category-rule types `RuleForMatching` and `RuleSubject` |
| `@wickermoney/plugin-sdk` | Hosts, tooling, tests (Node) | Everything above except `/isolated`, plus `parseManifest` and the manifest types, dashboard-range helpers and constants |

Import from `/runtime` (and `/money`, `/date` or `/recurrence` if you need them) in plugin UI code,
and from `/server` in a bundled plugin's server code.
The package root includes `parseManifest`, which is built on Zod, so importing the
root adds about 85 kB to a plugin bundle that never uses it. The Zod schemas
themselves are not exported; validate a manifest with `parseManifest`.

## Stability

Every entry point has a tier. The tier is also written in each entry point's
module documentation (`@stable` or `@experimental`).

| Import | Tier | What it is for | Who uses it today |
|---|---|---|---|
| `@wickermoney/plugin-sdk` (root: manifest, dashboard range) | stable | `parseManifest` and the manifest types, `SDK_MAJOR_VERSION`, remote-entry checks, and the dashboard range helpers | The API and the web app (manifest, range); the Insights and Spending Trends plugins (`monthsInRange`); several plugins import the `PluginContext` and props types from here |
| `@wickermoney/plugin-sdk/runtime` | stable | The props and context the host hands a plugin's React components, plus `adoptPluginStyles` | The web app and all seven bundled UI plugins |
| `@wickermoney/plugin-sdk/money` | stable | Exact money arithmetic on decimal strings | The web app, the Budgets, Insights and Spending Trends plugins, and the API's tests |
| `@wickermoney/plugin-sdk/server` | stable | The server-side contract between the host and a bundled plugin's `register` function | The API, Budgets and Import CSV |
| `@wickermoney/plugin-sdk/date` | stable | The `addDays` and `addMonths` calendar helpers | The API, the web app and Budgets |
| `@wickermoney/plugin-sdk/isolated` | experimental | The runtime contract for UI plugins that run in a sandboxed frame: protocol, validators, in-frame client. Stays experimental until the isolation work has shipped and settled | The web app's frame host and broker. Every bundled plugin's UI (Insights, Spending Trends, Upcoming, Forecast, Debt payoff, Reports, Budgets and Import CSV) runs in a frame, and they are written against `/runtime` |
| `@wickermoney/plugin-sdk/recurrence` | experimental | Recurring-item date maths and projections. It still re-exports `addDays` and `addMonths` so older imports work; import them from `/date` | The API and the web app. No plugin uses the projections yet |

The root also re-exports the `/date`, `/recurrence`, `/money` and `/server` exports. It does
not re-export `/isolated`: a frame has no use for the Zod manifest code the root carries. An
export keeps the tier of the entry point it comes from, however it is
imported, so `occurrences` is experimental even when imported from the root.

What the tiers promise:

- **Stable.** A breaking change (a removed or renamed export, a changed
  signature or type, a changed return value or error) is made only with a
  `BREAKING CHANGE:` footer on the commit, an entry under **Breaking** in the
  [CHANGELOG](https://github.com/WickerMoney/wicker-money/blob/main/CHANGELOG.md), and a migration note saying what to write
  instead. Additions are not breaking.
- **Experimental.** May change in any pre-1.0 minor release, including
  removals and renamed or reshaped types. Changes are still recorded in the
  CHANGELOG, but no migration note is promised. Re-check it on each upgrade.

Both tiers are covered by the same rule as the rest of the package: until
`SDK_MAJOR_VERSION` is frozen at 1, the whole contract can still move between
minor releases. The tiers say how much notice to expect and which parts are
settled.

## Recurring items

`/recurrence` is pure and dependency-free: calendar dates in and out as
`YYYY-MM-DD`, money as decimal strings (never `number`), and no clock. Work out
the user's today once, in their time zone, and pass it in. Ranges are
half-open, like `DashboardRange`: `from` inclusive, `to` exclusive.

```ts
import { dailyBalances, nextPayday, occurrences } from '@wickermoney/plugin-sdk/recurrence'

const rent = {
  frequency: 'monthly',
  seriesStartDate: '2026-01-31',          // immutable anchor
  legs: [{ accountId: 'checking', amount: '-1550.0000' }],
} as const

occurrences(rent, '2026-02-01', '2026-04-01') // ['2026-02-28', '2026-03-31']

const payday = nextPayday(items, today)       // strictly after today, or null
const series = dailyBalances(items, { checking: '812.4000' }, tomorrow, payday ?? fallback)
```

Monthly, quarterly and annual items clamp to the end of short months, computed
from the anchor each time (Jan 31 → Feb 28 → Mar 31). `semimonthly` takes two
days (`semimonthlyDays`, default `[1, 15]`). An unknown frequency throws rather
than dropping an item from a forecast.

An item can carry `overrides`, keyed by nominal date, to change single
occurrences: `skipped`, a new `date` (earlier or later, even outside the range
asked about) or replacement `legs`. Every projection honours them, and
`scheduledOccurrences(item, from, to)` lists what lands in a range after them.
An empty `legs` list means "happens, moves nothing", which is how money that
has already posted is kept out of a projection.

```ts
const bills = { ...rent, overrides: { '2026-03-31': { skipped: true }, '2026-04-30': { date: '2026-05-01' } } }
scheduledOccurrences(bills, '2026-03-01', '2026-06-01')
// [{ nominalDate: '2026-04-30', date: '2026-05-01', legs }, { nominalDate: '2026-05-31', ... }]
```

The calendar helpers work on the same `YYYY-MM-DD` strings, with no time zone
involved. `addMonths` clamps to the end of a short month, and each call clamps
on its own, so add the total to the original date rather than stepping.

```ts
import { addDays, addMonths } from '@wickermoney/plugin-sdk/date'

addDays('2026-12-31', 1)       // '2027-01-01'
addMonths('2026-08-31', 6)     // '2027-02-28' ('2028-02-29' in a leap year)
addMonths('2026-03-31', -1)    // '2026-02-28'
```

Both throw `RangeError` for anything that is not a real calendar date or not
a whole number.

## Money

Money is `numeric(19,4)` in the database and a decimal string in TypeScript,
never a `number`. `/money` does the arithmetic exactly, in `bigint` units of
0.0001, and hands back canonical four-decimal strings.

```ts
import { addMoney, compareMoney, equalMoney, sumMoney } from '@wickermoney/plugin-sdk/money'

sumMoney(['0.1', '0.2'])              // '0.3000', not 0.30000000000000004
equalMoney('-81.2000', '-81.20')      // true; `===` would say false
rows.sort((a, b) => compareMoney(a.total, b.total))
```

For loops that add up many values, work in units and format once:

```ts
import { moneyToUnits, unitsToMoney, divideUnits } from '@wickermoney/plugin-sdk/money'

let total = 0n
for (const row of rows) total += moneyToUnits(row.amount)
unitsToMoney(total)                           // '1234.5600'
unitsToMoney(divideUnits(total * 26n, 12n))   // scale, then round once
```

The rules:

- **Strict input.** A plain decimal string with at most four decimal places.
  Anything else, including a fifth decimal place, throws `RangeError`. Nothing
  is silently truncated or rounded, and the API refuses the same input.
- **Canonical output.** Four decimal places, and never `'-0.0000'`.
- **One rounding rule.** Only `divideUnits` rounds, half away from zero. That
  is the API's rule as well, so a plugin and the server agree to the unit.
- **Not for display.** `unitsToMoney` returns the storage form. Show amounts
  with the host's `ctx.formatMoney`, and prefill inputs with `editableMoney`
  (`'450.0000'` → `'450.00'`).

## A plugin, in brief

A plugin is a **manifest** plus a **Module Federation remote** whose exposed
modules default-export React components.

### Manifest

```ts
import { parseManifest, SDK_MAJOR_VERSION } from '@wickermoney/plugin-sdk'

const result = parseManifest({
  id: 'example.cash-runway',          // reverse-domain
  name: 'Cash Runway',
  version: '0.1.0',
  sdkVersion: SDK_MAJOR_VERSION,
  requiredTables: [{ table: 'transactions', access: 'read' }],
  permissions: [],
  remoteEntry: '/plugins/cash-runway/remoteEntry.js',
  contributes: {
    widgets: [
      {
        id: 'runway',
        slot: 'dashboard.secondary',  // dashboard.primary | dashboard.secondary | account.detail
        title: 'Cash runway',
        defaultSize: 'md',            // sm | md | lg | full
        module: './RunwayWidget',
      },
    ],
  },
})

if ('error' in result) throw new Error(result.error)
```

`requiredTables` is enforced by PostgreSQL for a plugin's **server-side** code.
Each bundled plugin's server code runs under its own database role, which is
granted exactly the tables its manifest lists. A query against any other table
is refused.

For your plugin's UI code, the broker and the server hold a plugin that runs in a
frame to these grants. A plugin that ran in the app's own page (none does today)
would not be held to them. See [Trust model](#trust-model).

### Themes (`contributes.themes`)

A manifest may declare colour themes. `parseManifest` validates the field and keeps it. The web app
reads it from each enabled plugin, validates every theme again with `parseManifest` (never only the
API's copy), lists the valid ones in the account menu's theme switcher marked with the plugin's name, and
applies one by setting its tokens as custom properties on the page. A theme that fails a minimum-contrast
rule is still listed, flagged. There is no bundled theme plugin yet.

```ts
contributes: {
  themes: [
    {
      id: 'midnight',                 // lower-case letters, digits, single hyphens; at most 40
      label: 'Midnight',              // 1 to 60 characters, no control or bidirectional characters
      mode: 'dark',                   // 'light' | 'dark'
      tokens: { '--wm-bg': '#0b0d12', '--wm-accent': 'rgb(120 200 255)' },
    },
  ],
}
```

A theme can only set a fixed set of `--wm-` tokens: the surface, text, accent, status and chart
colours, the two corner radii and the two spacing steps (the list is in
`src/manifest/themeTokens.ts`; it is not exported). A colour is `#rgb`, `#rgba`, `#rrggbb`,
`#rrggbbaa`, `rgb()`, `rgba()`, `hsl()`, `hsla()` with plain numbers, or `var()` of another
colour token. A length is `0`, a non-negative number with `px`, `rem` or `em`, or `var()` of another length
token. Values are at most 64 characters. There are at most 8 themes, ids are unique, and
all themes together take at most 16 KiB of JSON.

The manifest is refused, with the path of the first problem, for: an unknown field on a
theme (such as `css`), an unknown token, `url()`, `calc()`, a named colour, a keyword,
a `var()` outside the token set or with a fallback, `;`, braces, comments, surrounding
whitespace, a bad `mode` or `id`, no tokens, more than 8 themes, a duplicate id, or
oversize values.

This is not `MAX_THEME_TOKENS` (512). That constant caps how many tokens a running
isolated plugin may send in one `setTheme` message at run time. `contributes.themes` is
a static declaration read from the manifest, with a fixed token set and its own caps; the
two do not share a limit.

### Widget

```tsx
import type { PluginWidgetProps } from '@wickermoney/plugin-sdk/runtime'

export default function RunwayWidget({ ctx, size, range }: PluginWidgetProps) {
  // ctx.api is scoped to your plugin and the tables your manifest grants
  // (a convenience that catches mistakes early, not a sandbox); the host
  // attaches credentials, so well-behaved plugin code never handles a token.
  // Paths are relative to the API root; don't prefix /api/v1 yourself.
  // ...
  return <p>{ctx.formatMoney('1234.5600')}</p>
}
```

Money crosses the contract as a **decimal string**, never a JavaScript
`number`. Use `ctx.formatMoney` to display it.

## Isolated runtime (experimental)

`/runtime` hands a plugin a `PluginContext`, an object of functions. A function cannot
cross the boundary of a sandboxed frame, so a plugin that runs in one uses
`/isolated` instead: a small message protocol over a `MessagePort`, and a client that
rebuilds the same `PluginContext` inside the frame. A component written against
`PluginWidgetProps` or `PluginPageProps` runs in either place.

```ts
import { connectToHost } from '@wickermoney/plugin-sdk/isolated'

const host = await connectToHost()             // hello, port, init; applies the host's theme
const stop = host.observeSize(document.body)   // the host sets the frame height from this
render(<Widget ctx={host.ctx} size={host.getState().size!} />)

host.subscribe((change) => { /* theme, locale, props, route, focus-in */ })
```

`observeSize` reports the element's height on a `ResizeObserver` and also re-reads it
every 250 ms, sending a `resize` only when the height changed. The polling is what
sizes a frame that is below the fold: Chromium does not run a cross-origin frame's
rendering updates while it is off screen, so `ResizeObserver` alone never fires there
and the frame would stay at the host's minimum height until scrolled into view. It also
works where there is no `ResizeObserver`. It returns a function that stops both; call it
when the element goes away.

A manifest marks a plugin as built for this runtime with `isolated: true`. That is a
declaration of what the plugin was built for, not a grant: it can only move a plugin
towards isolation, and the host decides which runtime a plugin gets. A plugin the
image did not ship always gets the frame, whatever the flag says. The flag is
optional, and an existing manifest without it loads exactly as before.

Protocol version 1. After a one-time window handshake (the frame says `wm.hello`; the
host answers `wm.connect` with a transferred port, or `wm.refuse`), everything travels
on the port:

| Direction | Message | Purpose |
|---|---|---|
| frame to host | `ready` | The port is live; the host answers `init` |
| frame to host | `request` / `cancel` | `GET`, `POST`, `PUT` or `DELETE` of a path relative to the API root, with an optional `cache` mode; `cancel` for an aborted call |
| frame to host | `navigate` | Go to an in-app path |
| frame to host | `resize` | The content height in CSS pixels; the host owns the width |
| frame to host | `modal` | A page's modal dialog opened or closed (`open`); ignored from a widget, rate limited |
| frame to host | `focus-out` | Focus left past the last (`next`) or before the first (`previous`) element |
| frame to host | `notify` | Show a toast (`level`, `message`); needs the `notify` permission (see "Notifications") |
| frame to host | `download` | Save a file (`filename`, `mime`, `data` as a transferred `ArrayBuffer`); bundled plugins only, from a click or key press (see "Saving a file") |
| host to frame | `init` | Plugin id, widget or page, session, locale, theme, size and range, first path |
| host to frame | `response` | The JSON value, or an error: `code`, `message`, optional `status` and `issues` |
| host to frame | `theme`, `locale`, `props`, `route` | Updates after `init` |
| host to frame | `modal-layout` | The frame is lifted (or put back) and where its page sits in the lifted layer (`x`, `y`, `width`) |
| host to frame | `focus-in` | Move focus to the frame's first or last focusable element |
| host to frame | `closing` | Best effort: the host is about to take the frame down; give back what you hold (see "Closing") |

What differs from the in-realm `ctx.api`:

- `RequestInit` is narrowed to `signal` and `cache`. Headers and credentials are the
  host's to set; any other option is refused with `invalid_request` rather than
  silently dropped.
- A failed call rejects with `PluginApiError`, which has the same `status`, `code` and
  `issues` as the host's own `ApiError` (`status` is `0` when there was no HTTP response),
  so `formErrorsFrom` and existing `catch` blocks work unchanged. An aborted call has
  `name === 'AbortError'`.
- There is no `localStorage`, cookie or network of its own in the frame. A widget frame
  clips overlays, so a widget that needs a dialog should `navigate` to its page, whose
  frame is full height. A page's modal `<dialog>` (opened with `showModal()`) is lifted over
  the window by the host while it is open (`modal`, `modal-layout`, in the table above); nothing in the
  plugin has to ask. Protocol 1 has no host-rendered dialog.
- A `<form>` works: the frame has no `allow-forms`, so the runtime dispatches `submit` itself
  on a submit-button click or Enter. Nothing is navigated.

The host must run `parsePluginMessage` on every message a frame sends and identify the
frame by the `MessagePort` and `event.source`, never by `event.origin` (which is
`"null"` for a sandboxed frame). Unknown message types are ignored by both sides, so
adding one is not a version bump.

### Notifications

A plugin in a frame can raise a toast with `ctx.notify?.(level, message)`, where `level` is
`'info' | 'success' | 'warning' | 'error'`. It needs the `notify` permission: declare
`permissions: ['notify']` in the manifest. A plugin without it is answered with `grant_denied`
(the broker also keeps counting it as a strike), so the call does nothing. `ctx.notify` is
fire and forget: no promise, no callback, no link. `host.notify(level, message)` is the same
call as a promise, for a test or for code that wants to know the refusal.

What the host does with it (the limits are the host's, not the SDK's, and may be tightened):

- **Plain text only.** Control characters, newlines (to a space) and bidirectional overrides are
  stripped; markup is shown as the characters it is. At most **200 characters** are accepted
  (`invalid_request` otherwise; `MAX_NOTIFY_LENGTH`, 500, is only what the validator parses).
- **Named, so it cannot pass for the host.** The toast reads `<plugin name> plugin: <text>`, with
  the name from the manifest, never from the message.
- **Rate limited.** 3 in a burst and then one every 3.3 seconds per frame, and the same text at
  most once every 30 seconds. A dropped one is answered `request_failed` with status 429 and
  counts as a strike toward the connection being cut. At most **two** toasts of one plugin are
  showing at once: a third replaces the oldest, and a plugin's toasts are withdrawn when its frame
  goes away. Toasts stay until the person closes them, like the host's own.
- It is an ordinary toast of the host's own stack: same queue, announcement and keyboard rules.
  A plugin cannot make its toast more prominent, add a button, or keep it past the person closing it.

### Saving a file

`host.download({ filename, mime, data })` (from `connectToHost` / `connectOverPort`) asks the host
to save a file the person asked for: a share image, a CSV, a PDF. It resolves with
`{ filename }`, the name the host used.

```ts
button.addEventListener('click', () => {
  void host.download({ filename: 'spending', mime: 'text/csv', data: bytes.buffer })
})
```

The frame has no way to download by itself (the sandbox has no `allow-downloads`, and that does
not change), so the host does it: it makes the Blob and the link in its own page and starts
the browser's download, then shows a toast "Saved <name> from <plugin>". What it checks, in order:

- **Who.** Only a plugin **bundled with the app**. Any other plugin is answered `grant_denied`
  and counts as a strike. There is no manifest field or permission that changes this.
- **A gesture.** Call it in the handler of the person's click or key press on a control in
  the frame; otherwise `gesture_required`. The host requires the browser's transient user
  activation and that this frame is the page's active element.
- **Type.** One of `DOWNLOAD_TYPES`: `text/plain` (txt), `text/csv` (csv), `application/json`
  (json), `image/png` (png), `image/jpeg` (jpg), `application/pdf` (pdf). Never HTML or SVG.
  Anything else is `file_type_not_allowed`.
- **Size.** At most `MAX_DOWNLOAD_BYTES` (5 MiB), else `file_too_large`.
- **Bytes.** PNG, JPEG and PDF must start with their magic bytes; text, CSV and JSON must be valid
  UTF-8 and JSON must parse; an HTML or SVG document labelled as text is refused too. Otherwise
  `file_invalid`.
- **Rate.** One file per 5 seconds per frame, else `rate_limited`.

The host takes only the base name you suggest, normalises it (NFKC), replaces anything unsafe,
caps its length, and **gives it the extension of the checked MIME type**, so `report.exe` with
`text/csv` is saved `report.csv`. The Blob URL is revoked after 30 seconds.

An older host answers `not_supported`. `data` is transferred, so the buffer is empty after the call.

**For a future non-bundled source.** The host's default gate is the activation check above.
Behind one switch the host also carries a stricter gate (also refuses within 5 seconds of the
person's input elsewhere in the page), which is not turned on. Allowing `download` for any plugin
that is not bundled, whatever the manifest source, is conditional on turning on that strict gate
or a confirm dialog first.

### Closing

The host sends `closing` before it takes a frame down, so a plugin can give back what it
holds on the server. Listen with `ctx.onClosing(listener)` (optional on `PluginContext`: only
a frame has it, so call it as `ctx.onClosing?.(...)`), or `subscribe` to the `closing` change.
Each `onClosing` listener runs once. Import CSV uses it to send `upload/abort`.

**It is best effort and a plugin must not depend on it.** The host sends the message and
removes the frame's element in the same task, so delivery is not promised: in Chromium, Import CSV's
`upload/abort` did reach the server when the person left through the app's navigation (the browser
check measures it), but a closed tab, a crash or another browser may not run the frame again. Where the frame is still
alive (the host rebuilding a connection, a retry), the host keeps answering `request` and
`cancel` for one second after sending it, and nothing else: no `navigate`, `notify`, `download`
or `modal`. Anything a plugin holds on the server must also be released another way: an expiry,
and a limit that replaces the oldest instead of refusing (Import CSV's staged uploads do both).

## Two rules that fail at runtime, not build time

1. **The remote entry must be an ES module.** The host loads remotes with a
   dynamic `import()`. A remote built as a classic script fails when each widget
   mounts, with *"Cannot use import statement outside a module"*.
2. **Inject CSS; don't import it for its side effect.** A remote has no HTML
   document, so the host never requests the stylesheet the bundler emits. Import
   the CSS as text and adopt it instead:

   ```ts
   import { adoptPluginStyles } from '@wickermoney/plugin-sdk/runtime'
   import css from './widget.css?inline'

   adoptPluginStyles('example.cash-runway', css)
   ```

   This is not a style sandbox. Scope your selectors under a class your plugin
   owns.

## Trust model

Where a plugin's UI runs decides what it can do.

| Plugin | UI runs in | What contains it |
| --- | --- | --- |
| Bundled (Insights, Spending Trends, Upcoming, Forecast, Debt payoff, Budgets, Import CSV, Reports: every one today) | A sandboxed frame | The sandbox and the host's broker (below) |
| A bundled plugin the host lists for the page (**none today**) | **The app's own page** | Nothing: fully trusted, in the host's origin, with the signed-in user's session. `requiredTables`, the `x-wickermoney-plugin` header and the checks in `ctx.api` are developer feedback there, not a boundary |
| Third-party (a manifest the operator added) | A sandboxed frame, **always** | The sandbox and the broker |

Which row a plugin is in is decided by the host, never by the manifest. In-page
mode is a host-internal list of bundled plugin ids, and it is empty today: no
bundled plugin runs in the app's own page. The host still has the code to run a
listed plugin there, so the row is not gone, only unused. `isolated: true` can
only move a plugin towards the frame. A manifest cannot ask for the page, and a
plugin whose `remoteEntry` is not served by the host has no path into it.

### What the frame gives you, and what it takes away

In a frame your code has no cookies, `localStorage`, IndexedDB, host DOM, or
network of its own. It talks to the host over the
[isolated runtime](#isolated-runtime-experimental), and the host answers a
request only if it is a `GET` of a core route for a table your manifest lists in
`requiredTables`, or a call to your own `/p/<id>/` routes (a third-party plugin has none). The server then holds
the request to a token that carries only those grants. Nothing else is
reachable, including sign-in, the data export and other plugins.

### What a third-party plugin can do

- **Read the core aggregates it is granted.** Eight read-only `GET /api/v1/core/*`
  routes, each needing the tables listed in the manifest.
- **Nothing server-side.** No endpoints, no exporters, no scheduled work and no
  storage of its own (a server half is first-party only, because the per-plugin
  database role is a guardrail and not a sandbox). A manifest that asks for
  `contributes.endpoints` or `contributes.exporters` is refused, with a reason.
- **No write.** A `write` grant on a core table has no route it can use.
- **No file saving.** `download` is for bundled plugins only; it is refused with `grant_denied`.
- **One permission, `notify`.** It lets the plugin raise short text toasts (see
  [Notifications](#notifications)). `network:outbound` and `schedule:daily` are reserved,
  not implemented, and a manifest that declares either is refused.
- **Themes, as data.** `contributes.themes` takes validated `--wm-` tokens (no CSS, no
  `url()`), which the host validates again and applies as custom properties. It gives
  the plugin no way to restyle anything else.

### Integrity pin

A plugin the image did not ship, and any plugin served from another origin,
must pin its build with the manifest's `integrity` field: Subresource Integrity
values keyed by path relative to the directory of `remoteEntry`.

```json
"remoteEntry": "https://plugins.example.com/cash-runway/remoteEntry.js",
"integrity": {
  "remoteEntry.js": "sha384-...",
  "assets/RunwayWidget-1a2b3c.js": "sha384-..."
}
```

The host has the browser check each listed file before the plugin runs
(`<link rel=modulepreload integrity=...>`), and a file whose bytes differ is not
loaded; the widget shows the reason. Limits, because a pin is easy to
over-trust:

- **List every file of the build.** Only listed files are verified. A file the
  entry loads that you did not list loads unchecked. A pin that does not list the
  entry file is refused.
- **Stylesheets are not covered.**
- **The hash is only as good as its source.** Take it from the build you
  reviewed, not from the server that will serve it. A manifest fetched from the
  same place as the code proves nothing.
- **It does not say the code is safe**, only that it is the code you pinned.
- **The remote origin must send CORS headers**
  (`Access-Control-Allow-Origin`), because the frame fetches in CORS mode.
- Tested in Chromium 141 only.

Generate the values from the built files:

```bash
openssl dgst -sha384 -binary assets/RunwayWidget-1a2b3c.js | openssl base64 -A | sed 's/^/sha384-/'
```

```powershell
$hex = (Get-FileHash -Algorithm SHA384 'assets\RunwayWidget-1a2b3c.js').Hash
'sha384-' + [Convert]::ToBase64String([byte[]]($hex -split '(?<=\G..)(?=.)' | ForEach-Object { [Convert]::ToByte($_, 16) }))
```

### What this does not give you

- There is **no install flow, no catalog and no signing**. An operator copies the
  manifest into the directory named by `PLUGIN_MANIFEST_DIR`, lists the origin in
  `PLUGIN_REMOTE_ORIGINS`, restarts the API and switches the plugin on.
- The sandbox has **known gaps** in Chromium 141: `<link rel=prerender>` and
  WebRTC reach an address the plugin chooses and can carry what it holds (the
  user's email and id, and what its grants allow it to read), and a sandboxed
  frame can navigate itself to a URL on the app's own origin (no credentials
  in Chromium 141; WebKitGTK 2.52 sent a `SameSite=Strict` cookie). Firefox and
  Safari were not tested. See
  [SECURITY.md](https://github.com/WickerMoney/wicker-money/blob/main/SECURITY.md)
  for the full statement. Admission control (the operator choosing what to pin)
  is the backstop, so only add a plugin you have read.
- The broker and token path have not had an independent security review, and
  every bundled plugin's UI uses them too.
- A bundled plugin's grants can be wide, and the frame is held to them, not made
  small by them. Debt payoff reads `accounts`, `transactions`, `transaction_splits`,
  `categories` and `recurring_items` (with the recurring tables that come with it), and
  Reports reads `transactions`, `transaction_splits`, `categories`, `accounts` and
  `recurring_items`, the widest read surface of a bundled plugin. All of it is
  read-only: neither can write a `core` table, and each writes only its own tables.
  Those reads are done by the plugin's server code under its per-plugin database role
  (a guardrail, not a sandbox), and the frame gets what the plugin's own routes return
  (merchant names and amounts, for instance) plus the core aggregates its grants allow.
- `download` is for bundled plugins only, and its click check has a limit. The host
  checks the browser's transient user activation and that the plugin's frame is the
  page's active element, which does not say which frame was clicked. A bundled frame
  that waits for a click elsewhere on the page and asks within the activation window
  (about 5 seconds) can still save a file. The type, size, bytes, rate and file name are
  checked either way. A stricter check is built and not turned on.
- The frame holds your plugin to its grants and its own routes, and nothing makes
  that code harmless inside them. A bundled plugin's frame can call every route of
  its own plugin, so it can change that plugin's data (Budgets its budgets, Import
  CSV analyze, import and undo imports); a third-party plugin has no routes of its
  own to call.
- The owner's consent step before a third-party plugin is switched on is in the
  Settings page only; a request sent straight to the API does not ask.
- `requiredTables` is a **declaration** for your UI code, and what the grant
  holds the broker and server to. Declare it honestly.

## Server-side code

Only bundled plugins may contribute server endpoints (`contributes.endpoints`).
The host has no sandbox for third-party server code yet. Third-party plugins are
UI-only and use core endpoints through `ctx.api`. Bundled plugins are trusted
as much as the API itself; the one thing that is enforced for them is the
database: every query runs under the plugin's own PostgreSQL role.

`/server` is the contract between the host and a bundled plugin's `register`
function. It is dependency-free (no Zod) and has no runtime cost beyond two
small values.

```ts
import {
  PluginRouteError, isUuid,
  type RegisterRoute, type RunAsPlugin,
} from '@wickermoney/plugin-sdk/server'

export function registerRoutes(deps: { route: RegisterRoute; runAsPlugin: RunAsPlugin }): void {
  deps.route('GET', '/things/:id', async ({ userId, params }) => {
    if (!isUuid(params['id'])) throw new PluginRouteError('id must be a thing id.', 400, 'bad_id')
    return deps.runAsPlugin(userId, (q) => q`SELECT id, name FROM things WHERE id = ${params['id']}`)
  })
}
```

- **`PluginRouteError(message, statusCode, code, issues?)`** is how a handler
  refuses a request the person can fix. The host answers with that status and
  code and shows `message`, so it must be safe to display. `issues` is a list
  of `{ path, message }` so a form can show each problem by its field. Any
  other thrown error is a bug: it is logged and answered with a generic 500.
  The host recognises an error by its `statusCode` and `code`, so a subclass
  (to add defaults or helpers) works too.
- **`isUuid(value)`** is the one UUID rule. It accepts the canonical
  hyphenated form in either case with a valid RFC 9562 version (1 to 8) and
  variant, plus the nil and max UUIDs. It refuses braces, `urn:uuid:`, missing
  hyphens and anything that is not a string. Every id PostgreSQL generates
  passes. Check ids with it before they reach a `uuid` column, which would
  otherwise fail as a 500.
- **`RouteContext`**, **`RegisterRoute`**, **`Query`** and **`RunAsPlugin`**
  are the request input, the route registrar, the tagged-template query runner
  and the transaction wrapper the host provides.
- **`RuleForMatching`**, **`ConditionForMatching`** and **`RuleSubject`**
  describe the category rules the host loads and matches on a plugin's behalf.

## Related

- [`@wickermoney/ui-kit`](https://www.npmjs.com/package/@wickermoney/ui-kit):
  the host's components and design tokens, so a plugin looks native.
- [Writing a plugin](https://github.com/WickerMoney/wicker-money#writing-a-plugin)
  in the main repo README.
- The bundled plugins in
  [`plugins/`](https://github.com/WickerMoney/wicker-money/tree/main/plugins)
  are working examples.

## License

[Apache-2.0](./LICENSE). The Wicker Money application is licensed separately
(AGPL-3.0); see the [main repository](https://github.com/WickerMoney/wicker-money).
