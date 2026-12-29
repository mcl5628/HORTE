import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { loadEnvFile } from 'node:process';
import { supabasePool, verifySupabase } from '../lib/supabase-db.ts';
import { onlineSnapshot, verifyOnlineSnapshot } from './online-snapshot.mjs';

if (existsSync('.env.local')) loadEnvFile('.env.local');
const db = supabasePool();
try {
  await verifySupabase(db);
  const snapshot = await onlineSnapshot(db);
  const file = 'backups/online-' + new Date().toISOString().replace(/[:.]/g, '-') + '.json';
  await mkdir('backups', { recursive: true, mode: 0o700 });
  await writeFile(file + '.partial', JSON.stringify(snapshot), { flag: 'wx', mode: 0o600 });
  const summary = await verifyOnlineSnapshot(JSON.parse(await readFile(file + '.partial', 'utf8')));
  await rename(file + '.partial', file);
  console.log('Verified online estate export', file, summary);
  console.log('Keep private. Supabase Auth, uploaded files and service settings are excluded.');
} catch {
  console.error('Online backup failed. Check the database connection, access, storage and estate configuration. Do not use a partial file.');
  process.exitCode = 1;
} finally {
  await db.end();
}
