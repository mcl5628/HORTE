export async function uploadFile(file: File, purpose?: 'transfer') {
  const body = new FormData(); body.set('file', file); if (purpose) body.set('purpose', purpose);
  const res = await fetch('/api/files', { method: 'POST', body });
  const data = await res.json() as { error?: string; id?: string }; if (!res.ok || !data.id) throw new Error(data.error || 'Upload failed. Please try again.'); return data.id;
}
export const attachmentUrl = (id: string) => `/api/files/${encodeURIComponent(id)}`;

