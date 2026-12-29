import { readFile } from 'node:fs/promises';
import { verifyOnlineSnapshot } from './online-snapshot.mjs';

const file = process.argv[2];
if (!file || !file.endsWith('.json')) throw new Error('Provide a completed HORTE online backup JSON file.');
try {
  const summary = await verifyOnlineSnapshot(JSON.parse(await readFile(file, 'utf8')));
  console.log('Verified in a temporary PostgreSQL database', summary);
} catch {
  console.error('This backup could not be restored and verified. Keep your other copies.');
  process.exitCode = 1;
}
