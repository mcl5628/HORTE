import { estate, visibleState, response, failure, mutate } from '@/lib/server';
import { hostedEstate, localSessionHeaders } from '@/lib/auth';
import { onlineSessionHeaders } from '@/lib/online-auth';
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export async function GET(request: Request) {
  try {
    const data = await estate(request);
    const result = response({ ...data, state: visibleState(data.state, data.actor) });
    return hostedEstate() ? onlineSessionHeaders(request, result) : localSessionHeaders(request, result);
  } catch (error) { return failure(error); }
}
export async function POST(request: Request) { try { return await mutate(request); } catch (error) { return failure(error); } }

