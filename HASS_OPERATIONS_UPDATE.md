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

## Reports, export and accounting boundaries

Select a date range to show **approved-only harvested kilograms, inputs, crate/fruit counts and harvest totals by block**. Pending, returned and cancelled records remain visible in the searchable ledger but do not enter approved report totals. Block totals combine differences in capitalisation and spacing. After editing the dates, choose **Generate report** to enable **Export approved CSV**. The CSV includes the record ID, harvest batch ID, product lot, application method and variety. Search the ledger by batch ID, product lot or book reference.

Manager approval deducts a linked input from the shared Store. Pending, returned and cancelled applications leave stock unchanged. Recording a harvest does not create a sale, expense, revenue or payroll entry. Use **Expenses** for financial purchases and **Production & Sales** for actual sales. This prevents duplicate accounting.

## Technical notes and verification

- Saves use the existing SQLite `estate_records` table as a new JSON collection, `hassEntries`. It is initialised automatically; **no schema migration, reset or new dependency** is needed.
- These records are read from the same signed-in estate database as Tea, Coffee, Foods, Payroll and Analytics.
- Automated verification performed: **259 tests passed** including 7 Hass-specific domain tests and 1 Hass-authenticated SQLite API/restart test. TS/TSX source syntax and CSS parsing checks also passed. Full production Next.js build and interactive Windows browser testing were not available in this environment; confirm the new page on your machine before relying on it for field operations.
