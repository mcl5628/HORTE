import { sessionUser, setupRequired, setup, login, logout, changePassword } from '@/lib/auth';
import { ApiError, checkOrigin, response, failure } from '@/lib/http';
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export async function GET(request: Request) {
  try { return response({ setupRequired: setupRequired(), user: sessionUser(request) }); }
  catch (error) { return failure(error); }
}
export async function POST(request: Request) {
  try {
    checkOrigin(request);
    const body = await request.json() as Record<string, unknown>;
    if (body.action === 'setup') return await setup(request, body);
    if (body.action === 'login') return await login(request, body);
    if (body.action === 'logout') return logout(request);
    if (body.action === 'changePassword') return await changePassword(request, body);
    throw new ApiError('Choose a valid account action.');
  } catch (error) { return failure(error); }
}
