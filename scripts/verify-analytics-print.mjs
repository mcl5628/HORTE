/**
 * Static installation check for the printed Green Leaf performance chart.
 * Reads source files only: does not open or edit the HORTE database.
 * Usage: node scripts/verify-analytics-print.mjs
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const project = resolve(fileURLToPath(new URL('..', import.meta.url)));
const checks = [
  { file: 'components/horte/analytics.tsx', test: /function PrintedLeafTrend\(/, label: 'Fixed SVG print chart component' },
  { file: 'components/horte/analytics.tsx', test: /<PrintedLeafTrend series=\{data\.series\}/, label: 'Print chart linked to selected reporting period' },
  { file: 'components/horte/analytics.tsx', test: /Print \/ Save PDF/, label: 'Analytics PDF print button preserved' },
  { file: 'lib/analytics-print-chart.ts', test: /export function buildPrintableTeaTrend/, label: 'Print chart uses database figures, not sample values' },
  { file: 'lib/analytics-print-chart.ts', test: /row\.factoryKg > 0/, label: 'Missing factory receipts excluded from plotted weight' },
  { file: 'app/globals.css', test: /\.analytics-print-leaf \{ display:none;/, label: 'Print-only chart hidden during normal viewing' },
  { file: 'app/globals.css', test: /\.analytics-print-leaf \{\s*display:block !important;/, label: 'Print-only chart visible in browser PDF' },
  { file: 'app/globals.css', test: /\.analytics-chart-wrap \{ display:none !important;/, label: 'Responsive chart hidden during printing to prevent blank curves' },
];
let failed = 0;
for (const check of checks) {
  let ok = false;
  try { ok = check.test.test(readFileSync(resolve(project, check.file), 'utf8')); } catch { /* missing file */ }
  process.stdout.write(`${ok ? 'PASS' : 'FAIL'}  ${check.label}\n`);
  if (!ok) failed += 1;
}
if (failed) {
  console.error(`\n${failed} check(s) failed. Extract the patch into the project containing package.json, then accept replacements.`);
  process.exitCode = 1;
} else {
  console.log('\nPASS: Analytics print curves are installed. No database changes were made.');
}
