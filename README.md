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
- In **Wage rates**, enter the actual UGX/kg rate for tea pluckers and UGX/day rates for tea shamba, coffee and Hass casuals, with effective dates and reasons.
- Begin daily records from the supervisors’ books, retaining book/page references.

The manager’s sign-in role and manager staff record serve different purposes. Both are needed for the cash workflow.

## Production records only

HORTE now starts in the **real, password-protected estate**. It has no sample workspace, example workers, generated transactions or data-reset switch. After signing in, all figures come directly from the local SQLite database (`data/horte.sqlite`). A new installation begins without worker or attendance records; the three baseline casual wage policies remain subject to manager adjustment.

An old browser bookmark containing `?workspace=demo` is redirected to real sign-in. Browser-only sample storage from older releases is discarded during startup and is **never imported into SQLite**. Your legitimate saved workers, receipts, food, payroll, accounts and approvals remain unchanged.

## Daily work and weekly payroll

The work week is **Monday–Saturday, with Sunday off**. Payday is normally Saturday. In a short week it can be any working day from Tuesday through Friday. Business dates use **Africa/Kampala**.

In **Work calendar**, the manager can plan the current or a future week. Choose a status for each day and select **Save calendar**. Everyone can view the schedule. A public holiday or estate closure skips attendance, daily field and food reports, work reminders and wages. Existing records, a live requisition and approved payroll protect the schedule from conflicting changes.

The last working day is payday. Selecting an earlier payday closes later working days. The manager must send the requisition on the previous working morning before noon Uganda time. For example, if Friday is a holiday and Saturday is payday, send on Thursday. A fully closed week has no payroll. A one-day week supports actual payroll but has no earlier working morning in the week for a request. Weeks without a saved calendar keep flexible next-day requests.

The day view and six-day register use the same records. Weekly worker rows retain the ID, full name and separate dated Monday–Saturday entries.

- Weekly day-paid casuals earn one day for **Present**. The clerk checks the supervisor's attendance book before the daily 08:00 cutoff. After the cutoff, a previously marked worker can be unchecked under the existing rule; older days remain locked.
- Before **10:00 AM Uganda time**, the clerk marks pluckers Present in **Daily Register → Tea pluckers → Morning attendance** and submits a locked morning register report for the Food Calculator. Later, tea pluckers earn strictly from their individual **field kilograms**. Enter each eligible plucker's daily kilograms, including a confirmed zero where appropriate, then select **Create report**. This freezes the daily field total and creates the corresponding delivery.
- Weekly recruits appear in their chosen sector. Recruitment identities and sectors remain controlled; approved work is not silently reassigned.
- The staff register covers the director, manager, clerk and supervisors. Staff attendance and official duty do not create casual wages or permanent-staff salary calculations.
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

The wage amount still in Mobile Money follows confirmed allocations less recorded wage withdrawals. HORTE does not connect to a mobile network or verify provider messages automatically.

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
5. Record cash top-ups and returns. Have the manager confirm the physical cash count. Cash reserved for unpaid wages, free cash and count discrepancies remain separate.

The manager can reopen approved payroll before any payouts by giving a reason. HORTE retains the earlier approval. Staff attendance remains independently correctable.

Cash is tracked by payroll week. Returning cash does not cancel unpaid wages. Supplier payments and buyer collections are recorded against their own expense/sale records and do not automatically become payroll funding.

## Tea deliveries and factory receipts

The final daily plucker report creates the same date's field figure on **Tea deliveries** automatically. The manager reviews that report read-only. The truck route is **field → Muzizi Tea Factory**.

For these daily reports, factory-weight entry opens on the following calendar day, including Sunday for a Saturday dispatch. Enter the receipt number, factory date, received date and measured factory kilograms against the original delivery date. A completed receipt is locked. Zero-leaf days do not create a fictitious receipt requirement. Existing legacy deliveries and partial receipt coverage remain available for historical reconciliation.

