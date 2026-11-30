# Reports

Bundled plugin `wickermoney.reports`: a period report for the question "where did
the money go, and how am I doing?". Pick a month, a quarter, a year or your own
range and see income, spending, debt payments, what was left and what was saved,
each against the period before; the merchants you spent most at (with the
different spellings of one business folded together); your largest single
purchases; and how many months your emergency fund would last.

It runs in a sandboxed frame like every bundled plugin, and does the report's
arithmetic on the server (the one thing the browser works out is the share card's
whole percentages and rounding, in pure functions that are tested). The browser half is `src/ui` (the page `ReportsPage`); the server
half is `src/server` (tables, routes, the service); the figures are pure
functions in `src/shared`, which both halves import.

## What it reads

The manifest requests five core tables, all read-only: `transactions`,
`transaction_splits`, `categories`, `accounts` and `recurring_items`.
`recurring_items` brings its companion tables (`recurring_item_legs`,
`recurring_occurrences`, `recurring_occurrence_legs`), the way the Upcoming and
Forecast plugins get them. That is the widest read surface of any bundled plugin
so far, wider than Budgets (which has the first four). It writes only to its own
schema, `plugin_reports`, and never reads another plugin's tables. The
`recurring_items` grant exists for one thing: to mark a purchase as "matched to a
recurring item" so the Largest purchases view can leave bills out.

## The views

- **Summary.** Income, spending, debt payments and left over for the period, and
  Saved, each with the change against the prior period in words ("up $50.00
  (+5.0%) from March 2026"), then the months, spending by category (with the
  prior period beside it), the Savings and Emergency fund accounts and any Sinking
  funds, and the runway. When left over is negative it says how much of the
  shortfall left a savings account.
- **Merchants.** Spending grouped by a normalized merchant name, then by your own
  aliases, and merges worth making. Stored transactions are never changed.
- **Largest purchases.** The biggest single purchases (5, 10, 20 or 50; default
  10), with a switch to leave out what is matched to a recurring item.
- **Share.** A picture of the period to post (1080 by 1920, for TikTok and
  similar), drawn from the same figures through a redaction layer; see "Sharing".
- **Setup.** What each account and category is for, and your aliases.

### Decisions the figures rest on

- **Default roles.** A savings account is `Savings`. Any other account has no role,
  so it is not counted as Saved until you give it one. A card, loan or investment
  account cannot have a role. A category counts as everyday spending unless you mark
  it a `Debt payment`; income and transfer categories are not offered. The roles
  are `Savings`, `Emergency fund`, `Sinking fund` (accounts) and `Spending`,
  `Debt payment` (categories); "default" removes the stored row.
- **Periods.** Presets are last month (the default, the first complete period to
  look back on), this month, last and this quarter, last and this year, and year
  to date. Each compares with the same kind of unit one step back; year to date
  with the same days of the year before. A custom range compares with the
  equal-length range just before it. The page asks for the first and last day
  (the last day is included) and sends the day after, because the API's range is
  half open. A custom range is at most 1,830 days (five years); anything longer is
  refused with the field named.
- **Time zone.** The page sends the person's IANA zone (`ctx.session.timezone`) as
  `tz`; it decides what "today" is. Without a valid one the server uses UTC.
- **What counts.** Income, spending and debt payments use the same
  classification as core's monthly summary: a transaction's amount less its splits,
  plus each split in its own category, with transfer legs and transfer-kind
  categories left out. A refund on an expense category reduces spending.
- **Saved.** The net change in the balance of the Savings and Emergency fund
  accounts over the period, from the balance at the start. Money moved between
  two counted accounts nets to zero. Money moved to or from a Sinking fund is
  shown as moved, so putting aside money for a known expense is not counted as
  saving it twice. Money taken out is shown as "taken out", which is the money used
  to cover expenses.
- **Left over, and Sinking funds.** Income less spending less debt payments. A
  switch removes what came out of Sinking funds from spending (never more than
  spending), for the question "how did I do apart from the expenses I saved up for?".
- **Merchant grouping (tiers).** Tier 1 is a normalized key: lower case, store
  numbers and payment-processor prefixes (`SQ *`, `TST*`, `AMZN Mktp US*...`)
  removed. It is a copy of the Insights plugin's `normalizeMerchant`, so it can be
  tuned apart without an SDK change. Tier 2 is your aliases. Tier 3 is suggestions.
- **Alias precedence.** An `exact` alias beats a `contains` alias; among
  `contains` aliases the longest pattern wins; then the pattern that sorts first,
  then the lower id, so the answer never depends on the order rows came back in.
  At most 200 aliases per person; a second alias for the same text and match
  type is refused.
- **Suggested merges.** Two groups are offered when their keys differ only in
  spacing, when one key is the other followed by more words, or (for names of
  eight characters or more) by one letter. The 150 largest groups are compared,
  each appears in a single suggestion, the list is at most 20, and a group your own
  alias already covers is never offered. Accepting one saves an exact alias you can
  remove under Setup.
