# UI declutter review, per page (2026-12-11)

A starting point for the next declutter pass, not a spec. Twelve read-only reviewers, one per page, each read the source and took one or two fresh light-desktop screenshots of the running app (branch `feat/ui-declutter-foundations` at `b8b051e`).

Limits:

- Dark mode and phone (390px) were **not** visually checked by anyone. The screenshot helper waits for the sidebar link, which is hidden behind the drawer at 390px, so every phone attempt timed out. A follow-up pass needs a phone-aware script.
- Reviewers judged against the declutter rules as briefed (fewer boxes, one primary action, income-only colour, red only for "over", MM-DD-YYYY dates, monospace money, folded rare controls), not against the full plan doc.
- Findings come from one screenshot plus source per page. Items marked (verify) should be checked before acting.

## Cross-page themes (fix once, benefits many pages)

1. **Redundant Surface title and table caption under the page title** (Accounts, Categories, Settings tabs, Recurring, Reports, Forecast). The same word appears three times. Use an untitled Surface with a visually hidden heading/caption, as Budgets and Debt payoff now do.
2. **Boxes inside boxes, a Surface per section** (Dashboard budget breakdown, Recurring, Reports, Settings, Categories, Forecast, Budgets). Use headings and spacing for sections; keep one card for headline figures.
3. **Rarely used controls left in the open** (Accounts "Show archived", Dashboard "Show transfers", Settings Config, Reports Saved columns, Categories help text, Import mapping options). Fold into `Disclosure` or a menu.
4. **Colour rule drift:** Reports "Left over" and "Saved" are green (income-only rule); Budgets amber pace bars are unexplained; Accounts "Safe to spend" is a default blue checkbox; Settings danger cards are red-outlined boxes.
5. **Date format drift:** Transactions group headers ("Mon, Dec 28", year dropped); Reports custom range hint "Year-month-day". The rule is MM-DD-YYYY.
6. **Duplicated controls:** Reports `rp-seg` and Forecast `.fc-seg` / HorizonPicker copy the ui-kit Segmented; PluginCard uses a raw `<details>`; Categories Rules uses a bespoke accordion.
7. **Plugin iframe height:** Forecast list reported cut off (verify); Settings skip link pushing layout on `#plugins` (verify).
8. **Long lists need a cut-off:** Forecast entries (hundreds of rows), Reports categories (15 rows with `$0.00` noise), Budgets unbudgeted.

## Per page: top recommendations

**Dashboard.** Stop stretching cards to the tallest neighbour (large dead space). Render headline tiles bare as intended. Flatten Budget breakdown rows. Show "No budget set" instead of "over" on a $0 budget. Remove the duplicated "Debt-free date" label. Fold Show transfers. Check donut clipping (verify).

**Accounts.** Drop the duplicated Surface title and caption. Add a quiet Assets / Debts line. Hide the Currency column when all accounts share one currency. Brand-style the Safe-to-spend control. Move Show archived out of the header.

**Transactions.** Group headers to MM-DD-YYYY. Replace full-width grey date bands with a lighter style (about 30 bands in 50 rows, page about 4300px). Tabs first; drop Clear unless a filter is active. Sticky bulk bar. Hide the Recurring column when empty. Sentence-case search placeholder.

**Recurring.** Collapse "Did these land?" into a one-line banner or cap it at 2 rows (it pushes the list below the fold). Show confidence or mismatch on suggestions (seed data shows weak matches with one-click Match). Align columns across Income, Bills and Transfers. Drop per-section cards.

**Categories.** Remove the triple "Categories". Hide Under and Slug columns; show Counts as only when not Spending. Fold help text. Collapsed Rules groups should show a condition preview, and rule delete needs confirm or undo. One Expand/Collapse toggle.

**Forecast.** Fold or group the entry list and roll up repeats. Fix iframe height (verify). Reconcile the "Lowest" stat with the table (verify). Tooltip on tap and balance on phone. Use the ui-kit Segmented.

**Budgets.** Add "$" to the Planned input. "Budget this" action on Spent with no budget. Collapse the empty Windows card. Explain or drop amber pace bars. Show carry-in on the summary. Tidy allowance row alignment.

**Debt payoff.** The detail page is still a stack of 6 to 7 equal boxes and uses a plain heading instead of `PageHeader` (the largest remaining gap). Lighter "Estimated" marker. Quieter debt link (drop the chevron, underline on hover). Merge the order/interest table with the Table tab. Sort debts by payoff order. Fixed rate decimals.

**Reports.** Make Share the primary action and move Setup out of the tab row. Remove green from Left over and Saved. Fold Saved detail columns and Sinking funds. Top 8 categories with Show all. MM-DD-YYYY in the custom range.

**Import.** Styled file drop zone instead of the native input. Flatten the numbered step cards and collapse finished steps. Fold optional mapping fields. Move Undo into a row menu with confirmation. Drop the Row column.

**Settings.** People as a table (rows are cards in a card, about 450px for five people). Remove tab-named Surface titles. Fold Config and About. Wrap plugin descriptions. Quiet Danger zone. Hide Save until the timezone changes. Tab bar at 390px. Investigate the skip-link jump (verify).

**Sign-in, setup and shell.** Real h1 and logo alt text. Make "Create an account" a quiet link. Show the password hint and a show-password toggle. Wizard: hide Back on step 1, pin errors near the footer, reserve footer height.

## Suggested order

1. Cross-page: untitled-Surface pattern, Disclosure for rare controls, shared Segmented, colour and date fixes (small, wide effect).
2. Debt payoff detail page.
3. Dashboard dead space and nested boxes; Recurring suggestions panel; Transactions date bands.
4. Settings People table; Import flow; Categories columns and rules.
5. Phone and dark pass with a fixed screenshot script, then re-run the reviewers on the changed pages.
