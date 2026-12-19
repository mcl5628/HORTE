# HORTE Expenses runtime fix — undefined `mode`

**Issue:** Opening Expenses (for example `/?view=expenses`) shows `Runtime ReferenceError: mode is not defined` from `components/horte/management.tsx` near the receipt-upload field.

**Cause:** A previous demo-removal release left two `mode === 'demo'` checks inside the Expenses component even though the `mode` variable no longer existed. The field rendered even while its modal was closed, so the whole Expenses page crashed.

**Correction:** The field now always displays the actual supported formats (`JPG`, `PNG`, `WebP` and `PDF`, 10 MB maximum). The file input is disabled only while an operation is busy/uploading. Existing clerk/manager permissions and server-side receipt validation are unchanged. No demo features are re-enabled.

## Apply to your existing installation (Windows PowerShell)

1. Stop `npm run dev` with **Ctrl+C**.
2. From the original project folder, run `npm run backup`.
3. Extract the **small Expenses patch**. Copy its `components` and `scripts` folders into your existing `HORTE_Estate_Manager` folder, **replacing matching source files**. Ensure the project folder contains `package.json` and `components\horte\management.tsx`. Do not accidentally make a nested `HORTE_Estate_Manager\HORTE_Estate_Manager` folder.
4. In PowerShell from the project's root:

   ```powershell
   node scripts/verify-expenses-fix.mjs
   if (Test-Path .next) { Remove-Item .next -Recurse -Force }
   npm run dev
   ```

5. Open `http://127.0.0.1:3000/?view=expenses` and press **Ctrl+F5**. Test the **Record expense** form and receipt attachment.

**Do not overwrite** `data`, `.env.local`, `backups`, or existing attachments. This source-only patch has no migrations, dependencies or database changes.

If the checker still reports `FAIL`, the ZIP was probably copied into the wrong folder or the old `management.tsx` was not replaced. Confirm the correct project root and reapply this patch.
