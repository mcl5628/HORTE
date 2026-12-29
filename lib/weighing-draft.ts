import type { Actor } from './types';

export type WeighingDraft = { weights: Record<string, string>; source: string };
type StoredDraft = { draft: WeighingDraft; temporary: boolean };

// Keep edits across register tabs even when the browser blocks local storage.
const temporary = new Map<string, WeighingDraft | null>();
function draftKey(actor: Actor, date: string) {
  return `horte:leaf-draft:v1:${actor.online ? 'online' : 'local'}:${actor.id}:${date}`;
}

export function readWeighingDraft(actor: Actor, date: string): StoredDraft | undefined {
  if (typeof window === 'undefined' || !actor.roles.includes('clerk')) return;
  const key = draftKey(actor, date);
  if (temporary.has(key)) {
    const draft = temporary.get(key);
    return draft ? { draft, temporary: true } : undefined;
  }
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return;
    const draft = JSON.parse(raw);
    if (typeof draft?.source !== 'string' || !draft.weights || typeof draft.weights !== 'object'
      || Array.isArray(draft.weights) || Object.values(draft.weights).some(v => typeof v !== 'string')) return;
    return { draft, temporary: false };
  } catch {
    return;
  }
}

export function writeWeighingDraft(actor: Actor, date: string, draft: WeighingDraft | null) {
  if (!actor.roles.includes('clerk')) return false;
  const key = draftKey(actor, date);
  try {
    if (draft) window.localStorage.setItem(key, JSON.stringify(draft));
    else window.localStorage.removeItem(key);
    temporary.delete(key);
    return true;
  } catch {
    temporary.set(key, draft);
    return false;
  }
}
