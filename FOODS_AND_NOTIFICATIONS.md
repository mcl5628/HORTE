# HORTE — Foods and attention reminders

This release adds food inventory and in-app reminders to the Weekly Payments Desk version of HORTE. It preserves the existing recruitment, attendance, leaf reports, deliveries, expenses, requisition and payment workflows.

## Apply the update on your existing Windows PC

1. In the terminal running HORTE, press **Ctrl+C** to stop it.
2. From your existing project folder, run `npm run backup` and keep the resulting backup.
3. Extract the update ZIP into a temporary folder. Copy its `app`, `components`, `lib`, `scripts` and `tests` folders, together with this guide, into your existing `HORTE_Estate_Manager` folder. Merge folders and replace the corresponding source files when Windows asks. Use the folder containing `package.json`; do not create a second nested project folder.
4. Keep your existing `data` folder, uploads, configuration and account credentials. The update contains no estate database and requires no database reset.
5. Start HORTE with `npm run dev`, then open `http://127.0.0.1:3000` and refresh the browser. No new dependency is introduced by this update.
6. If you normally use production mode, run `npm run build` and then `npm start` after copying the files.

The separate **complete project ZIP** is for a new extraction or a complete source copy. Extract it, open a terminal in its `HORTE_Estate_Manager` folder, run `npm install`, then `npm run dev`. The project requires Node.js 22.13 or newer; the supplied build was checked using Node 24. Keep an existing installation's records in its original data location, or transfer a stopped-server backup deliberately before switching folders.

For phones and tablets on the estate's local network, continue to use the project's existing `npm run dev:lan` or production `npm run start:lan` command and the PC's local network address. The PC must remain running.

## Accounts and responsibilities

Use separate **Clerk** and **Manager** sign-in accounts. The director creates or updates these in Estate settings. A live account containing both Clerk and Manager roles cannot enter or edit food records. A manager cannot approve a food entry that the same account originally recorded or last edited, even if its roles later change. The clerk and manager must sign in separately to test this workflow.

| Task | Clerk | Manager |
| --- | --- | --- |
| Record opening stock, restocks and daily usage | Yes | No |
| Edit an unapproved entry | Yes | No |
| Correct and resubmit a returned entry | Yes | No |
| Approve an independently recorded entry | No | Yes |
| Return a pending entry with a correction note | No | Yes |
| Cancel an unapproved entry with a reason | Yes | No |
| Change an approved entry | No | No |
| View stock and generate usage reports | Yes | Yes |

The director can review food records. Supervisor-only accounts do not receive the food ledger or management alerts.

## Food store setup

The three foods are **Beans, Posho and Salt**. All quantities use kilograms with up to three decimal places. For example, 500 g is `0.5` kg and 125 g is `0.125` kg. Convert bags or packets to their measured total kilograms before recording them.

There are no invented opening balances. Use **Foods → Opening count** to record the stock physically in store when the ledger begins. Record one opening count per food; a verified empty store can be entered as zero. Give the count its actual date and source-book reference. The manager approves it before it becomes available stock. An opening count must not be later than the first already-approved movement for that food. New supplies after setup use **Restock**.

## Food calculator

Choose the feeding date in **Foods → Food calculator**. Check the staff attendance and final morning plucker count before submitting the report.

| Food | Calculation | Example for 15 people |
| --- | --- | --- |
| Posho | Divide the headcount by 4. Select **Round posho to the nearest whole kg** to round halves up. | 3.75 kg or 4 kg |
| Beans | Divide the headcount by 8. Select **Round beans to the nearest whole kg** to round halves up. With it off, count only full groups of 8. | 1 kg or 2 kg |
| Salt | Allow 0.5 kg when anyone is eating. | 0.5 kg |

Both options start off for each new day. Each option updates only its own issue field. The clerk can still enter the actual quantities issued and explain any difference. The report saves the calculation and rounding choices for manager review. Only positive issues reduce stock. An approved report with all quantities at zero leaves stock unchanged.

Daily reports and kitchen issues require a working day. To inspect an earlier cancellation, select the cancelled reference in the report history. **Back to daily report** opens the active report for that date.

## Restocks and daily usage

### Restock

Choose a food, date and quantity. Enter the source-book page or voucher reference. Supplier, total purchase cost in UGX and notes are available for supporting details. The new record appears as **Awaiting approval**.

The purchase cost is a record of the food received. It does **not** automatically create an expense or record a cash payment. Continue to record any payable supplier expense through the established Expenses workflow, using a matching voucher reference, so it is counted once.

### Daily usage

Choose a food, actual usage date, quantity and source reference. Optional details include the cook or recipient, meal or purpose, people served and notes. More than one issue may be recorded on a day; approved quantities are combined in that day's usage total. HORTE checks for duplicates at entry and approval using the date, food, quantity and book reference, plus the supplier for deliveries or recipient and meal for issues. For two genuinely separate identical movements, give each its own book line reference.

