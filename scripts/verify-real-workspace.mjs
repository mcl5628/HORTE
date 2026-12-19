import { readFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const appPath = join(root, 'components', 'horte', 'app.tsx');
const managementPath = join(root, 'components', 'horte', 'management.tsx');
const analyticsPath = join(root, 'components', 'horte', 'analytics.tsx');
const watchPath = join(root, 'app', 'globals.css');
const files = [appPath, managementPath, analyticsPath, watchPath];
if (files.some(file => !existsSync(file))) {
  console.error('ERROR: Missing HORTE project files. Run this command inside the project folder containing package.json.');
  process.exit(1);
}
const app = readFileSync(appPath, 'utf8');
const management = readFileSync(managementPath, 'utf8');
const analytics = readFileSync(analyticsPath, 'utf8');
const css = readFileSync(watchPath, 'utf8');
const checks = [
  ['Old demo function is absent', !/\b(?:buildDemoState|openDemo|openLive|modeRef)\b/.test(app)],
  ['Old demo workspace is absent', !/setMode\(\s*['"]demo['"]\s*\)/.test(app)],
  ['Page key has no removed mode variable', !/key=\{`\$\{mode\}/.test(app)],
  ['Expenses form has no removed demo mode', !/\bmode\s*===\s*['"]demo['"]/.test(management)],
  ['Analytics print action is installed', /Print report|Print \/ Save PDF/.test(analytics) && /window\.print\(\)/.test(analytics)],
  ['Watch layer correction is installed', /premium background must not demote the sticky header/i.test(css)],
  ['Obsolete demo generator is gone', !existsSync(join(root, 'lib', 'demo.ts'))],
];
const failed = checks.filter(([, ok]) => !ok);
for (const [label, ok] of checks) console.log(`${ok ? 'PASS' : 'FAIL'}: ${label}`);
if (failed.length) {
  console.error('\nAn older HORTE source file is still installed. Recopy the update ZIP to the folder containing package.json, then run node scripts/remove-old-demo.mjs and this check again.');
  process.exit(1);
}
console.log('\nHORTE real-data source check passed. Your SQLite records were not opened or changed.');
