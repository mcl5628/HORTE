# HORTE Watch + Analytics Print Restore

This targeted patch restores the prominent HORTE Watch in the top navigation and makes **Export CSV** and **Print / Save PDF** two separate visible buttons on the Analytics page. The buttons now live in a dedicated actions bar below the Analytics introduction, which cannot be clipped by the hero card.

The watch continues to support Forest, Coffee, Midnight, Pearl, analog/digital faces, 12/24-hour options and Uganda time. No account, database, register, payment or approval logic was changed.

## Installation on Windows (existing HORTE installation)

1. Stop the running HORTE server using **Ctrl+C**.
2. Open a terminal in the existing `C:\HORTE\HORTE_Estate_Manager` folder (or the folder containing `package.json`).
3. Back up your existing data: `npm run backup`.
4. Extract `HORTE_Watch_Analytics_Print_Restore.zip`. **Copy the contents of the extracted patch into that existing project folder**, not into a second `HORTE_Estate_Manager` folder. Merge `app`, `components`, `lib` and `scripts` and accept replacing matching files.
5. Confirm the correct version was copied:
   `node scripts/verify-watch-print.mjs`
   Every line should say `PASS`. A `FAIL` indicates that an older source file was left in place or the patch was copied into the wrong folder.
6. Clear the stale Next.js cache (this is safe and does not touch the database):
   `if (Test-Path .next) { Remove-Item .next -Recurse -Force }`
7. Start the system: `npm run dev` and hard refresh `http://localhost:3000` with **Ctrl+F5**.

**Do not delete or replace** the `data` directory, `.env.local`, backup files or uploaded receipts. No new npm packages or database migrations are required.

## What you should see

- The top-right dark green **HORTE Watch** always displays the Uganda time. Click it to choose analog/digital or one of four themes.
- In **Analytics**, immediately below the green title panel is a **Report actions** toolbar with both **Export CSV** and **Print / Save PDF**. Print opens the browser's native dialog; choose printer or **Save as PDF**. It uses the selected reporting period.

## Verification scope

The above script verifies the exact installed source and feature markers. TypeScript and CSS syntax checks are performed before packaging. It cannot inspect your running Windows installation; the visible controls must be checked locally after restart.
