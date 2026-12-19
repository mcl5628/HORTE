import { createRequire } from 'node:module';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const project = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const esbuild = require('esbuild');
const temporary = await mkdtemp(join(tmpdir(), 'horte-server-'));
try {
  const outfile = join(temporary, 'server.test.mjs');
  await esbuild.build({
    entryPoints: [join(project, 'tests/server.test.ts')], outfile,
    bundle: true, platform: 'node', format: 'esm', target: 'node22',
    sourcemap: 'inline', logLevel: 'warning',
  });
  const result = spawnSync(process.execPath, ['--enable-source-maps', '--test', outfile], { stdio: 'inherit', cwd: project });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} finally {
  await rm(temporary, { recursive: true, force: true });
}
