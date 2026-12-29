import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { getDatabase } from '@/lib/local-store';
import { ApiError, estate, failure } from '@/lib/server';
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { actor } = await estate(request);
    if (actor.online) throw new ApiError('Private online receipt storage is not yet connected.', 503);
    if (!actor.roles.some(r => ['director', 'manager', 'clerk'].includes(r))) throw new ApiError('This evidence is limited to estate management.', 403);
    const { id } = await context.params;
    const db = getDatabase();
    const metadata = await db.prepare('SELECT * FROM attachments WHERE id = ?').bind(id).first<{ object_key: string; filename: string; content_type: string; size_bytes: number }>();
    if (!metadata) throw new ApiError('This attachment was not found.', 404);
    if (!/^[a-f0-9-]{36}$/.test(metadata.object_key)) throw new ApiError('The attachment is unavailable.', 404);
    const file = await readFile(join(db.directory, 'uploads', metadata.object_key)).catch(() => null);
    if (!file || file.length !== metadata.size_bytes) throw new ApiError('The attachment is unavailable or incomplete.', 404);
    return new Response(new Uint8Array(file), { headers: { 'Content-Type': metadata.content_type, 'Content-Disposition': `inline; filename="${metadata.filename}"`, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox" } });
  } catch (error) { return failure(error); }
}

