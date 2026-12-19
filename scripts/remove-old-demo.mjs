import { existsSync, readFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';

// One-time cleanup when merging this update into an older HORTE folder.
// This file removes only the obsolete application demo generator.
// It never opens or changes the SQLite database, uploads, accounts, or backups.
const root = process.cwd();
const metadata = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
if (metadata.name !== 'horte-estate-manager') {
  throw new Error('Run this command from the HORTE_Estate_Manager folder containing package.json.');
}
const obsolete = join(root, 'lib', 'demo.ts');
if (existsSync(obsolete)) {
  unlinkSync(obsolete);
  console.log('Removed obsolete source file: lib/demo.ts');
} else {
  console.log('Obsolete demo generator already absent. Nothing to remove.');
}
console.log('SQLite estate records, receipts, accounts and backups were not touched.');
