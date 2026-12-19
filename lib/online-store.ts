import type { AuthUser } from './auth';
import { ApiError } from './http';
import { supabasePool } from './supabase-db';

export type Change = { collection: string; id: string; data: unknown };
type Operation = { id: string; actor_id: string; action_type: string; payload_json: string };

// Only static SQL is accepted from this module. Keep provider errors out of API responses.
async function query<T extends Record<string, unknown>>(sql: string, params: unknown[]) {
  try { return (await supabasePool().query<T>(sql, params)).rows; }
  catch { throw new ApiError('The online estate database could not complete this request. Please retry.', 503); }
}
const allowed = `(s.owner_id = $1 or exists (
  select 1 from horte.estate_records m where m.collection = 'members' and m.record_id = $2
    and (m.data_json::jsonb->>'active') = 'true'
    and coalesce(m.data_json::jsonb->>'authUserId', $1) = $1
))`;

export async function checkOnlineAccess(user: AuthUser) {
  const rows = await query("select 1 from horte.estate_state s where s.id = 'horte' and " + allowed, [user.id, user.email]);
  if (!rows.length) throw new ApiError('This account has no active estate role. Contact the director.', 403);
}

export async function onlineSnapshot(user: AuthUser) {
  // One statement keeps the revision, roles and records on the same Postgres snapshot.
  const rows = await query<{
    owner_id: string; revision: number; weekly_casual_start: string; weekly_plucker_start: string;
    collection: string | null; record_id: string; data_json: string;
  }>(`select s.owner_id, s.revision, p.weekly_casual_start::text, p.weekly_plucker_start::text,
      r.collection, r.record_id, r.data_json from horte.estate_state s
    join horte.estate_policy p on p.id = s.id
    left join horte.estate_records r on true
    where s.id = 'horte' and ` + allowed, [user.id, user.email]);
  if (!rows.length) throw new ApiError('This account has no active estate role. Contact the director.', 403);
  const {owner_id, revision, weekly_casual_start, weekly_plucker_start} = rows[0];
  const records = rows.filter(r => r.collection && r.collection !== '__order');
  // A later rate can correct an earlier rate on the same date. Preserve collection order.
  const orders = new Map<string, Map<string, number>>();
  for (const r of rows) if (r.collection === '__order') {
    const ids: string[] = JSON.parse(r.data_json).ids;
    orders.set(r.record_id, new Map(ids.map((id, i) => [id, i])));
  }
  const position = (r: typeof rows[number]) => orders.get(r.collection!)?.get(r.record_id) ?? Number.MAX_SAFE_INTEGER;
  records.sort((a,b) => position(a) - position(b));
  return { row: {owner_id, revision}, policy: {weekly_casual_start, weekly_plucker_start}, records };
}

export async function priorOperation(id: string) {
  const [prior] = await query<Operation>('select id, actor_id, action_type, payload_json from horte.audit_log where id=$1', [id]);
  return prior;
}

export async function saveOnline(input: {
  operation: Operation; actorName: string; revision: number; attempt: string;
  before: Change[]; after: Change[]; orders: Change[];
}) {
  const {operation: op, actorName, revision, attempt, before, after, orders} = input;
  // An expired revision makes the entire statement a no-op. Audit and business
  // changes commit atomically, even if several Netlify functions write at once.
  const saved = await query(`with claimed as (
      update horte.estate_state set revision=revision+1, updated_at=now(), last_write_id=$1
      where id='horte' and revision=$2 returning id
    ), changes as (
      select c.* from claimed cross join json_to_recordset($3::json) as c(collection text, id text, data json)
    ), upserts as (
      insert into horte.estate_records(collection,record_id,data_json)
      select collection,id,data::text from changes where data is not null
      on conflict (collection,record_id) do update set data_json=excluded.data_json
    ), removals as (
      delete from horte.estate_records r using changes c
      where c.data is null and r.collection=c.collection and r.record_id=c.id
    )
    insert into horte.audit_log(id,actor_id,actor_name,action_type,payload_json,before_json,after_json)
    select $4,$5,$6,$7,$8,$9,$10 from claimed returning id`,
    [attempt, revision, JSON.stringify([...after,...orders]), op.id, op.actor_id, actorName,
      op.action_type, op.payload_json, JSON.stringify(before), JSON.stringify(after)]);
  return saved.length === 1;
}