- Missing coverage stays **pending**; it is not zero factory weight or a confirmed loss.
- Weight difference is **matched factory kg − matched field kg**: positive means gain, negative means loss.
- A receipt covering several loads retains its original factory total. Per-load factory figures are labelled proportional allocations and reconcile to that total.
- Daily and monthly comparisons use dispatch dates. Cumulative percentages use matched totals.
- Factory differences never adjust plucker wages.

Attach evidence to real factory receipts and expenses: **JPG, PNG, WebP or PDF, up to 10 MB**. Authorized director, manager and clerk accounts can view it. Files are stored with the local estate data.

## Read-only farm summary

**Reports** fetches the latest recorded activity for the selected dates. The director, manager and clerk can print an estate summary or save a PDF. See [REPORTS_UPDATE.md](REPORTS_UPDATE.md) for the figures and existing monthly downloads.

## Expenses, sales, reports and corrections

The clerk records motorcycle, tractor and tricycle fuel, mowing, hired tea transport and other costs against the appropriate crop or shared-estate category. The clerk can edit pending expenses; the manager reviews and approves without editing their details. Approved, paid or requisition-linked details are locked. Supplier payments remain separate records with actual dates and references.

Coffee and Hass harvests retain their products and units. Sales hold the buyer, product, quantity, unit, agreed price and remaining balance. Collections retain actual dates. A tea sale linked to a factory receipt must use kilograms, match known billable kilograms and use that receipt only once. A separately agreed tea settlement needs its own reference.

Registers, payroll and reports export **CSV**. Print actions use the browser’s print dialog, including **Save as PDF** where available. **Activity & audit** shows actors and before/after values. Crop contribution reflects entered sales, labour and direct costs; missing records and unallocated shared expenses affect it.

Use **Refresh records** for current shared data. If another person saves while you edit, reopen the refreshed record and review it before saving again. Submitted saves have operation references for retry recovery; unsaved forms are not a durable offline queue. Keep a form open until its save is confirmed.

## Foods and reminders

**Foods** has a morning Food Calculator using staff Present plus the finalized pluckers' **morning attendance report**, independent of the afternoon kilogram total. A finalized 0 kg leaf report changes the estimate to staff-only, and actual recorded food usage remains independently approved. Foods also records beans, posho and salt: one approved opening count per food, new supplies and daily usage in kilograms. The clerk creates and edits unapproved entries; the manager approves them or returns them for correction. Approved stock is opening stock plus restocks minus usage. Date-range reports show daily and period totals with CSV and Print/PDF exports. Pending records never inflate available stock.

The top-bar attention bell shows role-specific tasks and refreshes independently of open forms. Floating reminders count down to established attendance and recruitment deadlines in Uganda time. Reminders operate while HORTE is open. See [FOODS_AND_NOTIFICATIONS.md](FOODS_AND_NOTIFICATIONS.md) for the full workflow and limits.

## Previous-week drafts

At **Monday 00:00 Uganda time**, earlier unapproved and unfinished activities remain in **Previous-week drafts** with their original records and work weeks. They do not add to this week's approval queue or floating warnings. Open a draft to complete its original activity; the existing approval and attendance locks still apply. Earlier food and expense dates cannot be moved into another week.

Foods and Expenses start with **Current week**, with separate **Earlier drafts** and **Approved history** views. Tea deliveries start with **Weekly overview**, while day and month views retain historical reconciliation. Approved food stock, outstanding wages and approved supplier liabilities continue to carry correctly. The attention bell separates **This week**, **Earlier drafts** and **Approved balances**.

Unreleased payment requests expire at noon. They remain in history and no longer reserve invoices. The manager can return a request with an explanation. Older requests saved under the previous workflow retain their original review rules.

## Livestock selling prices

The clerk selects **Record eggs** on Livestock Overview, Poultry or Production. Choose a date, an approved **Laying hens** batch and a collection interval (morning, afternoon or evening). Enter only the eggs picked up in that interval. The form converts the count into trays and loose eggs. Enter zero and a reason if a collection yields no eggs. Intervals with no collection can be left blank.

