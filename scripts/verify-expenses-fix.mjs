import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const componentPath = join(root, 'components', 'horte', 'management.tsx');
const appPath = join(root, 'components', 'horte', 'app.tsx');
if (!existsSync(join(root, 'package.json')) || !existsSync(componentPath)) {
  console.error('FAIL: Run this from the HORTE project folder containing package.json.');
  process.exit(1);
}
const source = readFileSync(componentPath, 'utf8');
const expenses = source.split('export function ExpensesPage(')[1]?.split('export function ProductionPage(')[0] || '';
const checks = [
  ['Expenses page source is installed', expenses.length > 500],
  ['Removed demo mode is not referenced by Expenses', !/\bmode\s*===?\s*['"]demo['"]|\bbuildDemoState\b|\bopenDemo\b/.test(expenses)],
  ['Expense receipt field is present', /label="Original receipt file"/.test(expenses)],
  ['Receipts accept images and PDF', /accept="\.jpg,\.jpeg,\.png,\.webp,\.pdf"/.test(expenses)],
  ['Receipt field checks busy/uploading, not removed demo mode', /disabled=\{busy\s*\|\|\s*uploading\}/.test(expenses)],
  ['Expense approval and payment controls are retained', /expense\.approve/.test(expenses) && /expense\.pay/.test(expenses)],
];
for (const [label, ok] of checks) console.log(`${ok ? 'PASS' : 'FAIL'}: ${label}`);
if (existsSync(appPath)) {
  const app = readFileSync(appPath, 'utf8');
  if (/\b(?:openDemo|buildDemoState|modeRef)\b/.test(app)) {
    console.warn('WARNING: components/horte/app.tsx still contains an older demo-mode path. Apply the latest real-data-only runtime repair for that separate issue.');
  }
}
if (checks.some(([, ok]) => !ok)) {
  console.error('\nThe Expenses fix is not installed correctly. Extract the ZIP directly into the existing HORTE_Estate_Manager folder, replacing components/horte/management.tsx.');
  process.exit(1);
}
console.log('\nExpenses source is corrected. This check did not access or change the estate database.');
