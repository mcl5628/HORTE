# HORTE - Tea pluckers morning attendance and Food Calculator update

This update is for an existing HORTE estate installation with the **Food Calculator** update applied. It keeps the afternoon kilogram weighing and final daily leaf report intact and adds a separate morning attendance record for planning food early.

## Day-to-day workflow

1. The director creates staff records. The clerk marks staff Present or Absent in **Daily Register > Staff attendance**.
2. The clerk recruits pluckers in **Recruitment > Tea pluckers**. Existing weekly PLC numbering and recruitment rules remain unchanged.
3. Before **10:00 AM Uganda time**, the clerk opens **Daily Register > Tea pluckers > Morning attendance**. The page shows the current week's eligible PLC workers. Check Present for those actually at the estate. Each check/uncheck is saved and audited immediately.
4. When the morning list is complete, click **Create morning report**. The report freezes its worker identities, check-in status, present count, source-book reference, creator and timestamp. The director, manager and supervisor can view it but cannot change it.
5. In **Foods > Food calculator**, choose the same date. The calculator counts **staff marked Present plus pluckers marked Present in the finalized morning attendance report**, not their kilograms. Allow 1 kg of posho per 4 people, optionally rounded to the nearest whole kilogram. Allow 1 kg of beans per 8 people. The separate bean option rounds to the nearest whole kilogram. With it off, discard the fraction. Salt stays at 0.5 kg on days with anyone to feed.
6. Open **Daily Register > Tea pluckers > Daily kg weighing**. A saved absence fills a blank weight with 0 kg. After morning submission this applies to everyone listed as absent, including a whole team with zero present. Before submission an untouched checkbox leaves the weight blank. Enter weights for present pluckers and later recruits. Check any positive weights against the weighing book if the morning register shows an absence. Click **Create report** to confirm the day, including a day with 0 kg for every plucker. Morning attendance alone never creates a delivery or finalises wages.
7. If the **final leaf report is 0 kg**, the Food Calculator switches to **staff present only**, even if morning pluckers had checked in. Actual food already issued is not deleted or recalculated; the clerk records actual usage and the manager approves it separately.

## Deadlines and safeguards

- The 10:00 AM cutoff is based on server time in **Africa/Kampala (EAT, UTC+3)**. New morning check-ins and unchecks are rejected at **10:00:00** and later; they can occur at 09:59:59.
- Check-ins are permitted only on the current Monday–Saturday date, for active PLC workers recruited for that week and eligible that day. Past and future check-ins are blocked. Sunday is off duty.
- **Submitting a morning report locks it immediately**, even if submitted before 10:00 AM. A second report is blocked.
- If the clerk forgot to click Create report before 10 AM, that button remains available later to freeze **only marks already saved before the cutoff**. The report shows a late-submission flag. There is **no late attendance editing**. For previous dates with no saved morning marks, the system refuses to fabricate a historical morning report.
- If no morning report exists on a plucking day, the Food Calculator shows a provisional staff-only figure and disables its **Use in daily usage** action. It never pretends that positive afternoon kilograms prove morning attendance.
- If there are no recruited pluckers, or the day is Sunday, staff-only food planning remains available. A finalized zero-kg leaf report also permits staff-only planning.
- A plucker recruited after the morning report is locked can still join the current week's valid weighing register as usual, but cannot be retroactively inserted into the frozen morning food register.
- A manager and director can view morning reports; only the clerk can check in and submit. Backend permissions are enforced for every operation.
- Previous-week unfinished morning reports with saved check-ins appear in **Previous-week drafts** and retain their original dates. They never affect the current week.
- All writes use HORTE's existing audit trail and SQLite revision checking. **No new SQL migration or npm dependency is required**, because the new records use the existing `estate_records` table.

## Installing the small update on Windows

1. Stop the HORTE server using **Ctrl+C**.
2. In `C:\HORTE\HORTE_Estate_Manager`, run `npm run backup` and keep a copy of the resulting backup separately.
3. Extract `HORTE_Pluckers_Morning_Attendance_Update.zip` and copy its `app`, `components`, `lib` and `tests` folders, plus this documentation, into the corresponding folders of your existing project. Accept replacement of matching files.
4. **Do not overwrite or delete `data`, uploaded receipts, `.env.local`, your passwords or any backups.**
5. Restart with `npm run dev`, then refresh `http://localhost:3000` using Ctrl+F5.
6. Sign in as the clerk and check **Daily Register > Tea pluckers > Morning attendance**. Then open **Foods > Food calculator**.

For a fresh project extraction from the **complete ZIP**, extract the inner `HORTE_Estate_Manager` folder, preserve any existing `data` and configuration if replacing an installation, run `npm install`, then `npm run dev`.

## Verification

- 158 domain/food/security tests passed, including exact 10 AM cutoff, manager/director restrictions, weekly boundaries, final 0 kg override, separate morning/afternoon reports and previous-week drafts.
- 45 authenticated SQLite/API tests passed, including a new durable report-persistence check across a database restart.
- The modified React/TypeScript source files passed isolated parser/transpilation checks. Changed standalone business-logic modules showed no new TypeScript diagnostics; the original code has unrelated strict errors in the older coffee/domain modules.
- A full Next.js production build and live mobile/browser interaction test were not performed here because the project dependencies were unavailable in this environment. Verify on your HORTE PC before operational use.
