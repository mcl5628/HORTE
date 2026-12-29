import { readFile } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import { PGlite } from '@electric-sql/pglite';

// Fixed table names and ordering. A single SELECT gives one consistent revision,
// even when the server is writing through a transaction pooler.
const tables = {
  estate_state: 'id',
  estate_policy: 'id',
  estate_records: 'collection, record_id',
  audit_log: 'id',
  attachments: 'id',
};
const format = 'horte-postgres-v1';
const fields = Object.entries(tables).map(([table, keys]) => {
  // Hosted and temporary databases may use different collations and time zones.
  const order = keys.split(', ').map(key => `${key} collate "C"`).join(', ');
  const time = table === 'estate_state' ? 'updated_at' : ['audit_log', 'attachments'].includes(table) ? 'created_at' : null;
  const row = time ? `to_jsonb(r) || jsonb_build_object('${time}', to_char(r.${time} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'))` : 'r';
  return `'${table}', (select coalesce(json_agg(${row} order by ${order}), '[]'::json) from horte.${table} r)`;
});

export async function onlineSnapshot(database) {
  const result = await database.query(`select json_build_object(${fields.join(',')}) as records`);
  return { format, records: result.rows[0].records };
}

// Always restore to a disposable in-memory database. No network or live write path.
export async function verifyOnlineSnapshot(snapshot) {
  const { records } = snapshot;
  if (snapshot.format !== format || records?.estate_state?.length !== 1 || records?.estate_policy?.length !== 1 ||
      Object.keys(tables).some(name => !Array.isArray(records[name]))) {
    throw new Error('Expected a complete HORTE online estate snapshot.');
  }
  const db = new PGlite();
  try {
    await db.exec("create role anon; create role authenticated; set time zone 'UTC';");
    for (const migration of ['20261219000100_horte_estate', '20261219000200_horte_server_role']) {
      const path = new URL('../supabase/migrations/' + migration + '.sql', import.meta.url);
      await db.exec(await readFile(path, 'utf8'));
    }
    await db.exec('set role horte_app');
    for (const table of Object.keys(tables)) {
      await db.query(`insert into horte.${table} select * from json_populate_recordset(null::horte.${table}, $1::json)`,
        [JSON.stringify(records[table])]);
    }
    const restored = await onlineSnapshot(db);
    if (!isDeepStrictEqual(restored, snapshot)) throw new Error('Restored records differ from the snapshot.');
    return { revision: records.estate_state[0].revision, records: records.estate_records.length, audit: records.audit_log.length };
  } finally {
    await db.close();
  }
}
