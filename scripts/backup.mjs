import { cp, mkdir, stat, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { resolve, join, relative, isAbsolute } from 'node:path';
import { loadEnvFile } from 'node:process';

if (existsSync('.env.local')) loadEnvFile('.env.local');
const source = resolve(process.env.HORTE_DATA_DIR || 'data');
const destination = resolve('backups', new Date().toISOString().replace(/[:.]/g, '-'));
const relation = relative(source, destination);
if (relation === '' || (!relation.startsWith('..') && !isAbsolute(relation))) {
  console.error('Choose a HORTE_DATA_DIR outside the backups directory before running backup.');
  process.exit(1);
}
try {
  await stat(join(source, 'horte.sqlite'));
} catch {
  console.error('No estate database found. Open HORTE and complete first-time setup before making a backup.');
  process.exit(1);
}
console.log('Make this backup with the HORTE server stopped so records and receipt files remain consistent.');
await mkdir(destination, { recursive: true });
await cp(source, join(destination, 'data'), { recursive: true, errorOnExist: true, force: false });
await writeFile(join(destination, 'BACKUP_INFO.txt'), [
  'HORTE Estate Manager backup',
  `Created: ${new Date().toISOString()}`,
  'Contains database, account credentials/sessions, and uploaded receipt files.',
  'Keep this folder private.',
  'Restore with the server stopped: retain your existing data folder, then copy this backup data folder to the configured HORTE_DATA_DIR (default: project/data).',
  'Start the application again after restoring.',
  '',
].join('\n'));
console.log(`Backup created: ${destination}`);
