import type { AuthUser } from './auth';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { ApiError, response } from './http';
import { activityDeadline, IDLE_MS } from './session-timeout';
import { sessionHeaders, sessionId } from './session-response';

const cookie = '__Host-horte_access';
const tokenPattern = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
type SupabaseUser = { id: string; email?: string; email_confirmed_at?: string; is_anonymous?: boolean;
  factors?: {id:string;factor_type:string;status:string}[] };
const totp = (user:SupabaseUser) => user.factors?.find(f=>f.factor_type==='totp' && f.status==='verified');

export function authConfigured() {
  return Boolean(process.env.HORTE_DATABASE_URL && process.env.HORTE_SUPABASE_PUBLISHABLE_KEY);
}

export function invitationsConfigured() {
  return !!process.env.HORTE_SUPABASE_SECRET_KEY?.startsWith('sb_secret_');
}

async function authRequest(path: string, token?: string, body?: object, method?: string) {
  const key = path === 'invite' || path.startsWith('admin/') ? process.env.HORTE_SUPABASE_SECRET_KEY : process.env.HORTE_SUPABASE_PUBLISHABLE_KEY;
  const project = process.env.HORTE_DATABASE_URL?.match(/^postgres(?:ql)?:\/\/horte_app\.([a-z0-9]+):/)?.[1];
  if (!project || !key) throw new ApiError('Online sign-in is not configured.', 503);
  try {
    return await fetch('https://' + project + '.supabase.co/auth/v1/' + path, {
      method: method ?? (path === 'user' && body ? 'PUT' : body ? 'POST' : 'GET'), redirect: 'error', cache: 'no-store',
      headers: { apikey: key, 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) },
      body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(12000),
    });
  } catch { throw new ApiError('Sign-in is temporarily unavailable. Please retry.', 503); }
}

export async function adminPassword(id: string, email: string, password: string, provision: boolean) {
  if (!invitationsConfigured() || !/^[a-zA-Z0-9_-]+$/.test(id)) throw new ApiError('Account setup unavailable.',503);
  const path = 'admin/users/' + id;
  const current = await authRequest(path);
  const matches = (user?:SupabaseUser) => user?.id === id && user.email?.toLowerCase() === email;
  const create = provision && current.status === 404;
  if (!create && (!current.ok || !matches(await current.json().catch(()=>null))))
    throw new ApiError('Login identity could not be verified. The account remains suspended.',409);
  const result = create
    ? await authRequest('admin/users',undefined,{id,email,password,email_confirm:true})
    : await authRequest(path,undefined,{password,email_confirm:true},'PUT');
  if (!result.ok || !matches(await result.json().catch(()=>null)))
    throw new ApiError('Supabase could not set this password. Access is suspended. Check the email and retry with a unique password.',409);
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
    const {checkOnlineAccess,isDirectorLogin,loginSeat} = await import('./online-store');
    if (type === 'recovery' ? !await isDirectorLogin(user.email,user.id) : (await loginSeat(user.email))?.assignedAt)
      throw new ApiError('Ask the director for a new temporary password.',403);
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
  if (totp(user)) {
    // Supabase already validated this exact token above. Refuse older password-only sessions.
    let level:unknown;
    try {level=JSON.parse(Buffer.from(session.token.split('.')[1],'base64url').toString('utf8')).aal;} catch {return null;}
    if (level !== 'aal2') throw new ApiError('Verify your sign-in with the authenticator.',403);
  }
  return { ...verified(user), signedInAt:session.issued };
}

async function verifyCode(token:string, factorId:string, code:unknown) {
  if (!/^[a-zA-Z0-9_-]+$/.test(factorId) || typeof code !== 'string' || !/^\d{6}$/.test(code))
    throw new ApiError('Enter a six-digit authenticator code.');
  const path='factors/'+factorId;
  const challenge=await authRequest(path+'/challenge',token,{});
  const id=challenge.ok && (await challenge.json()).id;
  if(!id) throw new ApiError('Could not start verification. Please retry.',503);
  const result=await authRequest(path+'/verify',token,{challenge_id:id,code});
  if(!result.ok) throw new ApiError('Invalid or expired code. Try the next code from your authenticator.',401);
  const session=await result.json();
  if (!tokenPattern.test(session.access_token) || !(session.expires_in>0)) throw new ApiError('Invalid verification response.',503);
  return sessionResponse(session.access_token,Date.now()+session.expires_in*1000);
}

