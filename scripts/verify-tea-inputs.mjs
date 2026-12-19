import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = relative => existsSync(join(root,relative)) ? readFileSync(join(root,relative),'utf8') : '';
const files = {
  app: read('components/horte/app.tsx'), ui:read('components/horte/tea-inputs.tsx'),
  domain:read('lib/domain.ts'), types:read('lib/types.ts'), server:read('lib/server.ts'),
  ledger:read('lib/tea-inputs.ts'), alerts:read('lib/attention.ts'), drafts:read('lib/drafts.ts'),
  css:read('app/globals.css'), tests:read('tests/tea-inputs.test.ts'),
};
const checks = [
  ['HORTE project recognised',!!read('package.json')],
  ['Tea operations navigation is installed',files.app.includes("id: 'tea-inputs', label: 'Tea operations'")],
  ['Tea operations page is rendered',files.app.includes("if(view==='tea-inputs')page=<TeaInputsPage")],
  ['Stock, application and reports UI exists',files.ui.includes('Input stock')&&files.ui.includes('Applications')&&files.ui.includes('Print / Save PDF')],
  ['Tea input record type is declared',files.types.includes('teaInputEntries?: TeaInputEntry[]')],
  ['Empty estates start without sample tea inputs',files.domain.includes('teaInputEntries: []')],
  ['SQLite stores tea input records',files.server.includes("'teaInputEntries'")],
  ['Clerk and manager role rules exist',files.domain.includes("'teaInput.approve': ['manager']")],
  ['Approvals use historical stock availability',files.ledger.includes('assertStockAvailable(state, existing)')],
  ['Reports read approved data only',files.ledger.includes("entry.status === 'approved'") || files.ledger.includes("e.status === 'approved'")],
  ['Drafts and alerts include tea inputs',files.drafts.includes("kind: 'tea-input'")&&files.alerts.includes('tea-input-approval')],
  ['Tea print styles included',files.css.includes('.tea-print-content')],
  ['Tea operations domain tests included',files.tests.includes('tea stock does not change')],
  ['Demo mode has not returned',!/\b(?:openDemo|buildDemoState|modeRef)\b/.test(files.app)],
];
checks.forEach(([label,passed])=>console.log(`${passed?'PASS':'FAIL'}: ${label}`));
if(checks.some(([,passed])=>!passed)) {
  console.error('The update is not fully installed. Extract the ZIP directly into your HORTE_Estate_Manager root.');
  process.exitCode=1;
} else console.log('\nAll Tea Operations source checks pass. No estate data was opened or changed.');
