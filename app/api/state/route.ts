import { estate, visibleState, response, failure, mutate } from '@/lib/server';
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export async function GET(request: Request) { try { const data = await estate(request); return response({ ...data, state: visibleState(data.state, data.actor) }); } catch (error) { return failure(error); } }
export async function POST(request: Request) { try { return await mutate(request); } catch (error) { return failure(error); } }

