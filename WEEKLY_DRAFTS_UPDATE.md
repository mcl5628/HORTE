# HORTE — Weekly drafts update

Unapproved and unfinished activities from an earlier week now stay in **Previous-week drafts**, separate from the current week's work. Their source records, original work weeks and review history remain available for completion.

| ZIP | Use |
| --- | --- |
| `HORTE_Weekly_Drafts_Update.zip` | Update an installation already running the **Foods & Notifications** release by merging its files into the existing project folder. |
| `HORTE_Estate_Manager_Weekly_Drafts.zip` | Complete project for a new installation, an upgrade from an earlier release, or a complete source copy. |

The earlier [FOODS_AND_NOTIFICATIONS.md](FOODS_AND_NOTIFICATIONS.md) guide remains available for food entry, stock calculations, reports and reminder details. This guide explains the new weekly separation and takes precedence where the older guide describes a combined attention list.

## Update your existing installation

Use **Node.js 24 LTS**, which includes npm. Keep using the existing project folder and estate data location. The update ZIP requires the preceding **Foods & Notifications** release. If your copy is older, use the complete project as described below.

1. Let other users finish saving. In the terminal running HORTE, press **Ctrl+C** to stop the server.
2. A stopped-server backup is recommended before replacing files. From the existing folder containing `package.json`, run `npm run backup` and keep the reported backup folder. Preserve your existing `.env.local` separately if you use one; it can contain your custom data-directory setting.
3. Extract **`HORTE_Weekly_Drafts_Update.zip`** into a temporary folder. Copy the files and folders at the extracted update's root into your existing **`HORTE_Estate_Manager`** folder. Merge folders and replace matching application files when asked. Copy into the folder containing your existing `package.json`; do not create a second nested `HORTE_Estate_Manager` folder.
4. Keep the existing **`data`**, **`backups`** and **`.env.local`** files/directories. If `.env.local` selects a custom `HORTE_DATA_DIR`, keep that directory and its contents. The database and uploaded receipts must stay together. This update does not require resetting the database or creating new accounts.
5. From that same existing project folder, run:

   ```sh
   npm install
   npm run dev
   ```

6. Open **http://localhost:3000** and refresh the browser. Sign in with the existing accounts. Check a known worker, earlier record and receipt attachment before resuming normal work.

For example, on Windows PowerShell:

```powershell
cd "C:\HORTE\HORTE_Estate_Manager"
npm install
npm run dev
```

Use your actual installation path. If PowerShell blocks `npm.ps1`, use `npm.cmd install` and `npm.cmd run dev`.

If you normally use the built application, run `npm run build` after copying the update and installing dependencies, then use `npm start`. Phones and tablets on the same network continue to use `npm run dev:lan` or `npm run start:lan` and the PC's local network address. Keep the PC and server running while people work.

### An installation older than Foods & Notifications

Use **`HORTE_Estate_Manager_Weekly_Drafts.zip`** so the application has all required files. Stop the existing server and back up the complete configured data directory, including uploads. If the old version has no `npm run backup` command, copy that whole data directory while the server is stopped. Preserve `.env.local` separately if present.

Extract the complete ZIP into a temporary folder. Open its **`HORTE_Estate_Manager`** folder and copy **its contents** into your existing project folder containing `package.json`. Merge folders and replace application files, while retaining your existing `data`, `backups`, `.env.local` and any external data directory. Do not copy the enclosing folder as a second nested project. Then run `npm install` and `npm run dev` from the existing project folder and check known records before resuming work.

### A new extraction

Extract **`HORTE_Estate_Manager_Weekly_Drafts.zip`**, enter its **`HORTE_Estate_Manager`** folder containing `package.json`, then run `npm install` and `npm run dev`. See [START_HERE.md](START_HERE.md) for first setup.

If this new folder will replace an existing installation, deliberately restore or retain the existing complete data directory and `.env.local` before starting it. An empty data location opens first-time setup. A second running project copy does not automatically share the first copy's records.

## When the week changes

The current week changes at **Monday 00:00, Africa/Kampala (Uganda time)**. HORTE's working days remain **Monday–Saturday**, with **Sunday off**. Sunday stays with the week that began on the preceding Monday for record grouping; it does not start a new working week.

At the boundary, earlier unapproved or unfinished activities appear in the earlier-draft views. HORTE does not copy their quantities or costs into the new week's registers, approval queue or countdown warnings. It also does not approve, delete or silently redate them.

An open food or expense form keeps its chosen date across midnight. Read its date before saving. A permitted correction to an earlier food or expense draft must remain within that record's original Monday–Sunday week; the server rejects moving it into the current week or another week.

## Find and complete earlier work

Open **Previous-week drafts** from the main navigation, or **Attention bell → Earlier drafts → Open drafts**. The page groups records by their original week and lets you search or filter by week and activity type.

Earlier items can include:

- Food entries awaiting approval or returned for correction.
- Expenses awaiting manager approval.
- Submitted pay requisitions awaiting review.
- Unfinished weekly payroll and missing daily leaf reports.
- Deliveries still awaiting their corresponding factory receipt.

