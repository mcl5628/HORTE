# HORTE Estate Manager

A portable estate application for **Hippos of the River Tea Estate (HORTE)**: tea plucking and deliveries to Muzizi Tea Factory, coffee, Hass avocado, attendance, weekly casual payroll, cash, expenses, crop sales, food stock and attention reminders.

The application runs on your computer with a local sign-in account and a built-in SQLite database. No ChatGPT account, external database or cloud storage service is required. Phones and tablets can use the same estate through the computer’s local network address while its server is running.

**For the quickest first run, open [START_HERE.md](START_HERE.md).** This README covers setup, the estate workflow, storage and maintenance. For this release and its installation steps, read [REQUISITION_SUMMARY_UPDATE.md](REQUISITION_SUMMARY_UPDATE.md). The farm report guide is in [REPORTS_UPDATE.md](REPORTS_UPDATE.md). The dark green bell and sidebar badges share the same role-specific notification feed; earlier drafts remain separate. The earlier [FOODS_AND_NOTIFICATIONS.md](FOODS_AND_NOTIFICATIONS.md) guide remains available for the full food and reminder workflow.

## Install and open

Use **Node.js 24 LTS**, which includes npm. The minimum supported Node.js version is **22.13** because the application uses Node’s built-in SQLite API.

Extract the ZIP first. Open a terminal in the extracted **HORTE_Estate_Manager** folder containing `package.json`. Replace the example path with the folder’s actual location.

### Windows PowerShell

```powershell
cd "C:\path\to\HORTE_Estate_Manager"
node --version
npm --version
npm install
npm run dev
```

### macOS or Linux Terminal

```sh
cd "/path/to/HORTE_Estate_Manager"
node --version
npm --version
npm install
npm run dev
```

Open **http://localhost:3000** on that computer. Keep the terminal open while using the application. Press **Ctrl+C** there to stop it.

The command is **`npm install`**, with a **p**. If PowerShell blocks `npm.ps1`, use `npm.cmd install` and `npm.cmd run dev` in the same folder.

Installation needs internet access to download dependencies. After installation, local use needs a connection to the running application server; internet access is not required. No `.env` file or database-creation command is needed for default setup. Database tables and migrations are initialized automatically.

## Owner account, roles and first setup

On the first visit, create the owner with your name, email and a password of **10–256 characters**. There is no preset operational username or password. The email is your local sign-in identifier. Setup signs the owner in automatically.

The estate owner is the only director. HORTE allows one active manager and one active clerk. Supervisors continue to use their paper books. For the hosted project, see [Supabase account setup](SUPABASE_ACCOUNTS.md). For local installations, use **Estate settings**.

1. Under **User accounts**, select **Assign account**. Enter the person’s name, email and one available role.
2. In **Local credentials**, create or reset that active member’s password. Give the intended person their details through your normal private channel.

Staff records are separate from sign-in accounts. Local installations do not send email. Local password resets end the target member’s existing sessions, including your current session if you reset your own password.

HORTE signs users out after five minutes without input. A warning appears with 30 seconds left. Select **Stay signed in** to continue, and save unfinished entries before leaving the device. Activity in another tab using the same login counts. Background updates and opening the tab alone do not extend the session. The server checks the deadline for both local and hosted access. The existing maximum session lifetime still applies.

| Role | Responsibility |
| --- | --- |
| Director | Estate-wide review, people records and account access; provides payroll cash outside the application |
| Manager | Sets dated wage rates, reviews and sends funding requests and approves final payroll, confirms cash counts; physically receives and pays payroll cash |
| Clerk | Records supervisors’ books, attendance, weighings, deliveries, receipts, expenses and sales; prepares estimates and records actual cash receipts and payouts |

The server checks account assignments and approvals. To replace an employee, suspend the previous account first. If legacy accounts share a role, the director should suspend the duplicate assignments before using that role.

### Enter HORTE’s actual information

The real estate starts empty. Actual worker numbers, names and wage rates must be supplied by HORTE.

- The director can open **People & attendance → Manage staff** or **Estate settings → Staff records**. Select **Add manager** or **Add clerk**, enter the worker ID and name, check the primary team and select **Add to active staff**. Use **Add staff member** for the director, supervisors or other staff. An active Manager appears in the cash and payment forms.
- Use **Recruitment** for weekly tea shamba, coffee and Hass workers, and for tea pluckers. Enter names and select the sector; the system assigns the weekly worker number and retains a separate unique record identity. Casual recruitment follows its Sunday–Tuesday window. Pluckers can join the current working week on any eligible day, subject to already-finalized work/payroll locks.
- In **Wage rates**, enter UGX/kg for tea pluckers and UGX/day for tea shamba, coffee and Hass casuals. New rates must be at least UGX 1 per unit and can have up to three decimal places. Supply the effective date and reason. If positive work would round to UGX 0, check the weight and rate before requesting funds or approving payroll.
- To correct a rate, select the original team and effective date and enter the revised amount. The latest correction applies to open payroll. Earlier versions remain in history. Approved registers show the rate used for pay and list subsequent revisions separately. A paid payroll stays locked.
- Begin daily records from the supervisors’ books, retaining book/page references.

The manager’s sign-in role and manager staff record serve different purposes. Both are needed for the cash workflow.

## Production records only

HORTE now starts in the **real, password-protected estate**. It has no sample workspace, example workers, generated transactions or data-reset switch. After signing in, all figures come directly from the local SQLite database (`data/horte.sqlite`). A new installation begins without worker or attendance records; the three baseline casual wage policies remain subject to manager adjustment.