The same batch can have up to three entries per day. Each goes to the manager separately. A pending or approved entry blocks a duplicate for that interval. A rejected entry can be corrected by recording the interval again. Older whole-day entries still cover all three intervals. The register and daily production chart sum approved collections. Choose **Analytics → Eggs → Compare collection intervals** to see each batch's morning, afternoon and evening counts.

For opening stock, estate use and losses, enter **Full trays** and **Loose eggs**. Leave either field empty if unused.

**Livestock → Production → Egg register** pools approved collections across batches. Every 30 eggs form a tray. Unsold trays and loose eggs carry forward automatically each Monday. If Sunday closes with 19 loose eggs and Monday adds 11, the register shows one full tray on hand and 11 eggs collected this week. Never re-enter the carryover as an opening count.

For egg sales, the clerk enters full trays only. The sale total is the tray count multiplied by the manager's price. A previous per-egg price applies at 30 times its original amount per tray until the manager changes it. Earlier sales retain their original units and amounts.

1. The manager opens **Livestock → Selling prices** and selects **Set price**. Enter the effective date and the selling price in whole UGX per litre of milk, tray of 30 eggs, bird or head of cattle. Prices can take effect on a past, current or future date.
2. For cattle and chickens, select **Standard price** or choose an ear tag or poultry batch. A specific price takes priority over the standard price until the manager selects **Use standard price** for that animal or batch.
3. The clerk opens **Livestock → Overview → Record sale**. The sale date, product and selected animal or batch determine the unit price. The system calculates the total and buyer balance. If no price applies, the manager must set one before the sale can be recorded.
4. The director, manager and clerk can view the price history. Each change retains the manager, effective date, time recorded and optional note. The last change for the same effective date and product or animal takes precedence. Existing sales, including those awaiting review, keep their original amounts.

## Sales receipts and available stock

Open **Livestock → Sales** to find an approved sale by buyer, product, date or ear tag. For crops, open **Production & sales → Sales & collections**. Choose **Print receipt**, review the customer copy and select **Print / Save PDF**. Use **Print invoice** when no payment is confirmed. The same sale number appears on reprints. A receipt shows the cumulative amount received, with any remaining balance and payments awaiting confirmation. Printing does not change stock or create a payment.

Submitting a livestock sale reserves the quantity immediately, including sales on credit. Approval deducts it from stock and clears the reservation. Rejection releases it. The available quantity also excludes pending estate use and losses. The sale form checks the sale date and any later commitments. Loose eggs remain in stock until a full tray is available. Later collections of money and transfers to the director do not deduct stock again.

Crop harvests are production records. They are recorded separately from sale invoices and may use different units. The harvest register does not represent remaining stock for sale.

## Store

Open **Store → Crop inputs** to register products, assign fields, receive stock and review applications. Tea operations, Coffee and Hass operations all use the same stock balance. Manager approval deducts the amount once. See [INPUTS_UPDATE.md](INPUTS_UPDATE.md) for installation and existing records.

### Animal feeds

1. In **Store → Animal feeds**, the clerk uses **Opening stock** once per product for the initial physical count. This creates no expense. Keep worker meals in **Foods**.
2. For a purchase, choose **Receive feed**. Enter the supplier and receipt or invoice reference. Use **Add item** for all the products on one invoice. Enter the price per bag with the weight per bag, or the price per kilogram for loose quantities. Choose **Other type** for a custom product.
3. The manager checks the weights, prices and invoice total, then approves or returns the record with a reason. On approval, the purchase creates one approved, unpaid supplier expense eligible for the usual requisition process. Enter the supplier payment in **Expenses**. Do not enter the same invoice separately there.
4. The director can review balances, stock records and supplier payment status. **Export CSV** downloads the selected records with a row per item. Returned records can be corrected by the clerk. Approved and cancelled records are locked.

