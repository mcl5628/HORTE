export async function uploadFile(file: File, purpose?: 'transfer', online = false) {
  if (online) {
    if (!file.size || file.size > 10 * 1024 * 1024) throw new Error('Choose a file between 1 byte and 10 MB.');
    const details = { name: file.name, size: file.size, type: file.type, purpose: purpose || 'receipt' };
    const step = async (action: 'prepare' | 'finish', id?: string) => {
      const res = await fetch('/api/files', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, id, ...details }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.id) throw new Error(data?.error || 'Could not verify the upload. Please retry.');
      return data as { id: string; uploadUrl?: string };
    };
    const prepared = await step('prepare');
    if (!prepared.uploadUrl) throw new Error('Could not prepare a private upload.');
    const sent = await fetch(prepared.uploadUrl, {
      method: 'PUT', body: file, headers: { 'Content-Type': file.type, 'Cache-Control': 'max-age=0' },
      credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error', signal: AbortSignal.timeout(90000),
    });
    if (!sent.ok) throw new Error('The file did not upload. Check your connection and try again.');
    return (await step('finish', prepared.id)).id;
  }
  const body = new FormData(); body.set('file', file); if (purpose) body.set('purpose', purpose);
  const res = await fetch('/api/files', { method: 'POST', body });
  const data = await res.json() as { error?: string; id?: string }; if (!res.ok || !data.id) throw new Error(data.error || 'Upload failed. Please try again.'); return data.id;
}
export const attachmentUrl = (id: string) => `/api/files/${encodeURIComponent(id)}`;

