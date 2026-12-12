import { useState } from 'react'
import type { PluginPageProps } from '@wickermoney/plugin-sdk'
import { Button, Help, PageHeader, Spinner, Surface } from '@wickermoney/ui-kit'
import './styles.js'
import { AccountLineForm } from './components/AccountLineForm.js'
import { AccountLinesTable } from './components/AccountLinesTable.js'
import { AddLineForm } from './components/AddLineForm.js'
import { AdoptDraftBanner } from './components/AdoptDraftBanner.js'
import { BudgetLinesTable } from './components/BudgetLinesTable.js'
import { MonthNavigator } from './components/MonthNavigator.js'
import { MonthTotals } from './components/MonthTotals.js'
import { SectionNotice } from './components/SectionNotice.js'
import { UnbudgetedPanel } from './components/UnbudgetedPanel.js'
import { WindowForm } from './components/WindowForm.js'
import { useBudgetMonth, type MessageSection } from './hooks/useBudgetMonth.js'
import type { AccountLine, MonthLine } from './models/index.js'

const WINDOWS_ABOUT = 'Set money aside for a date range, like holiday gifts from October 1 through December 25.'
const ALLOWANCES_ABOUT = 'Set aside spending money from one account, like $150 a month.'

/**
 * A month of budget, as one editable table.
 *
 * Two behaviours shape the page.
 *
 * **A month that has not been planned yet is shown as a draft, not as
 * emptiness.** Last month's lines appear with their plans, greyed, and nothing
 * is written until the user changes one or accepts the lot. Opening next month
 * to see what it looks like is a read, and a read must not write.
 *
 * **Every number except the plan is derived.** Spend, carry-forward and
 * remaining are recomputed from the ledger on each load, so nothing here can
 * disagree with the transactions page, and a receipt imported late against an
 * old month silently corrects every month after it.
 *
 * Exposed to the host as a default export.
 */
