# HORTE shared Inputs

## Update the existing estate PC

Use the small update ZIP if your installation already includes Tea operations, Coffee and Hass operations. For earlier versions or a fresh install, use the full project ZIP.

1. Finish any outstanding saves and stop the server with **Ctrl+C**.
2. Open PowerShell in your current HORTE folder, where you see package.json. Run `npm run backup`. Confirm it succeeds and keep a private copy of the backup.
3. Extract the ZIP separately. For the small update, copy its contents directly into that existing HORTE folder. For the full version, copy the contents of the extracted HORTE_Estate_Manager folder into your current HORTE folder. Merge folders and replace matching source files.
4. Keep your existing data, uploads, backups and .env.local in place. Keep any custom HORTE_DATA_DIR unchanged. Neither ZIP includes an estate database.
5. With the small update there are no new dependencies. For the full version run `npm install` first. Run `node scripts/verify-tea-inputs.mjs`, then `npm run dev`. If using the production server, rebuild with `npm run build` before `npm start`. Keep the LAN command if you already use one.
6. Refresh the browser with **Ctrl+F5**. Sign in as the clerk and open **Inputs**. If an existing estate unexpectedly opens at first-time setup, stop and confirm the project folder and data path before doing anything else.

For a new installation use Node.js 22.13 or newer. Extract the full ZIP, open the folder containing package.json, run `npm install` and `npm run dev`, then visit http://127.0.0.1:3000. Create the director account and separate clerk and manager logins.

## Record stock and use

- **Inputs → Add input** records an opening quantity, name, category, intended use, unit, assigned fields and source reference. The clerk can also set a low-stock level. Select one or more of Tea, Coffee and Hass avocado. All selected fields share a single balance.
- The manager reviews the entry under **Input stock**. After approval, use **Receive stock** for further deliveries or **Assign fields** to change the permitted crops without adding stock. A change applies from its recorded date. It cannot invalidate approved usage.
- Record each use once. Use **Inputs → Record use**, **Tea operations → Record use**, **Coffee → Farm inputs** or **Hass operations → Add farm input**. Select the product, block, quantity, date and source reference. The picker shows what is available for that date, including the effect of any later approved use.
- A manager can review an application on the crop page or under **Inputs → Applications**. Either route opens the same record. Only approval deducts stock. Pending requests do not reserve stock. A shortage blocks approval, including when another application has reduced the balance since submission. The manager can return the entry for correction. Approved records are locked. Directors have read-only access.
- **Inputs → Reports** shows approved applications by product, crop and block and the closing balance. Export dated records as CSV or print to PDF. Kilograms, litres, bags and pieces stay separate. Record purchases under Expenses as before.

## Existing records

Approved Tea stock and applications carry over. Existing products start assigned to Tea. Use **Assign fields** to share those balances. Do not enter them again. Older Coffee and Hass applications remain in their crop histories and are excluded from shared stock calculations. For a product not yet in the store, enter the actual quantity on hand at the chosen starting date. For older pending Coffee or Hass entries, the clerk must edit and select an approved item before approval. Reconcile their dates and physical stock first to avoid counting historical use twice.
