import { createRequire } from 'node:module';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const project = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const esbuild = require('esbuild');
const temporary = await mkdtemp(join(tmpdir(), 'horte-domain-'));
try {
  const suites = ['domain', 'weekly-plans', 'audit', 'calendar-reconciliation', 'flexible-requisition', 'food', 'food-calculator', 'food-daily-report', 'morning-pluckers', 'coffee', 'hass', 'livestock', 'feed', 'tea-inputs', 'inputs', 'attention', 'drafts', 'analytics', 'analytics-print-chart', 'clock'];
  const outfiles = suites.map(name => join(temporary, `${name}.test.mjs`));
  await esbuild.build({
    entryPoints: suites.map(name => join(project, `tests/${name}.test.ts`)),
    outdir: temporary, outExtension: { '.js': '.mjs' },
    bundle: true, platform: 'node', format: 'esm', target: 'node22',
    sourcemap: 'inline', logLevel: 'warning',
  });
  const result = spawnSync(process.execPath, ['--enable-source-maps', '--test', ...outfiles], { stdio: 'inherit', cwd: project });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} finally {
  await rm(temporary, { recursive: true, force: true });
}
