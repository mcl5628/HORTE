# Start HORTE Estate Manager

For an existing estate, follow [REQUISITION_SUMMARY_UPDATE.md](REQUISITION_SUMMARY_UPDATE.md) to back up your data and install the pay requisition summary. Use the steps below for a **new installation**.

## 1. Extract the ZIP

Extract the whole ZIP to a normal folder. Open **HORTE_Estate_Manager** and confirm it contains `package.json`. Run commands from that extracted folder, not inside the ZIP.

## 2. Install Node.js

Use **Node.js 24 LTS**, which includes npm. The minimum supported version is **22.13** because the app uses built-in SQLite. Reopen the terminal after installation and check:

```sh
node --version
npm --version
```

## 3. Install and start

Replace the example path with your extracted folder’s actual path.

### Windows PowerShell

```powershell
cd "C:\path\to\HORTE_Estate_Manager"
npm install
npm run dev
```

If PowerShell blocks `npm.ps1`, use `npm.cmd install` and `npm.cmd run dev` instead.

### macOS or Linux

```sh
cd "/path/to/HORTE_Estate_Manager"
npm install
npm run dev
```

The command is **npm**, not “nom”. Installation needs internet to download dependencies. After that, local use needs a connection to the running application server.

## 4. Open the app

On that computer, open **http://localhost:3000**.

Keep the terminal open. Stop the app with **Ctrl+C**. To start again later, return to this folder and run `npm run dev`; there is no need to reinstall each time.

No ChatGPT account, external database or `.env` file is required. The database and its tables are initialized automatically.

## 5. Create your owner account

Enter your name, email and a password of **10–256 characters**. There is no preset username or password. The email is your local sign-in identifier.

The owner initially has director, manager and clerk roles. The real estate starts empty:

1. In **Estate settings**, add actual staff, including an active **Overall manager**. Use **Recruitment** to add weekly casual workers and pluckers to their sectors.
2. In **Wage rates**, enter the actual manager-approved UGX/kg and UGX/day rates with effective dates.
3. In **Estate settings**, create separate **Clerk** and **Manager** accounts, then set their passwords in **Local credentials**. Food, expense and payout recording require a clerk without the manager role; manager review is separate. A worker record alone does not create a login.
4. Before 10:00 AM EAT, mark pluckers Present in **Daily Register > Tea pluckers > Morning attendance** and create the locked morning attendance report. The Foods calculator uses it for meal planning. Enter supervisors’ weighing books separately after work and create the final daily leaf report as usual.
5. In **Foods**, enter measured opening counts for beans, posho and salt; the manager approves them. Then record restocks and daily usage. The dark green attention bell and sidebar badges show work awaiting each user.

The manager receives director cash and pays workers; the clerk records the movements. On the morning before payment, the clerk enters green leaf estimates for today and tomorrow. The manager reviews, approves and sends the request before noon Uganda time. Saturday is the usual payday. A shorter week can end earlier. Final payroll uses actual work through payment day. Sunday is off.

At Monday 00:00 Uganda time, earlier unfinished work appears in **Previous-week drafts**. The attention bell separates **This week**, **Earlier drafts** and **Approved balances**. Complete an earlier activity in its original week; approved stock and unpaid wages still carry forward. Existing attendance deadlines remain unchanged. The flexible pay requisition can be prepared when actual work has been recorded, including holiday-shortened weeks.

HORTE opens the real estate sign-in directly. There is no demonstration workspace or preloaded sample data. All figures come from your saved estate records.

## Hass operations (new)

Select **Hass operations** below Coffee to record actual input applications and fresh avocado harvests. The clerk enters the block, date, quantities, book reference and optional field details; the manager separately approves or returns the record. Approved reports show harvest kg by block and include a CSV export. Records are not automatically posted as sales or expenses.

Install this update using [HASS_OPERATIONS_UPDATE.md](HASS_OPERATIONS_UPDATE.md); an existing estate must keep its original data folder and backup copies.

## 6. Keep the saved data

Real records are in **`data/horte.sqlite`**, with receipt files in **`data/uploads`**. They survive restarts. Keep the full data directory when moving or updating the app.

To back up, first stop the server with **Ctrl+C**, then run:

```sh
npm run backup
```

This copies the full data directory to **`backups/<timestamp>/data`** and adds backup information. It does not delete records or older backups. Keep a separate copy of important backups. See **README.md → Back up and restore** for recovery and moving computers.

## 7. Optional phone/tablet access

Run:

```sh
npm run dev:lan
```

Connect the other device to the same trusted network. Open **`http://COMPUTER_IP:3000`**, replacing `COMPUTER_IP` with the server computer’s local IPv4 address. Find it in network settings or with `ipconfig` on Windows.

The computer must remain on and allow the intended private-network firewall connection. Use its IP on the phone; `localhost` on a phone points to the phone. Each person signs in with their own local account and can use their permitted workflows.

## Other commands

| Command | Purpose |
| --- | --- |
| `npm run build` | Build the app for regular use |
| `npm start` | Run the built app on this computer |
| `npm run start:lan` | Run the build for devices on the same network |
| `npm test` | Run business-rule and backend regression checks |
| `npm run typecheck` | Check TypeScript |
| `npm run test:http` | Test real HTTP startup, saving and restart persistence using temporary data; stop the development server first |

Read **[README.md](README.md)** for roles, weekly payroll, tea reconciliation, receipts, backups and troubleshooting.

## Tea operations - chemical and fertilizer inputs (new)

Open **Tea operations** in the sidebar (beneath Tea deliveries) to record genuine opening stock, chemical and fertilizer receipts, and dated applications to tea blocks. The Clerk saves, the Manager approves or returns, and the Director views. The approved store stock is reduced only upon separate Manager approval and cannot go negative. Use **Reports** for date-filtered product/block consumption, CSV and Print / Save PDF. Refer to [TEA_OPERATIONS_UPDATE.md](TEA_OPERATIONS_UPDATE.md).
