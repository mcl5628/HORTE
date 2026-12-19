import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Pool, type PoolConfig } from 'pg';

// Server runtime only. Supply the transaction pooler's URL through Netlify.
export function supabaseConfig(value = process.env.HORTE_DATABASE_URL): PoolConfig {
  if (!value) throw new Error('HORTE_DATABASE_URL is not configured.');
  let url: URL;
  try { url = new URL(value); }
  catch { throw new Error('Invalid HORTE database URL.'); }
  if (!['postgres:', 'postgresql:'].includes(url.protocol) ||
      !/^[a-z0-9-]+\.pooler\.supabase\.com$/.test(url.hostname) ||
      url.port !== '6543' || url.pathname !== '/postgres' || url.search || url.hash ||
      !/^horte_app\.[a-z0-9]+$/.test(url.username) || !url.password) {
    throw new Error('Expected the HORTE server account on the Supabase transaction pooler.');
  }
  return {
    host: url.hostname, port: 6543, user: url.username, database: 'postgres',
    password: decodeURIComponent(url.password),
    // Supabase Dashboard → Database → SSL Configuration (public production root).
    ssl: {
      ca: readFileSync(join(process.cwd(), 'vendor', 'supabase-prod-ca-2021.crt'), 'utf8'),
      rejectUnauthorized: true,
    },
    max: 1, connectionTimeoutMillis: 10000, idleTimeoutMillis: 10000, allowExitOnIdle: true,
  };
}

let pool: Pool | undefined;
export function supabasePool() {
  if (!pool) {
    pool = new Pool(supabaseConfig());
    pool.on('error', () => console.error('HORTE lost an idle database connection.'));
  }
  return pool;
}

// Check privileges without reading any payroll, account or attachment records.
export async function verifySupabase(database = supabasePool()) {
  const result = await database.query<{ ready: boolean }>(`
    select current_user = 'horte_app'
      and count(*) = 5
      and bool_and(relrowsecurity and has_table_privilege(c.oid, 'select')
        and has_table_privilege(c.oid, 'insert'))
      and has_table_privilege('horte.estate_state','update')
      and has_table_privilege('horte.estate_records','update')
      and has_table_privilege('horte.estate_records','delete')
      and not has_table_privilege('horte.audit_log','update')
      and not has_table_privilege('horte.audit_log','delete')
      and not has_schema_privilege('anon','horte','usage')
      and not has_schema_privilege('authenticated','horte','usage') as ready
    from pg_catalog.pg_class c
    where relnamespace = 'horte'::regnamespace and relkind = 'r'
      and relname in ('estate_state','estate_policy','estate_records','audit_log','attachments')
  `);
  if (result.rows[0]?.ready !== true) throw new Error('HORTE database permission checks failed.');
}
