import type { AuthUser } from './auth';
import { ApiError, response } from './http';

const cookie = '__Host-horte_access';
const tokenPattern = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
type SupabaseUser = { id: string; email?: string; email_confirmed_at?: string; is_anonymous?: boolean };

export function authConfigured() {
  return Boolean(process.env.HORTE_DATABASE_URL && process.env.HORTE_SUPABASE_PUBLISHABLE_KEY);
}

async function authRequest(path: string, token?: string, body?: object) {
  const key = process.env.HORTE_SUPABASE_PUBLISHABLE_KEY;
  const project = process.env.HORTE_DATABASE_URL?.match(/^postgres(?:ql)?:\/\/horte_app\.([a-z0-9]+):/)?.[1];
  if (!project || !key) throw new ApiError('Online sign-in is not configured.', 503);
  try {
    return await fetch('https://' + project + '.supabase.co/auth/v1/' + path, {
      method: body ? 'POST' : 'GET', redirect: 'error', cache: 'no-store',
      headers: { apikey: key, 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) },
      body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(12000),
    });
  } catch { throw new ApiError('Sign-in is temporarily unavailable. Please retry.', 503); }
}

function accessToken(request: Request) {
  const tokens = (request.headers.get('cookie') || '').split(';').map(v => v.trim())
    .filter(v => v.startsWith(cookie + '=')).map(v => v.slice(cookie.length + 1));
  return tokens.length === 1 && tokenPattern.test(tokens[0]) ? tokens[0] : null;
}

function sessionResponse(token = '', seconds = 0) {
  const res = response({ ok: true });
  res.headers.set('Set-Cookie', cookie + '=' + token + '; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=' + seconds);
  return res;
}

// Supabase verifies the identity. Only the estate owner ID and director-assigned
// membership records can confer access. Never take roles from user metadata.
function verified(user?: SupabaseUser): AuthUser {
  if (!user?.id || !user.email || !user.email_confirmed_at || user.is_anonymous)
    throw new ApiError('Use a confirmed email account to sign in.', 403);
  return { id: user.id, email: user.email.toLowerCase(), name: user.email.split('@')[0] };
}

export async function onlineIdentity(request: Request): Promise<AuthUser | null> {
  const token = accessToken(request);
  if (!token) return null;
  const result = await authRequest('user', token);
  if ([400, 401, 403, 404].includes(result.status)) return null;
  if (!result.ok) throw new ApiError('Unable to confirm your session. Please retry.', 503);
  const user = await result.json().catch(() => null);
  if (!user) throw new ApiError('Unable to confirm your session. Please retry.', 503);
  return verified(user);
}

export async function onlineAuthAction(request: Request, body: Record<string, unknown>) {
  if (body.action === 'logout') {
    const token = accessToken(request);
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
  const { checkOnlineAccess } = await import('./online-store');
  await checkOnlineAccess(user);
  return sessionResponse(session.access_token, Math.floor(session.expires_in));
}
