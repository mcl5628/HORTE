import { addDays } from './format';
import { transactionKey } from './mobile-money';
import type { EstateState } from './types';

export const feedGroups = { poultry: 'Poultry feed', cattle: 'Cattle feed' };
export type FeedGroup = keyof typeof feedGroups;
export const feedingSessions = { morning: 'Morning', afternoon: 'Afternoon', evening: 'Evening' };
export type FeedingSession = keyof typeof feedingSessions;
export const feedProducts: Record<FeedGroup, string[]> = {
  poultry: ['Chick mash', 'Growers mash', 'Layers mash', 'Broiler starter', 'Broiler grower', 'Broiler finisher'],
  cattle: ['Dairy meal', 'Calf pellets', 'Hay', 'Silage'],
};

// Earlier invoices retain their original lines for expense and audit history.
export const feedHistoryLabels = { ...feedGroups, ingredient: 'Feed ingredients (archived)' };
export interface FeedLine {
  group: keyof typeof feedHistoryLabels;
  product: string;
  unit: 'kg' | 'bag';
  quantity: number;
  kgPerBag?: number;
  kg: number;
  price: number;
  amount: number;
  lot?: string;
  expiry?: string;
  reorderKg?: number;
}

export interface FeedEntry {
  id: string;
  version: string;
  date: string;
  kind: 'opening' | 'purchase' | 'feeding';
  session?: FeedingSession;
  supplier: string;
  reference: string;
  lines: FeedLine[];
  total: number;
  status: 'pending' | 'returned' | 'approved' | 'cancelled';
  recordedBy: string;
  recordedByName: string;
  recordedAt: string;
  updatedBy: string;
  updatedByName: string;
  updatedAt: string;
  reviewedBy?: string;
  reviewedByName?: string;
  reviewedAt?: string;
  reviewNote?: string;
  expenseId?: string;
}

const normalize = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();
export const feedKey = (line: Pick<FeedLine, 'group' | 'product'>) => line.group + '/' + normalize(line.product);
export const feedTitle = (entry: FeedEntry) => entry.session
  ? feedingSessions[entry.session] + ' feeding' : entry.supplier || 'Opening stock';

export function feedInvoiceExists(state: EstateState, supplier: string, reference: string, exceptId?: string) {
  const ref = transactionKey(reference);
  return !!ref && state.feedEntries?.some(e => e.id !== exceptId && e.kind === 'purchase' && e.status !== 'cancelled'
    && normalize(supplier) === normalize(e.supplier) && ref === transactionKey(e.reference));
}

export function feedRegisterCsv(entries: FeedEntry[], expenses: EstateState['expenses']) {
  const invoices = new Map(expenses.map(e => [e.id, e]));
  return [
    ['Stock date', 'Status', 'Kind', 'Feeding session', 'Supplier', 'Reference', 'Group', 'Product', 'Unit',
      'Quantity', 'Kg per bag', 'Total kg', 'Approved change kg', 'UGX per unit', 'Line cost UGX', 'Expiry',
      'Reorder kg', 'Recorded by', 'Reviewed by', 'Review note', 'Expense ID', 'Lot number',
      'Supplier payment status', 'Invoice total UGX', 'Paid UGX', 'Outstanding UGX'],
    ...entries.flatMap(e => {
      const purchase = e.kind === 'purchase' && e.status === 'approved';
      const expense = purchase && e.expenseId ? invoices.get(e.expenseId) : undefined;
      const status = !purchase ? '' : !expense ? 'Expense unavailable'
        : expense.paid === expense.amount ? 'Paid' : expense.paid > 0 ? 'Partially paid' : 'Unpaid';
      return e.lines.map((line, index) => {
        // Keep status on every item, but count the invoice amounts just once.
        const invoice = index === 0 ? expense : undefined;
        const movement = e.status === 'approved' && line.group !== 'ingredient'
          ? (e.kind === 'feeding' ? -line.kg : line.kg) : 0;
        return [e.date, e.status, e.kind, e.session, e.supplier, e.reference, feedHistoryLabels[line.group],
          line.product, line.unit, line.quantity, line.kgPerBag, line.kg, movement, line.price, line.amount,
          line.expiry, line.reorderKg, e.recordedByName, e.reviewedByName, e.reviewNote, e.expenseId, line.lot,
          status, invoice?.amount, invoice?.paid, invoice ? invoice.amount - invoice.paid : undefined];
      });
    }),
  ];
}

type StockLine = Omit<FeedLine, 'kg' | 'amount'>;

export function duplicateFeedLine(kind: FeedEntry['kind'], lines: StockLine[]) {
  if (kind === 'feeding') return;
  const seen = new Map<string, number>();
  for (const [index, line] of lines.entries()) {
    if (!line.product.trim()) continue;
    const key = JSON.stringify([
      feedKey(line), line.unit, line.unit === 'bag' ? line.kgPerBag : null,
      kind === 'purchase' ? line.price : null, line.expiry || '', normalize(line.lot ?? ''),
    ]);
    const first = seen.get(key);
    if (first !== undefined) {
      return `Items ${first + 1} and ${index + 1} repeat ${line.product}. Remove the duplicate or combine the quantities. For separate lots, enter their lot numbers.`;
    }
    seen.set(key, index);
  }
}

