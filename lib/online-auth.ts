import type { AuthUser } from './auth';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { ApiError, response } from './http';
import { activityDeadline, IDLE_MS } from './session-timeout';
import { sessionHeaders, sessionId } from './session-response';

const cookie = '__Host-horte_access';
const tokenPattern = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
type SupabaseUser = { id: string; email?: string; email_confirmed_at?: string; is_anonymous?: boolean };

export function authConfigured() {
  return Boolean(process.env.HORTE_DATABASE_URL && process.env.HORTE_SUPABASE_PUBLISHABLE_KEY);
}

export function invitationsConfigured() {
  return !!process.env.HORTE_SUPABASE_SECRET_KEY?.startsWith('sb_secret_');
}

async function authRequest(path: string, token?: string, body?: object) {
  const key = path === 'invite' ? process.env.HORTE_SUPABASE_SECRET_KEY : process.env.HORTE_SUPABASE_PUBLISHABLE_KEY;
  const project = process.env.HORTE_DATABASE_URL?.match(/^postgres(?:ql)?:\/\/horte_app\.([a-z0-9]+):/)?.[1];
  if (!project || !key) throw new ApiError('Online sign-in is not configured.', 503);
  try {
    return await fetch('https://' + project + '.supabase.co/auth/v1/' + path, {
      method: path === 'user' && body ? 'PUT' : body ? 'POST' : 'GET', redirect: 'error', cache: 'no-store',
      headers: { apikey: key, 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) },
      body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(12000),
    });
  } catch { throw new ApiError('Sign-in is temporarily unavailable. Please retry.', 503); }
}

// Bind both deadlines to this access token across independent Netlify instances.
// The database credential stays server-side. Rotating it invalidates old cookies.
function signature(value: string) {
  const secret = process.env.HORTE_DATABASE_URL;
  if (!secret) throw new ApiError('Online sign-in is not configured.', 503);
  return createHmac('sha256', secret).update('horte:idle:v1:' + value).digest('base64url');
}

function readSession(request: Request) {
  const tokens = (request.headers.get('cookie') || '').split(';').map(v => v.trim())
    .filter(v => v.startsWith(cookie + '=')).map(v => v.slice(cookie.length + 1));
  if (tokens.length !== 1) return null;
  const parts = tokens[0].split('~');
  const [token, idle, limit, issued, mac] = parts;
  if (parts.length !== 5 || !tokenPattern.test(token) || !/^[\w-]{43}$/.test(mac)) return null;
  const expected = signature([token, idle, limit, issued].join('~'));
  if (!timingSafeEqual(Buffer.from(mac), Buffer.from(expected))) return null;
  return { token, expiresAt: Number(idle), limit: Number(limit), issued:Number(issued) };
}

function sessionResponse(token = '', limit = 0, deadline = Date.now() + IDLE_MS, issued = Date.now()) {
  const res = response({ ok: true });
  const expiresAt = Math.min(limit, deadline);
  const value = [token, expiresAt, limit, issued].join('~');
  const signed = token ? value + '~' + signature(value) : '';
  const seconds = Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000));
  res.headers.set('Set-Cookie', cookie + '=' + signed + '; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=' + seconds);
  return token ? sessionHeaders(res, token, expiresAt) : res;
}

export function onlineSessionHeaders(request: Request, res: Response) {
  const session = readSession(request);
  if (!session) throw new ApiError('Sign in again.', 401);
  return sessionHeaders(res, session.token, session.expiresAt);
}

// Supabase verifies the identity. Only the estate owner ID and director-assigned
// membership records can confer access. Never take roles from user metadata.
function verified(user?: SupabaseUser): AuthUser {
  if (!user?.id || !user.email || !user.email_confirmed_at || user.is_anonymous)
    throw new ApiError('Use a confirmed email account to sign in.', 403);
  return { id: user.id, email: user.email.toLowerCase(), name: user.email.split('@')[0] };
}

export async function inviteEmployee(email: string, actorId: string) {
  if (!invitationsConfigured()) throw new ApiError('Invitations require the server-only Supabase secret in Netlify.',503);
  const result = await authRequest('invite', undefined, { email });
  const user = await result.json().catch(() => null);
  if (result.status === 429) throw new ApiError('Email limit reached. Please wait before sending another invitation.',429);
  if (['email_exists','user_already_exists'].includes(user?.code))
    throw new ApiError('This email already has a Supabase account. Ask the employee to sign in or use Forgot password.',409);
  if (!result.ok || !user?.id || user.email?.toLowerCase() !== email)
    throw new ApiError('Could not confirm the invitation. Check Supabase email delivery settings and the account address.',502);
  const { accountEvent } = await import('./online-store');
  await accountEvent({ id:user.id, email, name:'' }, 'invite', actorId);
}

