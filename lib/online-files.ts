import { ApiError, response } from './http';
import { onlineFile, recordOnlineFile, type OnlineFile } from './online-store';
import type { Actor } from './types';

const bucket = 'horte-evidence';
const limit = 10 * 1024 * 1024;
const types = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const unavailable = () => new ApiError('Private file storage is unavailable. Please retry or keep the original and record its reference.', 503);
const missing = () => new ApiError('The attachment is missing or incomplete. Upload the original again.', 404);

function storageOrigin() {
  const project = process.env.HORTE_DATABASE_URL?.match(/^postgres(?:ql)?:\/\/horte_app\.([a-z0-9]+):/)?.[1];
  if (!project) throw unavailable();
  return 'https://' + project + '.supabase.co/storage/v1';
}

// Service credentials never leave this server. Only request server-generated paths.
async function storage(path: string, init: RequestInit = {}) {
  const key = process.env.HORTE_SUPABASE_SECRET_KEY;
  if (!key?.startsWith('sb_secret_')) throw unavailable();
  try {
    return await fetch(storageOrigin() + path, {
      ...init, headers: { apikey: key, ...(init.body ? { 'Content-Type': 'application/json' } : {}), ...init.headers },
      cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(30000),
    });
  } catch { throw unavailable(); }
}

async function ensureBucket() {
  const get = () => storage('/bucket/' + bucket);
  let r = await get();
  if (!r.ok) {
    const err = await r.json().catch(() => null);
    if (r.status !== 404 && String(err?.statusCode) !== '404' && err?.error !== 'NoSuchBucket') throw unavailable();
    // Concurrent first uploads can race. Re-read and validate the resulting bucket in either case.
    await storage('/bucket', { method: 'POST', body: JSON.stringify({
      id: bucket, name: bucket, public: false, file_size_limit: limit, allowed_mime_types: types,
    }) });
    r = await get();
  }
  const b = r.ok && await r.json().catch(() => null);
  if (!b || b.id !== bucket || b.public !== false || Number(b.file_size_limit) !== limit ||
      !Array.isArray(b.allowed_mime_types) || b.allowed_mime_types.length !== types.length ||
      !types.every(type => b.allowed_mime_types.includes(type))) throw unavailable();
}

function objectKey(purpose: 'transfer' | 'receipt', actor: string, id: string) {
  if (!uuid.test(id) || !/^[a-zA-Z0-9_-]+$/.test(actor)) throw missing();
  return purpose + '/' + actor + '/' + id;
}
function validMetadata(file: OnlineFile) {
  const purpose = file.object_key.startsWith('transfer/') ? 'transfer' : 'receipt';
  if (file.object_key !== objectKey(purpose, file.uploaded_by, file.id) || !types.includes(file.content_type)
      || !Number.isSafeInteger(file.size_bytes) || file.size_bytes < 1 || file.size_bytes > limit) throw missing();
}
function matchesType(bytes: Uint8Array, type: string) {
  const starts = (signature: number[]) => signature.every((value, i) => bytes[i] === value);
  if (type === 'image/jpeg') return starts([255,216,255]);
  if (type === 'image/png') return starts([137,80,78,71,13,10,26,10]);
  if (type === 'image/webp') return starts([82,73,70,70]) && Buffer.from(bytes.slice(8,12)).toString('ascii') === 'WEBP';
  return type === 'application/pdf' && starts([37,80,68,70,45]);
}

async function readObject(file: OnlineFile, preview = false) {
  validMetadata(file);
  const result = await storage('/object/authenticated/' + bucket + '/' + file.object_key,
    preview ? { headers: { Range: 'bytes=0-11' } } : {});
  const size = result.status === 206 ? result.headers.get('content-range')?.split('/')[1] : result.headers.get('content-length');
  if (!result.ok || !result.body || (!preview && result.status !== 200) || Number(size) !== file.size_bytes ||
      result.headers.get('content-type')?.split(';')[0] !== file.content_type) {
    await result.body?.cancel().catch(() => {});
    if (result.status >= 500 || result.status === 401 || result.status === 403) throw unavailable();
    throw missing();
  }
  return result;
}

export async function uploadOnline(request: Request, actor: Actor) {
  if (!request.headers.get('content-type')?.startsWith('application/json') ||
      Number(request.headers.get('content-length')) > 4096) throw new ApiError('Choose a file and try again.');
  const data = await request.json().catch(() => null);
  const purpose = actor.roles.includes('director') ? 'transfer' : 'receipt';
  if (data?.purpose !== purpose) throw new ApiError('Use your assigned role to attach this evidence.', 403);
  if (!types.includes(data.type) || typeof data.name !== 'string' || !Number.isSafeInteger(data.size)
    || data.size <= 0 || data.size > limit) throw new ApiError('Choose a JPG, PNG, WebP or PDF up to 10 MB.');
  if (data.action === 'prepare') {
    const id = crypto.randomUUID();
    const path = '/object/upload/sign/' + bucket + '/' + objectKey(purpose, actor.id, id);
    await ensureBucket();
    const signed = await storage(path, { method: 'POST', headers: { 'x-upsert': 'false' }, body: '{}' });
    const result = signed.ok && await signed.json().catch(() => null);
    if (!result?.url) throw unavailable();
    const token = new URL(result.url, storageOrigin()).searchParams.get('token');
    if (!token) throw unavailable();
    return response({ id, uploadUrl: storageOrigin() + path + '?token=' + encodeURIComponent(token) });
  }
  if (data.action !== 'finish' || typeof data.id !== 'string') throw new ApiError('Invalid upload request.');
  const file: OnlineFile = {
    id: data.id, object_key: objectKey(purpose, actor.id, data.id), uploaded_by: actor.id,
    filename: data.name.replace(/[^a-zA-Z0-9._ -]/g, '_').slice(0,150) || 'receipt',
    content_type: data.type, size_bytes: data.size,
  };
  const verified = await readObject(file, true);
  const bytes = new Uint8Array(await verified.arrayBuffer());
  if (!matchesType(bytes, file.content_type)) throw new ApiError('The file contents do not match the selected format.');
  const saved = await recordOnlineFile(file);
  return response({ id: saved.id, filename: saved.filename });
}

export async function checkOnlineFile(id: string, userId: string, retained: boolean, transfer: boolean) {
  const file = await onlineFile(id);
  if (!file || (!retained && file.uploaded_by !== userId) || !file.object_key.startsWith(transfer ? 'transfer/' : 'receipt/'))
    throw new ApiError('Upload the evidence from your own account.');
  const result = await readObject(file, true);
  await result.body?.cancel();
}

export async function downloadOnline(id: string) {
  const file = await onlineFile(id);
  if (!file) throw missing();
  const result = await readObject(file);
  return new Response(result.body, { headers: {
    'Content-Type': file.content_type, 'Content-Disposition': 'inline; filename="' + file.filename.replace(/[^a-zA-Z0-9._ -]/g, '_') + '"',
    'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox",
  } });
}
