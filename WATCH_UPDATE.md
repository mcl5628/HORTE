# HORTE Premium Watch Update

## New watch

The compact clock is in the application top bar, immediately before the notifications bell. It stays visible as users move between estate pages. Click the time to open the full premium timepiece.

Four theme choices: **Forest**, **Coffee**, **Midnight**, **Pearl**. Display choices: **Digital / Analog**, **12-hour / 24-hour**. The selected options are saved on the device per signed-in HORTE account (browser localStorage), not in the estate database. No internet connection is required.

The watch always displays **Africa/Kampala (EAT, UTC+03:00)**, including on devices whose operating-system timezone differs. It updates once a second and refreshes when the tab regains focus. The design adapts to desktop, tablet, and phone widths. The watch is hidden on printed estate records.

**Security note:** The clock is a visual convenience. It does not set or override recruitment, attendance, requisition, payment, approval, or any other estate deadlines. Those continue to be enforced in existing backend code. Display preferences cannot modify estate records.

## Installation on an existing HORTE Estate Manager installation

The update ZIP is for users who have already installed the **Analytics Dashboard** version of HORTE. If your installation is older, use the full project ZIP or first install the missing previous updates.

1. Stop the local server in its terminal with **Ctrl+C**.
2. From your existing project directory, run `npm run backup` to back up your estate data.
3. Extract `HORTE_Premium_Watch_Update.zip` to a temporary folder.
4. Copy these files/folders from the extracted archive into your **existing `HORTE_Estate_Manager` folder containing `package.json`**, merging the folders and accepting file replacements:
   - `app/globals.css`
   - `components/horte/app.tsx`
   - `components/horte/premium-watch.tsx`
   - `lib/estate-clock.ts`
   - `scripts/test-domain.mjs`
   - `tests/clock.test.ts`
   - `WATCH_UPDATE.md`
5. Do not replace/delete your `data` folder, local receipts, `.env.local`, or custom database storage.
6. Restart the server: `npm run dev`. Refresh the page using **Ctrl+F5** and click the clock in the top bar.

No npm installation, new dependencies, or database migration are required **when applying the update to an existing installation**. For a fresh complete-project extraction: run `npm install` followed by `npm run dev`.

## Verification performed for this update

- Five standalone clock tests passed in both `TZ=America/New_York` and `TZ=Asia/Tokyo`: Uganda timezone, Sunday/Monday rollover, 12-hour meridiems, analog hand mathematics, and preference validation.
- The clock logic was strictly typechecked, and the new React component was checked with isolated TypeScript typings and syntactic compilation. Existing app integration also passed syntax compilation.
- The existing CSS and all added CSS rules passed stylesheet parsing.
- **Not completed in this environment:** complete Next.js production build, full domain/database test suite, and live browser interaction tests. Dependency installation could not reach the npm registry (network `EAI_AGAIN`). These should be tested on the local HORTE PC. No claim is made of a complete build in this environment.
