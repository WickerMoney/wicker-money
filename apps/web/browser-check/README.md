# Isolated plugin browser check

Drives a real Chromium against the real API and the built web app, with a
fixture plugin that tries to break out of its frame.

```
pnpm build                                  # apps/web/dist must exist
TEST_ADMIN_DATABASE_URL=... pnpm --filter @wickermoney/web test:browser
```

It needs a PostgreSQL test database (the `TEST_*` variables the integration
tests use), a Chromium (`CHROMIUM_PATH`, default `/opt/pw-browsers/chromium`) and
`playwright-core` (`PLAYWRIGHT_CORE`, default the `playwright-core` package).
It does not download a browser. Set `BROWSER_CHECK_OUT=file.json` to keep the
report, including the frame-per-widget measurements.

Widget frames start when their card nears the viewport (`DEVELOPMENT.md`, "Isolated plugin frames"), so a check
that needs every frame at load must put every card in view. Here the fixture's widgets are the first cards on the
page and `evalViolations.ts` uses a 4000 px tall window; a check that fails to find a frame is a layout change, not
a flake. The `per-widget n=6` timing waits for all six frames, so it now includes the 2.5 s the host holds frames that
are only near the viewport at load. `lazyFrames.ts` checks the lazy start itself and measures it.

It is not part of `pnpm test`: CI has no browser, and the timing numbers vary
by machine. The fixture is not a plugin to copy.

## Insights check

`insights.ts` is the same idea for a real plugin. It runs the API against the
seeded development database (`pnpm migrate`, then `pnpm --filter
@wickermoney/api seed`), signs in as the `hero` persona and drives the real
dashboard with Insights in the page and then in a frame (it puts the plugin's id
in or out of `IN_REALM_PLUGIN_IDS` for the run, so one build serves both).

```
pnpm build
cd apps/api
AXE_PATH=/path/to/axe.min.js npx tsx --env-file=../../.env ../web/browser-check/insights.ts
```

It checks widget sizes (`sm` to `full`) at desktop and phone width, the theme
switch through the app's own control, clipped tooltips, the "Show as table" view,
the loading status region, axe, Tab order and, for a frame, what a frame below
the fold does. It also measures time to the first and last chart, heap, process
memory and the bytes each frame loads, alternating the two runtimes sample by
sample. `ONLY=measure` or `ONLY=check` runs half of it, `MODES=isolated` one
runtime, `SAMPLES=n` sets the number of timing samples, `INSIGHTS_WIDGETS=1` keeps
only the first widget (to price the second frame), `SHOTS_DIR` keeps screenshots.
`AXE_PATH` is not a dependency of the repo; install `axe-core` anywhere and point
at its `axe.min.js`.

## Page frame check (`forecast.ts`)

`forecast.ts` checks a plugin page in a frame, with the Forecast page, against the seeded `household` persona (same setup
and run command as the Insights check: from `apps/api`, `npx tsx --env-file=../../.env ../web/browser-check/forecast.ts`).
`ONLY=load,size,route,drawer,a11y,visual,focus,measure` runs some groups. It checks that the frame is titled, sandboxed and
makes only the granted read; that it is as tall as its content at desktop, laptop and phone width, follows a content change
and a window resize, and that the host page scrolls to a focused control low in the frame; deep links, a path under the page,
back and forward, `ctx.navigate` from the frame and the tab title; the phone drawer (the page behind it is inert); one `main`
(the host's), one `h1` (the frame's), axe on the host and the frame with the page-level rules named in the decision record,
the live regions in the frame's accessibility tree; the frame canvas and the theme switch; every frame of a load sampled for a
flash of the other scheme; the Tab and Shift+Tab sequence against the in-realm page; and time, memory and bytes against the
in-realm page, alternating (`SAMPLES`, `MODES=in-realm` with `WEB_DIST_DIR` for an earlier build).

