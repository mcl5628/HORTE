# HORTE read-only reports

## Install on your existing PC

The small ZIP updates the version with shared Inputs and without HORTE Assistant. Use the complete project for a fresh installation. No new dependencies or database changes are needed for the update.

1. Finish any saves and stop HORTE with **Ctrl+C**. In the existing folder containing package.json, run `npm run backup` and confirm it succeeds.
2. Extract the update ZIP separately. Merge its contents into your existing project root, replacing matching source files. Keep data, backups, .env.local, uploads and any custom HORTE_DATA_DIR intact.
3. Run `npm run dev` and refresh the browser with **Ctrl+F5**. For a production server, run `npm run build` before `npm start`. Keep the LAN variant if you use one.
4. Open **Reports**. A fresh installation uses the full ZIP and the instructions in START_HERE.md.

## Review and print

Reports opens on the current month through today in Uganda. Select Today, This week, This month, Last month or Custom dates. Custom dates include both ends, up to 366 days. Select **Apply dates** after changing them. **Refresh report** reads the latest saved records for the same period.

Choose **Print / Save PDF**. The layout is designed for A4 portrait. It shows the period, the time HORTE read the records, the logo and the existing estate seal. Long stock tables continue onto additional pages. Browser headers and footers can be turned off in the print dialog.

All roles have read-only access to Reports. The director, manager and clerk see the estate summary and can open the existing monthly CSV downloads. The downloads have their own month selector. Supervisors see an attendance summary for their assigned team. Tea plucker supervisors see completed leaf figures. Supervisor reports exclude estate finances and other teams.

## How to read the totals

- Factory weights are matched to dispatch dates, including receipts entered later. Pending leaf stays separate from gain and loss.
- Day-paid attendance counts worker-days. Unconfirmed attendance is excluded from the attendance rate. Pluckers are counted from completed leaf reports. Staff figures use recorded attendance statuses.
- Coffee and Hass use approved activity dates. Recovery uses only linked coffee harvest and drying batches. The general production register is separate to prevent double counting.
- Final wages use approved payroll rows. Provisional wages use recorded work and exclude incomplete entries. Payments use their payment dates. Closing wage cash includes earlier balances.
- Sales and approved expenses use their transaction dates. The amounts received or paid reflect the most recent records for those transactions.
- Food and input balances include earlier approved stock. Receipts include opening stock entered within the period. Approved applications reduce the shared balance once. Units stay separate.

Printing or downloading a report cannot change any records or grant approval.
