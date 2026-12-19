# HORTE pay requisition summary

## Update an existing installation

Use HORTE_Requisition_Summary_Update.zip for the edition that already includes the read-only Reports page. The update leaves the database format and dependencies unchanged.

1. Finish saving work. Stop the server with **Ctrl+C** and run `npm run backup` in your existing HORTE folder. Confirm the backup succeeds.
2. Extract the update separately. Merge its files and folders into the folder containing `package.json`, replacing matching source files. Keep your existing data, backups, uploads, local settings and any custom data location.
3. Restart with `npm run dev` and refresh the browser with **Ctrl+F5**. For a production server, run `npm run build` before `npm start`. Keep using the LAN command if you normally use it.

For a fresh installation, extract HORTE_Estate_Manager_With_Requisition_Summary.zip and follow START_HERE.md.

## Request funding before payment day

Open **Payroll & Cash → Pay requisition** in the current week. The date shown for payment is always tomorrow in Uganda. The manager must send the request before noon on the morning before payment.

| Intended payment | Request morning |
| --- | --- |
| Saturday in a full week | Friday |
| Thursday in a holiday week | Wednesday |
| Tuesday in a two-day week | Monday |

### Clerk

1. Check the date. The request covers casual attendance from Monday through this morning. Preparation can start before 8 am while attendance is still open.
2. Check that the clerk has finalised the plucking reports through yesterday. Enter separate total green leaf estimates for today and tomorrow in kilograms. Enter zero if no leaf is expected.
3. Review tomorrow’s casual estimate. It includes every active day-paid worker registered for the week and eligible tomorrow, even if absent today. Rates apply by work date.
4. Review the automatic list of this week’s approved outstanding expense balances. Pending approvals appear separately. Paid or already covered amounts are excluded. Earlier uncovered balances are optional. Select each one you need and explain why in 12–500 characters.
5. Send to the manager. Available payroll cash reduces only the wage funding needed. The clerk can request additional uncovered expenses on the same morning without repeating wages.

### Manager

Review the figures, approve and select **Submit to director** before noon Uganda time. If the funding figures change before approval or release, return the request to the clerk with a reason. Missing the deadline leaves the unreleased request in history. Prepare a new request on the morning before the next intended payday.

After release, the director can review the document and the manager can download the PDF. The released request is locked. The clerk records the actual cash received separately.

### Payment day

The released date sets the planned end of the working week. Record the actual attendance and individual field kilograms, including confirmed zeros where appropriate. The manager approves actual wages after work is complete. Later days of a shortened week do not require entries. If work has continued past the planned date, the payroll covers those recorded days too.

The manager pays the workers and the clerk records each payout. Estimates never create attendance, deliveries, wages due or payments. Without a released payment date, the normal Saturday payroll rules apply. Older saved requests retain their original figures.
