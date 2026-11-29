import { useState, type FormEvent } from 'react'
import { Button, EmptyState, Field, FormError, SelectField, Spinner, Surface, Table, type Column } from '@wickermoney/ui-kit'
import {
  ACCOUNT_ROLES, type AccountRole, type AliasesResponse, type AliasMatchType, type CategoryRole, type MerchantAlias,
  type RoleAccount, type RoleCategory, type RolesResponse,
} from '../../shared/index.js'

const ACCOUNT_LABELS: Readonly<Record<AccountRole, string>> = {
  savings: 'Savings', emergency_fund: 'Emergency fund', sinking_fund: 'Sinking fund',
}

/** Props for {@link SetupView}. */
export interface SetupViewProps {
  readonly roles: RolesResponse | null
  readonly aliases: AliasesResponse | null
  readonly busy: boolean
  readonly onAccountRole: (id: string, name: string, role: AccountRole | 'default') => void
  readonly onCategoryRole: (id: string, name: string, role: CategoryRole) => void
  readonly onAddAlias: (pattern: string, matchType: AliasMatchType, canonical: string) => Promise<string | null>
  readonly onRemoveAlias: (id: string, canonical: string) => void
}

/**
 * What each account and category is for, and the names to fold together.
 *
 * An account's role says whether its balance counts as Saved, as the
 * Emergency fund the runway is worked out from, or as a Sinking fund set aside
 * for a known expense. A category's role says whether it is everyday spending
 * or a debt payment. Roles change what a report counts; they never change a
 * transaction.
 */
export function SetupView({ roles, aliases, busy, onAccountRole, onCategoryRole, onAddAlias, onRemoveAlias }: SetupViewProps) {
  if (roles === null || aliases === null) return <Spinner label="Loading setup" />

  const accountColumns: Column<RoleAccount>[] = [
    { key: 'name', header: 'Account', render: (a) => `${a.name} (${a.accountType.replace('_', ' ')})` },
    {
      key: 'role', header: 'Used as',
      render: (a) => a.canHaveRole ? (
        <SelectField
          label={`Role for ${a.name}`}
          value={a.isDefault ? 'default' : a.role ?? 'none'}
          busy={busy}
          onChange={(e) => onAccountRole(a.id, a.name, e.target.value === 'none' ? 'default' : e.target.value as AccountRole | 'default')}
        >
          <option value="default">{a.role === null ? 'Not counted (default)' : `${ACCOUNT_LABELS[a.role]} (default)`}</option>
          {ACCOUNT_ROLES.filter((r) => a.isDefault ? r !== a.role : true).map((r) => <option key={r} value={r}>{ACCOUNT_LABELS[r]}</option>)}
        </SelectField>
      ) : <span className="rp-muted">Cards, loans and investments cannot have a role</span>,
    },
  ]
  const categoryColumns: Column<RoleCategory>[] = [
    { key: 'name', header: 'Category', render: (c) => c.name },
    {
      key: 'role', header: 'Counts as',
      render: (c) => (
        <SelectField
          label={`Role for ${c.name}`}
          value={c.role}
          busy={busy}
          onChange={(e) => onCategoryRole(c.id, c.name, e.target.value as CategoryRole)}
        >
          <option value="spending">Spending</option>
          <option value="debt_payment">Debt payment</option>
        </SelectField>
      ),
    },
  ]
  const aliasColumns: Column<MerchantAlias>[] = [
    { key: 'pattern', header: 'When the name', render: (a) => `${a.matchType === 'exact' ? 'is' : 'contains'} "${a.pattern}"` },
    { key: 'canonical', header: 'Show it as', render: (a) => a.canonical },
    { key: 'do', header: 'Action', render: (a) => <Button busy={busy} onClick={() => onRemoveAlias(a.id, a.canonical)}>Remove alias for {a.canonical}</Button> },
  ]

  return (
    <>
      <Surface title="Accounts">
        <p className="rp-muted">A savings account counts as Saved unless you say otherwise. Checking accounts are not counted until you give them a role.</p>
        <Table caption="Account roles" columns={accountColumns} rows={roles.accounts} rowKey={(a) => a.id}
          empty={<EmptyState title="No accounts" hint="Add an account first." />} />
      </Surface>
      <Surface title="Categories">
        <p className="rp-muted">Debt payments are shown apart from spending, so paying down a loan does not look like spending more.</p>
        <Table caption="Category roles" columns={categoryColumns} rows={roles.categories} rowKey={(c) => c.id}
          empty={<EmptyState title="No expense categories" hint="Expense categories appear here." />} />
      </Surface>
      <Surface title="Merchant aliases">
        <p className="rp-muted">Fold different spellings of a merchant into one name. Stored transactions are not changed.</p>
        <AliasForm busy={busy} onAdd={onAddAlias} />
        <Table caption="Merchant aliases" columns={aliasColumns} rows={aliases.aliases} rowKey={(a) => a.id}
          empty={<p className="rp-muted">No aliases yet.</p>} />
      </Surface>
    </>
  )
}

function AliasForm({ busy, onAdd }: { busy: boolean; onAdd: SetupViewProps['onAddAlias'] }) {
  const [pattern, setPattern] = useState('')
  const [matchType, setMatchType] = useState<AliasMatchType>('contains')
  const [canonical, setCanonical] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const [fields, setFields] = useState<{ pattern?: string; canonical?: string }>({})

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    const next = {
      ...(pattern.trim() === '' ? { pattern: 'Enter the name to look for.' } : {}),
      ...(canonical.trim() === '' ? { canonical: 'Enter the name to show instead.' } : {}),
    }
    setFields(next)
    if (Object.keys(next).length > 0) { setProblem(null); return }
    const result = await onAdd(pattern.trim(), matchType, canonical.trim())
    setProblem(result)
    if (result === null) { setPattern(''); setCanonical('') }
  }

  return (
    <form className="rp-alias" onSubmit={(e) => void submit(e)} noValidate>
      <Field label="When the name" autoComplete="off" value={pattern} error={fields.pattern} onChange={(e) => setPattern(e.target.value)} />
      <SelectField label="Matches" value={matchType} busy={busy} onChange={(e) => setMatchType(e.target.value as AliasMatchType)}>
        <option value="contains">Contains the text</option>
        <option value="exact">Is exactly the text</option>
      </SelectField>
      <Field label="Show it as" autoComplete="off" value={canonical} error={fields.canonical} onChange={(e) => setCanonical(e.target.value)} />
      <div className="rp-alias__action">
        <Button type="submit" busy={busy}>Add alias</Button>
        <FormError message={problem} />
      </div>
    </form>
  )
}
