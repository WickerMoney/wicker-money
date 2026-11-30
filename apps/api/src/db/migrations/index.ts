import type { Migration, MigrationProvider } from 'kysely/migration'

import * as m001 from './001_core_schema.js'
import * as m002 from './002_identity.js'
import * as m003 from './003_ledger.js'
import * as m004 from './004_rls.js'
import * as m005 from './005_app_role.js'
import * as m006 from './006_preauth_functions.js'
import * as m007 from './007_preauth_force_rls.js'
import * as m008 from './008_plugin_import.js'
import * as m009 from './009_owned_references.js'
import * as m010 from './010_onboarding.js'
import * as m011 from './011_plugin_budgets.js'
import * as m012 from './012_kinds_and_transfers.js'
import * as m013 from './013_migration_table_grant.js'
import * as m014 from './014_rule_conditions.js'
import * as m015 from './015_performance_indexes.js'
import * as m016 from './016_session_families.js'
import * as m017 from './017_import_idempotency.js'
import * as m018 from './018_tenant_context_signature.js'
import * as m019 from './019_app_deployments.js'
import * as m020 from './020_semimonthly_frequency.js'
import * as m021 from './021_recurring_item_legs.js'
import * as m022 from './022_account_spendable.js'
import * as m023 from './023_budget_windows.js'
import * as m024 from './024_recurring_occurrences.js'
import * as m025 from './025_recurring_match_dismissals.js'
import * as m026 from './026_first_user_owner.js'
import * as m027 from './027_budget_account_lines.js'
import * as m028 from './028_bootstrap_owner_email.js'
import * as m029 from './029_owner_role_management.js'
import * as m030 from './030_plugin_debt_payoff.js'
import * as m031 from './031_ledger_sort_indexes.js'
import * as m032 from './032_erase_instance.js'
import * as m033 from './033_tenant_lookup_policies.js'
import * as m034 from './034_debt_payoff_plan_controls.js'
import * as m035 from './035_debt_payoff_timelines.js'
import * as m036 from './036_debt_payoff_custom_order.js'
import * as m037 from './037_debt_payoff_lump_sums.js'
import * as m038 from './038_drop_unused_merchant_trgm_index.js'
import * as m039 from './039_transaction_undo_snapshots.js'
import * as m040 from './040_plugin_reports.js'
import * as m041 from './041_debt_payoff_payment_source.js'

/**
 * The complete, ordered set of schema migrations, keyed by migration name.
 *
 * Kysely applies them in lexicographic key order, so the numeric prefix is the
 * ordering. They are listed explicitly rather than read from disk: the compiled
 * output has no TypeScript source files to scan, and an explicit list keeps
 * ordering reviewable in a diff.
 *
 * The numeric prefix is permanent. Kysely refuses a pending migration whose
 * name sorts before one already applied ("corrupted migrations: ... New
 * migrations must always have a name that comes alphabetically after the last
 * executed migration"), so a new migration takes the next free number and an
 * applied one is never renamed or renumbered. If two branches add migrations at
 * once, the import list and this record conflict textually; keep both entries,
 * in number order.
 */
export const MIGRATIONS: Record<string, Migration> = {
  '001_core_schema': m001,
  '002_identity': m002,
  '003_ledger': m003,
  '004_rls': m004,
  '005_app_role': m005,
  '006_preauth_functions': m006,
  '007_preauth_force_rls': m007,
  '008_plugin_import': m008,
  '009_owned_references': m009,
  '010_onboarding': m010,
  '011_plugin_budgets': m011,
  '012_kinds_and_transfers': m012,
  '013_migration_table_grant': m013,
  '014_rule_conditions': m014,
  '015_performance_indexes': m015,
  '016_session_families': m016,
  '017_import_idempotency': m017,
  '018_tenant_context_signature': m018,
  '019_app_deployments': m019,
  '020_semimonthly_frequency': m020,
  '021_recurring_item_legs': m021,
  '022_account_spendable': m022,
  '023_budget_windows': m023,
  '024_recurring_occurrences': m024,
  '025_recurring_match_dismissals': m025,
  '026_first_user_owner': m026,
  '027_budget_account_lines': m027,
  '028_bootstrap_owner_email': m028,
  '029_owner_role_management': m029,
  '030_plugin_debt_payoff': m030,
  '031_ledger_sort_indexes': m031,
  '032_erase_instance': m032,
  '033_tenant_lookup_policies': m033,
  '034_debt_payoff_plan_controls': m034,
  '035_debt_payoff_timelines': m035,
  '036_debt_payoff_custom_order': m036,
  '037_debt_payoff_lump_sums': m037,
  '038_drop_unused_merchant_trgm_index': m038,
  '039_transaction_undo_snapshots': m039,
  '040_plugin_reports': m040,
  '041_debt_payoff_payment_source': m041,
}

/** Kysely {@link MigrationProvider} that serves the fixed {@link MIGRATIONS} set. */
export class StaticMigrationProvider implements MigrationProvider {
  /** @returns The {@link MIGRATIONS} record. */
  async getMigrations(): Promise<Record<string, Migration>> {
    return MIGRATIONS
  }
}