- **Largest purchases.** A split transaction appears once per line, in that
  line's category. Transfers, debt payments and refunds are left out.
- **Runway.** The Emergency fund accounts' balance at the end of the window,
  divided by the average monthly spending plus debt payments (transfers left out)
  over the twelve months before the period's end. With less than twelve months of
  history the window starts at the first transaction and the page says it is
  partial; with less than 30 days there is no answer. Debt payments are included
  because they are money that has to leave the fund every month.
- **Money** is `numeric(19,4)` in PostgreSQL and a decimal string everywhere else;
  the arithmetic is in the SDK's bigint `money` units, rounding half away from zero.

## Sharing (phase 4)

The Share view makes a card from the period you have open and saves it as a PNG
through the host's `download` message. It reads nothing new and writes nothing: the
settings (what to show) live in the page's memory and are forgotten on reload.

### Redaction

`redactReport` (`src/shared/share.ts`) is a pure function: the report and your choices go in,
a **view model** comes out, and the preview on the page, the card on the canvas, the text
description of the card and the file name are all made from that view model and
from nothing else. So a hidden figure is not hidden in the model, it is not in it. Two
things keep that true:

- `shareSourceOf` copies out of the server's answers only the headline totals (this
  period and the one before), the category names and amounts, and the merchant names
  and totals if merchants were asked for. **No account name, account balance, id,
  transaction, purchase or role ever enters it**, so a share cannot name an account.
- Every amount is turned into its final words at once (`$1,200.00`, `about $1,000`,
  or nothing); later code only sees the words. The money formatter is called only for
  an amount that survived.

Defaults: **no dollar amount for any figure, no merchant names, no account names ever.**
The card shows percentages and a ranking:

| Part | Shows by default | You can add |
| --- | --- | --- |
| Income | change from the period before, in whole percent ("Up 5% from October 2026") | the amount, exact or rounded |
| Spending | percent of income, and the change from the period before | the amount |
| Debt payments (only if there were any) | percent of income, and the change | the amount |
| Left over | words and percent of income ("Kept 12% of income", "Spent 8% more than came in", "Broke even") | the amount |
| Saved | words and percent of income ("Savings grew by 4% of income", "Savings went down...", "Savings did not change") | the amount |
| Top 5 categories | rank, name and share of spending | the amount, exact or rounded |
| Top 5 merchants | off | the names, then optionally the amounts |

A negative or zero period has no dollar sign: left over below zero says it spent more
than came in and by what percent of income, and when income is zero or less it says
that in words alone. **Rounded** means the nearest 10 below 1,000, the nearest 100 below
10,000 and the nearest 1,000 from there, half away from zero, with "about" before it
and the empty cents dropped. Percentages are whole numbers, half away from zero; a
category under 1% says "under 1%".

### What a share can still reveal

State this on the docs site; it is not an amount, but it is information:

- **Percentages and rankings are about your money.** "Spent 140% of income" or "Rent is 52% of spending" says
  a great deal without a dollar sign.
- **One amount unlocks the rest.** Show your exact income and every percentage of income
  becomes an amount for anyone who can divide. Rounded amounts narrow it to a range.
- **Category and merchant names are yours.** The card uses the names you gave your categories, and (if you choose)
  the merchants as they are in your transactions, which can identify a place or a habit. A category or merchant
  called the same as one of your accounts is shown as a category or merchant; only account names are never read.
- **The period.** The card names the month, quarter or dates it covers.
- **The picture is yours to guard.** Once saved it is an ordinary file; the plugin cannot take it back.

### The card and saving it