The Store tracks finished poultry and cattle feeds. Record ingredients, mixing and medication in the estate books. An optional reorder level applies to the product across lots. Leaving it blank retains the previous level. Lots with an expiry date are flagged within 30 days and excluded from available stock after that date.

### Daily feeding

In **Store → Animal feeds → Daily feeding**, select the date and choose **Record feeding**. The clerk selects morning, afternoon or evening and records the actual kilograms used. Use **Add item** for more products. Combine all quantities of the same feed type within its animal group into one total per session. A book reference is optional.

The manager reviews each session record and chooses **Approve & deduct feed** or **Return for correction**. Only approval reduces stock. It creates no extra expense. The system uses the earliest-expiring eligible lots first and checks that a late entry leaves enough feed for later approved sessions. Pending entries do not reserve stock. The daily view shows approved totals by group and session, with open records listed separately. Filter **Stock records** by **Feeding** for details or a CSV export.

## Hass avocado operations

The **Hass operations** sidebar page now keeps a manager-approved ledger of actual **inputs and avocado harvests**. See [HASS_OPERATIONS_UPDATE.md](HASS_OPERATIONS_UPDATE.md) for the full workflow and safe installation steps.

- **Inputs:** fertilizer, chemicals, manure, irrigation, seedlings and other products, with quantities in kg, litres, pieces or bags; block, supplier, application method, area, batch/lot and source-book reference.
- **Harvests:** actual fresh Hass avocados in kg per block, optional fruit count, crates, grade, variety and destination, each with a permanent internal batch ID.
- **Approval:** clerk records; a separate manager reviews and approves or returns; director is read-only. Approved entries are locked and unapproved entries remain separate from report totals.
- **Reporting:** date-range approved totals, harvest by block and CSV export. Old pending/returned records remain in Previous-week drafts with original dates, and current-week notifications reflect outstanding manager approvals.

These activity records do not automatically create purchases or revenue. Enter financial transactions separately in Expenses and Production & Sales to prevent double counting.

## Data location, backups and moving computers

Default paths are relative to the project folder:

| Path | Contents |
| --- | --- |
| `data/horte.sqlite` | Real records, accounts, sessions, revisions and audit data |
| `data/uploads/` | Receipt images and PDFs |
| `backups/<timestamp>/data/` | Complete copies made by the backup command |
| `backups/<timestamp>/BACKUP_INFO.txt` | Backup time and recovery notes |

Data survives browser, application and computer restarts. Keep the `data` directory when updating or moving the app. Do not delete the database or uploads to troubleshoot sign-in or startup.

An optional `.env.local` in the project root can select another data directory:

```dotenv
# Windows example; forward slashes work in the path.
HORTE_DATA_DIR=C:/HORTE_Data
```

On macOS/Linux, use an absolute path such as `HORTE_DATA_DIR=/path/to/HORTE_Data`. Stop and restart after changing it. Changing the path selects another directory; it does not move previous records automatically. Default setup needs no environment file.

### Back up and restore

1. Let users finish saving, then **stop the server with Ctrl+C** so the database and uploads are consistent during copying.
2. From the project folder, run:

   ```sh
   npm run backup
   ```

3. Keep the reported `backups/<timestamp>/` folder. The command copies the complete configured data directory, including uploads, and reads `.env.local` for a custom location. It does not remove original records or older backups.
4. Keep important backups on another drive or suitable secure storage. Backups are manual; scheduling and automatic retention are not implemented.

To restore, stop the server, preserve the current data directory under another name, then copy the backup’s **data directory** into the configured data location. Restart and check a known record and attachment before resuming work. Accounts and passwords return to their backup-time state. Retain the previous directory until verification is complete.

To move computers, extract a fresh application copy, install dependencies and restore the complete data directory before starting. Separate running copies have separate databases; use one server for a shared estate.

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

Open **Foods → Food calculator** for a single daily beans/posho/salt report, manager-only consolidated approval, linked stock issues, and three-day food-stock warnings. Installation and safeguards: `FOOD_DAILY_REPORT_AND_RESTOCK_UPDATE.md`.
