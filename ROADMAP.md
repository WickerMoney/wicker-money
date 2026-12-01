# Roadmap

Wicker Money is pre-1.0 and has a single maintainer. This is direction, not a
promise: items move, shrink or disappear, and there are no dates.

**Now** is what the next release is working toward. The current release is
`v0.9.0`; see `CHANGELOG.md` for what each tag contains.

## Shipped

| Milestone | What it added |
|---|---|
| M1 | Auth and ledger: users, accounts, categories, rules, transactions, splits, all under row-level security |
| M2 | The shell and the first plugin: Module Federation host, dashboard widgets from plugins, scoped plugin client |
| M3 | Import and categorization: CSV import, category rules with preview, triage tools |
| M4 (`v0.1.0`) | Release readiness and brand identity: self-hosting quickstart, published container image and `plugin-sdk`/`ui-kit`, first-run hardening, `semimonthly` recurrence, the `--wm-` design-token rename, the theme switcher, and a real brand accent and chart palette derived from the logo |
| `v0.9.0` | Debt payoff, Reports and Undo: Debt payoff gains a Custom order (a third strategy, set with Move up and Move down), lump sums with a what-if, a page for each debt with a "Put money here" calculator, and a balance estimated from the payments recorded in a category or a recurring bill; a new Reports plugin (a period summary, merchants, largest purchases, Setup, and a Share view that saves a 1080 by 1920 card with no dollar amounts unless chosen); deleting a transaction offers Undo for 10 minutes (`UNDO_TTL_SECONDS`); plugin themes (`contributes.themes` in the manifest, listed in the theme switcher) and three protocol additions (a bundled plugin can ask the host to save a file with `download`, `ctx.notify` with the `notify` permission, and a `closing` message); an Import CSV `begin` replaces the oldest staged upload instead of refusing; the unused merchant trigram index is dropped; Budgets and Import CSV focus and overlap fixes; the README screenshots retaken and ten more end-to-end specs; migrations 036 to 041, each with a `down`; Debt payoff and Reports read more core tables (read-only) |
| `v0.8.0` | Budgets and Import CSV in frames, and focus that follows the page: the Budgets page and its dashboard widget, and the Import CSV page, run in sandboxed frames; Import CSV sends its file to the API in pieces (a staged upload, `upload/begin`, `chunk`, `finish` and `abort`) while the person maps the columns, so a frame can import a file of up to 8 MB; Tab and Shift+Tab hand focus across plugin frames at once, buttons, switches and checkboxes keep focus while their request runs (a `busy` prop and `guardBusy` in `@wickermoney/ui-kit`, additive), Escape in the phone navigation drawer returns focus to the Menu button, and the plugin frame's start-up downloads about 90 kB less; the ui-kit also publishes `--wm-toast-height` (experimental); the Recurring page's "Did these land?" panel lists late and missed items with a Find payment button (a `missed` list on each recurring item, additive) and folds dismissed suggestions away, and Find payment looks 30 days either side of a due date; no migration and no SDK change |
| `v0.7.0` | Daily use, load limits and the next plugins in frames: every action on Transactions, Recurring, Accounts, Categories and Settings says what it did in a notification toast (no Undo, nothing closes itself), the Transactions recurring column is a Link button with an inline picker, Upcoming, Forecast (the first page in a frame) and Debt payoff run in sandboxed frames (dialogs and forms included, so only Budgets and Import CSV remain in the app's own page), plugin frames start when they scroll into view, Debt payoff can leave a debt out of the plan, give one debt an extra amount, defer a loan, apply a promotional rate and compound per debt (migrations 034 and 035), a per-user API rate limit that is on by default, a limit on concurrent CSV imports, `pnpm dev` serving frames through the API, the `@wickermoney/ui-kit` toast (experimental) and two additive protocol messages in `plugin-sdk/isolated`, and the first end-to-end smoke specs |
| `v0.6.1` | A patch on `v0.6.0`: an owner confirms in Settings before switching on a third-party plugin (the dialog names its origin and granted tables and repeats the known gaps), the Transactions table and its row actions fit narrower windows, the `Origin-Agent-Cluster` console warning and the DevTools "blocks the use of `eval`" issue for the plugin frame are gone, migration 033 gives the account lines policy the per-statement user lookup, and the frame egress spike is recorded (no control closes the gaps in Chromium 141) |
| `v0.6.0` | UI plugin isolation and owner tooling: a sandboxed frame for plugin UI (Insights and Spending Trends now run in one), plugin-scoped tokens with default-deny routes, an integrity pin and an operator manifest directory for third-party plugins (experimental, no install flow), a hostile-plugin suite in CI, a password-confirmed data export, a Settings danger zone (erase my data, erase this instance), owners changing roles from People, the debt payoff plugin, configurable pool and statement limits with a 100,000-row import cap and paged analyze, merchant and amount sort indexes, lazy core pages and compressed responses, an accessibility sweep, and the API integration suite in CI |
| `v0.5.0` | Plugin platform hardening and account allowances: `plugin-sdk/server` (the host-to-plugin contract in one place), SDK stability tiers and shared `addDays` / `addMonths`, one shared read for dashboard widgets, one data load for recurring matches, `BOOTSTRAP_OWNER_EMAIL`, account allowances on Budgets (a monthly amount against one checking account, with rollover), an honest account of the plugin trust boundary, add and edit forms in the shared dialog, and a lint on `sql.raw` |
| `v0.4.2` | Phone layouts and UI cleanup: a navigation drawer, card layouts for Transactions, Accounts, Recurring and Categories, collapsible Categories and Rules, icon row actions, charts and budget tiles that fit narrow screens. Also the `:edge` image from `main` |
| `v0.4.1` | Two starter categories: Memberships (Subscriptions, everyone's base set) and Domains / web hosting (Technology, with the tech setup question) |
| `v0.4.0` | The plugin manager: owners turn plugins on and off from Settings, applied live, with data kept. Owner and member roles (only the first account is an owner). Matching from the Transactions page and dismissing a suggestion, plus seed data that shows matching. Form errors shown on the field they are about, with structured `issues` from the API |
| `v0.3.0` | Recurring items, the fast follow: paid / landed matching (suggested matches to confirm, per-occurrence skip, move and amount, late occurrences carried forward on matched items), so "Until payday" and the forecast stop counting what already arrived. Also budget windows (one amount for one category across a date range, such as holiday gifts from October 1 to December 25) and a shared exact-money module in `plugin-sdk` (`/money`) |
| `v0.2.1` | Recurring items, Phase B: a Forecast page (bundled plugin) showing each account's projected daily balance from its recurring items over 30/60/90 days, 6 months or to year end. It has a step chart with zero and buffer lines, a first-breach banner, stat tiles, and what moves the line. Also a time zone setting, with the browser's zone taken at sign-up |
| `v0.2.0` | Recurring items, Phase A: a Recurring page for income, bills, debt payments and transfers (items plus per-account legs), the "Until payday" dashboard widget with per-account shortfall warnings and a choice of which accounts count toward safe to spend, buffers editable on the Accounts page, the `plugin-sdk` recurrence module, and transfer `externalId` for duplicate-safe imports |

## Now

After `v0.9.0`:

- Close what the `:edge` soak and the real-device pass turn up. Firefox, Safari,
  a screen reader, a real phone and arm64 have not been checked for the frame
  work or the toasts, nor for the Import CSV and Budgets frames, the staged
  upload, or the focus hand-off and busy-control changes, and now also not for
  the new frame pages (Reports, the per-debt page), the Share card and its file
  download, Undo, or plugin themes.
- Close the known gaps in the plugin frame, which the frame's content security
  policy does not cover in Chromium. The spike found no header, `allow` value or
  CSP directive that closes prerender or WebRTC in Chromium 141 (see
  `SECURITY.md`), so they stay documented. What is left is to re-test when a
  browser ships a control (the CSP `webrtc` directive is only a draft), and to
  stop the frame navigating itself to the app's origin once the server knows the
  address the browser used.

## Next

- Deep amount-sorted pages in the ledger and merchant search, which the sort
  indexes do not speed up (about 65 ms and 130 to 165 ms on the largest
  synthetic ledger measured). 0.9.0 changed neither: a trigram index cannot help
  merchant search under row-level security, so migration 038 dropped it, and a
  different approach is still undecided.
- More end-to-end tests of the app's user flows in a browser, beyond the 20
  specs in `e2e/` (ten smoke specs and ten for Debt payoff, Reports, Undo and a
  large CSV import). They are not part of CI and have not yet run under Docker
  (the new ten were run against the built app on a local database), so the first
  real run on the homelab may need fixing. Every soak check for a release is
  still manual.
- A bundled theme plugin and a way to write a theme in the app. A plugin can
  already declare themes in its manifest (`contributes.themes`) and the theme
  switcher lists, validates and applies them, but no bundled plugin ships one and
  there is no editor. Do not confuse it with the global light/dark/system
  switcher, which is a different, simpler thing.

## Later

- Cross-plugin data access: a plugin reading data another plugin owns, for
  example debt details feeding net worth or FIRE, or comparing two budgeting
  plugins side by side. Today a plugin only sees core tables.
- An envelope budgeting plugin, alongside the existing budgets plugin.
- FIRE plugins, one per approach (lean, fat, barista, coast) so they can run side
  by side and be compared, built on a shared calculation module. Each one is kept
  light so several can run without growing the container or server footprint.
  Depends on forecasting.
- Extending the shortfall warning to savings and other accounts, measured
  against each account's buffer amount, for planning larger purchases.
- Editing an occurrence from the calendar widget, and a month grid view.
- Suggesting recurring items by detecting patterns in transaction history.
- Themes as a data-only plugin type (a validated set of design tokens, no code).
- Third-party plugin install: a flow, a catalog and signing. This waits for an
  independent security review of the broker and the plugin-token path, which
  has not happened; the same review comes before any hosted tier or SDK
  freeze. Today an operator
  can add a third-party UI plugin by hand (a manifest with an integrity pin in
  `PLUGIN_MANIFEST_DIR`), and it runs only in a sandboxed frame with the table
  reads it is granted. It has no server-side code: that needs a connection
  boundary the project does not have, so it stays first-party only.
- Caching layers beyond the per-user response cache, and an authentication
  lookup cache. Unmeasured, and the performance sweep reduced the need; revisit
  with numbers.
- Hosted-readiness: concurrent index builds, `NOT VALID` foreign keys with a
  later validate, batched backfills, asynchronous import jobs, a shared store for
  staged CSV uploads (they live in one API process's memory) and a per-tenant
  plugin registry cache. Nothing here helps a self-hoster, and a hosted tier is
  undecided.
- Freezing the plugin API (`SDK_MAJOR_VERSION`) ahead of 1.0. The plugin SDK's
  entry points now carry stability tiers (see its README); the freeze applies
  to the stable ones.

## Ideas

Smaller things noticed during `v0.9.0`. These are not plans.

- Leaving the Import CSV page in the middle of an upload may still not give the
  staged upload back. The host tells the frame it is closing, but removes it in
  the same task, so the message is best effort. A new upload now replaces the
  oldest one, so nothing is blocked, and the API holds an abandoned one for 15
  minutes.
- Deleting an account that has Import CSV history through
  `POST /api/v1/accounts/:id/delete-with-history` answers `500` (a foreign key,
  `import_batches_account_id_fkey`). A plain delete answers `409` and points at
  that route, so such an account cannot be deleted at all. Found by the
  end-to-end run.
- A `429` on the session refresh at page load shows a bare sign-in form with no
  message. The session is not ended and a reload after the wait resumes it; data
  requests that get a `429` show an alert and keep the person signed in.
- In the browser check for the Reports Share view, two checks about the save
  announcement ("the first save is announced as saved" and "a refused save shows
  an alert in the Share view") are timing-sensitive: on the merged tree they
  failed together in 2 of 4 runs and passed in the others. The cause is not
  found (a slow first draw of the card, or a wait that is too tight). The checks
  that nothing hidden reaches the page, the picture or the file name passed
  every run.
- The largest import is 8,000,000 bytes and 100,000 rows; a file over either is
  refused. The end-to-end specs import 99,000 rows (about 7.9 MB) and take
  about 15 seconds on a local database. The same run on the homelab under Docker
  is still to do, and so is a closer look at an import near the limits under the
  rate and concurrency limits.
