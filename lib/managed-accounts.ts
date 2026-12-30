import type { Actor, Member } from './types';
import { estateRole } from './account-access';
import { ApiError } from './http';
import { saveOnline, seatsSnapshot } from './online-store';
import { adminPassword } from './online-auth';

type Performer = Pick<Actor,'id'|'name'>;
type Snapshot = Awaited<ReturnType<typeof seatsSnapshot>>;
const changed = () => new ApiError('Account settings changed. Refresh before trying again.',409);

export function checkPassword(password: unknown): asserts password is string {
  if (typeof password !== 'string' || password.trim().length < 12 || password.length > 128)
    throw new ApiError('Use a unique password of 12–128 characters.');
}

// Only allowlisted, non-secret fields reach either audit log. No credential
// ever passes through the general estate action payload or retry cache.
async function commit(snapshot: Snapshot, actor: Performer, action: string, before: Member | undefined, member: Member) {
  const id = crypto.randomUUID(), at = new Date().toISOString();
  const detail = JSON.stringify({before:before || null,after:member});
  const audit = {id,at,actor:actor.name,actorId:actor.id,action,detail};
  return saveOnline({
    revision:snapshot.revision, attempt:crypto.randomUUID(), actorName:actor.name,
    operation:{id,actor_id:actor.id,action_type:action,payload_json:JSON.stringify({email:member.email})},
    before:[{collection:'members',id:member.email,data:before || null}],
    after:[{collection:'members',id:member.email,data:member},{collection:'audit',id,data:audit}], orders:[],
  });
}

async function rotate(snapshot: Snapshot, actor: Performer, event: string, before: Member | undefined,
  next: Member, password: string, create: boolean) {
  const stamp = Date.now();
  if (before?.changingSince && stamp - before.changingSince < 60000)
    throw new ApiError('A password change is in progress. Wait a minute and refresh.',409);
  // Close access before calling Supabase Auth. A timeout leaves this seat
  // suspended so an old credential can never open the next assignment.
  const locked: Member = {...next,active:false,changingSince:stamp,accessSince:stamp};
  if (!await commit(snapshot,actor,'account.lock',before,locked)) throw changed();
  await adminPassword(next.loginId!,next.email,password,create);
  for (let attempt=0;attempt<4;attempt++) {
    const fresh = await seatsSnapshot();
    const current = fresh.seats.find(s => s.member.email === next.email)?.member;
    if (!current || current.changingSince !== stamp || current.loginId !== next.loginId ||
      fresh.seats.some(s => s.member.email !== next.email && s.member.active && estateRole(s.member) === estateRole(next))) throw changed();
    const active = {...next,active:true,accessSince:Date.now()};
    delete active.changingSince;
    if (await commit(fresh,actor,event,current,active)) return;
  }
  throw changed();
}

export async function manageSeat(actor: Actor, data: Record<string,unknown>) {
  if (!actor.isOwner || !actor.online) throw new ApiError('Only the estate director can manage online access.',403);
  const email = typeof data.email === 'string' ? data.email.toLowerCase().trim() : '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 || email === actor.email.toLowerCase())
    throw new ApiError('Choose a distinct estate email for the manager or clerk.');
  const snapshot = await seatsSnapshot();
  const seat = snapshot.seats.find(s => s.member.email === email);
  const old = seat?.member;
  const login = old?.loginId || seat?.linked || old?.authUserId;
  if (snapshot.owner !== actor.id || login === actor.id || (old && !estateRole(old))) throw new ApiError('Protected account.',403);
  if ((old?.accessSince ?? null) !== data.expectedSince || !!old !== (data.action !== 'assign')) throw changed();
  if (old && (data.action === 'suspend' || data.action === 'logout')) {
    if (!old.active) throw changed();
    const next = {...old,active:data.action !== 'suspend',accessSince:Date.now()};
    if (!await commit(snapshot,actor,'account.'+data.action,old,next)) throw changed();
    return;
  }
  if (!['assign','reset','replace'].includes(String(data.action))) throw new ApiError('Choose an account operation.');
  const role = old ? estateRole(old) : data.role;
  if (role !== 'manager' && role !== 'clerk') throw new ApiError('Choose manager or clerk.');
  if (snapshot.seats.some(s => s.member.email !== email && estateRole(s.member) === role &&
    (s.member.active || (s.member.changingSince || 0)>Date.now()-60000)))
    throw new ApiError('An active '+role+' already exists. Use Replace employee on the existing account.');
  const reset = data.action === 'reset';
  const name = reset ? old?.name : typeof data.name === 'string' ? data.name.trim() : '';
  if (!name || name.length > 150) throw new ApiError('Enter the employee’s full name.');
  checkPassword(data.password);
  const next: Member = {
    name,email,roles:[role],active:true,loginId:login || crypto.randomUUID(),
    authUserId:reset && (old?.authUserId || seat?.linked) || crypto.randomUUID(),
    assignedAt:reset && old?.assignedAt || new Date().toISOString(),
    temporaryUntil:Date.now()+24*60*60*1000,
  };
  await rotate(snapshot,actor,'account.'+data.action,old,next,data.password,!login || !!old?.changingSince);
}

export async function activateSeat(userId: string, member: Member, password: unknown) {
  checkPassword(password);
  const snapshot = await seatsSnapshot();
  const old = snapshot.seats.find(s=>s.member.email===member.email)?.member;
  if (!old?.active || old.loginId !== userId || old.accessSince !== member.accessSince ||
    !old.authUserId || !old.temporaryUntil || old.temporaryUntil <= Date.now() || userId === snapshot.owner) throw changed();
  const next = {...old};
  delete next.temporaryUntil;
  await rotate(snapshot,{id:old.authUserId,name:old.name},'account.activate',old,next,password,false);
}