// Called only after the account route has verified estate ownership.
export async function directorFactor(request:Request, body?: Record<string,unknown>) {
  const session=readSession(request);
  if(!session || session.expiresAt<=Date.now()) throw new ApiError('Sign in again.',401);
  const result=await authRequest('user',session.token);
  if(!result.ok) throw new ApiError('Sign in again.',401);
  const user:SupabaseUser=await result.json();
  if(!body) return !!totp(user);
  if(totp(user)) throw new ApiError('Authenticator already connected.',409);
  if(body.action==='verifyFactor' && typeof body.factorId==='string')
    return verifyCode(session.token,body.factorId,body.code);
  if(body.action!=='enrollFactor' || typeof body.password!=='string') throw new ApiError('Confirm your current password.');
  const reauth=await authRequest('token?grant_type=password',undefined,{email:user.email,password:body.password});
  if(!reauth.ok || (await reauth.json()).user?.id!==user.id) throw new ApiError('Check your current password.',403);
  const enrollment=await authRequest('factors',session.token,{factor_type:'totp',issuer:'HORTE'});
  const data=enrollment.ok && await enrollment.json();
  if(!data?.totp?.secret || !data.id) throw new ApiError('Unable to start authenticator setup. Check Supabase MFA settings.',503);
  return response({factorId:data.id,secret:data.totp.secret});
}

export async function onlineAuthAction(request: Request, body: Record<string, unknown>) {
  if (body.action === 'finishPassword') return finishPassword(body);
  if (body.action === 'recover') {
    if (typeof body.email !== 'string' || body.email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email.trim()))
      throw new ApiError('Enter a valid email address.');
    const email = body.email.trim().toLowerCase();
    if (!await (await import('./online-store')).isDirectorLogin(email)) return response({ok:true});
    const result = await authRequest('recover',undefined,{email});
    if (result.status >= 500) throw new ApiError('Email delivery is unavailable. Please try later.',503);
    // Identical response for unknown addresses and account-specific limits.
    return response({ok:true});
  }
  if (body.action === 'activity') {
    const session = readSession(request);
    const now = Date.now();
    if (!session || session.expiresAt <= now || sessionId(session.token) !== body.session)
      throw new ApiError('Sign in again.', 401);
    const user=await onlineIdentity(request);
    if(!user) throw new ApiError('Sign in again.',401);
    await (await import('./online-store')).checkOnlineAccess(user);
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
  const started = Date.now();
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
  const { accountEvent,loginSeat,checkOnlineAccess } = await import('./online-store');
  const seat = await loginSeat(user.email);
  if (seat?.assignedAt && (!seat.active || seat.loginId !== user.id || (seat.accessSince ?? 0) > started))
    throw new ApiError('Account access changed. Contact the director.',403);
  if (seat?.temporaryUntil) {
    if (Date.now() >= seat.temporaryUntil) throw new ApiError('Temporary password expired. Ask the director for another.',403);
    if (!body.newPassword) return response({changeRequired:true});
    if (body.newPassword === body.password) throw new ApiError('Choose a different personal password.');
    const {activateSeat} = await import('./managed-accounts');
    await activateSeat(user.id,seat,body.newPassword);
    return response({passwordChanged:true});
  }
  await checkOnlineAccess({...user,signedInAt:started});
  const factor=totp(session.user);
  if (factor) {
    if (!body.code) return response({factorRequired:true});
    const verifiedSession=await verifyCode(session.access_token,factor.id,body.code);
    await accountEvent(user,'login',user.id);
    return verifiedSession;
  }
  await accountEvent(user,'login',user.id);
  return sessionResponse(session.access_token, Date.now() + Math.floor(session.expires_in * 1000), Date.now()+IDLE_MS, started);
}
