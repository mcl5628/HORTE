import { existsSync, mkdirSync, readFileSync, renameSync, lstatSync, rmdirSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = file => readFileSync(join(root,file),'utf8');
if (JSON.parse(read('package.json')).name !== 'horte-estate-manager' ||
    read('components/horte/app.tsx').includes('AssistantPage') ||
    !read('components/horte/app.tsx').includes("id: 'inputs'") ||
    read('tests/server.test.ts').includes('assistantPOST') ||
    read('scripts/test-domain.mjs').includes("'assistant'")) {
  throw new Error('Copy the entire update into the existing HORTE project folder first. Replace matching source files.');
}
const retired = [
  'app/api/assistant/route.ts',
  'components/horte/assistant.tsx',
  'lib/estate-assistant.ts',
  'lib/estate-assistant-ollama.ts',
  'scripts/verify-offline-assistant.mjs',
  'tests/assistant.test.ts',
  'tests/assistant-ollama.test.ts',
  'OFFLINE_ASSISTANT_UPDATE.md',
];
const archive = join(root,'backups','retired-source-'+Date.now());
let moved=0;
for (const path of retired) {
  const file = join(root,path);
  if (!existsSync(file)) continue;
  if (!lstatSync(file).isFile()) throw new Error('Unexpected path type for '+path);
  const target = join(archive,path+'.bak');
  mkdirSync(dirname(target),{recursive:true});
  renameSync(file,target);
  moved++;
}
const oldRoute = join(root,'app/api/assistant');
if (existsSync(oldRoute) && lstatSync(oldRoute).isDirectory() && !readdirSync(oldRoute).length) rmdirSync(oldRoute);
if (moved) console.log('Previous source files archived in '+archive);
console.log('Update complete. Your estate data and account settings are unchanged. Restart HORTE.');
