import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { getDatabase } from './local-store';
import { ApiError, response } from './http';
import { activityDeadline, IDLE_MS } from './session-timeout';
import { sessionHeaders, sessionId } from './session-response';
import type { Actor, Member } from './types';
import { hasSeat } from './account-access';

export interface AuthUser { id: string; email: string; name: string; signedInAt?: number; }
// A hosted deployment must never allow a visitor to claim a fresh local SQLite estate.
export function hostedEstate() {
  return Boolean(process.env.HORTE_DATABASE_URL || process.env.NETLIFY === 'true');
}
type StoredUser = AuthUser & { password_hash: string };
type Attempt = { failures: number; last_failure_at: number; blocked_until: number };
const COOKIE = 'horte_session';
const MAX_SESSION_SECONDS = 7 * 24 * 60 * 60;
const FAILURE_WINDOW = 15 * 60 * 1000;
const MAX_FAILURES = 5;
const hash = (value: string) => createHash('sha256').update(value).digest('hex');

function emailAddress(value: unknown) {
  if (typeof value !== 'string' || value.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim())) throw new ApiError('Enter a valid email address.');
  return value.trim().toLowerCase();
}
function newPassword(value: unknown) {
  if (typeof value !== 'string' || value.length < 10 || value.length > 256) throw new ApiError('Use a password of 10–256 characters.');
  return value;
}
function derive(password: string, salt: Buffer) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, 64, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }, (error, key) => error ? reject(error) : resolve(key));
  });
}
async function passwordHash(password: string) {
  const salt = randomBytes(16), key = await derive(password, salt);
  return `scrypt$32768$8$1$${salt.toString('base64url')}$${key.toString('base64url')}`;
}
async function verifies(password: string, encoded: string | undefined) {
  const fields = encoded?.split('$');
  const valid = fields?.length === 6 && fields[0] === 'scrypt' && fields[1] === '32768' && fields[2] === '8' && fields[3] === '1';
  const salt = valid ? Buffer.from(fields[4], 'base64url') : Buffer.alloc(16);
  const expected = valid ? Buffer.from(fields[5], 'base64url') : Buffer.alloc(64);
  const actual = await derive(password, salt.length === 16 ? salt : Buffer.alloc(16));
  return Boolean(valid && salt.length === 16 && expected.length === actual.length && timingSafeEqual(expected, actual));
}
function cookieToken(request: Request) {
  const values = (request.headers.get('cookie') || '').split(';').map(part => part.trim()).filter(part => part.startsWith(`${COOKIE}=`));
  if (values.length !== 1) return null;
  const token = values[0].slice(COOKIE.length + 1);
  return /^[A-Za-z0-9_-]{43}$/.test(token) ? token : null;
}
function sessionCookie(request: Request, token: string, maxAge = IDLE_MS / 1000) {
  const secure = new URL(request.url).protocol === 'https:' || process.env.HORTE_COOKIE_SECURE === 'true';
  return `${COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
}
function sessionResponse(request: Request, token: string, expiresAt = Date.now() + IDLE_MS) {
  const result = response({ ok: true });
  result.headers.set('Set-Cookie', sessionCookie(request, token, Math.ceil((expiresAt - Date.now()) / 1000)));
  return sessionHeaders(result, token, expiresAt);
}
// Sessions issued before the idle policy had a seven-day lifetime.
const sessionHash = (token: string) => hash('idle-v1:' + token);
function issueSession(userId: string) {
  const db = getDatabase().sqlite, token = randomBytes(32).toString('base64url'), now = Date.now();
  db.prepare('DELETE FROM auth_sessions WHERE expires_at <= ?').run(now);
  db.prepare('INSERT INTO auth_sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)').run(sessionHash(token), userId, now + IDLE_MS);
  return token;
}
function member(email: string) {
  const row = getDatabase().sqlite.prepare("SELECT data_json FROM estate_records WHERE collection = 'members' AND record_id = ?").get(email.toLowerCase());
  return row ? JSON.parse(String(row.data_json)) as Member : null;
}
function isOwner(userId: string) { return getDatabase().sqlite.prepare('SELECT owner_id FROM estate_state WHERE id = ?').get('horte')?.owner_id === userId; }
function localMembers() {
  return getDatabase().sqlite.prepare("SELECT data_json FROM estate_records WHERE collection='members'").all()
    .map(row => JSON.parse(String(row.data_json)) as Member);
}
function hasAccess(user: AuthUser) {
  return isOwner(user.id) || hasSeat(localMembers(), user.email);
}
function assertDirector(actor: AuthUser) {
  if (!isOwner(actor.id)) throw new ApiError('Account passwords require director access.', 403);
}
function canSetPassword(actor: AuthUser, email: string) {
  return actor.email === email || hasSeat(localMembers(),email);
}
function attemptKey(email: string) { return hash(`login:${email}`); }
function assertNotThrottled(email: string) {
  const attempt = getDatabase().sqlite.prepare('SELECT blocked_until FROM auth_login_attempts WHERE attempt_key = ?').get(attemptKey(email));
  if (attempt && Number(attempt.blocked_until) > Date.now()) throw new ApiError('Too many failed attempts. Wait 15 minutes before trying again.', 429);
}
function failedAttempt(email: string) {
  const store = getDatabase();
  store.transaction(() => {
    const now = Date.now(), key = attemptKey(email);
    const previous = store.sqlite.prepare('SELECT failures, last_failure_at, blocked_until FROM auth_login_attempts WHERE attempt_key = ?').get(key) as Attempt | undefined;
    const failures = previous && now - previous.last_failure_at < FAILURE_WINDOW ? previous.failures + 1 : 1;
    store.sqlite.prepare('INSERT INTO auth_login_attempts (attempt_key, failures, last_failure_at, blocked_until) VALUES (?, ?, ?, ?) ON CONFLICT(attempt_key) DO UPDATE SET failures = excluded.failures, last_failure_at = excluded.last_failure_at, blocked_until = excluded.blocked_until').run(key, failures, now, failures >= MAX_FAILURES ? now + FAILURE_WINDOW : 0);
  });
}
export function setupRequired() { return !getDatabase().sqlite.prepare('SELECT id FROM estate_state WHERE id = ?').get('horte'); }
export function sessionUser(request: Request): AuthUser | null {
  if (hostedEstate()) return null;
  const token = cookieToken(request);
  if (!token) return null;
  const row = getDatabase().sqlite.prepare('SELECT u.id, u.email, u.name FROM auth_sessions s JOIN auth_users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?').get(sessionHash(token), Date.now()) as AuthUser | undefined;
  return row && hasAccess(row) ? { id: row.id, email: row.email, name: row.name } : null;
}
export function localSessionHeaders(request: Request, res: Response) {
  const token = cookieToken(request);
  const row = token && getDatabase().sqlite.prepare('SELECT expires_at FROM auth_sessions WHERE token_hash = ?').get(sessionHash(token));
  if (!token || !row) throw new ApiError('Sign in again.', 401);
  return sessionHeaders(res, token, Number(row.expires_at));
}
export function localActivity(request: Request, body: Record<string, unknown>) {
  const token = cookieToken(request);
  if (!token || sessionId(token) !== body.session) throw new ApiError('Sign in again.', 401);
  identity(request);
  const now = Date.now(), expiry = activityDeadline(body.elapsed, now);
  const row = getDatabase().sqlite.prepare(`
    UPDATE auth_sessions SET expires_at = min(max(expires_at, ?), (unixepoch(created_at) + ?) * 1000)
    WHERE token_hash = ? AND expires_at > ? RETURNING expires_at
  `).get(expiry, MAX_SESSION_SECONDS, sessionHash(token), now);
  if (!row) throw new ApiError('Sign in again.', 401);
  return sessionResponse(request, token, Number(row.expires_at));
}
export function identity(request: Request): AuthUser {
  const user = sessionUser(request);
  if (!user) throw new ApiError('Sign in to open your estate workspace.', 401);
  return user;
}
export async function setup(request: Request, body: Record<string, unknown>) {
  const email = emailAddress(body.email), password = newPassword(body.password);
  if (typeof body.name !== 'string' || body.name.trim().length < 2 || body.name.trim().length > 100) throw new ApiError('Enter your name using 2–100 characters.');
  if (!setupRequired()) throw new ApiError('The estate is already set up. Sign in with an existing account.', 409);
  const name = body.name.trim(), encoded = await passwordHash(password), id = randomUUID();
  const store = getDatabase();
  const token = store.transaction(() => {
    if (!setupRequired() || store.sqlite.prepare('SELECT id FROM auth_users LIMIT 1').get()) throw new ApiError('The estate is already set up. Sign in with an existing account.', 409);
    store.sqlite.prepare('INSERT INTO auth_users (id, email, name, password_hash) VALUES (?, ?, ?, ?)').run(id, email, name, encoded);
    store.sqlite.prepare('INSERT INTO estate_state (id, owner_id, revision, last_write_id) VALUES (?, ?, 0, ?)').run('horte', id, 'initial');
    store.sqlite.prepare('INSERT INTO estate_records (collection, record_id, data_json) VALUES (?, ?, ?)').run('members', email, JSON.stringify({ email, name, roles: ['director'], active: true }));
    return issueSession(id);
  });
  return sessionResponse(request, token);
}
export async function login(request: Request, body: Record<string, unknown>) {
  const email = emailAddress(body.email);
  if (typeof body.password !== 'string' || body.password.length > 256) throw new ApiError('Enter your email and password.', 401);
  assertNotThrottled(email);
  const store = getDatabase(), user = store.sqlite.prepare('SELECT id, email, name, password_hash FROM auth_users WHERE email = ?').get(email) as StoredUser | undefined;
  const valid = await verifies(body.password, user?.password_hash);
  if (!user || !valid || !hasAccess(user)) {
    failedAttempt(email);
    throw new ApiError('Email or password is incorrect, or the account is inactive.', 401);
  }
  const token = store.transaction(() => {
    const current = store.sqlite.prepare('SELECT password_hash FROM auth_users WHERE id = ?').get(user.id);
    if (current?.password_hash !== user.password_hash || !hasAccess(user)) throw new ApiError('The account changed while signing in. Try again.', 401);
    assertNotThrottled(email);
    store.sqlite.prepare('DELETE FROM auth_login_attempts WHERE attempt_key = ?').run(attemptKey(email));
    return issueSession(user.id);
  });
  return sessionResponse(request, token);
}
export function logout(request: Request, session?: unknown) {
  const token = cookieToken(request);
  if (session !== undefined && (!token || sessionId(token) !== session)) return response({ok:true});
  if (token) getDatabase().sqlite.prepare('DELETE FROM auth_sessions WHERE token_hash = ?').run(sessionHash(token));
  const result = response({ ok: true });
  result.headers.set('Set-Cookie', sessionCookie(request, '', 0));
  return result;
}
export function accounts(actor: Actor) {
  assertDirector(actor);
  const members = localMembers();
  return getDatabase().sqlite.prepare("SELECT m.data_json, u.id AS login_id FROM estate_records m LEFT JOIN auth_users u ON u.email = m.record_id COLLATE NOCASE WHERE m.collection = 'members'").all().map(row => ({ membership: JSON.parse(String(row.data_json)) as Member, hasLogin: Boolean(row.login_id) })).filter(row => row.membership.active && (actor.email === row.membership.email || hasSeat(members,row.membership.email))).map(row => ({ email: row.membership.email, name: row.membership.name, hasLogin: row.hasLogin })).sort((a, b) => a.name.localeCompare(b.name));
}
export async function setAccountPassword(actor: Actor, body: Record<string, unknown>) {
  assertDirector(actor);
  const email = emailAddress(body.email), password = newPassword(body.password);
  if (!member(email)?.active || !canSetPassword(actor,email)) throw new ApiError('Add an active estate member before creating their login.');
  const encoded = await passwordHash(password), store = getDatabase();
  store.transaction(() => {
    assertDirector(actor);
    const membership = member(email);
    if (!membership?.active || !canSetPassword(actor,email)) throw new ApiError('This estate member is no longer active.', 409);
    const existing = store.sqlite.prepare('SELECT id FROM auth_users WHERE email = ?').get(email);
    if (existing) {
      store.sqlite.prepare('UPDATE auth_users SET name = ?, password_hash = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(membership.name, encoded, existing.id);
      store.sqlite.prepare('DELETE FROM auth_sessions WHERE user_id = ?').run(existing.id);
    } else {
      store.sqlite.prepare('INSERT INTO auth_users (id, email, name, password_hash) VALUES (?, ?, ?, ?)').run(randomUUID(), email, membership.name, encoded);
    }
    store.sqlite.prepare('DELETE FROM auth_login_attempts WHERE attempt_key = ?').run(attemptKey(email));
  });
}
export async function changePassword(request: Request, body: Record<string, unknown>) {
  const user = identity(request), password = newPassword(body.password);
  if (typeof body.currentPassword !== 'string' || body.currentPassword.length > 256) throw new ApiError('Enter your current password.');
  assertNotThrottled(user.email);
  const store = getDatabase(), existing = store.sqlite.prepare('SELECT password_hash FROM auth_users WHERE id = ?').get(user.id)!;
  if (!await verifies(body.currentPassword, String(existing.password_hash))) {
    failedAttempt(user.email);
    throw new ApiError('The current password is incorrect.', 401);
  }
  const encoded = await passwordHash(password);
  const token = store.transaction(() => {
    identity(request);
    const current = store.sqlite.prepare('SELECT password_hash FROM auth_users WHERE id = ?').get(user.id);
    if (current?.password_hash !== existing.password_hash) throw new ApiError('The password changed while you were editing. Sign in and try again.', 409);
    store.sqlite.prepare('UPDATE auth_users SET password_hash = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(encoded, user.id);
    store.sqlite.prepare('DELETE FROM auth_sessions WHERE user_id = ?').run(user.id);
    store.sqlite.prepare('DELETE FROM auth_login_attempts WHERE attempt_key = ?').run(attemptKey(user.email));
    return issueSession(user.id);
  });
  return sessionResponse(request, token);
}
