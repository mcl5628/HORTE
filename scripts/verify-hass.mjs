import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
if (!existsSync(join(root, 'package.json'))) {
  console.error('FAIL: Run the verification command inside the HORTE_Estate_Manager project.');
  process.exit(1);
}
const read = file => existsSync(join(root, file)) ? readFileSync(join(root, file), 'utf8') : '';
const files = {
  screen: read('components/horte/hass.tsx'),
  app: read('components/horte/app.tsx'),
  type: read('lib/types.ts'),
  domain: read('lib/domain.ts'),
  server: read('lib/server.ts'),
  ledger: read('lib/hass.ts'),
  attention: read('lib/attention.ts'),
  drafts: read('lib/drafts.ts'),
};
const checks = [
  ['Hass page exists', files.screen.includes('export function HassPage(')],
  ['Sidebar contains Hass operations', files.app.includes("id: 'hass', label: 'Hass operations'")],
  ['Navigation renders the Hass page', files.app.includes("if(view==='hass')page=<HassPage")],
  ['State type declares Hass records', files.type.includes('hassEntries?: HassEntry[]')],
  ['Empty estate state initialises Hass records', files.domain.includes('hassEntries: []')],
  ['Server persists Hass in SQLite collection', files.server.includes("'hassEntries'")],
  ['Domain enforces independent Hass approval', files.domain.includes("'hass.approve': ['manager']")],
  ['Hass validation and reporting are present', files.ledger.includes('export function applyHassAction') && files.ledger.includes('export function hassSummary')],
  ['Earlier Hass drafts are retained', files.drafts.includes('kind: \'hass\'')],
  ['Hass approval and correction notifications exist', files.attention.includes('hass-approval') && files.attention.includes('hass-returned')],
  ['No old demo-mode launcher has been restored', !/\b(?:openDemo|buildDemoState|modeRef)\b/.test(files.app)],
];
checks.forEach(([label, pass]) => console.log(`${pass ? 'PASS' : 'FAIL'}: ${label}`));
if (checks.some(([, pass]) => !pass)) {
  console.error('\nUpdate incomplete. Copy the update ZIP contents into the existing HORTE_Estate_Manager project root and replace matching source files.');
  process.exit(1);
}
console.log('\nAll Hass source checks pass. No database files were opened or changed.');
