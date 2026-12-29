import { cp, mkdir, stat, writeFile, rename } from 'node:fs/promises';
import { DatabaseSync, backup } from 'node:sqlite';
import { existsSync } from 'node:fs';
import { resolve, join, relative, isAbsolute } from 'node:path';
import { loadEnvFile } from 'node:process';

if (existsSync('.env.local')) loadEnvFile('.env.local');
if (process.env.HORTE_DATABASE_URL || process.env.NETLIFY === 'true') {
  console.error('HORTE is configured for hosted records. Use npm run backup:online to export the hosted estate.');
  process.exit(1);
}
const source = resolve(process.env.HORTE_DATA_DIR || 'data');
const destination = resolve('backups', new Date().toISOString().replace(/[:.]/g, '-') + '.partial');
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
console.log('Keep the HORTE server stopped while copying local records and evidence.');
await mkdir(resolve('backups'), { recursive: true, mode: 0o700 });
await mkdir(destination, { mode: 0o700 });
const copy = join(destination, 'data');
await mkdir(copy, { mode: 0o700 });
const sourceDb = new DatabaseSync(join(source, 'horte.sqlite'), { readOnly: true });
try {
  await backup(sourceDb, join(copy, 'horte.sqlite'));
} finally {
  sourceDb.close();
}
// The SQLite backup already includes committed WAL entries. Never mix it with old sidecars.
await cp(source, copy, {
  recursive: true, force: false,
  filter: path => !/^horte\.sqlite(?:-wal|-shm|-journal)?$/i.test(relative(source, path)),
});
const restored = new DatabaseSync(join(copy, 'horte.sqlite'));
try {
  if (restored.prepare('PRAGMA integrity_check').get()?.integrity_check !== 'ok' ||
      restored.prepare('PRAGMA foreign_key_check').get() ||
      !restored.prepare("SELECT revision FROM estate_state WHERE id='horte'").get()) {
    throw new Error('Local database verification failed.');
  }
  const files = new Set();
  for (const file of restored.prepare('SELECT id, object_key, size_bytes FROM attachments').all()) {
    if (!/^[a-f0-9-]{36}$/.test(file.object_key)) throw new Error('Invalid evidence file name.');
    const info = await stat(join(copy, 'uploads', file.object_key)).catch(() => null);
    if (!info?.isFile() || info.size !== file.size_bytes) throw new Error('Missing or incomplete evidence file ' + file.id);
    files.add(file.id);
  }
  for (const row of restored.prepare("SELECT data_json FROM estate_records WHERE collection IN ('weeks','expenses','receipts')").all()) {
    const record = JSON.parse(row.data_json);
    for (const item of [record, ...(record.transfers || [])]) {
      if (item.attachmentId && !files.has(item.attachmentId)) throw new Error('Missing evidence metadata for ' + item.attachmentId);
    }
  }
  // Restoring a snapshot must not revive sessions from the time of the backup.
  restored.exec('DELETE FROM auth_sessions');
} finally {
  restored.close();
}
await writeFile(join(destination, 'BACKUP_INFO.txt'), [
  'HORTE Estate Manager backup',
  `Created: ${new Date().toISOString()}`,
  'Local records, account password hashes and evidence files. Sign in again after restoring.',
  'Keep this folder private.',
  'Restore with the server stopped: retain your existing data folder, then copy this backup data folder to the configured HORTE_DATA_DIR (default: project/data).',
  'Start the application again after restoring.',
  '',
].join('\n'));
const complete = destination.slice(0, -'.partial'.length);
await rename(destination, complete);
console.log(`Verified local backup created: ${complete}`);
