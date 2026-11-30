# Reports

Bundled plugin `wickermoney.reports`: a period report for the question "where did
the money go, and how am I doing?". Pick a month, a quarter, a year or your own
range and see income, spending, debt payments, what was left and what was saved,
each against the period before; the merchants you spent most at (with the
different spellings of one business folded together); your largest single
purchases; and how many months your emergency fund would last.

It runs in a sandboxed frame like every bundled plugin, and does no arithmetic
in the browser. The browser half is `src/ui` (the page `ReportsPage`); the server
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

- **Docs site.** A Reports page: the four views; the decisions above, in plain
  words (what Saved, Left over, runway and "debt payment" mean, and that a checking
  account is not counted as saved until given a role); how to fold merchants; the
  period presets and the custom range; that nothing is stored except roles and
  aliases; the export keys; and the shortcuts a screen reader user gets (the live
  region speaks each result; controls stay focusable and say "Still working").
- **SECURITY.md.** The plugin's grant list, because the read surface widened: five
  core tables read-only, including the transactions and recurring tables, which
  makes it the most-reading bundled plugin. State that it cannot write any core
  table, cannot read `category_rules` or another plugin's schema, and that its three
  tables are under forced row-level security with ownership-checked foreign keys.
  The hostile checks that cover this are in
  `apps/api/src/plugins/reports.integration.test.ts` and
  `pluginScope.integration.test.ts`. Redaction and any shared view are not part of
  this plugin yet (phase 4); the page makes no `download` request and no SDK or
  protocol change was needed.

## Not yet

Redaction for sharing a report and a share view (phase 4 of the plan) are not
built. A transfer into a loan or card account is not counted as a debt payment
(only a category marked `Debt payment` is); a later change could count it.
