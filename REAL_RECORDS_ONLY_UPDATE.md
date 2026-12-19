# HORTE — Real Records Only

This update removes all built-in demonstration/example estate functions, sample workers, sample transactions, sample workspace navigation, and sample reset buttons. HORTE opens the real local sign-in directly and reads only your authenticated local SQLite database. Existing premium styling, business workflows and MCL Tech contact links remain.

## Update an installed HORTE project (Windows)

1. Stop the running HORTE server using **Ctrl+C** in its terminal.
2. In your existing `HORTE_Estate_Manager` project folder, run `npm run backup` before replacing any files.
3. Unzip `HORTE_Real_Records_Only_Update.zip`. Copy/merge its `app`, `components`, `lib`, `scripts`, `tests` and updated documentation into your existing project folder (the folder containing `package.json`). Approve replacement of matching source files.
4. In that same project folder, run `node scripts/remove-old-demo.mjs`. This one-time script deletes **only** the unused old `lib/demo.ts` source if it is still present after merging the patch. It does not delete estate records or data files.
5. Restart with `npm run dev`, then refresh the browser using **Ctrl+F5**.

Keep the existing **`data`**, **`data/uploads`**, **`backups`**, **`.env.local`**, user accounts and receipts. Do **not** overwrite or delete them. No database migration or new npm dependencies are needed; the existing installed dependencies can remain as they are.

## New installation from the complete project ZIP

Extract the `HORTE_Estate_Manager` directory, open a terminal there, run `npm install` followed by `npm run dev`, and sign in at <http://127.0.0.1:3000>. If this is a new installation, create the first director account. New installations contain no pre-created workers, weighings, sales, cash payouts or attendance. The three baseline casual wage-rate policy records are intentionally preserved, because they implement HORTE's agreed 5,000 UGX/day casual starting rates and can be changed by the manager.

## Real estate and legacy browser cleanup

- The old `?workspace=demo` bookmark parameter is ignored and removed automatically. Its presence cannot activate simulated records.
- The obsolete browser-only sample keys `horte-demo-workspace-v1` and `horte-workspace` are cleared on the next launch. **No browser demo values are imported into the SQLite database.**
- **Existing real SQLite records are preserved**, including earlier-week drafts, approvals, payroll, food, coffee, saved workers and receipts.
- Director, manager, clerk and supervisor permissions still apply. There is no combined-role demo exception.
- The system's empty-state onboarding guidance remains so authorised users know where to start.

## Checks

The edited TypeScript and React TSX source was syntax-checked. All **175 business/domain tests** and **47 authenticated SQLite/API tests** passed on a local TypeScript-to-CommonJS test build using Node.js 22, including persistence, pay requisitions, wage and expense approvals and role restrictions. A full Next.js production build and interactive browser check were **not** performed in this environment.
