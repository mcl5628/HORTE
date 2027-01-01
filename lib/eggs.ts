import { mondayOf, number } from './format';
import { stockEntries } from './livestock-ledger';
import type { LivestockEntry } from './livestock';

export const EGGS_PER_TRAY = 30;

// Keep one stock unit across production, whole-tray sales and individual losses.
export function eggCount(trays: number, loose: number) {
  const total = trays * EGGS_PER_TRAY + loose;
  if (!Number.isSafeInteger(trays) || trays < 0 || !Number.isSafeInteger(loose) ||
    loose < 0 || loose >= EGGS_PER_TRAY || !Number.isSafeInteger(total))
    throw new Error('Enter whole trays and 0 to ' + (EGGS_PER_TRAY - 1) + ' loose eggs.');
  return total;
}

export function eggLabel(count: number, showTotal = true) {
  const eggs = number(count, 3) + (count === 1 ? ' egg' : ' eggs');
  if (count < EGGS_PER_TRAY || !Number.isInteger(count)) return eggs;
  const trays = Math.floor(count / EGGS_PER_TRAY);
  const loose = count % EGGS_PER_TRAY;
  return number(trays) + (trays === 1 ? ' tray' : ' trays') +
    (loose ? ' + ' + loose + ' loose' : '') + (showTotal ? ' (' + eggs + ')' : '');
}

// Rebuild the carry from approved movements. A late approval or correction
// changes the balance once without needing a second Monday opening entry.
export function eggStockThrough(entries: LivestockEntry[], day: string) {
  const start = mondayOf(day);
  let carried = 0, opening = 0, collected = 0, sold = 0, used = 0, lost = 0;
  for (const e of stockEntries(entries)) {
    if (e.product !== 'eggs' || e.status !== 'approved' || !e.quantity || e.date > day) continue;
    if (e.date < start) {
      carried += ['sale', 'use', 'loss'].includes(e.kind) ? -e.quantity : e.quantity;
      continue;
    }
    switch (e.kind) {
      case 'opening': opening += e.quantity; break;
      case 'production': collected += e.quantity; break;
      case 'sale': sold += e.quantity; break;
      case 'use': used += e.quantity; break;
      case 'loss': lost += e.quantity; break;
    }
  }
  const stock = carried + opening + collected - sold - used - lost;
  return { start, carried, opening, collected, sold, used, lost, stock,
    trays: Math.floor(stock / EGGS_PER_TRAY), loose: stock % EGGS_PER_TRAY };
}
