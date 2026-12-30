import type { AuthUser } from './auth';
import { ApiError } from './http';
import { supabasePool } from './supabase-db';
import type { AccountHistory } from './account-access';

export type Change = { collection: string; id: string; data: unknown };
type Operation = { id: string; actor_id: string; action_type: string; payload_json: string };

// Only static SQL is accepted from this module. Keep provider errors out of API responses.
async function query<T extends Record<string, unknown>>(sql: string, params: unknown[]) {
  try { return (await supabasePool().query<T>(sql, params)).rows; }
  catch { throw new ApiError('The online estate database could not complete this request. Please retry.', 503); }
}
export type OnlineFile = {
  id: string; object_key: string; filename: string; content_type: string; size_bytes: number; uploaded_by: string;
};
export async function onlineFile(id: string): Promise<OnlineFile | undefined> {
  const [row] = await query<OnlineFile>(
    'select id,object_key,filename,content_type,size_bytes,uploaded_by from horte.attachments where id=$1', [id]);
  return row;
}
export async function recordOnlineFile(file: OnlineFile) {
  await query(`insert into horte.attachments(id,object_key,filename,content_type,size_bytes,uploaded_by)
    values ($1,$2,$3,$4,$5,$6) on conflict (id) do nothing`,
    [file.id, file.object_key, file.filename, file.content_type, file.size_bytes, file.uploaded_by]);
  const saved = await onlineFile(file.id);
  if (!saved || saved.object_key !== file.object_key || saved.uploaded_by !== file.uploaded_by ||
      saved.content_type !== file.content_type || saved.size_bytes !== file.size_bytes)
    throw new ApiError('This file reference is already in use. Choose the file again.', 409);
  return saved;
}
const allowed = `(s.owner_id = $1 or exists (
  select 1 from horte.estate_records m where m.collection = 'members' and m.record_id = $2
    and (m.data_json::jsonb->>'active') = 'true'
    and coalesce(m.data_json::jsonb->>'loginId',m.data_json::jsonb->>'authUserId', $1) = $1
    and not (m.data_json::jsonb ?| array['temporaryUntil','changingSince'])
    and (m.data_json::jsonb->'roles') in ('["manager"]'::jsonb, '["clerk"]'::jsonb)
    and not exists (select 1 from horte.estate_records other
      where other.collection='members' and other.record_id <> m.record_id
      and other.data_json::jsonb->>'active'='true'
      and other.data_json::jsonb->'roles' = m.data_json::jsonb->'roles')
    and not exists (select 1 from horte.estate_records a where a.collection='__account'
      and a.record_id=m.record_id and a.data_json::jsonb->>'userId' <> $1)
))`;

export async function checkOnlineAccess(user: AuthUser) {
  const rows = await query("select 1 from horte.estate_state s where s.id = 'horte' and " + allowed + `
    and (s.owner_id=$1 or not exists (select 1 from horte.estate_records m
    where m.collection='members' and m.record_id=$2 and (m.data_json::jsonb->>'accessSince')::bigint > $3))`,
    [user.id, user.email,user.signedInAt ?? Date.now()]);
  if (!rows.length) throw new ApiError('This account has no active estate role. Contact the director.', 403);
}

export async function loginSeat(email: string) {
  const [row] = await query<{data_json:string}>(
    "select data_json from horte.estate_records where collection='members' and record_id=$1", [email]);
  return row ? JSON.parse(row.data_json) as import('./types').Member : undefined;
}

export async function seatsSnapshot() {
  const rows = await query<{revision:number;owner_id:string;data_json:string|null; linked:string|null}>(`
    select s.revision,s.owner_id,m.data_json,a.data_json::jsonb->>'userId' as linked
    from horte.estate_state s left join horte.estate_records m on m.collection='members'
    left join horte.estate_records a on a.collection='__account' and a.record_id=m.record_id
    where s.id='horte'`, []);
  if (!rows.length) throw new ApiError('Account settings unavailable.',503);
  const seats = rows.flatMap(row => row.data_json ? [{
    member: JSON.parse(row.data_json) as import('./types').Member, linked:row.linked,
  }] : []);
  return { owner:rows[0].owner_id, revision:rows[0].revision, seats };
}

export async function isDirectorLogin(email: string, userId?: string) {
  const rows = await query(`select 1 from horte.estate_state s where s.id='horte' and
    (case when $2::text is not null then s.owner_id=$2 else exists (
      select 1 from horte.estate_records where collection='__account' and record_id=$1
      and data_json::jsonb->>'userId'=s.owner_id) end)`, [email, userId ?? null]);
  return rows.length === 1;
}

// Sign-ins have their own small history so they do not invalidate an estate
// revision being edited. Never save a password, email token or session here.
export async function accountEvent(user: AuthUser, event: 'login' | 'invite', actorId: string) {
  const rows = await query(`insert into horte.estate_records as existing (collection,record_id,data_json)
    select '__account', $2, jsonb_build_object('userId',$1::text,'email',$2::text,
      'logins',case when $3='login' then jsonb_build_array(now()) else '[]'::jsonb end,
      'invitedAt',case when $3='invite' then now() end,
      'invitedBy',case when $3='invite' then $4::text end)::text
    from horte.estate_state s where s.id='horte' and ` + allowed + `
    on conflict (collection,record_id) do update set data_json =
      case when $3='login' then jsonb_set(existing.data_json::jsonb,'{logins}',
        (jsonb_build_array(now()) || (existing.data_json::jsonb->'logins')) - 10)::text
      else (existing.data_json::jsonb || jsonb_build_object('invitedAt',now(),'invitedBy',$4::text))::text end
    where existing.data_json::jsonb->>'userId'=$1 returning record_id`, [user.id,user.email,event,actorId]);
  if (!rows.length) throw new ApiError('Account access changed. Contact the director.',403);
}

export async function accountHistory() {
  const rows = await query<{data_json:string}>("select data_json from horte.estate_records where collection='__account'", []);
  return rows.map(({data_json}) => {
    const {email, logins, invitedAt} = JSON.parse(data_json) as AccountHistory;
    return {email, logins, invitedAt};
  });
}

export async function onlineSnapshot(user: AuthUser) {
  // One statement keeps the revision, roles and records on the same Postgres snapshot.
  const rows = await query<{
    owner_id: string; revision: number; weekly_casual_start: string; weekly_plucker_start: string;
    collection: string | null; record_id: string; data_json: string; login_id: string | null;
  }>(`select s.owner_id, s.revision, p.weekly_casual_start::text, p.weekly_plucker_start::text,
      r.collection, r.record_id, r.data_json, login.data_json::jsonb->>'userId' as login_id from horte.estate_state s
    join horte.estate_policy p on p.id = s.id
    left join horte.estate_records r on r.collection <> '__account'
    left join horte.estate_records login on r.collection = 'members' and login.collection = '__account'
      and login.record_id = r.record_id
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
