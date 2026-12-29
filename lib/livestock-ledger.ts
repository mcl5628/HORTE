import type { LivestockEntry } from './livestock';

// Corrections void the original stock movement and any departure exemption.
// Keep every original entry in the audit history, including money receipts.
export function stockEntries(entries: LivestockEntry[]) {
  const voided = new Set(entries.filter(e => e.kind === 'reversal' && e.status === 'approved').map(e => e.saleId!));
  return voided.size ? entries.filter(e => !voided.has(e.id) && !(e.departureId && voided.has(e.departureId))) : entries;
}

export function reversalFor(entries: LivestockEntry[], saleId: string) {
  return entries.find(e => e.kind === 'reversal' && e.status !== 'rejected' && e.saleId === saleId);
}

export function checkIssue(entries: LivestockEntry[], item: LivestockEntry) {
  if (item.kind !== 'use' && item.kind !== 'loss') return;
  const key = (s = '') => s.trim().toLowerCase().replace(/\s+/g,' ');
  if (entries.some(e => e.id !== item.id && e.status !== 'rejected' && e.kind === item.kind &&
      e.date === item.date && e.product === item.product && e.animalId === item.animalId &&
      e.quantity === item.quantity && key(e.bookLine) === key(item.bookLine) &&
      (item.bookLine || key(e.note) === key(item.note))))
    throw Error('Matching estate use or loss already recorded. For a separate movement enter a different book line.');
}
