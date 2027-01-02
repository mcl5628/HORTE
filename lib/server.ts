import { getDatabase } from './local-store';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { hostedEstate, identity } from './auth';
import { onlineIdentity } from './online-auth';
import type { Change } from './online-store';
import { ApiError, response, checkOrigin } from './http';
import { emptyState, getWeek, applyAction, requisitionsForWeek } from './domain';
import type { Action, Actor, EstateState } from './types';
import { hasSeat } from './account-access';

export { identity } from './auth';
export { ApiError, response, failure, checkOrigin } from './http';
type StateRow = { id: string; owner_id: string; revision: number; last_write_id: string };
const collections = ['weeklyPlans', 'people', 'attendance', 'weighings', 'rates', 'deliveries', 'dailyPluckingReports', 'morningPluckerMarks', 'morningPluckerReports', 'receipts', 'weeks', 'cash', 'payments', 'counts', 'expenses', 'foodEntries', 'foodDailyReports', 'coffeeEntries', 'coffeePrices', 'coffeeTransactions', 'hassPrices', 'hassTransactions', 'hassEntries', 'livestockEntries', 'livestockPrices', 'feedPlans', 'feedEntries', 'teaInputEntries', 'sales', 'production', 'audit', 'members'] as const;
const recordKey = (collection: string, record: Record<string, unknown>) => String(collection === 'weeks' ? record.weekStart : collection === 'members' ? String(record.email).toLowerCase() : record.id);
const canonical = (value: unknown): string => JSON.stringify(value, (_, entry) => entry && typeof entry === 'object' && !Array.isArray(entry) ? Object.fromEntries(Object.keys(entry).sort().map(key => [key, entry[key]])) : entry);
type RecordedOperation = { id: string; actor_id: string; action_type: string; payload_json: string };
function sameOperation(prior: RecordedOperation, actor: Actor, action: Action) { if (prior.actor_id !== actor.id || prior.action_type !== action.type || prior.payload_json !== canonical(action.payload)) throw new ApiError('This save reference belongs to another operation. Refresh and try again.', 409); }
async function localSnapshot() {
  const db = getDatabase();
  const row = await db.prepare('SELECT * FROM estate_state WHERE id = ?').bind('horte').first<StateRow>();
  if (!row) throw new ApiError('The estate could not be opened. Please retry.', 503);
  const policy = await db.prepare("SELECT weekly_casual_start, weekly_plucker_start FROM estate_policy WHERE id = ?").bind("horte").first<{ weekly_casual_start: string; weekly_plucker_start: string }>();
  const records = await db.prepare(`SELECT r.collection, r.data_json, u.id AS login_id
    FROM estate_records r LEFT JOIN auth_users u
    ON r.collection = 'members' AND u.email = r.record_id COLLATE NOCASE`)
    .all<{ collection: string; data_json: string; login_id: string | null }>();
  return { row, policy, records: records.results };
}