Select **Open record** to inspect the original activity. A food or expense opens for its original record; a requisition or payroll opens in its original week; a receipt opens against its original delivery. Earlier-week banners make the context visible.

The clerk records or corrects work only where the existing rules allow it. The manager reviews and approves through the normal workflow. Draft visibility does not unlock an attendance deadline, an approved record or a closed submission window. Director-only accounts can review the records without gaining clerk or manager actions.

When you leave a targeted earlier record through the normal main navigation, HORTE returns the working date and week to the current period. You can still deliberately select an earlier week when you need to review history.

## Food, expense and tea views

| Page or view | What it shows |
| --- | --- |
| **Foods → Current week** | The current week's entries and approval work. Food-card pending and returned counts refer to this week. |
| **Foods → Earlier drafts** | Earlier pending and returned entries, with an original-week filter. |
| **Foods → Approved history** | Approved movements and cancelled entries retained for review, with week filtering. |
| **Expenses → Current week** | This week's expense records and approval totals. |
| **Expenses → Earlier drafts** | Earlier unapproved expenses, with an original-week filter. |
| **Expenses → Approved history** | Approved expenses, with the monthly filter and outstanding supplier balances. |
| **Tea deliveries → Weekly overview** | The selected week's deliveries, matched factory figures and outstanding receipt quantities. This is the normal starting view. |
| **Tea deliveries → Daily / Monthly overview** | A deliberately selected dispatch day or month, including historical reconciliation. |

Food and expense ledger exports identify their selected view and original work week. Tea exports follow the selected week, day or month. Check these headings before comparing reports from different periods.

### Approved balances still carry forward

**Available food stock remains cumulative:** approved opening stock plus approved restocks minus approved usage, across all weeks. Pending or returned food does not become available stock merely because a new week starts.

An earlier unapproved opening count no longer blocks a current-week opening solely because that draft exists. There can still be only **one approved opening count per food**, and the opening date must fit the approved movement history. The clerk can cancel an obsolete unapproved opening with a reason; its history remains visible.

**Foods → Usage report** still accepts an inclusive From/To range across several weeks. It totals approved usage and movements for that range, and identifies excluded pending or returned entries. An earlier entry approved later updates reports for its original activity date.

Approved unpaid wages remain owed against their original payroll week, with their associated cash and payment records. Approved supplier expenses also remain payable and can be selected for a funding request when eligible. These balances do not become unapproved drafts at rollover. Historical monthly reports remain available.

An unmatched tea delivery remains pending in its original dispatch period. Enter its receipt against that delivery; missing factory weight is never treated as a confirmed loss or used to change a plucker's wages.

## Earlier pay requisitions

An unapproved requisition from a previous week no longer reserves expenses for the current week's request or blocks the current supplier-payment workflow. Its frozen submission remains available in the original week.

The manager has two choices when the original week has no final payroll approval:

1. **Approve requisition** after reviewing the original figures. Late approval checks the selected expense approvals, whether saved expense details or payments have changed, and whether an expense is already included in another approved request or an active current-week request. A conflicting or outdated request cannot be approved unchanged.
2. **Close draft** if the earlier request is obsolete. A manager account different from the submitting account enters a required reason and confirms. HORTE keeps the original figures, closing reason, manager's identity and time in the record and audit history.

Closing a draft creates no cash or funding. A closed draft cannot be approved, downloaded as an approved funding PDF or resubmitted. It stays available as read-only history. Current-week and already-approved requisitions cannot use this closing action. If final payroll has already been approved, the unapproved funding request is already closed for action and remains a historical report.

Only an approved requisition has the manager's approved-PDF download. The Friday submission window remains **08:00 until before 10:00 EAT**; retaining a draft does not create a late Friday submission opportunity.

## The attention bell and floating warnings

The Clerk and Manager attention bell now separates three lists:

| Tab | Purpose |
| --- | --- |
| **This week** | Current-week tasks relevant to the signed-in account. The numbered bell badge counts these attention items; related records may be grouped into one task. |
| **Earlier drafts** | Earlier unapproved or unfinished activities. They have their own count and do not increase the current-week badge or trigger floating countdowns. |
| **Approved balances** | Earlier approved wages still awaiting payment, separate from unapproved drafts. |

A small earlier-work indicator remains visible when earlier drafts or approved balances need review. Opening the list does not complete a task, approve a record or record a payment.

Floating warnings continue to use the established Uganda-time deadlines while HORTE is open. The release does not change casual recruitment, daily attendance, plucker recruitment, Friday requisition or Saturday payroll rules. In particular, attendance retains its existing **08:00** cutoff, and Saturday's actual work remains part of payroll. Reminders do not extend these windows.

For the complete food workflow and reminder limitations, see [FOODS_AND_NOTIFICATIONS.md](FOODS_AND_NOTIFICATIONS.md). Release checks and their stated limits are recorded separately in [VERIFICATION.md](VERIFICATION.md).
