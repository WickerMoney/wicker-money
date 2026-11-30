# Debt payoff

Bundled plugin `wickermoney.debt-payoff`: a list of debts, a payoff plan by
snowball, avalanche or your own order, and a "Debt-free date" dashboard widget.

## Balance from payments

A debt can name where its payments are recorded, and its balance becomes an estimate:
the balance you last set (the anchor, with its date), plus interest accrued since, less
the payments counted since. Nothing is stored for the estimate and nothing runs on a
schedule: it is worked out when the page or the plan asks, with the same interest rules as
the plan, so the estimate and the plan agree month by month (a test proves it for every
compounding option, a promotion with deferred interest and a deferment). A debt with no
source is exactly as before: its balance is the one typed, with no tag and no date.

**Where payments come from.** A category (optionally narrowed by a merchant text, matched
the way Reports matches merchants) or a recurring item (the transactions matched to its
occurrences). Splits count by the part in the category, refunds count back, and transfers
between your own accounts are never payments. A payment on the anchor date is taken as
already in the balance; one before it is ignored.

**Decisions** (the design left these open):

- *A stored balance with source "none"* shows the typed balance with no tag, no as-of date
  and no disclosure; the picker is offered so counting is opt-in.
- *Today and this month* are the person's, from the session time zone the page sends as `tz`
  (default UTC for a caller that sends none). Reconcile sets the balance as of that today.
- *The picker* lists every category (parent and name, who else counts it) and every bill
  (name, amount, frequency, "ended" when it has ended, who else counts it).
- *A deleted source.* Core refuses to delete a category a debt counts and says "debt payment
  source" in its message; a bill (or a category deleted with its history) is unlinked by the
  database (`ON DELETE SET NULL`), the debt keeps its source kind, shows "a category that was
  removed" in the picker and a `source_deleted` warning, and counts nothing until a new one is
  chosen.
- *Archived debts* are not estimated and claim no payments; a debt left out of the plan
  ("In plan" off) is still estimated and does claim them.
- *An anchor in the future* (a clock or time zone change) counts nothing and warns.
- *The first partial month* is pro-rated by days; so is the current one, up to today.
- *Overlap.* A payment counts toward one debt. A recurring item beats a category; then the
  debt earlier in the person's own list order (`sort_order`, then oldest first) wins,
  whatever strategy is active: the order is the list the person arranged, not the payoff order. Both debts say so in a warning.
- *Cards are payoff-only.* A new charge coded to the payment category would be counted as a
  payment. Mortgage escrow and extra principal paid from somewhere the source cannot see
  are not known here; Reconcile corrects them. The page says so beside the picker.
- Deferred promotional interest tracked before today is not carried into the plan (the plan
  starts from today); the estimate warns.

### API

Under `/api/v1/p/wickermoney.debt-payoff`: debts gain `balanceAsOf`, `paymentSource`
(`none`, `category`, `recurring_item`), `paymentCategoryId`, `paymentMerchantContains`,
`paymentRecurringItemId` and `estimate` (`estimatedBalance`, `balanceAsOf`, `interestAccrued`,
`paymentsTotal`, `paymentsCount`, `paymentsCounted` and `unmatchedExpected` (only on
`GET /debts/:id`), `warnings`). Money is a string. `GET /debts`, `GET /debts/:id`, `PUT
/debts/order` and the plan routes take `tz`. `PUT /debts/:id` with `balance` is Reconcile (the
balance as of today); `paymentSource` replaces the whole source; a body that sends source
fields without `paymentSource` is refused. `GET /payment-sources` is the picker's list.
`GET /plan` adds `estimatedBalances` only when there are some, and the plan starts from the
estimate.

### Data and grants

Migration 041 adds five columns to `debts` (`balance_as_of`, `payment_source`,
`payment_category_id`, `payment_merchant_contains`, `payment_recurring_item_id`) with
ownership-safe composite keys into `core.categories` and `core.recurring_items`. Existing
debts become `none`, dated their last update in the person's time zone. The export
includes the five columns (`balance_as_of`, `payment_source`, ...); **there is no plugin-data
import path**, so those keys are what a future one will read, and a test pins them.

**The plugin's grants are wider.** It now reads `core.transactions`, `core.transaction_splits`,
`core.categories` and `core.recurring_items` (and the recurring item legs and occurrences tables
that come with it), read-only, besides `core.accounts`. It still cannot read category rules,
users or sessions, or any other plugin's tables, and it writes no core table.

### What the docs site and SECURITY.md need later

For the docs site (H): a "Balance from payments" section with the rules and decisions above,
the new fields and route, the Reconcile behaviour of `PUT /debts/:id`, and the export columns
with the note that there is no import. For SECURITY.md (R): Debt payoff's grants now include
read access to transactions, splits, categories and recurring items (the list above), and
what it does not have; every read stays under row-level security as the person. This change
edits neither.

## One debt

Choose a debt's name under "Your debts" to open its page (`debt-payoff/debt/<id>`, a second
page of the plugin that is not in the navigation). It shows the balance, rate and minimum,
the debt's place in the active strategy, its schedule and payoff date, and the lump sums
that touch it. "Put $X here" asks what a monthly amount, or a one-time amount on a date,
aimed at this debt would do to the debt-free date and the interest, against the current plan.
It uses the same plan engine as the what-if, saves nothing, and is read out by the page's
live region. A date before today, or after the plan ends (600 months), is not an error: the
answer says the plan would ignore it and nothing would change, as in the what-if. A debt that
is archived or left out of the plan shows its facts and no calculator (the server refuses it
too, 409); a deferred debt is still in the plan, so the answer follows the plan's own
treatment of its deferment.

### API

`POST /plan/put-here` under `/api/v1/p/wickermoney.debt-payoff` (read-only; no table or grant
change).

### What the docs site needs later

A "One debt" section describing the page and the calculator. This change does not touch the
docs site.

## Lump sums and the what-if

A lump sum is a one-off payment: a date, an amount, an optional note (up to 200
characters), and optionally part of it aimed at particular debts.

- **When it is paid.** On the first payment date on or after its date, after that
  month's interest and minimums. Parts aimed at a debt go first (never more than
  it owes), then the rest goes to the debt the strategy would pay next. This is
  the same for snowball, avalanche and Custom order.
- **Money nobody can take.** If every debt is paid off or not yet due, the rest is
  not used and the page says how much.
- **A date that has passed** is ignored by the plan, because your balances
  already include money paid before today. The page notes it and offers to
  remove it. A date after the plan's last month (600 months) is ignored too.
- **What if?** Enter a date and an amount (and optionally parts) to see the
  debt-free date and the interest it would save against your current plan, with
  your saved lump sums already counted. Nothing is saved until you choose "Save
  as a lump sum". The answer is shown as a sentence and read out by the page's
  live region.

### API

Under `/api/v1/p/wickermoney.debt-payoff`: `GET/POST /lump-sums`,
`PUT/DELETE /lump-sums/:id`, `POST /plan/what-if`. `GET /plan` adds `lumpSums`
(what the plan did with each) only when there are lump sums. See
`DEVELOPMENT.md`, "Debt payoff".

### Data

Tables `lump_sums` and `lump_sum_allocations` in `plugin_debt_payoff` (migration
037), under forced row-level security. They are included in the data export
(`lumpSums`) and removed with the rest of the plugin's data on erase.

### What the docs site needs later

A "Lump sums" section under Debt payoff covering the rules above (payment date,
parts, ignored past dates, unused money) and the what-if; the three new
endpoints and the `lumpSums` field of the plan and of the export. This change
does not touch the docs site.