async function finishPassword(body: Record<string,unknown>) {
  const { type, tokenHash, password } = body;
  if ((type !== 'invite' && type !== 'recovery') || typeof tokenHash !== 'string' ||
    !/^[a-zA-Z0-9_-]{24,256}$/.test(tokenHash)) throw new ApiError('Open the latest HORTE email link.');
  if (typeof password !== 'string' || password.length < 10 || password.length > 256)
    throw new ApiError('Use a password of 10–256 characters.');
  const result = await authRequest('verify', undefined, {type,token_hash:tokenHash});
  const session = await result.json().catch(() => null);
  if (!result.ok || !session?.access_token) throw new ApiError('This link is invalid or expired. Request a new email.',400);
  try {
    const user = verified(session.user);
    const {checkOnlineAccess} = await import('./online-store');
    await checkOnlineAccess(user);
    const saved = await authRequest('user',session.access_token,{password});
    if (!saved.ok) throw new ApiError('Password could not be saved. Request a fresh reset link and choose a different password.');
  } finally {
    await authRequest('logout?scope=local',session.access_token,{}).catch(() => undefined);
  }
  return response({ok:true});
}

export async function onlineIdentity(request: Request): Promise<AuthUser | null> {
  const session = readSession(request);
  if (!session || session.expiresAt <= Date.now()) return null;
  const result = await authRequest('user', session.token);
  if ([400, 401, 403, 404].includes(result.status)) return null;
  if (!result.ok) throw new ApiError('Unable to confirm your session. Please retry.', 503);
  const user = await result.json().catch(() => null);
  if (!user) throw new ApiError('Unable to confirm your session. Please retry.', 503);
  return { ...verified(user), signedInAt:session.issued };
}

export async function onlineAuthAction(request: Request, body: Record<string, unknown>) {
  if (body.action === 'finishPassword') return finishPassword(body);
  if (body.action === 'recover') {
    if (typeof body.email !== 'string' || body.email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email.trim()))
      throw new ApiError('Enter a valid email address.');
    const result = await authRequest('recover',undefined,{email:body.email.trim().toLowerCase()});
    if (result.status >= 500) throw new ApiError('Email delivery is unavailable. Please try later.',503);
    // Identical response for unknown addresses and account-specific limits.
    return response({ok:true});
  }
  if (body.action === 'activity') {
    const session = readSession(request);
    const now = Date.now();
    if (!session || session.expiresAt <= now || sessionId(session.token) !== body.session)
      throw new ApiError('Sign in again.', 401);
    // No Supabase query on input. Every protected API still checks the user and their estate role.
    return sessionResponse(session.token, session.limit, Math.max(session.expiresAt, activityDeadline(body.elapsed, now)),session.issued);
  }
  if (body.action === 'logout') {
    const token = readSession(request)?.token;
    if (body.session !== undefined && (!token || sessionId(token) !== body.session)) return response({ok:true});
    if (token) await authRequest('logout?scope=local', token, {}).catch(() => undefined);
    return sessionResponse();
  }
  if (body.action !== 'login') throw new ApiError('Online accounts are managed in Supabase.', 403);
  if (typeof body.email !== 'string' || !body.email.trim() || body.email.length > 254 ||
      typeof body.password !== 'string' || !body.password || body.password.length > 256)
    throw new ApiError('Enter your email and password.');
  const result = await authRequest('token?grant_type=password', undefined, {
    email: body.email.trim().toLowerCase(), password: body.password,
  });
  if (result.status === 429) throw new ApiError('Too many attempts. Please wait before signing in again.', 429);
  if (result.status >= 500) throw new ApiError('Sign-in is temporarily unavailable.', 503);
  if (!result.ok) throw new ApiError('Check your email and password and confirm your email address.', 401);
  const session = await result.json() as { access_token: string; expires_in: number; user: SupabaseUser };
  const user = verified(session.user);
  if (!session.access_token || !tokenPattern.test(session.access_token) || !(session.expires_in > 0))
    throw new ApiError('The sign-in service returned an invalid session.', 503);
  const { accountEvent } = await import('./online-store');
  await accountEvent(user,'login',user.id);
  return sessionResponse(session.access_token, Date.now() + Math.floor(session.expires_in * 1000));
}
