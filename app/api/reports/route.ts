import { estate, visibleState, response, failure } from '@/lib/server';
import { farmReport, reportPeriod } from '@/lib/farm-report';
import { casualClock } from '@/lib/casual-register';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

// GET only. The session determines scope. Never accept a role or team from the browser.
export async function GET(request: Request) {
  try {
    const { state, actor, revision } = await estate(request);
    const query = new URL(request.url).searchParams;
    const now = new Date();
    const { from, to } = reportPeriod(
      query.get('period') ?? 'month',
      casualClock(now).today,
      query.get('from') ?? '',
      query.get('to') ?? '',
    );
    const report = farmReport(visibleState(state, actor), actor, from, to, now);
    return response({ report, revision });
  } catch (error) {
    return failure(error);
  }
}
