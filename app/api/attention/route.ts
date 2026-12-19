import { buildAttention, buildApprovedBalances } from '@/lib/attention';
import { previousWeekDrafts } from '@/lib/drafts';
import { estate, visibleState, response, failure } from '@/lib/server';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: Request) {
  try {
    const { state, actor } = await estate(request);
    const now = new Date();
    const visible = visibleState(state, actor);
    return response({ actorId: actor.id, serverNow: now.toISOString(), items: buildAttention(visible, actor, now), drafts: previousWeekDrafts(visible, actor, now), approvedBalances: buildApprovedBalances(visible, actor, now) });
  } catch (error) { return failure(error); }
}
