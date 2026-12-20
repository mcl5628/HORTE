import { hostedEstate, sessionUser, setupRequired, setup, login, logout, changePassword, localActivity } from '@/lib/auth';
import { authConfigured, onlineAuthAction, onlineIdentity } from '@/lib/online-auth';
import { ApiError, checkOrigin, response, failure } from '@/lib/http';
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export async function GET(request: Request) {
  if (hostedEstate()) {
    try {
      const { verifySupabase } = await import('@/lib/supabase-db');
      await verifySupabase();
      if (!authConfigured()) return response({ setupRequired: false, user: null, activationPending: true });
      const user = await onlineIdentity(request);
      if (user) await (await import('@/lib/online-store')).checkOnlineAccess(user);
      return response({ setupRequired: false, user, online: true });
    } catch (error) {
      if (error instanceof ApiError && error.status === 403) return response({ setupRequired: false, user: null, online: true });
      return response({ error: 'The estate database is unavailable. Please try again later.' }, 503);
    }
  }
  try { return response({ setupRequired: setupRequired(), user: sessionUser(request) }); }
  catch (error) { return failure(error); }
}
export async function POST(request: Request) {
  try {
    checkOrigin(request);
    const body = await request.json() as Record<string, unknown>;
    if (hostedEstate()) return await onlineAuthAction(request, body);
    if (body.action === 'setup') return await setup(request, body);
    if (body.action === 'login') return await login(request, body);
    if (body.action === 'activity') return localActivity(request, body);
    if (body.action === 'logout') return logout(request, body.session);
    if (body.action === 'changePassword') return await changePassword(request, body);
    throw new ApiError('Choose a valid account action.');
  } catch (error) {
    if (hostedEstate() && !(error instanceof ApiError))
      return response({ error: 'Online sign-in could not be completed. Please retry.' }, 503);
    return failure(error);
  }
}
