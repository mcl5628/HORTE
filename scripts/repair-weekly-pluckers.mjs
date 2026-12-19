import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnvFile } from 'node:process';

// Run this from a stopped HORTE project. Do not create a fresh database.
const root = fileURLToPath(new URL('../', import.meta.url));
process.chdir(root);
const migrationName = '0003_weekly_plucker_register.sql';
let db;
let inTransaction = false;
try {
  const explicitDataDirectory = process.env.HORTE_DATA_DIR;
  // Avoid silently selecting a different database if a custom configuration exists.
  for (const name of ['.env.development.local', '.env.production.local', '.env.development', '.env.production', '.env']) {
    if (existsSync(name) && /(?:^|\n)\s*(?:export\s+)?HORTE_DATA_DIR\s*=/.test(readFileSync(name, 'utf8'))) {
      // Do not guess which environment-specific store the operator uses.
      if (!explicitDataDirectory) throw new Error(`HORTE_DATA_DIR is set in ${name}. Set $env:HORTE_DATA_DIR to the active database directory before running this repair.`);
    }
  }
  if (existsSync('.env.local')) loadEnvFile('.env.local');
  const path = join(resolve(explicitDataDirectory || process.env.HORTE_DATA_DIR || 'data'), 'horte.sqlite');
  if (!existsSync(path)) throw new Error(`No existing HORTE database found at ${path}. No database was created.`);
  const migration = readFileSync(join(root, 'drizzle', migrationName), 'utf8');
  const alter = 'ALTER TABLE estate_policy ADD COLUMN weekly_plucker_start TEXT;';
  if (!migration.includes(alter)) throw new Error('Unexpected migration file. Extract this repair ZIP again.');
  const initialize = migration.slice(migration.indexOf(alter) + alter.length);
  db = new DatabaseSync(path);
  db.exec('PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;');
  const required = ['estate_policy','estate_records','estate_state','schema_migrations','auth_users'];
  const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(row => row.name));
  if (required.some(name => !tables.has(name))) throw new Error('This database does not have the previous HORTE casual-register update. No changes made.');
  if (!db.prepare("SELECT id, weekly_casual_start FROM estate_policy WHERE id='horte'").get()) throw new Error('HORTE estate policy is missing. No changes made.');
  for (const name of ['0000_estate.sql','0001_local_auth.sql','0002_weekly_casual_register.sql']) {
    if (!db.prepare('SELECT name FROM schema_migrations WHERE name=?').get(name)) throw new Error(`Missing earlier migration: ${name}. No changes made.`);
  }
  const hasColumn = () => db.prepare('PRAGMA table_info(estate_policy)').all().some(row => row.name === 'weekly_plucker_start');
  const validMonday = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value+'T00:00:00Z')) && new Date(value+'T00:00:00Z').getUTCDay() === 1 && new Date(value+'T00:00:00Z').toISOString().slice(0,10) === value;
  const readStart = () => hasColumn() ? db.prepare("SELECT weekly_plucker_start AS start FROM estate_policy WHERE id='horte'").get()?.start : undefined;
  const prior = readStart();
  const recorded = !!db.prepare('SELECT name FROM schema_migrations WHERE name=?').get(migrationName);
  if (validMonday(prior) && recorded) {
    console.log(`Already repaired. Weekly PLC register starts ${prior}.`);
    console.log(`Database: ${path}`);
  } else {
    if (prior !== null && prior !== undefined && !validMonday(prior)) throw new Error('Existing plucker start date is invalid. No changes made; the existing value needs review.');
    // A coherent SQLite snapshot includes any committed WAL data.
    const backupDir = join(root, 'backups', `plucker-repair-${new Date().toISOString().replace(/[:.]/g,'-')}`);
    mkdirSync(backupDir, { recursive: true });
    const backupPath = join(backupDir, 'horte.sqlite');
    db.prepare('VACUUM INTO ?').run(backupPath);
    console.log(`Database backup created: ${backupPath}`);
    db.exec('BEGIN IMMEDIATE'); inTransaction = true;
    if (!hasColumn()) db.exec(migration);
    else if (readStart() === null) db.exec(initialize);
    const start = readStart();
    if (!validMonday(start)) throw new Error('Migration did not produce a valid Monday. Changes rolled back.');
    db.prepare('INSERT OR IGNORE INTO schema_migrations(name) VALUES (?)').run(migrationName);
    db.exec('COMMIT'); inTransaction = false;
    console.log('SUCCESS: weekly_plucker_start is present and the migration is registered.');
    console.log(`Weekly PLC register starts ${start}.`);
    console.log('Existing worker, payroll, account and receipt records were not modified.');
  }
  console.log('Start HORTE again with npm run dev.');
} catch (error) {
  if (db && inTransaction) db.exec('ROLLBACK');
  console.error(`Repair stopped: ${error.message}`);
  process.exitCode = 1;
} finally {
  db?.close();
}
