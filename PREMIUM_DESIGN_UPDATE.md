# HORTE — Premium Design Upgrade

## What changed

This is a visual and typography update to the current HORTE estate manager.

- Forest Mist background with non-animated, glass-like circular decoration.
- Larger, higher-contrast text and clearer form labels.
- More polished button shapes, responsive hover/focus feedback and card shadows.
- Premium sign-in experience with an estate-themed identity panel, preserving the secure local sign-in and account controls.
- Enhanced read-only Analytics dashboard presentation, including more legible metrics, filter buttons, tables, charts and source notes.
- MCL Tech credit and a support link to https://wa.me/256703974176 (0703974176), in the sidebar and footer, retained from the earlier visual update.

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
