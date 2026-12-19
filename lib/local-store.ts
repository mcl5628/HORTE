import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

export function dataDirectory() { return resolve(/* turbopackIgnore: true */ process.env.HORTE_DATA_DIR || join(process.cwd(), 'data')); }

/** Small async-shaped adapter so the existing guarded SQL transactions remain unchanged. */
export class LocalStatement {
  constructor(readonly store: LocalDatabase, readonly sql: string, readonly values: SQLInputValue[] = []) {}
  bind(...values: SQLInputValue[]) { return new LocalStatement(this.store, this.sql, values); }
  async first<T>(column?: string): Promise<T | null> {
    const row = this.store.sqlite.prepare(this.sql).get(...this.values);
    return row ? (column ? row[column] : row) as T : null;
  }
  async all<T>() { return { results: this.store.sqlite.prepare(this.sql).all(...this.values) as T[], success: true }; }
  execute() {
    const result = this.store.sqlite.prepare(this.sql).run(...this.values);
    return { success: true, results: [], meta: { changes: Number(result.changes), last_row_id: Number(result.lastInsertRowid) } };
  }
  async run() { return this.execute(); }
}

export class LocalDatabase {
  readonly sqlite: DatabaseSync;
  constructor(readonly directory: string) {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    mkdirSync(join(directory, 'uploads'), { recursive: true, mode: 0o700 });
    this.sqlite = new DatabaseSync(join(directory, 'horte.sqlite'));
    this.sqlite.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
    this.sqlite.exec('CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)');
    const migrations = join(process.cwd(), 'drizzle');
    for (const name of readdirSync(migrations).filter(name => /^\d+.*\.sql$/.test(name)).sort()) {
      this.transaction(() => {
        if (this.sqlite.prepare('SELECT name FROM schema_migrations WHERE name = ?').get(name)) return;
        this.sqlite.exec(readFileSync(join(migrations, name), 'utf8'));
        this.sqlite.prepare('INSERT INTO schema_migrations (name) VALUES (?)').run(name);
      });
    }
  }
  prepare(sql: string) { return new LocalStatement(this, sql); }
  transaction<T>(operation: () => T): T {
    this.sqlite.exec('BEGIN IMMEDIATE');
    try { const result = operation(); this.sqlite.exec('COMMIT'); return result; }
    catch (error) { this.sqlite.exec('ROLLBACK'); throw error; }
  }
  async batch(statements: LocalStatement[]) { return this.transaction(() => statements.map(statement => statement.execute())); }
  close() { this.sqlite.close(); }
}

// Reuse a connection through Next.js development reloads; each configured data
// directory has its own database. No records or passwords are seeded here.
const globals = globalThis as unknown as { horteLocalDatabases?: Map<string, LocalDatabase> };
const databases = globals.horteLocalDatabases ||= new Map<string, LocalDatabase>();
export function getDatabase() {
  const directory = dataDirectory();
  let database = databases.get(directory);
  if (!database) { database = new LocalDatabase(directory); databases.set(directory, database); }
  return database;
}
export function closeDatabase(directory = dataDirectory()) {
  const key = resolve(/* turbopackIgnore: true */ directory);
  databases.get(key)?.close();
  databases.delete(key);
}
