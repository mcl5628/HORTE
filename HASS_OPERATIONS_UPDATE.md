# HORTE — Hass Operations Update

This release adds a real-data-only **Hass operations** page, next to **Coffee** in the HORTE sidebar. Existing HORTE records stay in the same database.

## Existing installation (recommended)

1. Allow users to finish saving, then stop the HORTE server with **Ctrl+C**.
2. From your *existing* project folder, run `npm run backup` while the server is stopped.
3. Extract **HORTE_Hass_Operations_Update.zip** in a separate temporary folder.
4. Copy the extracted `app`, `components`, `lib`, `scripts`, `tests` and documentation files into the **existing `HORTE_Estate_Manager` project root** (the folder with `package.json`). **Merge** the folders and replace matching application source files. Do not put the patch inside a second nested project folder.
5. **Keep the existing `data/`, `backups/`, `.env.local` and any externally configured `HORTE_DATA_DIR`.** Do not overwrite or delete the current database, uploads or receipts.
6. Verify with `node scripts/verify-hass.mjs`; each check should say `PASS`.
7. Clear the old Next.js build cache and restart:

   ```powershell
   if (Test-Path .next) { Remove-Item .next -Recurse -Force }
   npm run dev
   ```

8. Open `http://localhost:3000`, press **Ctrl+F5**, and select **Hass operations** in the sidebar.

If your current project is much older than the Expenses-fixed edition, use the full project ZIP but **copy only application sources into your existing directory**, preserving the complete data and backup directories. Do not replace your populated installation with a freshly extracted empty `data` directory.

## Roles and workflow

- **Clerk:** Creates Hass input or harvest entries from supervisors' source books; edits or cancels entries while pending or returned. Any cancellation requires a reason.
- **Manager:** Independently approves and locks a pending entry, or returns it to the clerk with a required explanation. A manager cannot approve an entry recorded or last edited by their own account.
- **Director:** Can view all Hass entries and approved results but cannot edit or approve the activity.
- **Supervisor:** Continues using source books; no Hass operations edit or approval access is granted.

Use a separate source-book line for each distinct application or harvest. HORTE checks for repeated entries when the clerk saves and when the manager approves. Separate product lots and harvest grades can share a reference. If an old pending entry duplicates an approved one, cancel the pending copy with a reason.

Every change creates an auditable before/after record, and each entry carries a version so that stale approvals and edits are rejected. Older pending and returned entries remain in **Previous-week drafts**. Correct an earlier date within its original week. The manager receives current-week approval alerts and the clerk receives returned-entry alerts.

## Farm inputs

Record the date, Hass block/garden, input category, product name, quantity and unit, source-book/voucher reference, and optionally supplier, product lot, application method, area treated in acres and notes.

Available categories are **Fertilizer, Chemical, Organic manure, Irrigation, Seedlings and Other**. Available quantities use **kilograms, litres, pieces or bags**. Reports never combine unlike units into one meaningless total.

## Harvests

Record the date, Hass block, crop description, harvested kilograms, source reference, and grade. Optionally add Hass variety, fruit count, number of crates/boxes, collection destination and field notes. Each harvest receives a permanent internal batch ID. All weights are actual field harvest figures, not estimates.

## Stock and sales

Use a separate source-book line for each load of the same grade from a block on the same date. A different weight alone cannot create a second load on the same line. Record rejected kilograms under **Rejected**. They count toward the harvest and are excluded from saleable kilograms.

The manager sets a price per kilogram for each saleable grade in **Production & sales → Selling prices**. The clerk selects the available grade in **Crop sales** and records the buyer’s name, phone, address and payment to the director. A pending sale reserves stock and a receipt page. The director confirms the sale and amount received or rejects the entry with a reason. Confirmed payments update the numbered receipt. Further instalments use **Record collection** on that invoice. No Hass payment belongs in a manager handover.

## Reports and export

The selected week opens by default. **Custom period** changes the report, searchable ledger and export dates together. **Export approved CSV** includes approved source entries and stock by grade. Earlier manual kilogram balances appear separately in the reconciliation. Crate and fruit counts do not increase available kilograms.

Manager approval deducts a linked input from the shared Store. Pending, returned and cancelled applications leave stock unchanged. Recording a harvest does not create a sale, expense, revenue or payroll entry.

## Storage

- SQLite and hosted estates use the existing record collections for `hassEntries`, `hassPrices`, `hassTransactions` and shared sales. Existing records are retained.
- These records are read from the same signed-in estate database as Tea, Coffee, Foods, Payroll and Analytics.