export async function estate(request: Request) {
  const online = hostedEstate();
  const user = online ? await onlineIdentity(request) : identity(request);
  if (!user) throw new ApiError('Sign in to open your estate workspace.', 401);
  const {row, policy, records} = online
    ? await (await import('./online-store')).onlineSnapshot(user)
    : await localSnapshot();
  const state = emptyState();
  state.weeklyCasualStart = policy?.weekly_casual_start;
  state.weeklyPluckerStart = policy?.weekly_plucker_start;
  for (const item of records) {
    const key = item.collection as typeof collections[number];
    if (!collections.includes(key)) continue;
    const record = JSON.parse(item.data_json);
    // Older requisitions identify their submitter only by login ID.
    if (key === 'members' && item.login_id && record.roles?.includes('manager'))
      record.authUserId ??= item.login_id;
    (state[key] as unknown[]).push(record);
  }
  if (online && row.owner_id === user.id && !state.members.some(m => m.email === user.email))
    state.members.unshift({ email: user.email, name: 'Estate director', active: true, roles: ['director'], authUserId: user.id });
  const member = state.members.find(m => m.email.toLowerCase() === user.email && m.active);
  const isOwner = row.owner_id === user.id;
  if (!isOwner && (!member || !hasSeat(state.members, user.email) ||
    (online && (member.accessSince || 0) > (user.signedInAt || 0))))
    throw new ApiError('Your account or assignment changed. Sign in again or contact the director.', 403);
  // An account with director access cannot additionally act as clerk or manager.
  // Previous combined-role owner accounts are retained, but their effective role
  // is director-only; use distinct sign-ins for recording and approvals.
  const assignedRoles = isOwner ? Array.from(new Set(['director' as const, ...(member?.roles || [])])) : member!.roles;
  const effectiveRoles = assignedRoles.includes('director') ? ['director' as const] : assignedRoles;
  const assignment = online && !isOwner && member?.loginId && member.authUserId;
  const actor: Actor = { ...user, ...(online && { online, name: member?.name || user.name }),
    ...(assignment && { id: assignment, managed: true }),
    roles: effectiveRoles, team: member?.team, isOwner, today: new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Kampala', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()) };
  return { state, actor, revision: row.revision };
}
export function visibleState(state: EstateState, actor: Actor): EstateState {
  if (actor.roles.includes('director')) {
    // Never serialize a clerk draft or a manager-only approval to the director.
    // The network response, dashboards and browser state all use this projection.
    return { ...state, weeks: state.weeks.map(week => {
      const visible = requisitionsForWeek(week).filter(req => !!req.directorSubmittedAt && !req.cancelledAt && !req.returnedAt);
      return { ...week, requisition: visible.at(-1), requisitions: visible.slice(0,-1) };
    }), audit: state.audit.filter(event => !event.action.startsWith('requisition.') || event.action === 'requisition.sendDirector' || event.action === 'requisition.supplement') };
  }
  if (actor.roles.some(r => r !== 'supervisor')) return state;
  const people = state.people.filter(p => p.team === actor.team);
  const ids = new Set(people.map(p => p.id));
  const blank = emptyState();
  const weeks = state.weeks.filter(w => w.calendar).map(w => ({ ...getWeek(blank, w.weekStart), calendar: w.calendar }));
  return { ...blank, weeks, weeklyCasualStart: state.weeklyCasualStart, weeklyPluckerStart: state.weeklyPluckerStart, people, attendance: state.attendance.filter(a => ids.has(a.personId) && a.team === actor.team), weighings: actor.team === 'tea_pluckers' ? state.weighings.filter(w => ids.has(w.workerId)) : [], dailyPluckingReports: actor.team === 'tea_pluckers' ? (state.dailyPluckingReports || []) : [], morningPluckerMarks: actor.team === 'tea_pluckers' ? (state.morningPluckerMarks || []) : [], morningPluckerReports: actor.team === 'tea_pluckers' ? (state.morningPluckerReports || []) : [], members: state.members.filter(m => m.email.toLowerCase() === actor.email) };
}
export async function mutate(request: Request) {
  checkOrigin(request);
  const body = await request.json() as { operationId: string; revision: number; action: Action; actorId?: string };
  if (!body.operationId || !/^[a-zA-Z0-9-]{12,80}$/.test(body.operationId)) throw new ApiError('A valid operation reference is required.');
  if (!body.action || typeof body.action.type !== 'string' || !body.action.payload || !Number.isInteger(body.revision)) throw new ApiError('The record is incomplete. Refresh and try again.');
  const current = await estate(request);
  if (body.actorId !== undefined && body.actorId !== current.actor.id)
    throw new ApiError('The signed-in account changed. Sign in again before retrying this save.', 403);
  const cloud = hostedEstate() ? await import('./online-store') : null;
  const db = cloud ? null : getDatabase();
  const previous = () => cloud ? cloud.priorOperation(body.operationId) : db!.prepare('SELECT id, actor_id, action_type, payload_json FROM audit_log WHERE id = ?').bind(body.operationId).first<RecordedOperation>();
  const prior = await previous();
  if (prior) { sameOperation(prior, current.actor, body.action); const fresh = await estate(request); return response({ state: visibleState(fresh.state, fresh.actor), actor: fresh.actor, revision: fresh.revision, replayed: true }); }
  if (body.revision !== current.revision) throw new ApiError('Another record was saved while you were editing. Review the latest records before saving again.', 409);
  const { type, payload } = body.action;
  if (cloud && type === 'member.save' && current.state.members.some(m => m.assignedAt &&
    m.email.toLowerCase() === String(payload.email).trim().toLowerCase()))
    throw new ApiError('Use the director account controls to change a managed login.',403);
  if (['transfer.send', 'expense.save', 'receipt.save'].includes(type) && payload.attachmentId !== undefined) {
    const evidence = payload.attachmentId;
    const existing = type === 'expense.save' ? current.state.expenses : type === 'receipt.save' ? current.state.receipts : [];
    const retained = existing.some(record => record.id === payload.id && record.attachmentId === evidence);
    if (typeof evidence !== 'string') throw new ApiError('Choose a valid attachment.');
    if (db) {
      const file = await db.prepare('SELECT object_key, size_bytes, uploaded_by FROM attachments WHERE id = ?').bind(evidence)
        .first<{ object_key: string; size_bytes: number; uploaded_by: string }>();
      if (!file || (!retained && file.uploaded_by !== current.actor.id) || !/^[a-f0-9-]{36}$/.test(file.object_key))
        throw new ApiError('Upload the evidence from your own account.');
      const info = await stat(join(db.directory, 'uploads', file.object_key)).catch(() => null);
      if (!info?.isFile() || info.size !== file.size_bytes)
        throw new ApiError('The attachment is missing or incomplete. Upload the original again.');
    } else {
      await (await import('./online-files')).checkOnlineFile(evidence, current.actor.id, retained, type === 'transfer.send');
    }
  }
  const next = applyAction(current.state, body.action, current.actor);
  const now = new Date().toISOString();
  // A fresh attempt token prevents a concurrent retry with the same operationId
  // from satisfying guards belonging to the already committed request.
  const attempt = crypto.randomUUID();
  const before: Change[] = [], after: Change[] = [], orders: Change[] = [];
  const statements = db ? [db.prepare('UPDATE estate_state SET revision = revision + 1, last_write_id = ?, updated_at = ? WHERE id = ? AND revision = ?').bind(attempt, now, 'horte', current.revision)] : [];
  if (db && body.action.type === 'member.save' && body.action.payload.active === false) {
    statements.push(db.prepare("DELETE FROM auth_sessions WHERE user_id IN (SELECT id FROM auth_users WHERE email = ? COLLATE NOCASE) AND EXISTS (SELECT 1 FROM estate_state WHERE id='horte' AND last_write_id = ?)").bind(String(body.action.payload.email).trim(), attempt));
  }
  for (const collection of collections) {
    const oldMap = new Map((current.state[collection] as unknown as Record<string, unknown>[]).map(record => [recordKey(collection, record), JSON.stringify(record)]));
    const newMap = new Map((next[collection] as unknown as Record<string, unknown>[]).map(record => [recordKey(collection, record), JSON.stringify(record)]));
    if (cloud && JSON.stringify([...oldMap.keys()]) !== JSON.stringify([...newMap.keys()]))
      orders.push({ collection: '__order', id: collection, data: { ids: [...newMap.keys()] } });
    for (const [id, data] of newMap) {
      if (oldMap.get(id) === data) continue;
      before.push({ collection, id, data: oldMap.get(id) ? JSON.parse(oldMap.get(id)!) : null }); after.push({ collection, id, data: JSON.parse(data) });
      if (db) statements.push(db.prepare('INSERT INTO estate_records (collection, record_id, data_json) SELECT ?, ?, ? FROM estate_state WHERE id = ? AND last_write_id = ? AND revision = ? ON CONFLICT(collection, record_id) DO UPDATE SET data_json = excluded.data_json').bind(collection, id, data, 'horte', attempt, current.revision + 1));
    }
    for (const [id, data] of oldMap) if (!newMap.has(id)) {
      before.push({ collection, id, data: JSON.parse(data) }); after.push({ collection, id, data: null });
      if (db) statements.push(db.prepare('DELETE FROM estate_records WHERE collection = ? AND record_id = ? AND EXISTS (SELECT 1 FROM estate_state WHERE id = ? AND last_write_id = ? AND revision = ?)').bind(collection, id, 'horte', attempt, current.revision + 1));
    }
  }
  if (db) statements.push(db.prepare('INSERT INTO audit_log (id, actor_id, actor_name, action_type, payload_json, before_json, after_json, created_at) SELECT ?, ?, ?, ?, ?, ?, ?, ? FROM estate_state WHERE id = ? AND last_write_id = ? AND revision = ?').bind(body.operationId, current.actor.id, current.actor.name, body.action.type, canonical(body.action.payload), JSON.stringify(before), JSON.stringify(after), now, 'horte', attempt, current.revision + 1));
  const saved = cloud ? await cloud.saveOnline({
    operation: { id: body.operationId, actor_id: current.actor.id, action_type: body.action.type, payload_json: canonical(body.action.payload) },
    revision: current.revision, attempt, actorName: current.actor.name, before, after, orders,
  }) : (await db!.batch(statements))[0].meta.changes === 1;
  if (!saved) {
    const replay = await previous();
    if (!replay) throw new ApiError('Another user saved a change. Reopen the current record and review before saving again.', 409);
    sameOperation(replay, current.actor, body.action);
  }
  const refreshed = await estate(request);
  return response({ state: visibleState(refreshed.state, refreshed.actor), actor: refreshed.actor, revision: refreshed.revision });
}

