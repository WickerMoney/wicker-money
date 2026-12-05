import type { PluginManifest } from '@wickermoney/plugin-sdk'
import { SDK_MAJOR_VERSION } from '@wickermoney/plugin-sdk'

/**
 * The bundled plugins whose UI runs inside the app's own page, in its realm and
 * origin, with the user's whole session within reach. Empty: every bundled
 * plugin has been ported and runs in the sandboxed frame.
 *
 * This is the isolation marker, and it lives here, in the host, on purpose: it
 * is not a field of the SDK's manifest schema, so no manifest, bundled or
 * third-party, can ask for in-realm mode. A plugin that is not in this set
 * runs in the sandboxed frame (`pluginRuntimeFor`), and so does a listed one
 * whose manifest says `isolated: true`, because that flag can only move a
 * plugin towards isolation.
 *
 * The set stays, empty, as the one place the host's answer to "may this
 * plugin run in the page?" is kept: `pluginRuntimeFor` and the web app's
 * in-realm loader still check it, and the browser checks put an id in for one
 * run to measure the in-realm page against the frame. A new bundled plugin is
 * isolated without being listed anywhere; nothing here is a to-do list.
 */
export const IN_REALM_PLUGIN_IDS: ReadonlySet<string> = new Set<string>()

/**
 * Plugins that ship in the image and are enabled on first boot.
 *
 * Their manifests use the same shape, `requiredTables` and loader as a
 * third-party plugin's, and every one of them runs its UI in a sandboxed frame
 * behind the broker, as a third-party UI plugin always does (see "Plugin trust
 * model" in `DEVELOPMENT.md`).
 *
 * Server code is the exception, and it is not equal footing. A plugin with
 * `contributes.endpoints` has a server half that the API imports and runs in
 * its own process (see `registerBundledPluginServers`), so it is as trusted as
 * the API itself; only a bundled plugin may do that. Its database access is
 * still limited to its manifest's tables by its PostgreSQL role, but nothing
 * else about it is sandboxed.
 */
