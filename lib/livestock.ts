import { checkIssue, stockEntries } from './livestock-ledger';
import { receivingManagers } from './mobile-money';
import type { Actor, EstateState } from './types';
import type { AnimalProfile, Stage, Session } from './animals';
import { EGGS_PER_TRAY } from './eggs';

export const products = { milk: 'Milk', eggs: 'Eggs', birds: 'Chickens', cattle: 'Cattle' };
export type Product = keyof typeof products;
export const livestockUnits = { milk: 'litre', eggs: 'tray', birds: 'bird', cattle: 'head' };

export interface LivestockPrice {
  id: string;
  product: Product;
  animalId?: string;
  animalLabel?: string;
  effectiveFrom: string;
  unitPrice: number | null; // A null override restores the product price.
  priceUnit?: 'tray'; // Older egg prices were stored per individual egg.
  sequence: number;
  recordedAt: string;
  recordedBy: string;
  recordedName: string;
  note: string;
}

export function priceOrder(a: LivestockPrice, b: LivestockPrice) {
  return b.effectiveFrom.localeCompare(a.effectiveFrom) || b.sequence - a.sequence;
}

// A registered animal or batch can have a specific price until the manager
// explicitly restores the product price. Same-day changes use publication order.
export function sellingPrice(prices: LivestockPrice[] = [], product: Product, day: string, animalId?: string) {
  let standard: LivestockPrice | undefined, special: LivestockPrice | undefined;
  for (const price of prices) {
    if (price.product !== product || price.effectiveFrom > day) continue;
    if (!price.animalId) {
      if (!standard || priceOrder(price, standard) < 0) standard = price;
    } else if (price.animalId === animalId && (!special || priceOrder(price, special) < 0)) special = price;
  }
  const current = special?.unitPrice != null ? special : standard;
  if (current?.product === 'eggs' && !current.priceUnit && current.unitPrice != null) {
    return { ...current, unitPrice: current.unitPrice * EGGS_PER_TRAY, priceUnit: 'tray' as const };
  }
  return current;
}
export const movements = {
  register: 'Registration', change: 'Classification change', health: 'Health event',
  opening: 'Opening stock', addition: 'Animal intake', production: 'Production',
  use: 'Estate use', loss: 'Loss', sale: 'Sale', payment: 'Buyer payment', handover: 'Director handover', reversal: 'Sale reversal',
};
export type Movement = keyof typeof movements;

export function livestockFinanceTab(kind: Movement) {
  if (kind === 'handover') return 'Handovers';
  if (kind === 'sale' || kind === 'payment' || kind === 'reversal') return 'Livestock sales';
}

export interface LivestockEntry {
  id: string;
  kind: Movement;
  date: string;
  note: string;
  recordedBy: string;
  recordedName: string;
  recordedAt: string;
  status: 'pending' | 'approved' | 'rejected';
  reviewedBy?: string;
  reviewedName?: string;
  reviewedAt?: string;
  reason?: string;
  product?: Product;
  profile?: AnimalProfile;
  animalId?: string;
  animalLabel?: string;
  stage?: Stage;
  session?: Session;
  quantity?: number;
  buyer?: string;
  receiptSerial?: number;
  /** Older sales predate the collection of buyer contact details. */
  buyerPhone?: string;
  buyerAddress?: string;
  unitPrice?: number;
  priceUnit?: 'tray';
  priceId?: string;
  total?: number;
  saleId?: string;
  hassInvoice?:boolean;
  coffeeInvoice?: boolean;
  amount?: number;
  method?: 'cash' | 'mobile';
  reference?: string;
  warning?: string;
  bookLine?: string;
  departureId?: string;
  refundTotal?: number;
  directorRefund?: number;
  holderId?: string;
  holderName?: string;
  resolution?: string;
  managerId?: string;
  managerName?: string;
}

