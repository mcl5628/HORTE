# HORTE – Read-only analytics dashboard

This update follows the Coffee Management project and adds a premium, responsive **Analytics** item directly below **Overview** in HORTE's sidebar. The Director, Manager and Clerk can inspect estate-wide performance. Supervisor accounts remain restricted to their team-facing pages.

## Updating your existing HORTE project

1. Stop `npm run dev` with **Ctrl+C**.
2. **Back up** the local data with `npm run backup` before changing project files.
3. Extract `HORTE_Analytics_Dashboard_Update.zip` and merge its `app`, `components`, `lib`, `scripts`, and `tests` folders into your existing project, accepting replacements for matching source files. **Never replace/delete the existing `data/` directory, receipt uploads, `backups/`, or `.env.local`.**
4. Start the server again: `npm run dev`.
5. Refresh `http://localhost:3000` with **Ctrl+F5**, sign in as Director, Manager or Clerk and open **Analytics**.

No new npm dependencies or database migrations are required. The app already depends on Recharts. Existing accounts, permissions, branding, reports and records are unchanged.

## Dashboard content

- Six KPI cards with comparisons to a preceding equal-length date period: dispatched tea, casual attendance, work-date wages, approved expenses, approved coffee harvest and recorded sales receipts.
- Field and matched-factory tea performance with receipt coverage and matched-only gain/loss.
- Tea shamba, Coffee and Hass attendance breakdown; only final daily leaf reports create plucker turnout figures.
- Actual worker earnings versus cash wage payments, approved payroll, wage cash on hand and outstanding approved wages.
- Approved expenses by category and unpaid balances; only approved food issues and restocks affect food figures.
- Approved coffee inputs, harvest, drying and per-linked-batch drying recovery.
- Recorded sales by crop, pending records, staff and audit activity counts.
- Date presets (7, 30, 90 days, this year) and inclusive custom date ranges up to 366 days. Historical weeks remain dated as recorded. All business dates are in Uganda time.
- CSV export of KPI figures and daily period data. Exporting is **read-only**.

## Record definitions and safeguards

- This is a **read-only projection** of the same role-scoped estate data returned by HORTE's existing authenticated API. No analytics write endpoint or database migration exists, and the page contains no record-editing controls.
- Tea delivery charts use the original dispatch date. The factory series contains only receipts matched against that delivery; missing receipts are pending, never zero factory weight. Gain/loss is calculated using *matched field* kg, not full unmatched deliveries.
- Official expense, food and coffee totals include only manager-approved entries. Pending/returned entries are counted separately; older drafts remain in their original periods.
- Wages are calculated from actual registered work and effective daily rates. Wages for weeks not yet finally approved are **provisional**, not settled liabilities. Friday pay-requisition estimates are not treated as earnings.
- Cash on hand refers to the **wage cash ledger only**, through the selected end date. It does not include supplier cash disbursements outside that ledger.
- The 'registered workers' count is distinct eligible workers in the period, while present/absent figures are **worker-days**. The current day's unchecked casuals are unconfirmed until 8 AM. Sunday is not a working day.
- Sales use recorded sales and receipt totals (no separate sales approval step exists). No speculative profit calculation is displayed.
- Historical-period approval status reflects the currently saved state of a past activity. Analytics is not an immutable 'as-at' audit snapshot.

## Verification

- 125 domain and analytics tests passed using a TypeScript-to-CommonJS test harness, including six new analytics tests (date ranges, drafts, factory matching, staff/sector attendance, cash ledger and immutability).
- TypeScript syntactic transpilation passed for changed TypeScript/TSX files.
- A production Next.js build and browser/device visual tests were **not available** in this environment, because installing the full dependency tree timed out. Please verify the new screen locally on Windows.
