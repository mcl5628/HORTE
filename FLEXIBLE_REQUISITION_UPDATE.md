# HORTE Flexible Actual-Work Pay Requisition

This update replaces the former Friday 08:00–10:00 requisition forecast with an actual-work funding workflow that accommodates estate holidays and other shortened working weeks.

## Install into an existing project

1. Stop `npm run dev` (`Ctrl+C`).
2. In your existing HORTE folder run `npm run backup`. **Keep** `data/`, database backups, attachments, and `.env.local`.
3. Extract `HORTE_Flexible_Pay_Requisition_Update.zip`. Copy its `app`, `components`, `lib`, `scripts`, and `tests` folders into the project directory containing `package.json`; approve replacing source files. Do not replace your database.
4. Run `npm run dev`, open `http://localhost:3000`, and refresh the page (`Ctrl+F5`). No new npm dependencies or SQL migrations are required.

For a new installation, extract the complete project ZIP, run `npm install`, then `npm run dev`.

## New process

1. The **clerk** opens **Payroll & Cash > Pay requisition** at any point in the active Uganda working week (Monday through Sunday), chooses a completed work cutoff from Monday–Saturday, and checks actual recorded attendance and **final daily field leaf reports**. The cutoff cannot be in the future. This replaces all Friday/Saturday leaf and Saturday casual wage estimates.
2. The clerk optionally selects **manager-approved unpaid expenses** dated during this week or the immediately preceding week. Any prior-week expense requires a written explanation of **12–500 characters**. The system requests only the unpaid balance. No pending or previously requested item is eligible.
3. The clerk submits the frozen requisition to the manager. The manager may **Approve** or **Return with a reason**, but cannot modify amounts or worker records through the requisition.
4. Approval does **not** reveal it to the director. The manager must independently click **Submit to director**. Only then is the manager-only official PDF download available, showing the HORTE logo, approval stamp, approval time and director-submission time.
5. The director can view the document read-only *only after* manager submission; access is filtered by the server, not just hidden in the UI.
6. If additional verified work takes place later during that week, the clerk can submit a **supplementary requisition**, once the prior one is released to the director. It requests only newly eligible worker-days, additional field kilograms on new days and unclaimed expenses. Previously claimed lines and invoices are excluded.

## Financial safeguards

- Work is dated and valued using its actual working-day rate. Factory receipts are not used for plucker wage calculations.
- Daily tea kg is included only from finalized leaf reports. Missing final reports block claims for eligible pluckers on or before cutoff. Earlier unconverted worker records are flagged for reconciliation.
- Unmarked casual attendance is not treated as present. Today's attendance must pass its 08:00 server cutoff before it can enter a requisition.
- Submitted amounts are immutable. No wage-day or approved invoice can be claimed twice. Manager approval and director submission recheck the original wage lines and expense snapshots.
- Previously held payroll cash is considered when calculating additional funding needed, with earlier active requests' wage funding reserved.
- Old unapproved requisitions remain available under their original week. The manager can return them or close obsolete prior-week drafts with a recorded reason; they cannot modify submitted-to-director documents.
- The old Friday funding notification countdown is retired. The ordinary registration, attendance, morning-plucker and other due-time reminders remain.
- The director still cannot approve requisitions, record wage payments, alter staff attendance or edit operating expenses.

## Compatibility and limitations

- Existing past Friday-style requisitions are preserved as historical snapshots rather than silently converted into actual-work wage lines. Such an older active requisition must be reconciled or closed before creating a supplementary request for the same week; this prevents unknown duplicate funding.
- New funding requests can be initiated during their active week. A previous-week draft can still be reviewed, returned or approved when eligible; the system does not backdate a brand-new requisition after the week has ended.
- Workers' actual cash payouts still follow HORTE's separately approved final weekly payroll rules; this change affects the **director funding request** rather than bypassing the final Saturday payroll approval.
- Factory weighing and normal expense payments remain separate ledgers.

## Testing

196 automated tests passed using the available local TypeScript transpilation runner: 150 domain/analytics/attendance/food/coffee/clock tests including flexible requisition coverage, and 46 authenticated SQLite/API tests. A separate test PDF was rendered and visually inspected at A4 size. A full Next.js production build and browser interaction check were not run because installed npm dependencies were unavailable in this environment.