// Assignments may use an email until the member has a linked login ID.
// Confirmed receipts always carry the actual account ID of the reviewer.
export function activeHolderIds(state: EstateState) {
  const managers = receivingManagers(state);
  const ids = new Set(managers.flatMap(m => m.authUserId ? [m.authUserId] : []));
  const emails = new Set(managers.filter(m => !m.authUserId).map(m => m.email.toLowerCase()));
  for (const e of state.livestockEntries || []) {
    if (e.status === 'approved' && e.managerId && emails.has(e.managerId) && e.reviewedBy) ids.add(e.reviewedBy);
  }
  return ids;
}

export function custodyIssues(state: EstateState, summary = livestockSummary(state.livestockEntries)) {
  const active = new Set(receivingManagers(state).flatMap(m => m.assignedAt ? [m.authUserId] : [m.authUserId, m.email.toLowerCase()]));
  const holders = activeHolderIds(state);
  const funds = [...summary.holders].filter(([id,h]) => !holders.has(id) && h.held > h.pending);
  const pending = (state.livestockEntries || []).filter(e => e.status === 'pending' && e.managerId && !active.has(e.managerId));
  return { funds, pending };
}

export function canReview(entry: LivestockEntry, actor: Actor) {
  if (entry.status !== 'pending' || entry.recordedBy === actor.id) return false;
  if (entry.kind === 'handover' || entry.kind === 'reversal') return actor.roles.includes('director');
  return actor.roles.includes('manager') && !actor.roles.includes('director') &&
    (!entry.managerId || entry.managerId === actor.id || (!actor.managed && entry.managerId === actor.email.toLowerCase()));
}

function add(a: number, b: number) {
  const sum = a + b;
  if (!Number.isSafeInteger(sum)) throw new Error('Livestock balance is too large to record safely.');
  return sum;
}

function movement(entry: LivestockEntry) {
  const units = Math.round((entry.quantity || 0) * (entry.product === 'milk' ? 1000 : 1));
  return ['sale', 'use', 'loss'].includes(entry.kind) ? -units : units;
}

// A backdated sale must fit on its own date and every later date. Work in
// millilitres for milk, and individual eggs or animals for everything else.
export function availableForSale(entries: LivestockEntry[], product: Product, date: string) {
  const days = new Map<string, number>([[date, 0]]);
  for (const e of stockEntries(entries)) {
    if (e.product !== product || e.status === 'rejected' || !e.quantity) continue;
    const delta = movement(e);
    if (delta > 0 && e.status !== 'approved') continue;
    days.set(e.date, add(days.get(e.date) ?? 0, delta));
  }
  let running = 0, limit = Number.MAX_SAFE_INTEGER;
  for (const day of [...days.keys()].sort()) {
    running = add(running, days.get(day)!);
    if (day >= date) limit = Math.min(limit, running);
  }
  return Math.max(0, limit) / (product === 'milk' ? 1000 : 1);
}

// Reserve outgoing stock and handovers even while pending. Unconfirmed receipts
// cannot finance handovers. A backdated entry must leave every day in balance.
export function checkAvailability(entries: LivestockEntry[], item: LivestockEntry) {
  if (item.kind === 'payment' || item.kind === 'reversal') return;
  checkIssue(entries, item);
  const holder = item.holderId || item.recordedBy;
  const daily = new Map<string, number>();
  for (const e of item.kind === 'handover' ? entries : stockEntries(entries)) {
    if (e.status === 'rejected') continue;
    let delta = 0;
    if (item.kind === 'handover') {
      if (e.kind === 'handover' && (e.holderId || e.recordedBy) === holder) delta = -e.amount!;
      else if (e.kind === 'reversal' && e.holderId === holder) delta = (e.directorRefund || 0) - e.refundTotal!;
      else if (e.status === 'approved' && e.reviewedBy === holder) delta = e.amount || 0;
    } else if (item.product && e.product === item.product && e.quantity) {
      if (e.kind === 'opening' && e.id !== item.id && (item.kind === 'opening' || item.date < e.date))
        throw new Error('Opening stock must come first and can only be entered once per product.');
      if (item.kind === 'opening' && e.date < item.date) throw new Error('Opening stock must come first.');
      delta = movement(e);
      if (delta > 0 && e.status !== 'approved') continue;
    }
    daily.set(e.date, add(daily.get(e.date) || 0, delta));
  }
  let available = 0;
  for (const date of [...daily.keys()].sort()) {
    available = add(available, daily.get(date)!);
    if (available < 0) throw new Error(item.kind === 'handover'
      ? 'This exceeds your confirmed proceeds available on ' + date + '. Check pending handovers.'
      : 'Insufficient approved stock on ' + date + '. Check pending sales, usage and losses.');
  }
}