- **Canvas, in the frame.** The card is drawn on a 1080 x 1920 canvas with the system
  font stack (the frame's CSP allows no web font and no image: `img-src` is none), from the view model only, in a fixed
  light palette whatever the app's theme, inside TikTok's safe area (clear of the buttons on the right and the caption
  at the bottom). `canvas.toBlob('image/png')` and `toDataURL` were checked **inside the sandboxed frame** in Chromium
  and work; the canvas is not tainted. The saved file is about 0.2 MB, far under the host's 5 MiB limit.
- **Save image** is a real, visible button; it calls `download({ filename, mime: 'image/png', data })` from its click
  handler (a real click or Enter is the gesture the host requires). The wait between the click and the request is kept
  short: the PNG is drawn in the background (at once when the view opens, then 300 ms after you stop changing settings), so a click only hands the bytes over;
  if you click first, it draws then and waits at most 4 seconds (the host's activation lasts about 5), and otherwise says
  to click Save again and announces "Image ready." when it is drawn (a cold canvas took about a second to encode; on a loaded
  machine it once took longer than four). Each save passes a fresh copy of the bytes because the host takes them.
- **The file name** is `wicker-money-<period>-share.png` ("wicker-money-october-2026-share"): the period's name and
  nothing else, never a figure or a name you hid. The host adds the extension from the checked type.
- **Refusals, in words:** not counted as a click ("Click Save again"), one file every few seconds, too large, not a
  valid PNG, type not allowed, saving not available (an older host, or a plugin that is not bundled). Each is also spoken
  through the live region, along with "Image ready." and "Saved <name>."
- **The preview is the redacted view itself, in the page**, as real text a screen reader reads, with the picture's
  description (for alt text) under "Description of the picture". It is drawn from the same view model as the canvas but
  laid out separately (the saved image is not shown on the page; the frame's CSP allows no image). The page passes the
  host's `download` through a prop that the web app's frame gives a page (`PluginContext` has no such member; an SDK change
  was avoided).

## API

Under `/api/v1/p/wickermoney.reports`. Every read takes `preset` (default
`last-month`), `from` and `to` (custom only) and `tz`.

| Route | What it does |
| --- | --- |
| `GET /summary` | The period, the period before it, the comparison, categories, saved, sinking funds, shortfall and runway |
| `GET /merchants` | Merchant groups (largest 100), the total, the number of distinct spellings and suggested merges |
| `GET /largest-purchases` | `limit` (default 10, at most 50) and `excludeRecurring` |
| `GET /roles` | Every account and expense category with its role in effect |
| `PUT /account-roles/:id` | `{ role: 'savings' \| 'emergency_fund' \| 'sinking_fund' \| 'default' }` |
| `PUT /category-roles/:id` | `{ role: 'spending' \| 'debt_payment' }` |
| `GET /aliases`, `POST /aliases`, `DELETE /aliases/:id` | `{ pattern, matchType: 'exact' \| 'contains', canonical }` |

Another person's account, category or alias is a `404`, the same as one that does
not exist.

## Data

Migration 040 adds the `plugin_reports` schema with `report_account_roles`,
`report_category_roles` and `report_merchant_aliases`, all under forced row-level
security, with composite `(user_id, id)` foreign keys into `core.accounts` and
`core.categories` so a role cannot name another person's account or category.
Deleting an account or category cascades to its role; while a role is set, a plain
delete of the account or category is refused with a sentence that names it
("1 report role"), like a budget allowance.

The data export includes all three under pinned keys: `accountRoles`,
`categoryRoles` and `merchantAliases`. There is no plugin-data import today, so the
keys are what a future import will read; a test pins them. Erase removes the three
tables with the rest of the plugin's data.

## What the docs site and SECURITY.md need later

For the docs and security sessions (this change edits neither):

- **Docs site.** A Reports page: the five views; the decisions above, in plain
  words (what Saved, Left over, runway and "debt payment" mean, and that a checking
  account is not counted as saved until given a role); how to fold merchants; the
  period presets and the custom range; that nothing is stored except roles and
  aliases; the export keys; and the shortcuts a screen reader user gets (the live
  region speaks each result; controls stay focusable and say "Still working");
  the Share view: what it shows by default (no dollar amounts, no merchants, no account names), the three choices
  per figure and the rounding rule, that nothing is stored, how to save the card (Save image, from a click or Enter),
  "what a share can still reveal" above, and that the picture cannot be taken back once saved.
- **SECURITY.md.** The plugin's grant list, because the read surface widened: five
  core tables read-only, including the transactions and recurring tables, which
  makes it the most-reading bundled plugin. State that it cannot write any core
  table, cannot read `category_rules` or another plugin's schema, and that its three
  tables are under forced row-level security with ownership-checked foreign keys.
  The hostile checks that cover this are in
  `apps/api/src/plugins/reports.integration.test.ts` and
  `pluginScope.integration.test.ts`. **Sharing (phase 4)** adds no grant, route or
  table. State: the Share view uses the host's `download` message (bundled plugins
  only, from a real click in the frame, PNG only here, at most 5 MiB, one file in 5
  seconds), and the page receives it as a prop from the frame; the frame's sandbox and
  CSP are unchanged, so the frame still cannot download or load an image on its own.
  State the **redaction guarantee** as it is: the share is drawn from a view model that
  does not contain what was hidden, and account names and balances are never copied into
  it (tests: `share.test.ts`, `SharePanel.test.tsx` and the `share` group of
  `apps/web/browser-check/reports.ts`, which search the page's text and attributes, every
  string drawn on the canvas and the file name, and show that changing every account name
  and balance in the server's answer leaves the saved card's pixels unchanged); and
  **what a share image can reveal** (percentages and rankings, any amount the person chose
  to show and what follows from it, category and merchant names, the period), as above. The
  saved file leaves the app: the plugin cannot control it afterwards.

## Not yet

A PDF, a household login link and net worth are not built (phase 5 and out of scope for
sharing). The Share settings are not stored. The saved image has not been checked in
Safari or on iOS (the gesture window and Blob handling there). A transfer into a loan or card account is not counted as a debt payment
(only a category marked `Debt payment` is); a later change could count it.
