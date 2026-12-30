import { hostedEstate, accounts, setAccountPassword } from '@/lib/auth';
import { estate, response, failure, checkOrigin } from '@/lib/server';
import { ApiError } from '@/lib/http';
import { hasSeat } from '@/lib/account-access';
import { directorFactor, invitationsConfigured, inviteEmployee } from '@/lib/online-auth';
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export async function GET(request: Request) {
  try {
    const { actor } = await estate(request);
    if (!actor.isOwner) throw new ApiError('Only the director can review accounts.',403);
    if (hostedEstate()) {
      const { accountHistory } = await import('@/lib/online-store');
      return response({ invitations:invitationsConfigured(), history:await accountHistory(), authenticator:await directorFactor(request) });
    }
    return response({ accounts: accounts(actor) });
  }
  catch (error) { return failure(error); }
}
export async function POST(request: Request) {
  try {
    checkOrigin(request);
    const { actor, state } = await estate(request);
    if (!actor.isOwner) throw new ApiError('Only the director can manage accounts.',403);
    const data = await request.json() as Record<string,unknown>;
    if (hostedEstate()) {
      const email = typeof data.email === 'string' ? data.email.trim().toLowerCase() : '';
      if (data.action==='enrollFactor' || data.action==='verifyFactor') {
        const verified=await directorFactor(request,data);
        if(verified instanceof Response) return verified;
        throw new ApiError('Unable to verify this factor.');
      }
      if (['assign','replace','reset','suspend','logout'].includes(String(data.action))) {
        const { manageSeat } = await import('@/lib/managed-accounts');
        await manageSeat(actor,data);
        return response({ok:true});
      }
      if (state.members.some(m=>m.email===email && m.assignedAt)) throw new ApiError('Use the director password controls for this account.');
      if (data.action !== 'invite' || email === actor.email || !hasSeat(state.members,email))
        throw new ApiError('First assign one active manager or clerk in Estate settings.',400);
      await inviteEmployee(email,actor.id);
    } else await setAccountPassword(actor, data);
    return response({ ok: true });
  } catch (error) { return failure(error); }
}