export function checkFeedConflicts(state: EstateState, entry: FeedEntry) {
  if (entry.lines.some(line => !Object.hasOwn(feedGroups, line.group)))
    throw new Error('Only poultry and cattle feeds can be approved. Return this record for correction.');
  if (entry.kind === 'feeding') {
    const keys = new Set<string>();
    for (const line of entry.lines) {
      const key = feedKey(line);
      if (keys.has(key)) throw new Error('Combine quantities of ' + line.product + ' into one item.');
      keys.add(key);
      if (state.feedEntries?.some(other => other.kind === 'feeding' && other.id !== entry.id &&
          other.status !== 'cancelled' && other.date === entry.date && other.session === entry.session &&
          other.lines.some(l => feedKey(l) === key))) {
        throw new Error(line.product + ' is already recorded for this feeding session. Check stock records.');
      }
    }
    // Recheck later approved sessions too, so a backdated entry cannot overdraw stock.
    remainingLots([...(state.feedEntries ?? []).filter(e => e.status === 'approved'), entry]);
    return;
  }
  const duplicate = duplicateFeedLine(entry.kind, entry.lines);
  if (duplicate) throw new Error(duplicate);
  if (entry.kind === 'purchase') {
    if (feedInvoiceExists(state, entry.supplier, entry.reference, entry.id) || state.expenses.some(e =>
      normalize(e.supplier) === normalize(entry.supplier) && transactionKey(e.reference) === transactionKey(entry.reference))) {
      throw new Error('This supplier invoice is already in Store or Expenses. Check the existing record.');
    }
  }
  for (const line of entry.lines) {
    for (const e of state.feedEntries ?? []) {
      if (e.id === entry.id || e.status === 'cancelled' || e.kind === 'feeding' || !e.lines.some(l => feedKey(l) === feedKey(line))) continue;
      if (entry.kind === 'opening' && e.kind === 'opening') throw new Error(line.product + ' already has an opening record.');
      if ((entry.kind === 'opening' && e.date < entry.date) || (e.kind === 'opening' && e.date > entry.date))
        throw new Error('Opening stock must be dated on or before purchases of ' + line.product + '.');
    }
  }
}

export interface FeedBalance {
  key: string;
  product: string;
  group: FeedGroup;
  physicalKg: number;
  availableKg: number;
  expiredKg: number;
  expiringKg: number;
  nextExpiry?: string;
  reorderKg?: number;
  low: boolean;
}

interface FeedLot { line: FeedLine; grams: number }

// Replay feeding against lots available on the feeding date, earliest expiry first.
// The source invoices are immutable. Only the derived lot balances change.
function remainingLots(entries: FeedEntry[]) {
  const lots: FeedLot[] = [];
  const byProduct = new Map<string, FeedLot[]>();
  const sessions = Object.keys(feedingSessions);
  const order = (e: FeedEntry) => e.session ? sessions.indexOf(e.session) : -1;
  entries.sort((a, b) => a.date.localeCompare(b.date) || order(a) - order(b) ||
    (a.reviewedAt ?? '').localeCompare(b.reviewedAt ?? '') || a.id.localeCompare(b.id));
  for (const entry of entries) {
    for (const line of entry.lines) {
      if (line.group === 'ingredient') continue;
      const key = feedKey(line);
      const available = byProduct.get(key) ?? [];
      let grams = Math.round(line.kg * 1000);
      if (entry.kind !== 'feeding') {
        const lot = { line, grams };
        lots.push(lot);
        available.push(lot);
        available.sort((a, b) => (a.line.expiry ?? '9999-12-31').localeCompare(b.line.expiry ?? '9999-12-31'));
        byProduct.set(key, available);
        continue;
      }
      while (available.length && grams) {
        const lot = available[0];
        if (lot.line.expiry && lot.line.expiry < entry.date) {
          available.shift();
          continue;
        }
        const used = Math.min(grams, lot.grams);
        lot.grams -= used;
        grams -= used;
        if (!lot.grams) available.shift();
      }
      if (grams) throw new Error('Insufficient approved stock of ' + line.product + ' for ' + entry.date +
        ' (' + entry.session + '). Short by ' + grams / 1000 + ' kg.');
    }
  }
  return lots;
}

// Each line is a lot. Use grams internally so fractional kilograms add exactly.
export function feedBalances(state: EstateState, day: string): FeedBalance[] {
  const products = new Map<string, FeedBalance>();
  const soon = addDays(day, 30);
  const entries = (state.feedEntries ?? []).filter(e => e.status === 'approved' && e.date <= day);
  for (const { line, grams } of remainingLots(entries)) {
    if (line.group === 'ingredient') continue;
    const key = feedKey(line);
    const row: FeedBalance = products.get(key) ?? {
      key, group: line.group, product: line.product, physicalKg: 0, availableKg: 0,
      expiredKg: 0, expiringKg: 0, low: false,
    };
    row.physicalKg += grams;
    if (line.expiry && line.expiry < day) row.expiredKg += grams;
    else {
      row.availableKg += grams;
      if (line.expiry && line.expiry <= soon) row.expiringKg += grams;
      if (grams && line.expiry && (!row.nextExpiry || line.expiry < row.nextExpiry)) row.nextExpiry = line.expiry;
    }
    if (line.reorderKg !== undefined) row.reorderKg = line.reorderKg;
    products.set(key, row);
  }
  return [...products.values()].map(row => ({
    ...row, physicalKg: row.physicalKg / 1000, availableKg: row.availableKg / 1000,
    expiredKg: row.expiredKg / 1000, expiringKg: row.expiringKg / 1000,
    low: row.availableKg <= Math.round((row.reorderKg ?? 0) * 1000),
  })).sort((a, b) => a.product.localeCompare(b.product));
}