An old browser bookmark containing `?workspace=demo` is redirected to real sign-in. Browser-only sample storage from older releases is discarded during startup and is **never imported into SQLite**. Your legitimate saved workers, receipts, food, payroll, accounts and approvals remain unchanged.

## Worker allocation

Open **Worker allocation** to view today's register in Uganda time. Tea pluckers, Tea shamba, Coffee and Hass avocado follow the estate work calendar. Cattle and poultry can receive care every day, including Sundays and public holidays.

1. Supervisors record activities and crew sizes in their books. The clerk opens **Allocate workers** for the sector, enters the supervisor and book page, and records the location, crew, target and any inputs for each activity. If no work is assigned, record the reason.
2. Use **Add activity** for other jobs in the same sector. Choose **Separate crew** for simultaneous work. If 18 workers weed and 8 spray, the total is 26. If 10 of the weeders do another job later, select **Shared crew** and their original activity to keep the total at 26. The book identifies individual workers.
3. Check headcounts against recruitment or the supervisor's expected numbers. The clerk can save a draft or submit for manager approval. Editing a pending submission replaces it, so submit the latest version before midnight. Amending an approved allocation requires a reason and fresh approval. The existing approval stays active during review.
4. The manager opens **Awaiting approval** to approve or return a submission with feedback. After approval, the clerk can record same-day results under **Daily progress**. Use **Revise allocation** to document a changed split, the reason and book reference. Crop revisions require completed attendance. Permanent livestock crews use the supervisor's book.
5. At midnight in Uganda, the day's entries lock. Drafts cannot be submitted later. The manager can still approve or decline a submitted allocation with its original date and wage rates. A late decision cannot reopen entry or progress. Use the date controls to inspect an earlier day. **History** retains prior records, including earlier weekly plans.

The director can monitor allocations and compare approved work with attendance, wages, production and Store requirements. **Export day** downloads approved activities and results. Allocating workers does not recruit staff, mark attendance, post production, reserve supplies, pay wages or change requisitions.

## Weekly recruitment and corrections

The clerk can register tea shamba, coffee and Hass workers from Sunday at 6 pm until Tuesday at 6 pm Uganda time. Before 8 am on an open day, a new worker can start that day. At or after 8 am, their first day moves to the next open day that week. If none remains, recruitment closes for that week. For a Wednesday opening after two holidays, register the workers in advance by Tuesday before 6 pm. Pluckers follow the daily leaf report and work calendar.

Check the weekly ID and sector when a name matches another recruit. Confirm only for different people. The system checks all sectors and repeated names in a batch. The audit log keeps the confirmation.

To fix a spelling, the manager opens **Recruitment**, finds the worker by ID and chooses **Correct spelling**. Check the name against the book, enter the reason and select **Approve correction**. The ID, sector, dates, attendance and earnings stay with that worker. Signed reports keep their original names. Approved payroll or a wage payment locks the correction.

Calendar edits keep each worker’s saved start date. The manager can move an unused plucker to the current week only when the original recruitment record supports an earlier assignment error. Reopening a day does not make a scheduled future recruit eligible for this correction.

## Daily work and weekly payroll

The work week is **Monday–Saturday, with Sunday off**. Payday is normally Saturday. In a short week it can be any working day from Tuesday through Friday. Business dates use **Africa/Kampala**.

In **Work calendar**, the manager can plan the current or a future week. Choose a status for each day and select **Save calendar**. Everyone can view the schedule. A public holiday or estate closure skips attendance, daily field and food reports, work reminders and wages. Existing records, a live requisition and approved payroll protect the schedule from conflicting changes.

Coffee and Hass activities, tea field applications and crop production require a working date. HORTE checks the activity date when saving and again at approval. Pending, returned and approved crop records keep the date open. Correct the date or cancel an incorrect unapproved record before closing that day. Store receipts, livestock care and financial transactions remain available on days off.

Choosing a holiday or closed day as payday asks the manager to confirm reopening it. Check the revised schedule before saving. **Discard changes** restores the saved week.

The last working day is payday. Selecting an earlier payday closes later working days. The manager must send the requisition on the previous working morning before noon Uganda time. For example, if Friday is a holiday and Saturday is payday, send on Thursday. A fully closed week has no payroll. A one-day week supports actual payroll but has no earlier working morning in the week for a request. Weeks without a saved calendar keep flexible next-day requests.

The day view and six-day register use the same records. Weekly worker rows retain the ID, full name and separate dated Monday–Saturday entries.

- Weekly day-paid casuals earn one day for **Present**. The clerk checks the supervisor's attendance book before the daily 08:00 cutoff. After the cutoff, a previously marked worker can be unchecked under the existing rule; older days remain locked.
- Before **10:00 AM Uganda time**, the clerk marks pluckers Present in **Daily Register → Tea pluckers → Morning attendance** and submits a locked morning register report for the Food Calculator. Later, tea pluckers earn strictly from their individual **field kilograms**. Enter each eligible plucker's daily kilograms, including a confirmed zero where appropriate, then select **Create report**. This freezes the daily field total and creates the corresponding delivery.
- Weekly recruits appear in their chosen sector. Recruitment identities and sectors remain controlled; approved work is not silently reassigned.
- In **Daily register → Staff attendance**, the clerk taps **Present** or **Absent** in Day view or the weekly grid. Each tap saves immediately. A new mark uses the home sector and records HORTE staff register as the source. Use **Details** for the actual work sector, a supervisor’s book reference or notes. Tapping the other status keeps those details.
- Staff attendance locks at midnight Uganda time. Earlier dates remain available for review. Unmarked days stay blank and cannot be filled retrospectively. Holidays and closed days follow the work calendar. Staff attendance does not create casual wages or permanent-staff salary calculations.
- **People & attendance** summarizes today's attendance by sector. Pluckers appear after the final daily weighing report; zero kilograms is not proof of physical absence.