export default function BudgetsPage({ ctx }: PluginPageProps) {
  const budget = useBudgetMonth(ctx)
  const { month, monthKey } = budget
  const money = ctx.formatMoney
  const [editingWindow, setEditingWindow] = useState<MonthLine | null>(null)
  const [editingAccountLine, setEditingAccountLine] = useState<AccountLine | null>(null)
  // The forms are opened by the button beside their section's title, so a month is not a wall of empty forms.
  const [addingLine, setAddingLine] = useState(false)
  const [addingWindow, setAddingWindow] = useState(false)
  const [addingAllowance, setAddingAllowance] = useState(false)
  const accountLines = month?.accountLines ?? []
  // Windows live in the Lines table, so their card exists only while its form is open; otherwise it is one quiet link.
  const windowsEmpty = editingWindow === null && !addingWindow
  const allowancesEmpty = accountLines.length === 0 && editingAccountLine === null && !addingAllowance
  const allowanceHelp = (
    <Help label="How account allowances work">
      <p className="bud__note">
        An allowance is money set aside to spend from one account, like $150 a month of
        spending money. It counts everything that leaves the account, whatever the category,
        except the categories you leave out, so holiday gifts that have a window of their own
        do not eat into it. What is left carries into next month. It is kept out of the totals
        above, since the same spending is also counted in its categories.
      </p>
    </Help>
  )
  const categoryNames = new Map(budget.categories.map((c) => [c.id, c.name]))
  // A message is shown in the section it is about, so it is next to what the person just did.
  const noticeFor = (section: MessageSection): string | null =>
    budget.messageSection === section ? budget.message : null

  return (
    <div className="page bud">
      <PageHeader
        title="Budgets"
        titleAside={(
          <MonthNavigator
            monthKey={monthKey}
            draft={month?.draft === true}
            isThisMonth={month !== null && month.today.slice(0, 7) === monthKey}
            onPrevious={budget.previousMonth}
            onNext={budget.nextMonth}
            onThisMonth={budget.thisMonth}
          />
        )}
        actions={month === null ? undefined : (
          <Button className="bud__add-line" variant="primary" aria-expanded={addingLine} onClick={() => { setAddingLine((open) => !open) }}>
            Add line
          </Button>
        )}
      />

      <Surface>
        <h2 className="wm-visually-hidden">Summary</h2>
        <SectionNotice message={noticeFor('month')} />

        {month === null ? <Spinner label="Loading the month" /> : (
          <>
            <MonthTotals summary={month.summary} formatMoney={money} />
            {(month.draft && month.lines.some((l) => l.draft)) || accountLines.some((l) => l.draft) ? (
              <AdoptDraftBanner
                monthKey={monthKey}
                busy={budget.busy}
                onAdopt={() => void budget.adopt()}
              />
            ) : null}
          </>
        )}
      </Surface>

      {month !== null ? (
        <Surface
          title="Lines"
          titleAside={(
            <Help label="How lines, rolling over and windows work">
              <p className="bud__note">
                <strong>Rolls over</strong> makes a line a sinking fund: what is left at the end of the
                month is added to the next one, and overspending is carried too. Leave it off for a
                monthly allowance like groceries. The mark on each bar is today — a line at 80% is
                fine near the end of the month and a problem near the start. A <strong>window</strong>{' '}
                is measured against its own dates instead of the month.
              </p>
            </Help>
          )}
        >
          <SectionNotice message={noticeFor('lines')} />
          {addingLine ? (
            <div className="bud__add-card">
              <AddLineForm
                categories={budget.categories}
                lines={month.lines}
                busy={budget.busy}
                onAdd={budget.addLine}
              />
            </div>
          ) : null}
          <BudgetLinesTable
            month={month}
            edits={budget.edits}
            planErrors={budget.planErrors}
            busy={budget.busy}
            formatMoney={money}
            formatDate={ctx.formatDate}
            onEditPlan={budget.editPlan}
            onSave={(line, planned, rollover) => void budget.save(line, planned, rollover)}
            onRemove={(line) => {
              if (editingWindow?.id === line.id) setEditingWindow(null)
              void budget.remove(line)
            }}
            onEditWindow={setEditingWindow}
          />
        </Surface>
      ) : null}

      {month !== null && (editingWindow !== null || addingWindow) ? (
        <Surface
          title="Windows"
          description={WINDOWS_ABOUT}
        >
          {editingWindow !== null || addingWindow ? (
            <WindowForm
              categories={budget.categories}
              monthKey={monthKey}
              editing={editingWindow}
              busy={budget.busy}
              onSave={budget.saveWindow}
              onCancel={() => { setEditingWindow(null); setAddingWindow(false) }}
            />
          ) : null}
        </Surface>
      ) : null}

      {month !== null && (accountLines.length > 0 || editingAccountLine !== null || addingAllowance) ? (
        <Surface
          title="Account allowances"
          description={ALLOWANCES_ABOUT}
          titleAside={allowanceHelp}
          action={editingAccountLine === null && !addingAllowance ? (
            <Button className="bud__section-action" onClick={() => { setAddingAllowance(true) }}>Add an allowance</Button>
          ) : undefined}
        >
          <SectionNotice message={noticeFor('allowances')} />
          {accountLines.length > 0 ? (
            <AccountLinesTable
              lines={accountLines}
              monthKey={monthKey}
              today={month.today}
              busy={budget.busy}
              categoryName={(id) => categoryNames.get(id) ?? 'a removed category'}
              formatMoney={money}
              onEdit={setEditingAccountLine}
              onRemove={(line) => {
                if (editingAccountLine?.accountId === line.accountId) setEditingAccountLine(null)
                void budget.removeAccountLine(line)
              }}
            />
          ) : null}
          {editingAccountLine !== null || addingAllowance ? (
            <AccountLineForm
              accounts={budget.accounts}
              categories={budget.categories}
              editing={editingAccountLine}
              busy={budget.busy}
              onSave={budget.saveAccountLine}
              onCancel={() => { setEditingAccountLine(null); setAddingAllowance(false) }}
            />
          ) : null}
        </Surface>
      ) : null}

      {/* With nothing set up, the two optional features are one quiet block of text links, not two empty cards. */}
      {month !== null && (windowsEmpty || allowancesEmpty) ? (
        <section className="bud__quiet" aria-label="More ways to budget">
          <SectionNotice message={allowancesEmpty ? noticeFor('allowances') : null} />
          {windowsEmpty ? (
            <div className="bud__quiet-item">
              <p className="bud__note">{WINDOWS_ABOUT}</p>
              <button type="button" className="bud__link" onClick={() => { setAddingWindow(true) }}>
                <span aria-hidden="true">+ </span>Add a window
              </button>
            </div>
          ) : null}
          {allowancesEmpty ? (
            <div className="bud__quiet-item">
              <div className="bud__note bud__note--row">{ALLOWANCES_ABOUT} {allowanceHelp}</div>
              <button type="button" className="bud__link" onClick={() => { setAddingAllowance(true) }}>
                <span aria-hidden="true">+ </span>Add an allowance
              </button>
            </div>
          ) : null}
        </section>
      ) : null}

      {month !== null && month.unbudgeted.length > 0 ? (
        <UnbudgetedPanel month={month} formatMoney={money} busy={budget.busy} onBudget={budget.addLine} />
      ) : null}
    </div>
  )
}
