import { accounts, setAccountPassword } from '@/lib/auth';
import { estate, response, failure, checkOrigin } from '@/lib/server';
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export async function GET(request: Request) {
  try { const { actor } = await estate(request); return response({ accounts: accounts(actor) }); }
  catch (error) { return failure(error); }
}
export async function POST(request: Request) {
  try {
    checkOrigin(request);
    const { actor } = await estate(request);
    await setAccountPassword(actor, await request.json() as Record<string, unknown>);
    return response({ ok: true });
  } catch (error) { return failure(error); }
}