The manager can change rates with an effective work date. Each day uses that date’s rate, including records entered late. Quantities and rates support three decimal places; each worker’s daily earnings are rounded to a whole UGX using exact calculations. Approved payroll retains its saved figures when later rates are entered.

### Director’s dashboard

The director lands on the weekly dashboard and can record Mobile Money transfers and review discrepancies. Use the week arrows to review earlier weeks or **This week** to return. The open dashboard refreshes every minute while visible. **Print** uses the selected week and chart.

- **Funding requested** includes only requisitions sent to the director. Open a document to inspect the manager’s submission. Wage funding and expense balances appear separately.
- **Payroll and cash** tracks recorded wages, receipts, worker payments, returned cash and the latest cash count for that payroll week. Open **Reconciliation** to compare the wage plan with approved pay. Earlier unpaid wages link to their original payment sheets.
- **Needs attention** links to exceptions including wage shortfalls, cash count differences and pending receipts. Stock alerts apply to the current week only.
- **Daily work** switches between green leaf, day-paid casual turnout and wages. Factory gain or loss uses matched deliveries only. Expenses and sales include Sunday and use the original invoice dates, with the latest payments applied.

### Mobile Money acknowledgement

The director sends all funds to the manager through MTN or Airtel outside HORTE. Each submission keeps its original amount and has a separate transfer history.

1. From the director’s dashboard, open **Record money sent** for a released requisition. Enter the manager’s mobile number, transaction ID, Uganda time and full amount, including expense money. For an instalment, check the wage and expense split and give a reason. A redacted transaction screenshot or PDF is optional. Never upload a PIN or one-time password.
2. The manager who submitted the request opens the notification or **Payroll & Cash → Mobile Money**, checks the Mobile Money message and enters the actual amount credited. A matching amount produces a printable acknowledgement. Pending transfers reserve their amounts against the request.
3. Enter zero for missing funds or the amount actually credited for a discrepancy. Explain the difference. The amount stays unconfirmed until the manager confirms full receipt or the director verifies and accepts the reported amount. The history retains the original transfer and resolution. Any unfunded amount becomes available for another transfer.
4. The manager makes supplier payments. The clerk records those payments against the actual invoices in **Expenses**. Acknowledging a transfer never settles an invoice.
5. Once the manager withdraws wage cash, the clerk opens the acknowledgement and chooses **Record wage withdrawal**. Enter the physical amount and withdrawal transaction ID. Only this amount enters payroll cash. Record any fees separately. Use **Other cash received** only for independent physical handovers.

**Transfer corrections and custody**

- Every new transfer is limited to UGX 5,000,000 including the withdrawal allowance. Split larger payments into separately referenced instalments. A transaction ID used for a payroll withdrawal cannot be used again on a livestock Mobile Money receipt.
- If a manager reports the wrong credit, the manager can correct the amount with evidence. HORTE keeps the earlier reports. The director reviews any remaining discrepancy. For a genuine excess, verify that it was returned and enter the return reference before closing the transfer.
- If the receiving account is inactive or unverified, the director checks who holds the funds and records evidence under **Mobile Money**. For a pending transfer, use **Reassign for confirmation**. The new manager confirms the credit independently. A new instalment also requires an active recipient.

The wage amount still in Mobile Money follows confirmed allocations less recorded wage withdrawals. HORTE does not connect to a mobile network or verify provider messages automatically.

### Withdrawal charges for Uganda Mobile Money

The director selects the manager’s receiving network and enters the funding amount before charges. HORTE assumes a single agent withdrawal of the full amount. Choose **Withdraw part or split withdrawals** to exclude electronic payments or plan several cash withdrawals. Use **No withdrawal allowance** when no allowance was sent. Record only transfers actually made.

For example, UGX 100,000 cash needs UGX 1,925 in agent fees and UGX 500 in withdrawal tax. The manager should receive UGX 102,425. Two withdrawals of UGX 50,000 each instead need UGX 103,500 in total. The sender’s own transfer fee is separate. Check the network quote before sending.