## Debt payoff check (`debtPayoff.ts`)

`debtPayoff.ts` checks the Debt payoff page and widget in frames, with the writes and the dialogs (same setup and run command
as the Forecast check). `ONLY=load,writes,dialog,a11y,visual,measure` runs some groups. `writes` drives every write through
the broker (create and update with `extraPayment`, the "In plan" switch as `PUT`, archive, delete, the shared extra in the
settings, a field error from the server, the 50-debt limit) and records each request's method, path, body size and status.
`dialog` opens the dialog with the window scrolled down a 2 900 px frame and checks that the window does not move, that the
dialog fills the window and the page stays where it was, scroll lock, Tab and Shift+Tab, Escape, a click on the backdrop,
focus return, the theme switch, a resize and leaving with the dialog open, then the same at phone width. `a11y` runs axe on the
host and the frame (and with the dialog open), the Tab order against the in-realm page, and the live regions. `perdebt` drives the per-debt page: arriving from "Your debts" (focus on `<main>`, tab title, frame height, one frame document per
visit), back and forward, a deep link, an unknown or malformed id, an archived and a deferred debt, the "Put $X here" calculator
(monthly and one-time, a past date, a date past the limit, the `busy` button, the live region), the edit and remove dialogs from
this page, Tab order, axe and phone width. `BROWSER_CHECK_PORT` sets the first API port (it takes the next free one up) so two runs
can share a machine. `measure` is the
alternating before/after as in the Forecast check; its RSS counts every Chromium on the machine, so it is only meaningful on a
quiet one. The hostile suite's page-frame phase covers what a page that lies about `modal` can do.

## Reports check (`reports.ts`)

`reports.ts` checks the Reports page in a frame against the seeded `hero` persona (same setup and run command as the Forecast
check: from `apps/api`, `npx tsx --env-file=../../.env ../web/browser-check/reports.ts`; it needs a migrated and seeded
database and a local `.env` that is never committed). `ONLY=load,keyboard,writes,size,a11y,measure` runs some groups.
`load` checks the frame (titled, sandboxed, one h1) and that the frame asks only for reads in its own namespace. `keyboard`
drives the page without a pointer: Tab through the views and the period, Enter and the arrow keys, a custom range typed with a
refusal on the field and then accepted, and a slow report (a delayed route) to see that the controls are `aria-disabled` and
not `disabled`, that a second change is cancelled and announced, and that focus never moves. `writes` saves a role and an
alias through the broker, makes a duplicate be refused, and compares the persona's roles and aliases before and after, so the
check leaves nothing behind. `size` measures the frame against its content on every view at desktop, laptop, phone and 320 px,
and the time the host takes to follow a change of view or a resize. `a11y` runs axe on the host and the frame, light and dark,
on every view, at desktop and phone width, and with field errors showing. `measure` is time to the first figures, requests,
frame heap and the bytes the plugin loads (there is no in-page run to compare with).

## Budgets check (`budgets.ts`)

