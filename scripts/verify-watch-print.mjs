import { existsSync, readFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const file = relative => {
  const path = join(root, relative);
  return existsSync(path) ? readFileSync(path, 'utf8') : '';
};
const app = file('components/horte/app.tsx');
const analytics = file('components/horte/analytics.tsx');
const watch = file('components/horte/premium-watch.tsx');
const style = file('app/globals.css');
const clock = file('lib/estate-clock.ts');

const checks = [
  ['Project folder contains package.json', existsSync(join(root, 'package.json'))],
  ['Latest topbar mounts HORTE Watch', /<PremiumWatch\s+identity=/.test(app) && /data-horte-clock-slot="2026-12-15"/.test(app)],
  ['Watch supports the four themes and analog face', /data-horte-watch="2026-12-15"/.test(watch) && /id:\s*'forest'/.test(watch) && /id:\s*'coffee'/.test(watch) && /id:\s*'midnight'/.test(watch) && /id:\s*'pearl'/.test(watch) && /settings\.face\s*===\s*'analog'/.test(watch)],
  ['Uganda time conversion is installed', /Africa\/Kampala/.test(clock)],
  ['Analytics includes a visible action bar', /className="analytics-actionbar"/.test(analytics) && /data-horte-analytics-actions="2026-12-15"/.test(analytics)],
  ['Analytics Export CSV is installed', /Export CSV/.test(analytics) && /exportCSV\(/.test(analytics)],
  ['Analytics Print \/ Save PDF is installed', /Print \/ Save PDF/.test(analytics) && /window\.print\(\)/.test(analytics)],
  ['Responsive visibility styling is installed', /2026-12-15: Make HORTE Watch and both Analytics actions reliably visible/.test(style) && /\.shell-main\s*\{\s*overflow:visible;/.test(style)],
  ['Removed demo workspace is not restored', !/\b(?:openDemo|buildDemoState|modeRef)\b/.test(app)],
];

let failed = 0;
for (const [description, okay] of checks) {
  console.log(`${okay ? 'PASS' : 'FAIL'}  ${description}`);
  if (!okay) failed++;
}
if (failed) {
  console.error(`\n${failed} check(s) failed. Extract the patch directly into the HORTE_Estate_Manager folder containing package.json, select Replace files, and run this check again.`);
  process.exitCode = 1;
} else {
  console.log('\nHORTE Watch and Analytics print source check passed. This check does not read or change estate data.');
}