The calculator uses the [MTN Uganda](https://www.mtn.co.ug/tariffs/mobile-money-tariffs/) and [Airtel Uganda](https://www.airtel.co.ug/airtelmoney/transaction_fees) agent tariffs checked on 26 December 2026. Update the table in `lib/mobile-money.ts` when rates change. Estimated tax is 0.5% per withdrawal rounded to whole shillings. Use separate transfers if funding plus charges exceeds UGX 5,000,000.

The manager acknowledges the full wallet credit. On a discrepancy, the director checks how much was reserved for charges before accepting the split. The allowance stays outside requisition limits, wages, supplier balances and physical cash. The clerk records only actual wage cash withdrawn. The network’s actual deduction can differ from the estimate. Historical transfers keep their original figures.

### Requisition vs actual payroll

Open **Payroll & Cash → Reconciliation** or use the overview shortcut. HORTE compares the gross wages in all requisitions sent to the director for the selected week with the weekly register. The wage difference is approved payroll minus planned wages. It stays pending until the manager approves payroll. Review the team totals and the dated changes in attendance, field kilograms and amounts. Use **Export reconciliation** for CSV or **Print** for a paper copy.

Cash already applied reduces the funding requested. Expense balances are shown separately. Expected wage cash on hand is receipts less cash returns and worker payouts. Subtracting unpaid approved wages gives the remaining balance or cash shortfall. Viewing the report leaves every payroll, requisition and cash record unchanged.

### Supplementary payroll funding

After approving actual wages, the manager can open **Weekly payroll → Review shortfall** or **Payroll & Cash → Reconciliation**. The manager can send a supplementary request on or after payment day, including after noon. It requires a released pay requisition and a net increase in approved wages. HORTE accounts for wage savings, payments, physical cash, confirmed Mobile Money, pending or disputed transfers and amounts still available on existing requests. Supplier funds stay separate.

For example, 5,400 kg weighed against 5,000 kg planned at UGX 300 per kg adds UGX 120,000. Casual wage savings of UGX 40,000 reduce the increase to UGX 80,000. Any extra wage funds already available reduce the amount further.

Check the final payroll before selecting **Send supplementary request to director**. Sending locks that payroll against reopening. The director can review the alert and record the transfer under **Mobile Money**. The manager acknowledges receipt and the clerk records the withdrawal as usual. The original requisition, its wage plan and the approved earnings stay unchanged. The manager can select either document under **Pay requisition** to download its PDF.

### Pay requisition and cash close

1. On the **morning before payment**, open **Payroll & Cash → Pay requisition**. The clerk checks attendance through today and final field reports through yesterday, then enters two green leaf estimates for the request day and payday. HORTE assumes every eligible day-paid casual will work on payday. Preparation can start before 08:00.
2. This week’s approved unpaid expense balances enter automatically. Pending items are flagged. Select any uncovered earlier balances individually and explain each one. The **manager** reviews, approves and sends the request to the director **before noon Uganda time**. Only the manager can download the PDF after release.
3. The **director** records the transfer to the manager. The manager acknowledges receipt and the clerk records wage withdrawals. On payment day the manager approves final payroll after all actual attendance and field kilograms are recorded. The payment date on the released request sets the planned last workday. Without a released payment date or a saved calendar, Saturday remains the default.
4. The **manager** pays each worker. In **Payroll & Cash → Payments**, the clerk records the full remaining approved balance after the worker acknowledges receipt. A successful payment changes Pay to Paid.
5. Under **Cash & checks**, give a reason for a cash advance received before the week. Returns and counts cannot predate the week. Use the actual date for late entries.
6. The clerk can record a return of free cash. Returning reserved wages requires a reason and independent manager review. Under **Reserved wage returns**, the manager enters handover evidence and the plan for paying workers, or rejects the request with a reason. Approval deducts the cash once. Unpaid wages stay due.
7. The manager records the physical count and explains any difference from expected cash. A count leaves the cash ledger unchanged.

The manager can reopen approved payroll before any payouts by giving a reason. HORTE retains the earlier approval. Staff attendance follows its own same-day correction window, even if casual payroll has closed.

Cash is tracked by payroll week. Returning cash does not cancel unpaid wages. Supplier payments and buyer collections are recorded against their own expense/sale records and do not automatically become payroll funding.

## Tea deliveries and factory receipts

The final daily plucker report creates the same date's field figure on **Tea deliveries** automatically. The manager reviews that report read-only. The truck route is **field → Muzizi Tea Factory**.

For these daily reports, factory-weight entry opens on the following calendar day, including Sunday for a Saturday dispatch. Enter the receipt number, factory date, received date and measured factory kilograms against the original delivery date. A completed receipt is locked. Zero-leaf days do not create a fictitious receipt requirement. Existing legacy deliveries and partial receipt coverage remain available for historical reconciliation.

- Missing coverage stays **pending**; it is not zero factory weight or a confirmed loss.
- Weight difference is **matched factory kg − matched field kg**: positive means gain, negative means loss.
- A receipt covering several loads retains its original factory total. Per-load factory figures are labelled proportional allocations and reconcile to that total.
- Daily and monthly comparisons use dispatch dates. Cumulative percentages use matched totals.
- Factory differences never adjust plucker wages.

Attach a **JPG, PNG, WebP or PDF up to 10 MB** to a record. The clerk attaches factory and expense receipts. The director attaches mobile money transfer evidence. Signed-in directors, managers and clerks can open these files. Hide PINs and unrelated personal information before uploading.

On Netlify, HORTE uses the production server's `HORTE_SUPABASE_SECRET_KEY` and the Supabase project identified by `HORTE_DATABASE_URL`. The first authorized upload creates the private `horte-evidence` bucket if missing. HORTE checks its privacy, size limit and four allowed file types before issuing a signed upload URL for a unique object. Never make this bucket public or grant direct client access to it. Keep the secret key on the server.

HORTE checks the uploaded size, content type and file signature before registering metadata in `horte.attachments`. Each new attachment must belong to the user submitting the record. If an upload fails, retry or retain the original and record its reference. A successful upload and a saved transaction are separate steps. An interrupted save may leave an unlinked private file. The online database export contains metadata only. Back up the private bucket separately. Local installations continue to use `data/uploads`.

## Read-only farm summary

**Reports** fetches the latest recorded activity for the selected dates. The director, manager and clerk can print an estate summary or save a PDF. Livestock includes milk by session, egg collections, stock movements, feed, approved sales and proceeds. Closing figures include earlier balances. Pending sales reserve stock. The sales table tracks payments against invoices in the period, while collections and handovers include cash movements for earlier invoices. Use **Monthly CSV downloads → Livestock** for a spreadsheet.

## Reading Analytics

Analytics uses inclusive Uganda dates. Attendance comparisons require confirmed worker-days in both periods. A missing factory receipt leaves a gap in the chart and a blank factory weight in the CSV. Matched and pending field kilograms appear in separate daily columns.

Wages appear on the work date. Payments appear on the payout date. Approved wages owed at period end include only payrolls approved and still in force on that date, less payments through that day.

Sales and approved expenses appear on their invoice dates. Analytics counts buyer collections and supplier payments on their recorded payment dates, including payments against earlier invoices. Closing balances include all invoices through the selected end date. Payments without a verified date are flagged and excluded from dated cash totals. Where those dates are needed for a historical balance, Analytics shows **Unverified**. The director's weekly invoice summary and Reports continue to show the latest settlement status of the invoices selected.

Food reports awaiting approval or correction count once each. Only approved issues change usage. Coffee input quantities stay separate by unit.

## Expenses, sales, reports and corrections

The clerk records motorcycle, tractor and tricycle fuel, mowing, hired tea transport and other costs against the appropriate crop or shared-estate category. The clerk can edit pending expenses; the manager reviews and approves without editing their details. Approved, paid or requisition-linked details are locked. Supplier payments remain separate records with actual dates and references.

**Crop stock.** Enter coffee only through **Coffee**. After manager approval the batch appears automatically under **Production & sales → Crop production** and in available stock. Earlier manual coffee entries stay read-only and are labelled separately. If both registers contain a harvest for the same date and block, only the approved Coffee batches contribute to stock. Earlier manual weights are kept in their original units and separate from approved batch totals. For Hass, enter each block and date in one register only. Hass crate and fruit counts describe the same harvest.

**Crop sales.** Choose the product and unit available on the sale date. An invoice removes the quantity immediately, including when the buyer pays later. Backdated entries must leave enough for later sales and drying. Stock carries across months. There is no automatic conversion between kilograms, crates, cartons, fruit and bags. When reviewing older records, check product names and units against the books. An older sale under a different name can appear as a shortage on its own line. If both registers contain the same crop, date and block, the approved crop register supplies the stock figure.

**Invoices and payments.** Use a unique reference for each buyer payment across all crop and livestock invoices. The first collection or a request to print or save a PDF locks a crop invoice, even if the print dialog is subsequently closed. To correct a printed, unpaid invoice, the manager selects **Crop sales → Void invoice**, confirms the goods are still in stock and gives a reason. The original page remains marked **Void**, its stock is released, and the clerk can record a replacement under a new number. Paid and part-paid invoices cannot be voided. A linked tea sale requires confirmed billable kilograms and a sale date on or after the factory receipt date. Use each receipt once. A separately agreed tea settlement needs its own reference.

Registers, payroll and reports export **CSV**. Print actions use the browser’s print dialog, including **Save as PDF** where available. **Activity & audit** shows actors and before/after values. Crop contribution reflects entered sales, labour and direct costs; missing records and unallocated shared expenses affect it.

Use **Refresh records** for current shared data. If someone saves while you edit, choose **Cancel** on the conflict prompt to keep the form open. Copy your entries before refreshing. Reopen the latest record and check which changes are still needed. Refreshing discards unsaved input.

Keep the tab open until a save is confirmed. If a response is lost, retry the same entry in that tab. HORTE reuses the original operation reference for that account. If you try a different save first, HORTE asks before retrying the earlier one. Choosing OK retries only the earlier entry and can close the current form. After closing a tab, inspect the records before entering the same transaction again.

## Foods and reminders

**Foods** uses one daily usage report for beans, posho and salt. Select **Record daily usage** in the stock ledger or choose a feeding date in **Food calculator**. Only permanent staff marked present and tea pluckers in the final morning attendance report count. A final 0 kg leaf report switches the estimate to staff only. Submitted reports retain the headcount and estimates saved when submitted.

The clerk enters actual quantities and the store reference, explaining any difference from the calculator. The manager approves the complete report or returns it for correction. Approval deducts all issued quantities together and locks the report. A confirmed zero issue appears in the usage report. Existing individual kitchen issues can still be reviewed and corrected on their original date. They prevent a second report. Opening counts and multiple distinct restocks remain separate.

After midnight in Uganda, a missed report requires a late submission reason. Unmarked staff stay excluded. A missing required morning plucker report must be completed first. If nobody eligible is recorded present, only zero usage can be submitted. Returned reports retain the original submission history.

**Usage report → This week** compares approved daily reports with their saved estimates. The comparison excludes older individual issues without estimates. The stock ledger, date-range totals, CSV and Print/PDF still include approved movements.

The top-bar attention bell shows role-specific tasks and refreshes independently of open forms. Floating reminders count down to established attendance and recruitment deadlines in Uganda time. Reminders operate while HORTE is open. See [FOODS_AND_NOTIFICATIONS.md](FOODS_AND_NOTIFICATIONS.md) for the full workflow and limits.

## Previous-week drafts

At **Monday 00:00 Uganda time**, earlier unapproved and unfinished activities remain in **Previous-week drafts** with their original records and work weeks. They do not add to this week's approval queue or floating warnings. Open a draft to complete its original activity; the existing approval and attendance locks still apply. Earlier food and expense dates cannot be moved into another week.

Earlier animal feed purchases, feeding records and returned feed entries stay in their source week. Use **Previous-week drafts** to correct or review them. For livestock, open the original record to check the animal, amount or book reference. The manager reviews routine entries and the director reviews handovers and sale reversals. A pending handover continues to reserve its funds. Stock alerts and outstanding balances stay visible across weeks.

Foods and Expenses start with **Current week**, with separate **Earlier drafts** and **Approved history** views. Tea deliveries start with **Weekly overview**, while day and month views retain historical reconciliation. Approved food stock, outstanding wages and approved supplier liabilities continue to carry correctly. The attention bell separates **This week**, **Earlier drafts** and **Approved balances**.

Unreleased payment requests expire at noon. They remain in history and no longer reserve invoices. The manager can return a request with an explanation. Older requests saved under the previous workflow retain their original review rules.

## Production & sales

**Overview** shows weekly sales for tea, coffee, Hass, milk, eggs, chickens and cattle. Sales use invoice dates. Net collections use payment dates and include payments on earlier invoices. **Custom period** changes the dates for Overview, Livestock sales and Handovers. Crop production and Crop sales retain their register month filters.

Use **Livestock sales** for buyer details, approvals, payments, receipts and reversals. Open **Handovers** and choose **Livestock** or **Coffee** to record a transfer or acknowledge receipt. Overview combines confirmed proceeds from both sources. Animal records, egg collection, milking, stock movements and production analytics remain under **Livestock**.

### Livestock selling prices

The clerk selects **Record eggs** on Livestock Overview, Poultry or Production. Choose a date, an approved **Laying hens** batch and a collection interval (morning, afternoon or evening). Enter only the eggs picked up in that interval. The form converts the count into trays and loose eggs. Enter zero and a reason if a collection yields no eggs. Intervals with no collection can be left blank.

The same batch can have up to three entries per day. Each goes to the manager separately. A pending or approved entry blocks a duplicate for that interval. A rejected entry can be corrected by recording the interval again. Older whole-day entries still cover all three intervals. The register and daily production chart sum approved collections. Choose **Analytics → Eggs → Compare collection intervals** to see each batch's morning, afternoon and evening counts.

For opening stock, estate use and losses, enter **Full trays** and **Loose eggs**. Leave either field empty if unused.

**Livestock → Production → Egg register** pools approved collections across batches. Every 30 eggs form a tray. Unsold trays and loose eggs carry forward automatically each Monday. If Sunday closes with 19 loose eggs and Monday adds 11, the register shows one full tray on hand and 11 eggs collected this week. Never re-enter the carryover as an opening count.

For egg sales, the clerk enters full trays only. The sale total is the tray count multiplied by the manager's price. A previous per-egg price applies at 30 times its original amount per tray until the manager changes it. Earlier sales retain their original units and amounts.

1. The manager opens **Production & sales → Selling prices** and selects **Set price**. Enter the effective date and the selling price in whole UGX per litre of milk, tray of 30 eggs, bird or head of cattle. Prices can take effect on a past, current or future date.
2. For cattle and chickens, select **Standard price** or choose an ear tag or poultry batch. A specific price takes priority over the standard price until the manager selects **Use standard price** for that animal or batch.
3. The clerk opens **Production & sales → Livestock sales → Record sale**. The sale date, product and selected animal or batch determine the unit price. The system calculates the total and buyer balance. If no price applies, the manager must set one before the sale can be recorded.
4. The director, manager and clerk can view the price history. Each change retains the manager, effective date, time recorded and optional note. The last change for the same effective date and product or animal takes precedence. Existing sales, including those awaiting review, keep their original amounts.

## Sales receipts and available stock

Open **Finance → Receipt book**. **Book** shows one sale at a time. Turn pages with Previous and Next, enter a five-digit receipt number and select Go, or return to Latest. **Register** lists numbered sales and supports search by buyer, phone, product and number. Filter by sale dates, product and status. **Archive** keeps earlier sales under their original references, including when a later payment is recorded.

Under **Production & sales**, record each sale once in **Crop sales** or **Livestock sales**. Coffee, Hass avocado, tea, cattle, chickens, milk and eggs share one sequence. The first new sale starts Book 1 at **00001**. After 99999 the next volume starts at 00001. A form previews the next number. The server assigns it when the sale saves successfully. If another save wins a conflict, refresh and review before resubmitting. Dates, payments, edits and reprints never change the assigned number. Buyer phone and address are required for new coffee, Hass and livestock sales and optional for tea.

Pending coffee, Hass and livestock sales occupy a page while awaiting approval. Rejection marks a page **Void** and an approved reversal marks it **Cancelled**. These pages cannot issue customer copies and their numbers stay reserved. Register totals exclude pending, void and cancelled sales. For approved sales, payments awaiting confirmation remain in the balance due.

Review the HORTE customer copy and select **Print / Save PDF**. The book shows an invoice until a payment is confirmed. A later collection updates the same page. HORTE logs print requests for numbered pages. A second request for the same confirmed amount is marked **Duplicate copy**, even if you cancelled the first browser print dialog. A new payment allows an updated original. Printing leaves stock and payment amounts unchanged. The original sales screens use the same documents.

Submitting a livestock sale reserves the quantity immediately, including sales on credit. Approval deducts it from stock and clears the reservation. Rejection releases it. The available quantity also excludes pending estate use and losses. The sale form checks the sale date and any later commitments. Loose eggs remain in stock until a full tray is available. Later collections of money and transfers to the director do not deduct stock again.

Crop harvests are production records. They are recorded separately from sale invoices and may use different units. The harvest register does not represent remaining stock for sale.

## Coffee

1. The manager sets prices by product and unit in **Production & sales → Selling prices**. The effective date determines the price on a new sale.
2. In **Crop sales**, the clerk selects available stock, enters the buyer’s details and records how much the buyer paid the manager. Use zero for credit. Each payment needs a unique cash voucher or Mobile Money reference. A matching same-day sale requires a separate external invoice reference and explicit confirmation.
3. Submission reserves stock and a receipt number. The assigned manager approves the sale and confirms any money received. Only then can the clerk print a customer copy. Rejection releases stock. An unpaid approved invoice can be voided after a stock check if no payment is pending.
4. For instalments, use **Record collection** on the original invoice. Each collection needs manager confirmation. Historical payments without a confirmed recipient stay in the sales history and do not add to the manager’s cash.
5. Once the manager sends proceeds to the director, use **Handovers → Coffee**. The amount remains in cash held and is reserved against another transfer until the director confirms or rejects it. Coffee and livestock have separate handovers and a combined cash balance in **Overview**.

In **Coffee**, use a distinct source-book line for each separate load or application. HORTE checks for duplicates at entry and approval. To correct an earlier draft, keep its date within the original week. Search the ledger by harvest batch ID to find the fresh and dried weights together, or by product lot to trace inputs.

Select the approved harvest when recording drying. Its block fills automatically. Record the storage location separately. Recovery uses the linked harvest weight even when that harvest falls outside the report period. The weekly report starts on Monday in Uganda time. Use **Custom period** to review records across weeks. The CSV includes approved records and stock reconciliation.

Submitting a drying record reserves the entire fresh batch, including when the manager returns it for correction. The clerk can resubmit or cancel it. Approval removes the fresh weight and adds the dried weight once. Cancellation releases the reservation. Closing stock includes reservations. Available stock excludes them.

## Store

Open **Store → Crop inputs** to register products, assign fields, receive stock and review applications. Tea operations, Coffee and Hass operations all use the same stock balance. Manager approval deducts the amount once. See [INPUTS_UPDATE.md](INPUTS_UPDATE.md) for installation and existing records.

Record a product and batch once per supplier receipt. Enter distinct batches separately. To correct the date or quantity, edit the existing pending or returned receipt. Corrections to an earlier draft must stay in its original week. **Export stock CSV** follows the field and product search filters.

### Animal feeds

1. In **Store → Animal feeds**, the clerk uses **Opening stock** once per product for the initial physical count. This creates no expense. Keep worker meals in **Foods**.
2. For a purchase, choose **Receive feed**. Enter the supplier and receipt or invoice reference. Use **Add item** for all the products on one invoice. Enter the price per bag with the weight per bag, or the price per kilogram for loose quantities. Choose **Other type** for a custom product.
3. The manager checks the weights, prices and invoice total, then approves or returns the record with a reason. On approval, the purchase creates one approved, unpaid supplier expense eligible for the usual requisition process. Enter the supplier payment in **Expenses**. Do not enter the same invoice separately there.
4. The director can review balances, stock records and supplier payment status. **Export CSV** downloads the selected records with a row per item. Each approved purchase line shows the payment status from Expenses. Invoice total, paid and outstanding amounts appear only on the first line of each invoice. Returned records can be corrected by the clerk. Approved and cancelled records are locked.

Combine identical feed lines in an opening count or purchase. When separate lots would otherwise look identical, enter the lot numbers from the packaging. If an older pending record contains duplicate lines, the manager can return it to the clerk for correction.

The Store tracks finished poultry and cattle feeds. Record ingredients, mixing and medication in the estate books. An optional reorder level applies to the product across lots. Leaving it blank retains the previous level. Lots with an expiry date are flagged within 30 days and excluded from available stock after that date.

### Daily feeding

In **Store → Animal feeds → Daily feeding**, select the date and choose **Record feeding**. The clerk selects morning, afternoon or evening and records the actual kilograms used. Use **Add item** for more products. Combine all quantities of the same feed type within its animal group into one total per session. A book reference is optional.

The manager reviews each session record and chooses **Approve & deduct feed** or **Return for correction**. Only approval reduces stock. It creates no extra expense. The system uses the earliest-expiring eligible lots first and checks that a late entry leaves enough feed for later approved sessions. Pending entries do not reserve stock. The daily view shows approved totals by group and session, with open records listed separately. Filter **Stock records** by **Feeding** for details or a CSV export.

## Hass avocado operations

1. The clerk records harvests in **Hass operations** by source-book line, date, block and grade. Record rejected kilograms separately under **Rejected**. Count crates and individual fruit only as supporting details.
2. The manager approves the harvest. Each approved batch appears once in **Production & sales → Crop production**. Earlier manual entries remain read-only. Rejected fruit stays in harvest figures and never enters saleable stock.
3. The manager sets each grade’s price per kilogram in **Selling prices**. The clerk opens **Crop sales**, chooses Hass and enters the kilograms, buyer details and amount paid directly to the director. Enter zero for a credit sale.
4. The director reviews the sale and confirms any payment received. Pending sales reserve stock and a numbered page. Rejection releases the stock and voids the page. Approval makes the invoice or receipt printable.
5. Use **Record collection** for further payments on the same invoice. Each payment requires a unique reference and director confirmation. Hass proceeds stay separate from manager cash, handovers and payroll.
6. **Hass operations** opens on the selected week. Choose **Custom period** to inspect other dates. The available balance deducts outstanding reservations from closing stock. The CSV includes the reconciliation by grade.

For field inputs and approvals, see [Hass operations](HASS_OPERATIONS_UPDATE.md).

## Data location, backups and moving computers

Default paths are relative to the project folder:

| Path | Contents |
| --- | --- |
| `data/horte.sqlite` | Real records, accounts, sessions, revisions and audit data |
| `data/uploads/` | Receipt images and PDFs |
| `backups/<timestamp>/data/` | Verified local database and files, with active sign-ins cleared from the copy |
| `backups/online-<timestamp>.json` | Manual export of the five hosted HORTE tables |
| `backups/<timestamp>/BACKUP_INFO.txt` | Backup time and recovery notes |

Data survives browser, application and computer restarts. Keep the `data` directory when updating or moving the app. Do not delete the database or uploads to troubleshoot sign-in or startup.

An optional `.env.local` in the project root can select another data directory:

```dotenv
# Windows example; forward slashes work in the path.
HORTE_DATA_DIR=C:/HORTE_Data
```

On macOS/Linux, use an absolute path such as `HORTE_DATA_DIR=/path/to/HORTE_Data`. Stop and restart after changing it. Changing the path selects another directory; it does not move previous records automatically. Default setup needs no environment file.

### Back up and restore local records

1. Let users finish saving, then **stop the server with Ctrl+C** so the database and uploads are consistent during copying.
2. From the project folder, run:

   ```sh
   npm run backup
   ```

3. Keep the reported `backups/<timestamp>/` folder. HORTE reads `.env.local` for a custom location, snapshots SQLite, checks database integrity and verifies the presence and size of the recorded files. The copied database excludes active sign-ins. The original stays unchanged.
4. A folder or file ending in `.partial` is incomplete. Preserve previous backups until verification succeeds. Keep a private copy on another drive. Backups are manual.

To restore, stop the server, preserve the current data directory under another name, then copy the backup’s **data directory** into the configured data location. Restart and check a known record and attachment before resuming work. Accounts and passwords return to their backup-time state. Retain the previous directory until verification is complete.

To move computers, extract a fresh application copy, install dependencies and restore the complete data directory before starting. Separate running copies have separate databases; use one server for a shared estate.

### Back up and verify hosted estate records

Run `npm run backup:online` on a trusted computer with project dependencies installed and the server's `HORTE_DATABASE_URL` configured privately. This command reads the hosted estate in one PostgreSQL statement, writes a private JSON file under `backups/` and restores the export into a disposable in-memory PostgreSQL database for comparison. It reports the revision and record counts after verification. The local backup command stops when HORTE is configured for hosted records.

To recheck a saved copy offline, run `npm run verify:online-backup -- backups/online-<timestamp>.json` with the actual filename. No live database connection is used for this check. Keep copies private and off the server.

The export covers estate state, policy, business records including member assignments, audit history and attachment metadata. Supabase Auth identities, passwords, service settings and actual file contents are outside this export. Keep recovery arrangements for these separately. Before any live recovery, restore into an isolated environment, verify the owner and account mappings, and compare known transactions and balances. The verification command never replaces a live database.

## Phones and tablets on the same network

Run:

```sh
npm run dev:lan
```

Keep the server computer on and connected to the same trusted network as the other devices. Find its local IPv4 address in network settings (`ipconfig` on Windows), then open **`http://COMPUTER_IP:3000`** on the phone/tablet, replacing `COMPUTER_IP` with that address. `localhost` on a phone refers to the phone itself.

If the firewall asks about Node.js, allow the intended private-network connection. Each person signs in with their local estate account; all permitted workflows are available on phones, tablets and PCs. Small screens can scroll six-day tables or use the day view. Node.js runs only on the server computer.

This LAN mode uses HTTP. Public internet access needs an HTTPS deployment and appropriate server configuration. These commands do not publish a hosted site.

## Production run and verification

For regular use of a built application, stop the development server and run:

```sh
npm run build
npm start
```

Use `npm run start:lan` instead of `npm start` for other devices on the same network. The default port is 3000. Keep the server process running while users work.

Checks are available through:

```sh
npm test
npm run typecheck
```

With the development server stopped, `npm run test:http` runs a real Next.js HTTP smoke test on port 3137. It uses a temporary database to check first-time setup, sign-in, saving, private uploads, a server restart and requests using localhost and its IPv4 address. It removes its temporary data afterward and does not read or change your estate records. Set `HORTE_TEST_PORT` if that test port is already occupied.

The project uses standard **Next.js App Router, React and TypeScript**, local cookie authentication and Node SQLite. Business rules are in `lib/domain.ts`, screens in `components/horte/`, backend/storage code in `lib/` and migrations in `drizzle/`. A separate SQLite server is not required.

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| `node` or `npm` is not recognized | Install Node.js 24 LTS, reopen the terminal and check both version commands. |
| `package.json` cannot be found | Extract the ZIP and change into the folder containing `package.json`. |
| Browser cannot open the app | Confirm its server terminal is running and use the address/port shown there. |
| Port 3000 is in use | Stop the other server, or run `npm run dev -- --port 3001` and open `http://localhost:3001`. |
| Phone cannot connect | Use `dev:lan`/`start:lan`, the computer’s IP, the same network and the appropriate private-network firewall permission. |
| Setup appears despite existing records | Check the project copy and `.env.local` data path. Preserve existing files before changing anything. |
| Manager is absent from cash choices | Use **People & attendance → Manage staff → Add manager** and keep the record active. A manager login alone does not create it. |
| Final payroll is blocked | Check actual entries, final field reports and dated rates through the last workday. Funding estimates cannot fill missing records. |

This version does not implement permanent-staff salary payroll, statutory accounting, electronic wage transfers, automatic factory imports or durable offline form synchronization.

### New: combined food issue reports and restocking alerts

The food calculator allows 1 kg of beans per 8 people and 1 kg of posho per 4 people. Each has its own option to round to the nearest whole kilogram. With rounding off, beans count only full groups of 8 and posho keeps the exact quantity. See the [food calculator examples](FOODS_AND_NOTIFICATIONS.md#food-calculator).

The clerk receives a reminder for missing daily usage. Managers see reports awaiting approval. Directors see current-week alerts for approved quantities above the estimate. Three-day food-stock warnings use approved stock.
