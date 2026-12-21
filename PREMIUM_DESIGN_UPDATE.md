# HORTE — Premium Design Upgrade

## What changed

This is a visual and typography update to the current HORTE estate manager.

- A white sidebar with the full-color HORTE logo, evergreen navigation highlights and the Forest Mist gradient with two glass-like circles behind the workspace.
- A standalone sign-in page with an illustrated tea landscape that adapts to smaller screens.
- Consistent form labels, buttons, financial figures and status indicators.
- Responsive payroll controls that keep all six sections visible on small screens.
- Enhanced read-only Analytics dashboard presentation, including more legible metrics, filter buttons, tables, charts and source notes.
- The sidebar and footer credit MCL Tech without displaying a contact button or phone number.

The application rules, data calculations, database and access permissions are not changed.

## Updating an installed HORTE system (Windows)

1. Stop the server in its terminal with **Ctrl+C**.
2. Open the existing project folder (the one containing `package.json`) and run `npm run backup`.
3. From **HORTE_Premium_Design_Patch.zip**, merge its `app` and `components` folders into that same project, replacing matching files. The patch contains only the changes made for this deeper styling pass; it expects that the prior HORTE Visual Refresh was already installed.
4. Restart with `npm run dev` and refresh the browser using **Ctrl+F5**.

If you have not installed the earlier visual refresh, use the complete project ZIP instead; merge the contents of its `HORTE_Estate_Manager` folder into your existing project, keeping your **`data`**, **`backups`** and **`.env.local`** unchanged.

## New install from complete project

1. Extract `HORTE_Estate_Manager_Premium_Design.zip`.
2. Open a terminal in the extracted `HORTE_Estate_Manager` folder.
3. Use Node.js 22.13.0 or newer.
4. Run `npm install`, then `npm run dev`.
5. Visit http://127.0.0.1:3000.

No additional npm dependencies or database migration are introduced by this design upgrade.

## Verification

- 222 automated domain and authenticated server tests passed.
- The revised TypeScript/TSX source passed syntax checks.
- The combined CSS stylesheet parsed successfully.
- Static browser previews for the sign-in and Analytics layouts were inspected at 1440px, 768px and 390px with no page-level horizontal overflow.
- A full Next.js production build and live React end-to-end test were not completed because dependencies could not be installed from the npm registry in this environment. The browser previews are visual test fixtures, not live HORTE pages.

The included source has the previous Food Report, restock warnings, latest Foods spacing fix, flexible pay requisitions, morning plucker attendance, premium watch, notifications, coffee and Analytics modules.
