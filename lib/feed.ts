import { animalLabel, animalRegister, birdStages, exitStock } from './animals';
import { stockEntries } from './livestock-ledger';
import { EGGS_PER_TRAY } from './eggs';
import { addDays, mondayOf } from './format';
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
  bookKg?: number;
  price: number;
  amount: number;
  lot?: string;
  expiry?: string;
  reorderKg?: number;
}

export type BirdStage = keyof typeof birdStages;
export interface FeedPlan {
  id: string;
  stage: BirdStage;
  effectiveFrom: string;
  product: string;
  grams: number;
  sessions: FeedingSession[];
  recordedAt: string;
  recordedBy: string;
  recordedByName: string;
}

export interface FeedEntry {
  id: string;
  version: string;
  date: string;
  kind: 'opening' | 'purchase' | 'feeding' | 'count';
  batchId?: string;
  batchLabel?: string;
  birds?: number;
  stage?: BirdStage;
  planId?: string;
  expectedKg?: number;
  explanation?: string;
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
export const feedTitle = (entry: FeedEntry) => entry.kind === 'count' ? 'Weekly stock count' : entry.session
  ? feedingSessions[entry.session] + ' feeding' + (entry.batchLabel ? ' · ' + entry.batchLabel : '') : entry.supplier || 'Opening stock';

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
      'Supplier payment status', 'Invoice total UGX', 'Paid UGX', 'Outstanding UGX', 'Batch', 'Birds', 'Stage', 'Expected kg', 'Explanation', 'Book kg', 'Count variance kg'],
    ...entries.flatMap(e => {
      const purchase = e.kind === 'purchase' && e.status === 'approved';
      const expense = purchase && e.expenseId ? invoices.get(e.expenseId) : undefined;
      const status = !purchase ? '' : !expense ? 'Expense unavailable'
        : expense.paid === expense.amount ? 'Paid' : expense.paid > 0 ? 'Partially paid' : 'Unpaid';
      return e.lines.map((line, index) => {
        // Keep status on every item, but count the invoice amounts just once.
        const invoice = index === 0 ? expense : undefined;
        const movement = e.status === 'approved' && e.kind !== 'count' && line.group !== 'ingredient'
          ? (e.kind === 'feeding' ? -line.kg : line.kg) : 0;
        return [e.date, e.status, e.kind, e.session, e.supplier, e.reference, feedHistoryLabels[line.group],
          line.product, line.unit, line.quantity, line.kgPerBag, line.kg, movement, line.price, line.amount,
          line.expiry, line.reorderKg, e.recordedByName, e.reviewedByName, e.reviewNote, e.expenseId, line.lot,
          status, invoice?.amount, invoice?.paid, invoice ? invoice.amount - invoice.paid : undefined,
          e.batchLabel, e.birds, e.stage, index === 0 ? e.expectedKg : undefined, e.explanation, line.bookKg,
          line.bookKg == null ? undefined : kgRound(line.kg - line.bookKg)];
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
  if (entry.lines.some(line => line.group !== 'poultry'))
    throw new Error('Only poultry feed is recorded here. Return this record for correction.');
  if (entry.kind === 'count') {
    checkCount(state, entry);
    return;
  }
  if (entry.kind === 'feeding') {
    checkBatchFeed(state, entry);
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
      if (e.id === entry.id || e.status === 'cancelled' || e.kind === 'feeding' || e.kind === 'count' || !e.lines.some(l => feedKey(l) === feedKey(line))) continue;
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
function remainingLots(entries: FeedEntry[], onIssue?: (entry: FeedEntry, lot: FeedLine, grams: number) => void) {
  const lots: FeedLot[] = [];
  const byProduct = new Map<string, FeedLot[]>();
  const sessions = Object.keys(feedingSessions);
  const order = (e: FeedEntry) => e.session ? sessions.indexOf(e.session) : -1;
  entries.sort((a, b) => a.date.localeCompare(b.date) || order(a) - order(b) ||
    (a.reviewedAt ?? '').localeCompare(b.reviewedAt ?? '') || a.id.localeCompare(b.id));
  for (const entry of entries) {
    if (entry.kind === 'count') continue;
    for (const line of entry.lines) {
      if (line.group !== 'poultry') continue;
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
        onIssue?.(entry, lot.line, used);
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
    if (line.group !== 'poultry') continue;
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

const kgRound = (kg: number) => Math.round(kg * 1000) / 1000;
export const feedKg = (lines: { kg: number }[]) => kgRound(lines.reduce((sum, l) => sum + l.kg, 0));
export const sessionKeys = Object.keys(feedingSessions) as FeedingSession[];

export function planFor(state: EstateState, stage: string, day: string) {
  return state.feedPlans?.filter(p => p.stage === stage && p.effectiveFrom <= day)
    .sort((a,b) => b.effectiveFrom.localeCompare(a.effectiveFrom))[0];
}

export function validatePlan(state: EstateState, plan: FeedPlan) {
  if (!Object.hasOwn(birdStages, plan.stage)) throw Error('Select a poultry growth stage.');
  if (!plan.sessions.length || plan.sessions.some(s => !sessionKeys.includes(s)) ||
      new Set(plan.sessions).size !== plan.sessions.length) throw Error('Select one or more distinct feeding sessions.');
  plan.sessions = sessionKeys.filter(s => plan.sessions.includes(s));
  const next = state.feedPlans?.filter(p => p.stage === plan.stage && p.effectiveFrom > plan.effectiveFrom)
    .sort((a,b) => a.effectiveFrom.localeCompare(b.effectiveFrom))[0];
  if (state.feedEntries?.some(e => e.kind === 'feeding' && e.stage === plan.stage && e.status !== 'cancelled' &&
    e.date >= plan.effectiveFrom && (!next || e.date < next.effectiveFrom)))
    throw Error('This change would affect a recorded feeding. Choose a later start date.');
}

export function feedingBatches(state: EstateState, day: string) {
  if (!day) return [];
  const entries = stockEntries((state.livestockEntries ?? []).filter(e => e.date <= day));
  const birds = animalRegister(entries, day).filter((a): a is typeof a & { stage: BirdStage } =>
    a.species === 'birds' && Object.hasOwn(birdStages, a.stage));
  // Reserve pending departures just as the livestock sale picker does. A rejection releases them.
  const byId = new Map(birds.map(b => [b.id,b]));
  for (const e of entries) {
    if (e.status !== 'pending' || !e.animalId || !exitStock(e)) continue;
    const bird = byId.get(e.animalId);
    if (bird) bird.count -= e.quantity ?? 0;
  }
  return birds.filter(a => a.count > 0)
    .map(a => {
      const plan = planFor(state, a.stage, day);
      const grams = a.count * (plan?.grams ?? 0);
      const sessions = (plan?.sessions ?? []).map((session, index, all) => ({
        session,
        // Keep the exact daily total even when a gram cannot be divided equally.
        expectedKg: (Math.floor(grams / all.length) + Number(index < grams % all.length)) / 1000,
      }));
      return { ...a, label: animalLabel(a), plan, dailyKg: grams / 1000, sessions };
    });
}

// Start from the register so stages without a ration still appear in the manager's totals.
export function rationCoverage(batches: ReturnType<typeof feedingBatches>) {
  return (Object.keys(birdStages) as BirdStage[]).map(stage => {
    const group = batches.filter(b => b.stage === stage);
    return {
      stage, batches: group, birds: group.reduce((sum, b) => sum + b.count, 0),
      plan: group[0]?.plan, dailyKg: kgRound(group.reduce((sum, b) => sum + b.dailyKg, 0)),
    };
  });
}

export function feedingTaken(state: EstateState, date: string, batchId: string, session: string, except?: string) {
  return state.feedEntries?.find(e => e.kind === 'feeding' && e.id !== except && e.status !== 'cancelled' &&
    e.date === date && e.session === session && (!e.batchId || e.batchId === batchId));
}

export function feedReason(expectedKg: number, product: string, lines: { kg: number; product: string }[]) {
  const high = feedKg(lines) > expectedKg;
  const changed = lines.some(l => l.product && normalize(l.product) !== normalize(product));
  return high && changed ? 'Explain the excess quantity and change of feed.' : high ? 'Explain the excess quantity.'
    : changed ? 'Explain the change of feed.' : '';
}

function checkBatchFeed(state: EstateState, entry: FeedEntry) {
  const batch = feedingBatches(state, entry.date).find(b => b.id === entry.batchId);
  if (!batch) throw Error('Select an active poultry batch on the feeding date.');
  const plan = batch.plan;
  if (!plan) throw Error('Ask the manager to set a ration for this growth stage.');
  const slot = batch.sessions.find(s => s.session === entry.session);
  if (!slot) throw Error('Choose a scheduled feeding session for this batch.');
  if (feedingTaken(state, entry.date, batch.id, slot.session, entry.id))
    throw Error('Feeding is already recorded for this batch and session. Check the original record.');
  if (new Set(entry.lines.map(feedKey)).size !== entry.lines.length)
    throw Error('Combine repeated feed products into one item.');
  if (entry.status === 'approved' && (entry.birds !== batch.count || entry.planId !== plan.id ||
      entry.expectedKg !== slot.expectedKg || entry.stage !== batch.stage))
    throw Error('The batch or ration has changed. Return this feeding for correction.');
  const reason = feedReason(slot.expectedKg, plan.product, entry.lines);
  if (reason && !entry.explanation) throw Error(reason);
  Object.assign(entry, { birds: batch.count, batchLabel: batch.label, stage: batch.stage,
    planId: plan.id, expectedKg: slot.expectedKg });
}

function checkCount(state: EstateState, entry: FeedEntry) {
  const week = mondayOf(entry.date);
  if (state.feedEntries?.some(e => e.id !== entry.id && e.kind === 'count' && e.status !== 'cancelled' && mondayOf(e.date) === week))
    throw Error('A poultry feed count already exists for this week.');
  const stock = feedBalances(state, entry.date);
  if (!stock.length || stock.length !== entry.lines.length || new Set(entry.lines.map(feedKey)).size !== stock.length)
    throw Error('Count each poultry feed product once, including expired stock.');
  for (const line of entry.lines) {
    const item = stock.find(s => s.key === feedKey(line));
    if (!item || (entry.status === 'approved' && line.bookKg !== item.physicalKg))
      throw Error('Stock changed. Return the count for correction and verify all products.');
    line.bookKg = item.physicalKg;
    if (line.kg !== line.bookKg && !entry.explanation) throw Error('Explain the difference from book stock.');
  }
}

export function feedForecast(state: EstateState, day: string) {
  const demand = new Map<string, { product: string; dailyKg: number }>();
  for (const batch of feedingBatches(state, day)) {
    if (!batch.plan) continue;
    const product = batch.plan.product, key = feedKey({ group: 'poultry', product });
    const dailyKg = (demand.get(key)?.dailyKg ?? 0) + batch.dailyKg;
    demand.set(key, { product, dailyKg: kgRound(dailyKg) });
  }
  const rows = feedBalances(state, day);
  for (const [key, { product }] of demand) {
    if (!rows.some(s => s.key === key)) rows.push({ key, group: 'poultry', product, availableKg: 0,
      physicalKg: 0, expiringKg: 0, expiredKg: 0, low: true });
  }
  return rows.map(s => {
    const dailyKg = demand.get(s.key)?.dailyKg ?? 0;
    const days = dailyKg ? s.availableKg / dailyKg : undefined;
    return { ...s, dailyKg, days, low: s.low || (days != null && days <= 3) };
  });
}

// Price the actual lots issued. An unpriced opening balance must never look like free feed.
export function feedPerformance(state: EstateState, from: string, to: string) {
  const entries = (state.feedEntries ?? []).filter(e => e.status === 'approved' && e.date <= to);
  let cost = 0, layerCost = 0, unknown = false, unknownLayer = false, layerKg = 0;
  remainingLots(entries, (entry, lot, grams) => {
    if (entry.date < from) return;
    const amount = lot.amount * grams / (lot.kg * 1000);
    if (!lot.amount) unknown = true;
    cost += amount;
    if (entry.stage === 'layer') {
      if (!lot.amount) unknownLayer = true;
      layerCost += amount;
      layerKg += grams / 1000;
    } else if (!entry.stage) unknownLayer = true;
  });
  const issues = entries.filter(e => e.date >= from && e.kind === 'feeding');
  const production = stockEntries((state.livestockEntries ?? []).filter(e => e.date <= to))
    .filter(e => e.date >= from && e.kind === 'production' && e.product === 'eggs' && e.status === 'approved');
  const eggs = production.reduce((sum, e) => sum + (e.quantity ?? 0), 0);
  const planned = issues.filter(e => e.expectedKg != null);
  const actual = feedKg(planned.flatMap(e => e.lines)), expected = kgRound(planned.reduce((s,e) => s + e.expectedKg!, 0));
  const batches = new Map<string, { label:string; expected:number; actual:number; eggs:number }>();
  for (const entry of planned) {
    if (!entry.batchId) continue;
    const row = batches.get(entry.batchId) ?? { label: entry.batchLabel ?? entry.batchId, expected: 0, actual: 0, eggs: 0 };
    row.expected = kgRound(row.expected + entry.expectedKg!);
    row.actual = kgRound(row.actual + feedKg(entry.lines));
    batches.set(entry.batchId, row);
  }
  for (const event of production) {
    if (!event.animalId) continue;
    const row = batches.get(event.animalId) ?? { label: event.animalLabel || event.animalId, expected: 0, actual: 0, eggs: 0 };
    row.eggs += event.quantity ?? 0;
    batches.set(event.animalId, row);
  }
  return { batches: [...batches.values()], actual, expected, variance: kgRound(actual - expected), eggs, layerKg: kgRound(layerKg),
    cost: unknown ? undefined : Math.round(cost),
    perTray: !unknownLayer && eggs && layerKg ? Math.round(layerCost * EGGS_PER_TRAY / eggs) : undefined };
}