`budgets.ts` checks the Budgets page and its "Budget breakdown" widget in frames (same setup and run command as the Forecast
check; it makes its own marked lines, windows and allowances, a throwaway category and a throwaway checking account, removes
them, and compares the persona's data before and after). `ONLY=load,nav,forms,refresh,alerts,size,a11y,visual,measure` runs some
groups. `nav` clicks "Previous" 20 times 30 ms apart and holds Enter on it, and expects one month request and no "sending
requests too fast". `forms` adds a line, a window and an allowance through the broker, saves the plan field with Enter, and
deletes the category behind the page's back so the server refuses the window: focus must land on the invalid field and the host
must scroll to it, and the server's refusal of an overlapping window (no field owns it) must focus the form's own error, in view, with axe clean.
`refresh` adds a category and a checking account behind the open page and expects both after the frame is hidden and shown again, with one read
of each and no month read. `alerts` checks that a failed remove and "Start this month" show their message in their own section, inside
the window. `size` checks that the frame is as tall as its document at 1440, 1024 and 390 px and follows a month change and a
resize. `a11y` runs axe on the host, the page frame and the widget frame, light and dark, and that the three tables are captioned (the frame document leaves out
`landmark-one-main`, `page-has-heading-one` and `region`, ADR 0014). `measure` alternates in-realm and isolated for the time to
the first table row, memory and bytes. `WEB_DIST_DIR` runs the same checks against an earlier build, which is how the 429, the
19 px and the off-screen alert were shown on the build before this change.

## Import CSV check

`importCsv.ts` drives the Import CSV page through its frame against the real API (a fresh API process per group, so the
staging store starts empty), and measures it against the page as it shipped. It generates its files (a 30-row file, a
10,000-row file and a 100,000-row, 7.1 MB file) and undoes every import it makes. `ONLY=load,picker,small,big,midway,expiry,
switch,size,a11y,visual,measure` runs some groups. `picker` clicks the file input inside the frame (the chooser event), uses
the keyboard on it, and drops a file with Chromium's drag events on and beside the input. `big` chooses the file, maps while
it uploads, checks, pages the flagged rows and commits, and asserts the chunk sizes, at most 6 in flight, and no broker
refusal. `midway` and `expiry` fail a chunk once and for good, make the server lose the upload before the check and before
the import, and lose a commit's answer. `switch` chooses another file during an upload and leaves the page (in the frame the
abandoned upload is **not** given back; the check asserts that known gap so it flags when it is fixed). `size` checks the
frame height against the document at 1440, 1024 and 390 px, `a11y` runs axe (light and dark, four states, the frame without
ADR 0014's three rules), and `measure` alternates the page as it shipped (`BASE_DIST_DIR`, a build of the earlier tree), the new
page in the page and the new page in a frame for the time to the review and to the import being done, API heap, and frame
memory. Run it from `apps/api` on a freshly migrated and seeded database, with `NODE_OPTIONS=--expose-gc`.

## Themes check (`themes.ts`)

`themes.ts` checks the plugin themes in the account menu's switcher (`contributes.themes`) in Chromium against the real API
and the built web app. There is no bundled theme plugin, so it starts the API with `BUNDLED_PLUGINS` plus two **fixture**
manifests (`pluginOptions.bundled`, as the hostile suite does) that declare themes and nothing else: four themes in one
(light, dark, lengths only, and one that fails the contrast rule) and one in the other (same theme id as the first plugin's,
with a `var()` token). It signs in as a fresh person, promoted to owner through the admin connection so it can disable a plugin.

```
pnpm build
cd apps/api
TEST_ADMIN_DATABASE_URL=... TEST_DATABASE_URL=... AXE_PATH=/path/to/axe.min.js npx tsx ../web/browser-check/themes.ts
```

It checks the list and its marking, what an applied theme writes to the page (the root's `style` holds the tokens and
nothing else; no `<style>`, no stylesheet), that a plugin frame receives the theme, System with the OS in dark mode, a reload,
disabling the plugin on an open page (the list loses its themes at once, the app returns to the previous Light, Dark or
System choice; it waits 31 s for the registry's refetch interval), a hostile `GET /plugins` body (a theme with `url()` is
refused, nothing reaches the attacker's host), the keyboard (Tab order, Enter, Space, Escape, focus ring) and a 390 px phone
(the menu stays inside the window, buttons are at least 44 px tall). It runs axe in every state: System with the OS light and
dark, Light, Dark and each fixture theme, at desktop and phone width. The one theme that fails the contrast rule must show
colour-contrast findings and no other kind, and the menu must say so. `SHOTS_DIR` keeps screenshots, `BROWSER_CHECK_OUT` the report.
Run with `NODE_ENV` unset. The test database keeps the people it registers.

## Toast check

`toast.ts` checks the notification toast (ADR 0009) with no API or database: it
builds `toast-harness/` (the real `AppShell`, `app.css` and ui-kit, a stand-in
account menu and a long Transactions-like page) and drives Chromium over it at
desktop, 414 px and 360 px, light and dark.

```
AXE_PATH=/path/to/axe.min.js pnpm --filter @wickermoney/web test:toast
```

It runs axe with toasts of every kind showing, with the phone drawer open and
with a dialog open, and checks that the banner is the first child of `<main>`, is
in the flow, sticks under the phone bar and covers nothing at the top, that a
toast raised during a dialog is held until it closes, that `show()` leaves focus
alone and Escape gives it back, and that reduced motion removes the animation.
`SHOTS_DIR` keeps screenshots and `BROWSER_CHECK_OUT` the report. `AXE_PATH` is
not a dependency of the repo (see the Insights check).

## Toasts from real Transactions actions (`transactionsToast.ts`)

`toast.ts` raises toasts from a harness; this one raises them from the real Transactions page. It starts the API (built web
app) against the seeded database, signs in as `hero` and, at desktop, 390 px and 360 px in light and dark, changes a
category, saves the edit dialog with a long merchant name and deletes a row. It checks what each toast says (and that the
announcer carries the same words), that focus stays put, that a toast raised by the edit dialog arrives after the dialog
closed, that a delete offers Undo (ADR 0016) and Undo restores the row, that a late Undo (410) says so in place of the Undo toast, that nothing closes itself, that Escape closes a focused toast, that axe finds nothing it
did not find before the toast, and that Shift+Tab up the list with a full stack never leaves the focused control behind the
banner. It prints the real height of one toast and of the stack, per width (`BROWSER_CHECK_OUT=file.json` keeps them).

```
pnpm build && pnpm migrate && pnpm --filter @wickermoney/api seed
AXE_PATH=/path/to/axe.min.js pnpm --filter @wickermoney/web test:toast:pages
```

It changes the seeded data (edits and deletes rows of `hero`), so reseed with `seed:reset` to run it again from the same
state. Run it from the repo root with the `.env` the Insights check uses; `SHOTS_DIR=dir` keeps screenshots.

## Feedback check (`feedback.ts`)

`feedback.ts` checks the toasts that Accounts, Categories and Settings raise (ADR 0009) with no API or database. It
builds `feedback-harness/` (the real `AppShell`, the real pages, `app.css` and ui-kit, a stand-in account menu and a fake
sign-in) and answers the API itself with Playwright route handlers, so the page's own handlers raise a real toast through
the real provider, banner and announcer. At desktop and 390 px, light and dark, it raises a toast from the safe-to-spend
checkbox and from a refusal of it, from disabling a category, and from the time zone, a plugin switch, a role change and
the export (after its password dialog has closed). For each it checks the text, that it is announced once in the banner
and that the old page banner is empty; it runs axe with the toasts showing, presses Escape on a toast, and reports where
keyboard focus is afterwards (the time zone Save button disables itself, which used to send focus to the page).

```
AXE_PATH=/path/to/axe.min.js pnpm --filter @wickermoney/web test:feedback
```

`SHOTS_DIR` keeps screenshots and `BROWSER_CHECK_OUT` the report. The table controls on these pages are disabled
while a request runs, which sends focus to `<body>` in Chromium; the check records that for the safe-to-spend
checkbox as a note rather than a failure.

## Lazy frames (`lazyFrames.ts`)

`MODE=check` (default) drives the seeded dashboard (as for the Insights check) and verifies that a frame below the
fold has no iframe at load and a placeholder in its place, that the placeholder is not a live region and Tab never
rests on it, that scrolling to the bottom starts every frame and scrolling back keeps them, and that a tall window or
a browser without `IntersectionObserver` starts every frame at load. `MODE=measure` alternates two builds
(`WEB_DIST_DIR_BEFORE`, `WEB_DIST_DIR_AFTER`) and prints the median of `SAMPLES` runs: time to the first widget, time
to the widgets in the first screen, iframes and browser memory (proportional set size of the browser's process tree)
at load and after scrolling to the bottom. `VIEWPORT=390x844` runs it at phone size. Run it from `apps/api` with
`DATABASE_URL` pointing at the seeded database.

## Hostile plugin suite (`hostile/`)

`pnpm --filter @wickermoney/web test:hostile` runs a plugin that is written to misbehave
(`hostile/fixture/Hostile.tsx`) against the real API and Chromium, next to a harmless neighbour frame, and judges every
attempt from evidence the plugin cannot forge: what a server on another origin received (HTTP, bare TCP and UDP), what the
API received (auth kind, status and a marker the fixture puts on every URL it builds), and what the browser logged
(content security policy violations, console, failed requests, new windows, and the net log for DNS).

- `specs.ts` is the table of attempts the browser must stop, with the mechanism it has to name.
- `run.ts` holds the phases: setup, credentials, blocked, broker, malformed, flood, spoof, navigation, residual, tokens and
  lifecycle. `ONLY=broker,flood pnpm --filter @wickermoney/web test:hostile` runs some while iterating.
- The channels the policy does not govern are **pinned** in `RESIDUAL_PINNED`. A browser upgrade that closes one, or opens
  another, fails the suite so the change is noticed and the ADR 0005 table is updated.
- A call made over the DevTools protocol may `eval` where a page may not, so attempts that depend on the policy run from a
  timer inside the page.

The `pageframe` phase tries what is new for a page: a 100 000 px height request, a fixed full-size overlay and the host's own
messages sent by the frame. The eval-violation check also opens the Forecast page.

## Eval-violation check (`hostile/evalViolations.ts`)

The hostile fixture evals on purpose; this is the check that the code Wicker Money ships does not. `test:hostile` runs it
last. It starts the API with the bundled plugins only (no fixture), loads the dashboard with Insights and Spending Trends in
their frames, and fails on any `securitypolicyviolation` event with `blockedURI` `eval`, or any other CSP violation, from the
page or any frame. It also fails when a widget's frame or chunk never loaded, and a canary (an `eval` from a timer in each
frame) must be seen, so a broken recorder cannot read as a clean page. `EVAL_VIOLATIONS_OUT=file.json` keeps the evidence,
with the script, line and column of each violation. The cause it was written for is zod 4's `new Function("")` probe; see
`src/configureZod.ts`.

## Remote-origin check (`hostile/remote.ts`)

`test:hostile` runs it after the hostile suite. It serves a real federated build over https from a second origin (a throwaway
self-signed certificate, so it needs `openssl`), allowlists that origin, lists the build as a third-party plugin with an
integrity pin, and drives Chromium: a build that matches its pin loads in the frame and only there; a changed chunk and a
changed entry are refused before any of their code runs; an origin that is not allowlisted is blocked and receives no request;
and crafted manifests (server code, `isolated: false`, no pin, an origin that is not allowlisted) are refused or still isolated.
A frame opened by hand with no pin is covered by the unit tests (`src/frame/verifyPinnedFiles.test.ts`), because the browser only
reaches that check after the host handshake.

## Button check

`buttons.ts` checks the ui-kit buttons (default, primary, danger, icon, disabled) with no API, database or build: it loads
`tokens.css`, `components.css` and `app.css` into a static page of the real button markup and, at 561 px and desktop in light
and dark, hovers each button, computes the contrast of the colours the browser resolved, and runs axe with the pointer on it
and with keyboard focus on it. It guards the cascade between `.wm-btn:hover` and the variant rules.

```
cd apps/api
AXE_PATH=/path/to/axe.min.js npx tsx ../web/browser-check/buttons.ts
```

`BROWSER_CHECK_OUT` keeps the report, including the measured ratios.