export const BUNDLED_PLUGINS: readonly PluginManifest[] = [
  {
    id: 'wickermoney.insights',
    name: 'Insights',
    version: '0.1.0',
    description: 'Income against spending, and where the spending went.',
    author: 'Wicker',
    sdkVersion: SDK_MAJOR_VERSION,
    // Read-only, and only what the two charts actually plot. Note the absence
    // of `accounts`: these widgets never need it, so they cannot reach it.
    requiredTables: [
      { table: 'transactions', access: 'read' },
      { table: 'categories', access: 'read' },
    ],
    permissions: [],
    remoteEntry: '/plugins/insights/remoteEntry.js',
    contributes: {
      pages: [],
      widgets: [
        {
          // Three figures across the top of the dashboard. `full` is how the host knows to draw them as bare
          // tiles on the page instead of inside a card.
          id: 'headline',
          slot: 'dashboard.primary',
          title: 'This period',
          defaultSize: 'full',
          order: 1,
          module: './HeadlineWidget',
        },
        {
          id: 'spend-trend',
          slot: 'dashboard.primary',
          // Not "Spending by month" any more: the chart shows both directions,
          // and a title naming only one of them is the caption disagreeing with
          // the picture.
          title: 'Money in and out',
          defaultSize: 'lg',
          order: 10,
          module: './TrendWidget',
        },
        {
          id: 'category-breakdown',
          // One column, under "Debt-free date": narrow cards after the first share a column.
          slot: 'dashboard.primary',
          title: 'Where it went',
          defaultSize: 'sm',
          order: 8,
          module: './DonutWidget',
        },
      ],
      endpoints: false,
      // No schema of its own to export — insights only reads core tables it
      // is already granted, and core's own export already covers those.
      exporters: false,
    },
  },
  {
    id: 'wickermoney.spending-trends',
    name: 'Spending Trends',
    version: '0.1.0',
    description: 'Monthly spending stacked by category, with a filter per category.',
    author: 'Wicker',
    sdkVersion: SDK_MAJOR_VERSION,
    // Read-only, and the same two tables as insights: the chart plots the
    // monthly-summary aggregate and nothing else. `accounts` is absent because
    // a spending-by-category chart never needs to know which account money left,
    // so it cannot reach it.
    requiredTables: [
      { table: 'transactions', access: 'read' },
      { table: 'categories', access: 'read' },
    ],
    permissions: [],
    remoteEntry: '/plugins/spending-trends/remoteEntry.js',
    contributes: {
      pages: [],
      widgets: [
        {
          id: 'spending-trend',
          slot: 'dashboard.primary',
          title: 'Spending trends',
          defaultSize: 'lg',
          // After insights' "Money in and out" (10): income against spending
          // first, then where the spending went.
          order: 20,
          module: './SpendingTrendsWidget',
        },
      ],
      // No server half: it reads core's monthly-summary through the SDK client.
      endpoints: false,
      // No schema of its own to export; core's export already covers the
      // tables it reads.
      exporters: false,
    },
  },
  {
    id: 'wickermoney.import-csv',
    name: 'CSV Import',
    version: '0.1.0',
    description: 'Imports bank and card statements, with saved column mappings per source.',
    author: 'Wicker',
    sdkVersion: SDK_MAJOR_VERSION,
    /**
     * The first plugin to ask for write access, and a good illustration of why
     * the field is a list rather than a boolean. It can add transactions and
     * read the four tables it needs to do that sensibly — and it still cannot
     * touch recurring_items or transaction_splits, which an importer has no
     * business in. The matching PostgreSQL role is provisioned from exactly
     * this list, so the two cannot drift.
     */
    requiredTables: [
      { table: 'transactions', access: 'write' },
      { table: 'accounts', access: 'read' },
      { table: 'categories', access: 'read' },
      { table: 'category_rules', access: 'read' },
      // Categorization needs a rule's conditions, not just the rule row
      // itself, to decide a match.
      { table: 'category_rule_conditions', access: 'read' },
    ],
    permissions: [],
    remoteEntry: '/plugins/import-csv/remoteEntry.js',
    contributes: {
      pages: [
        {
          path: 'import',
          title: 'Import',
          nav: { label: 'Import', section: 'main', order: 30 },
          module: './ImportPage',
        },
      ],
      widgets: [],
      // Bundled, so its server half ships in the image and is mounted at
      // boot. Only bundled plugins may set this: the server code they run is
      // reviewed with the rest of the application, which a third-party
      // plugin's is not.
      endpoints: true,
      // Same bundled-only trust boundary as endpoints: this plugin's
      // exportImportData reads plugin_import_csv, a schema core does not know
      // exists, so only bundled plugin code is trusted to run it.
      exporters: true,
    },
  },
  {
    id: 'wickermoney.budgets',
    name: 'Budgets',
    version: '0.1.0',
    description: 'Monthly budget instances with per-line carry-forward, and what is at risk.',
    author: 'Wicker',
    sdkVersion: SDK_MAJOR_VERSION,
    /**
     * Read-only on core, and narrower than it looks.
     *
     * `transaction_splits` is here because budget spend that reads
     * `transactions` alone attributes a split transaction's whole amount to the
     * parent category and shows every split category nothing. That error is
     * invisible, because the numbers are all plausible.
     *
     * `accounts` is here for account lines, the allowance measured against one
     * account ("$150 a month into checking to spend"). It names the account a
     * line is on and checks that it is a checking account. Spending on an
     * account needs no grant of its own: `transactions` already carries
     * `account_id`.
     *
     * Absent, and each absence is deliberate: `category_rules` (categorization
     * is settled before a budget reads it), and `recurring_items` (income-side
     * planning is genuinely useful but not something the plugin does yet, so
     * asking for the grant would mean holding a privilege nothing uses).
     */
    requiredTables: [
      { table: 'transactions', access: 'read' },
      { table: 'transaction_splits', access: 'read' },
      { table: 'categories', access: 'read' },
      { table: 'accounts', access: 'read' },
    ],
    permissions: [],
    remoteEntry: '/plugins/budgets/remoteEntry.js',
    contributes: {
      /**
       * The first plugin to contribute a page AND a widget AND endpoints.
       *
       * That combination is what the SDK was shaped for and what nothing had
       * exercised end to end: insights has widgets with no server half, the
       * importer has a page and a server half but no widget.
       */
      pages: [
        {
          path: 'budgets',
          title: 'Budgets',
          nav: { label: 'Budgets', section: 'main', order: 25 },
          module: './BudgetsPage',
        },
      ],
      widgets: [
        {
          id: 'budget-at-risk',
          // Beside "Until payday" at the top: what is safe to spend next to
          // which budgets need attention. `sm` is one column of the primary slot's four.
          slot: 'dashboard.primary',
          title: 'Budget breakdown',
          defaultSize: 'sm',
          order: 6,
          module: './AtRiskWidget',
        },
      ],
      endpoints: true,
      // Same bundled-only trust boundary as endpoints: this plugin's
      // exportBudgetsData reads plugin_budgets, a schema core does not know
      // exists, so only bundled plugin code is trusted to run it.
      exporters: true,
    },
  },
  {
    id: 'wickermoney.upcoming',
    name: 'Upcoming',
    version: '0.1.0',
    description: 'What is safe to spend until payday, and what lands before then.',
    author: 'Wicker',
    sdkVersion: SDK_MAJOR_VERSION,
    // Read-only. `recurring_items` (which brings its legs) for what is due, and
    // `accounts` because the outlook is built from balances and buffers and a
    // transfer names both of its accounts. No transactions: the balance the
    // projection starts from is computed by core, not summed here.
    requiredTables: [
      { table: 'recurring_items', access: 'read' },
      { table: 'accounts', access: 'read' },
    ],
    permissions: [],
    remoteEntry: '/plugins/upcoming/remoteEntry.js',
    contributes: {
      pages: [],
      widgets: [
        {
          id: 'until-payday',
          slot: 'dashboard.primary',
          title: 'Until payday',
          // Half the primary slot, with the budgets watch list beside it.
          defaultSize: 'md',
          // First on the dashboard: "will I make it to payday?" is the question
          // the charts below it are context for.
          order: 5,
          module: './UpcomingWidget',
        },
      ],
      // No server half: it reads core's upcoming outlook through the SDK client.
      endpoints: false,
      exporters: false,
    },
  },
  {
    id: 'wickermoney.forecast',
    name: 'Forecast',
    version: '0.1.0',
    description: 'Each account\'s projected daily balance from its recurring items, with when it would dip below its buffer.',
    author: 'Wicker',
    sdkVersion: SDK_MAJOR_VERSION,
    // The same two read grants as "Until payday", for the same reasons: the
    // projection is built from recurring items (and their legs) and starts
    // from an account's balance and buffer, both computed by core. No
    // transactions: the forecast is what the schedule says, not a guess from
    // spending history.
    requiredTables: [
      { table: 'recurring_items', access: 'read' },
      { table: 'accounts', access: 'read' },
    ],
    permissions: [],
    remoteEntry: '/plugins/forecast/remoteEntry.js',
    contributes: {
      pages: [
        {
          path: 'forecast',
          title: 'Forecast',
          // First of the plugin pages: it reads straight on from Recurring,
          // the last core entry, which is where its data is entered.
          nav: { label: 'Forecast', section: 'main', order: 20 },
          module: './ForecastPage',
        },
      ],
      widgets: [],
      // No server half: it reads core's forecast through the SDK client.
      endpoints: false,
      exporters: false,
    },
  },
  {
    id: 'wickermoney.debt-payoff',
    name: 'Debt Payoff',
    version: '0.1.0',
    description: 'Snowball and avalanche payoff plans for your loans and credit cards: when you will be debt free, and the interest it saves.',
    author: 'Wicker',
    sdkVersion: SDK_MAJOR_VERSION,
    /**
     * Read-only on five core tables. `accounts` is old (0.5.0); the other four were added with the estimated
     * balance (0.9.0), which widens this plugin's grants.
     *
     * `accounts` offers "start from my loan and credit card accounts" and checks that a debt links to one of
     * the person's own loan or credit card accounts.
     *
     * `transactions` and `transaction_splits` are the payments the estimate counts: a debt is paid from a
     * category (a split transaction counted by its lines) and those transactions, after the date the balance
     * was last set, are taken off it. `categories` is the picker and the check that a chosen category is the
     * person's own expense category. `recurring_items` (which brings its legs and occurrences, the way
     * Upcoming, Forecast and Reports get them) is the other source: a bill whose matched transactions are the
     * payments, and the occurrences nobody settled.
     *
     * All five are read-only, and row-level security applies to each, so another person's rows are not
     * there. The plugin writes only `plugin_debt_payoff`; it still cannot read `category_rules`, `budgets`,
     * another plugin's tables or the users, sessions and settings tables.
     */
    requiredTables: [
      { table: 'accounts', access: 'read' },
      { table: 'transactions', access: 'read' },
      { table: 'transaction_splits', access: 'read' },
      { table: 'categories', access: 'read' },
      { table: 'recurring_items', access: 'read' },
    ],
    permissions: [],
    remoteEntry: '/plugins/debt-payoff/remoteEntry.js',
    contributes: {
      pages: [
        {
          path: 'debt-payoff',
          title: 'Debt payoff',
          // After Budgets (25) and before Import (30): it is planning, like them.
          nav: { label: 'Debt payoff', section: 'main', order: 27 },
          module: './DebtPayoffPage',
        },
        {
          // The per-debt page, reached from "Your debts". It sits under the first page's address, with the debt's id
          // after it (`/p/<id>/debt-payoff/debt/<debt id>`), and has no `nav`, so it is not in the sidebar: a
          // page without `nav` is routed and titled but never listed (navEntriesFor).
          path: 'debt-payoff/debt',
          title: 'Debt details',
          module: './DebtPage',
        },
      ],
      widgets: [
        {
          id: 'debt-free',
          // Small: a date and the next debt in line. One column, beside the budgets.
          slot: 'dashboard.primary',
          title: 'Debt-free date',
          defaultSize: 'sm',
          order: 7,
          module: './DebtFreeWidget',
        },
      ],
      endpoints: true,
      // Same bundled-only trust boundary as endpoints: exportDebtPayoffData
      // reads plugin_debt_payoff, a schema core does not know exists.
      exporters: true,
    },
  },
  {
    id: 'wickermoney.reports',
    name: 'Reports',
    version: '0.1.0',
    description: 'How a month, quarter or year went: income, spending, what was saved, where the money went and the largest purchases, with the period before beside it.',
    author: 'Wicker',
    sdkVersion: SDK_MAJOR_VERSION,
    /**
     * Read-only on five core tables, the widest read surface of any bundled
     * plugin, and each one is used.
     *
     * `transactions` and `transaction_splits` are the ledger the report sums: a
     * split transaction counts by line, in each split's own category, which is
     * the same rule core's monthly summary and Budgets apply. `categories` gives
     * the names and kinds (income, expense, transfer) that decide what counts as
     * spending, and `accounts` the savings, emergency and sinking-fund balances
     * and names. `recurring_items` (which also brings its occurrences) is for
     * "leave out purchases matched to a recurring item" and to name the item a
     * purchase was matched to.
     *
     * The grants are SELECT only: the plugin cannot add, change or remove a
     * transaction, split, category, account or recurring item. Row-level
     * security still confines every query to the signed-in person's own rows.
     *
     * Absent, each deliberately: `category_rules` and `category_rule_conditions`
     * (categorization is settled before a report reads it), and every other
     * plugin's tables, which no manifest can name. The person's report roles
     * and merchant aliases are the plugin's own tables (migration 040).
     */
    requiredTables: [
      { table: 'transactions', access: 'read' },
      { table: 'transaction_splits', access: 'read' },
      { table: 'categories', access: 'read' },
      { table: 'accounts', access: 'read' },
      { table: 'recurring_items', access: 'read' },
    ],
    permissions: [],
    remoteEntry: '/plugins/reports/remoteEntry.js',
    contributes: {
      pages: [
        {
          path: 'reports',
          title: 'Reports',
          // After Debt payoff (27) and before Import (30): looking back, where
          // the others on this stretch of the menu are about planning ahead.
          nav: { label: 'Reports', section: 'main', order: 28 },
          module: './ReportsPage',
        },
      ],
      widgets: [],
      endpoints: true,
      // Same bundled-only trust boundary as endpoints: exportReportsData reads
      // plugin_reports, a schema core does not know exists.
      exporters: true,
    },
  },
]
