import { writeFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { getDatabase } from '@/lib/local-store';
import { ApiError, estate, checkOrigin, response, failure } from '@/lib/server';
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export async function POST(request: Request) {
  try {
    checkOrigin(request);
    const { actor } = await estate(request);
    if (actor.online) throw new ApiError('Private online receipt storage is not yet connected.', 503);
    if (!actor.roles.includes('clerk') && !actor.roles.includes('director')) throw new ApiError('Receipt uploads require clerk access.', 403);
    if (Number(request.headers.get('content-length')) > 11 * 1024 * 1024) throw new ApiError('Choose a file no larger than 10 MB.', 413);
    const data = await request.formData(); const file = data.get('file');
    if (actor.roles.includes('director') && data.get('purpose') !== 'transfer') throw new ApiError('Director uploads are limited to Mobile Money evidence.', 403);
    if (!(file instanceof File)) throw new ApiError('Choose a receipt image or PDF.');
    if (!['image/jpeg', 'image/png', 'image/webp', 'application/pdf'].includes(file.type)) throw new ApiError('Use a JPG, PNG, WebP image or PDF.');
    if (file.size > 10 * 1024 * 1024 || file.size === 0) throw new ApiError('Choose a file between 1 byte and 10 MB.');
    const id = crypto.randomUUID(), db = getDatabase(), key = id;
    const filename = file.name.replace(/[^a-zA-Z0-9._ -]/g, '_').slice(0, 150) || 'receipt';
    const destination = join(db.directory, 'uploads', key);
    await writeFile(destination, Buffer.from(await file.arrayBuffer()), { flag: 'wx', mode: 0o600 });
    try { await db.prepare('INSERT INTO attachments (id, object_key, filename, content_type, size_bytes, uploaded_by) VALUES (?, ?, ?, ?, ?, ?)').bind(id, key, filename, file.type, file.size, actor.id).run(); }
    catch (error) { await unlink(destination).catch(() => {}); throw error; }
    return response({ id, filename });
  } catch (error) { return failure(error); }
}

