# HORTE - Tea Operations (Chemical and Fertilizer Inputs)

This update builds on **HORTE_Estate_Manager_With_Hass_Operations.zip**. It adds a real-records-only **Tea operations** sidebar page with three tabs: **Input stock**, **Applications**, and **Reports**. Tea plucking, weighing, factory deliveries, payroll, and the Hass/Coffee workflows remain in their existing pages.

## Install safely on an existing HORTE PC

1. Stop HORTE in PowerShell with **Ctrl+C**.
2. From the existing `HORTE_Estate_Manager` project directory, run `npm run backup`. Keep an extra copy of the resulting backup in another safe location.
3. Extract **HORTE_Tea_Operations_Update.zip** outside the live application directory.
4. Copy the folders `app`, `components`, `lib`, `scripts`, and `tests` and the included `.md` instructions into the **root of the existing `HORTE_Estate_Manager` folder**, merging folders and accepting replacement of source files. The small update contains no SQLite database and no environment configuration.
5. **Never replace or delete** `data`, `data/horte.sqlite`, `data/uploads`, `backups`, or `.env.local`.
6. Confirm installation from the HORTE project directory:

   ```powershell
   node scripts/verify-tea-inputs.mjs
   ```

   All checks should show `PASS`.
7. Remove only the Next.js *generated cache*, then restart:

   ```powershell
   if (Test-Path .next) { Remove-Item .next -Recurse -Force }
   npm run dev
   ```

8. Open `http://127.0.0.1:3000`, press **Ctrl+F5**, then choose **Tea operations** (under Tea deliveries) in the sidebar.

For a fresh install, extract the complete `HORTE_Estate_Manager_With_Tea_Operations.zip`, run `npm install`, then `npm run dev` on Node.js 22.13 or later. Fresh installs contain **no sample worker, stock, input or cash transactions**.

## How the three tabs work

### Input stock

- The **Clerk** enters an **opening stock** record for each actual product and its actual unit. Repeated opening balances for the same category/product/unit are blocked. Do not enter estimates as if they were received stock.
- Later supplies are recorded as **stock deliveries / restocks**, with date, quantity, unit, input category, product name, supplier, product batch, source-book/invoice reference and optional notes.
- Products may be **Chemical, Fertilizer, Organic manure or Other**. Units supported are **kg, litres, bags and pieces**. Units are separate inventory items: a 50 kg fertilizer bag is **not automatically converted to 50 kg**.
- Set an optional **low-stock threshold** in the same unit. Once approved stock is at/below that threshold, the page and estate notifications show an alert.
- The **Manager** separately approves each opening balance or restock. Pending and returned receipts **do not increase** the approved stock balance.

### Applications

- The Clerk records chemical or fertilizer **amount used**, date, tea block/section, input, quantity and unit, source-book reference, optional lot/batch, application method, purpose, area treated (acres) and field notes.
- For new applications, select an item from the **approved tea input store**, ensuring the product and its unit match the stock record.
- A **separate Manager** must approve the application. An approval is rejected if the approved stock is insufficient on the application date; approving later restocks cannot hide an earlier shortage.
- Approved applications automatically deduct from the appropriate product's approved stock. The entry remains audit-trailed and **locked against editing**.

### Reports

- Choose a date range, then **Generate report**. Summary figures include only approved receipts and applications in that period.
- Tables show **usage by product** (separate units), **application activity by tea block**, and **cumulative approved stock as of the end date**, including opening stock and receipts from before the report period.
- **Export CSV** downloads approved dated records. **Print / Save PDF** uses the browser print dialog and print-specific report styles.
- Purchases or expenditures are **not automatically posted into Expenses**. Record actual supplier spending separately under **Expenses** to avoid duplicate accounting.

## Permissions and history

- **Clerk**: creates entries; edits or cancels pending/returned entries only. Cancellation requires a reason.
- **Manager**: independently approves pending entries or returns them with a required reason. Managers do not edit input quantities or other source fields.
- **Director**: read-only tea input viewing and reports, as with other operational pages. A Director cannot enter/approve inputs, even if an old account has overlapping roles.
- **Supervisors**: remain limited to their previous role/access; source books are entered into HORTE by the Clerk.
- Unapproved records from a prior week stay as **Previous-week drafts** attached to their original dates. Older drafts are never moved to the current week.
- All records persist in the existing local SQLite database through the normal authenticated HORTE API and audit log. No schema migration or new database table is required because HORTE already stores each estate collection as versioned JSON records.

## Test coverage and limitations

This release adds validation tests for: pending versus approved stock, opening-stock duplication, safe retrospective adjustments, no negative stock, unit isolation, low-stock alerts, role-separated approvals, rejected versions, returns/cancellations, earlier drafts, CSV/report calculations and actual authenticated SQLite save/approve/restart.

The release was tested with a temporary, TypeScript-aware Node loader because npm's registry was unavailable in the authoring environment. A full Next.js build and live Windows-browser test must still be performed on the estate PC.