New forms start on the current date in Uganda. Editing an existing record retains its saved date. If a form stays open across midnight, the clerk's chosen date remains unchanged.

### Review

The manager opens **Review**, checks the source details and confirms approval. If a detail is wrong, the manager uses **Return to clerk** and explains what needs correction. The clerk edits the returned entry and resubmits it for review. A duplicate unapproved entry can be cancelled by the clerk with a reason; it remains visible in the history.

Approval applies only to the version the manager reviewed. If another user changes the record first, HORTE requires it to be reopened and reviewed again.

## Stock integrity

Only approved entries affect available stock:

**Available stock = approved opening count + approved restocks − approved usage.**

Pending, returned and cancelled entries do not affect this balance. Cards show pending quantities separately. Approving a usage entry checks the entire stock history: a later restock cannot justify an earlier shortage. For date-only records, approved receipts on a day are available for that day's usage. Approve the relevant opening count or restock before approving usage against it.

Approved entries are locked. This release does not provide a general stock write-off, stocktaking adjustment or approved-entry reversal workflow. If an approved record needs correction, keep the source evidence and use a deliberately reviewed correction process in a later system update; do not delete or edit the database.

All food creation, edits, approvals, returns and cancellations appear under **Activity & audit**, with the account, timestamp and before/after values. Food quantities are calculated using whole grams internally to avoid accumulated decimal rounding errors. Existing revision and retry controls prevent two simultaneous approvals from consuming the same balance twice.

## Duration reports

Open **Foods → Usage report**, choose **From** and **To**, then select **Generate report**. Both dates are included. Quick periods cover today, the current week and the current month.

The report shows each food's:

- Starting approved balance before the selected period.
- Opening counts entered within the period, separately from the starting balance.
- Approved restocks and usage during the period.
- Approved closing balance on the last day.
- Recorded restock purchase costs and supporting movement counts.

It also lists daily approved usage for beans, posho and salt. Days without approved usage are not labelled as confirmed zero consumption. The excluded counts include individual entries and daily reports awaiting approval or correction. Each daily report counts once. If you change the dates, generate the report again to enable export and printing.

**Export report** downloads a CSV containing the summary, daily totals and supporting approved entries. **Print / PDF** opens the browser's print dialog, where **Save as PDF** can be selected. The ledger also supports search, food/type/status filters, pagination and export of all matching entries, not just the displayed page.

## Attention bell

The bell appears in the top bar for Clerk and Manager accounts. Its number is the total outstanding **attention items**. Related items may be grouped into one activity, such as three food entries awaiting approval. The badge clears as the relevant work is completed; merely opening the list does not mark business work complete.

Typical clerk items include attendance awaiting recording, missing daily leaf reports, factory figures available to enter, returned food entries, Friday requisition preparation and recorded wage payments still outstanding. Typical manager items include food and expense approvals, submitted requisitions and Saturday payroll review. A food with an approved stock history also alerts when its available stock is zero; no arbitrary low-stock threshold is assumed.

The feed refreshes every 30 seconds while HORTE is visible and when the window regains focus. It reads the latest server records without replacing an open form or changing its revision. Clicking an alert deliberately opens the relevant page, work week, register section or payroll tab and refreshes its records. A failed refresh is shown as an alert-feed warning; previously shown items may be stale.

## Floating warnings and countdowns

Floating warnings appear during the hour before an established deadline. Countdown times use the server clock and **Africa/Kampala (UTC+3)**:

| Activity | Existing time rule |
| --- | --- |
| Casual attendance | Monday–Saturday, closes at 08:00 |
| Weekly casual recruitment | Sunday 18:00 to Tuesday 18:00 |
| Friday pay requisition | Submit Friday from 08:00 until before 10:00 |

Sunday remains the normal day off. Plucker recruitment remains separately available under the current-week rules. Factory-weight reminders appear from the calendar day after dispatch, including Sunday for Saturday deliveries. They do not invent a receipt submission deadline. Food approvals, expense approvals and daily leaf reports have task reminders without an invented completion time.

The clerk may **Snooze 10 min** or dismiss a floating warning for that activity window. This hides the floating message only: the bell still shows unresolved work. Snooze preferences belong to the signed-in account, workspace and browser; they are not shared between different devices.

A missed Friday requisition can be shown as a warning that the window has closed. This does not unlock late submission or change payroll rules. An attendance or recruitment gate disappears once the existing action window closes.

These are in-app reminders. Keep HORTE and its server open to receive them. This release does not send WhatsApp, email, SMS, operating-system push notifications or closed-browser alarms.

## Verification

This release includes deterministic tests for food stock arithmetic, date-range reports, role permissions, locked approvals, version conflicts, historical shortages and deadline boundaries. Authenticated SQLite tests exercise persistence, concurrent approval protection, safe retries, filtered supervisor access and the attention API. Run them with `npm test`; run TypeScript validation with `npm run typecheck`.

The source ZIPs omit dependencies, build caches, test databases, personal records and passwords. Installing the complete project does not seed live food quantities or real worker records.
