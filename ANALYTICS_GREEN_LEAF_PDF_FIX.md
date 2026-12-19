# HORTE: Green Leaf Performance PDF Chart Fix

This patch restores the **field-weight and factory-weight curves** in Analytics > Print / Save PDF.

## Why it was happening

The on-screen Analytics graph uses Recharts, which measures the browser window and animates the SVG. When the browser switches into print mode, it can capture the graph before the curve is redrawn. The printed PDF then shows the axes/labels but no curves.

## What changed

- **On screen:** the existing interactive chart remains unchanged.
- **In PDF/print:** a separate fixed-viewBox SVG chart is printed instead, with solid forest-green field weight, dashed brown recorded factory weight, clear date/weight axes, and visible points even for a single date. This chart is calculated from the current **selected Analytics reporting period** and is independent of window resizing or animation.
- Missing factory receipts are shown as **pending**, not plotted as fake zero receipts.
- The printed Green Leaf section is full width for readability.
- All other records, calculations, approvals, permissions, logo, watch and Export/Print controls are preserved.

## Installation (existing HORTE PC)

1. Stop `npm run dev` with `Ctrl+C`.
2. Back up your records: `npm run backup`.
3. Extract **HORTE_Green_Leaf_Print_Chart_Fix.zip**. Copy its contents into your existing `HORTE_Estate_Manager` project folder **containing `package.json`**. Keep the same folder structure and accept file replacements.
4. Verify the patch:

   ```powershell
   node scripts/verify-analytics-print.mjs
   ```

   All lines should show `PASS`.
5. Clear the Next.js cache and restart (PowerShell):

   ```powershell
   if (Test-Path .next) { Remove-Item .next -Recurse -Force }
   npm run dev
   ```

6. Refresh `http://localhost:3000` with **Ctrl+F5**. Open **Analytics**, choose the reporting period, and select **Print / Save PDF**. Both curves should be visible in print preview.

**Do not delete or replace** `data/`, `.env.local`, receipts or backup folders. No migrations or new npm dependencies.

## Verification

- Five focused geometry/unit tests passed, covering three deliveries, pending factory receipts, a single-day report, invalid values, and long ranges.
- The fixed SVG was rendered into a sample PDF and visually inspected; both trend lines and axes were visible. The sample figures were synthetic and are **not** included in HORTE.
- TypeScript source syntax passed. The current environment did not complete a live Next.js/browser-specific print integration run.
- `node scripts/verify-analytics-print.mjs` checks installation without reading the estate database.