export function livestockSummary(entries: LivestockEntry[] = []) {
  const stock = { milk: 0, eggs: 0, birds: 0, cattle: 0 };
  const reserved = { ...stock }, available = { ...stock }, soldQuantity = { ...stock };
  const payments = new Map<string, { confirmed: number; pending: number }>();
  const holders = new Map<string, { name: string; held: number; pending: number }>();
  const active = stockEntries(entries);
  const current = new Set(active.map(e => e.id));
  let sold = 0, collected = 0, awaiting = 0, handedOver = 0, pendingHandover = 0;
  for (const e of entries) {
    if (e.status === 'rejected') continue;
    const approved = e.status === 'approved';
    if (e.product && current.has(e.id)) {
      const change = movement(e);
      if (approved) {
        stock[e.product] = add(stock[e.product], change);
        if (e.kind === 'sale') soldQuantity[e.product] = add(soldQuantity[e.product], -change);
      } else if (change < 0) reserved[e.product] = add(reserved[e.product], -change);
    }
    if (approved && e.kind === 'sale' && current.has(e.id)) sold = add(sold, e.total!);
    if (!e.amount) continue;
    const outgoing = e.kind === 'handover';
    if (!outgoing) {
      const key = e.saleId || e.id;
      const payment = payments.get(key) || { confirmed: 0, pending: 0 };
      if (approved) {
        collected = add(collected, e.amount);
        payment.confirmed = add(payment.confirmed, e.amount);
      } else {
        awaiting = add(awaiting, e.amount);
        payment.pending = add(payment.pending, e.amount);
      }
      payments.set(key, payment);
      if (!approved) continue;
    } else if (approved) handedOver = add(handedOver, e.amount);
    else pendingHandover = add(pendingHandover, e.amount);
    const id = outgoing ? e.holderId || e.recordedBy : e.reviewedBy!;
    const holder = holders.get(id) || { name: outgoing ? e.holderName || e.recordedName : e.reviewedName!, held: 0, pending: 0 };
    if (!approved) holder.pending = add(holder.pending, e.amount);
    else holder.held = add(holder.held, outgoing ? -e.amount : e.amount);
    holders.set(id, holder);
  }
  let pendingRefund = 0;
  for (const e of entries) {
    if (e.kind !== 'reversal' || e.status === 'rejected' || !e.refundTotal) continue;
    const director = e.directorRefund || 0;
    const remainder = e.refundTotal - director;
    if (e.status === 'approved') {
      collected -= e.refundTotal;
      handedOver -= director;
    } else pendingRefund = add(pendingRefund, director);
    if (remainder) {
      const holder = holders.get(e.holderId!);
      if (!holder || holder.held - holder.pending < remainder)
        throw Error('Manager has insufficient free proceeds for this refund. Check pending handovers.');
      if (e.status === 'approved') holder.held -= remainder;
      else holder.pending = add(holder.pending, remainder);
    }
  }
  if (handedOver < pendingRefund) throw Error('Refund exceeds confirmed proceeds received by the director.');
  for (const key of Object.keys(stock) as Product[]) available[key] = stock[key] - reserved[key];
  for (const counts of [stock, reserved, soldQuantity, available]) counts.milk /= 1000;
  let due = 0;
  const sales = active.filter(e => e.kind === 'sale' && e.status === 'approved').map(sale => {
    const { confirmed = 0, pending = 0 } = payments.get(sale.id) || {};
    const balance = sale.total! - confirmed - pending;
    if (balance < 0) throw new Error('Payment exceeds the sale balance. Check pending payments.');
    due = add(due, balance);
    return { sale, confirmed, pending, balance };
  });
  return { stock, reserved, available, soldQuantity, sales, holders, sold, collected, awaiting, due, handedOver, pendingHandover, pendingRefund, held: collected - handedOver };
}
