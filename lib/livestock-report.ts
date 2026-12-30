import { animalRegister } from './animals';
import { eggLabel } from './eggs';
import { feedBalances, feedGroups, feedPerformance } from './feed';
import { livestockSummary, products, type Product } from './livestock';
import { stockEntries } from './livestock-ledger';
import type { EstateState } from './types';

const round = (n: number) => Math.round(n * 1000) / 1000;

export function livestockReport(state: EstateState, from: string, to: string) {
  // Cut off the ledger before resolving reversals, classifications and payments.
  const through = (state.livestockEntries ?? []).filter(e => e.date <= to);
  const ledger = livestockSummary(through);
  const approved = stockEntries(through).filter(e => e.status === 'approved' && e.date >= from);
  const animals = animalRegister(through, to);
  const count = (stage: 'milking' | 'layer') =>
    animals.reduce((n, a) => n + (a.stage === stage ? a.count : 0), 0);
  const rows = (Object.keys(products) as Product[]).map(product => {
    const stock = approved.filter(e => e.product === product);
    const qty = (kind: 'sale' | 'loss' | 'use' | 'production') =>
      round(stock.reduce((n, e) => n + (e.kind === kind ? e.quantity || 0 : 0), 0));
    const added = round(stock.reduce((n, e) => n + (['opening', 'register', 'addition'].includes(e.kind) ? e.quantity || 0 : 0), 0));
    const produced = qty('production'), sold = qty('sale'), used = qty('use'), lost = qty('loss');
    const closing = ledger.stock[product];
    const opening = round(closing - added - produced + sold + used + lost);
    const sales = ledger.sales.filter(row => row.sale.product === product && row.sale.date >= from);
    const value = sales.reduce((n, row) => n + row.sale.total!, 0);
    const received = sales.reduce((n, row) => n + row.confirmed, 0);
    return { product, opening, added, produced, sold, used, lost, closing, reserved: ledger.reserved[product],
      available: ledger.available[product], value, received, outstanding: value - received };
  });
  const feedStock = feedBalances(state, to);
  const issues = (state.feedEntries ?? []).filter(e =>
    e.kind === 'feeding' && e.status === 'approved' && e.date >= from && e.date <= to).flatMap(e => e.lines);
  const feed = [{
    name: feedGroups.poultry,
    used: round(issues.filter(line => line.group === 'poultry').reduce((n, line) => n + line.kg, 0)),
    available: round(feedStock.reduce((n, row) => n + row.availableKg, 0)),
  }];
  const payments = through.filter(e => e.status === 'approved' && e.date >= from);
  const collected = payments.reduce((n, e) => n + (e.kind === 'handover' ? 0 : e.amount || 0) - (e.refundTotal || 0), 0);
  const handedOver = payments.reduce((n, e) => n + (e.kind === 'handover' ? e.amount || 0 : 0) - (e.directorRefund || 0), 0);
  const milk = approved.filter(e => e.product === 'milk' && e.kind === 'production');
  const milkFor = (session: 'morning' | 'evening') =>
    round(milk.filter(e => e.session === session).reduce((n, e) => n + (e.quantity || 0), 0));
  return {
    rows, feed, feeding: feedPerformance(state, from, to), milking: count('milking'), layers: count('layer'),
    morning: milkFor('morning'), evening: milkFor('evening'),
    milk: rows.find(r => r.product === 'milk')!.produced, eggs: rows.find(r => r.product === 'eggs')!.produced,
    sales: rows.reduce((n, r) => n + r.value, 0), received: rows.reduce((n, r) => n + r.received, 0),
    collected, handedOver, held: ledger.held, due: ledger.due, awaiting: ledger.awaiting,
    pendingHandover: ledger.pendingHandover,
    pending: through.filter(e => e.date >= from && e.status === 'pending').length,
  };
}

export function livestockCsv(state: EstateState, from: string, to: string) {
  const r = livestockReport(state, from, to);
  return [
    ['HORTE livestock', from, to], ['Registered milking cows', r.milking], ['Registered laying hens', r.layers],
    ['Morning milk L', r.morning], ['Evening milk L', r.evening], ['Eggs collected', eggLabel(r.eggs)], [],
    ['Product', 'Unit', 'Carried in', 'Added', 'Produced', 'Sold', 'Estate use', 'Lost', 'Closing', 'Reserved', 'Available'],
    ...r.rows.map(row => [products[row.product], row.product === 'milk' ? 'L' : 'count', row.opening, row.added,
      row.produced, row.sold, row.used, row.lost, row.closing, row.reserved, row.available]), [],
    ['Product', 'Sales UGX', 'Confirmed UGX', 'Unconfirmed or unpaid UGX'],
    ...r.rows.map(row => [products[row.product], row.value, row.received, row.outstanding]),
    ['Total', r.sales, r.received, r.sales - r.received], [],
    ['Net collections in period UGX', r.collected], ['Net director receipts in period UGX', r.handedOver],
    ['At period end'], ['Held by managers UGX', r.held], ['Pending handover UGX', r.pendingHandover],
    ['Uncollected UGX', r.due], ['Pending buyer payments UGX', r.awaiting], ['Pending entries in period', r.pending], [],
    ['Animal feed', 'Used kg', 'Available kg'], ...r.feed.map(row => [row.name, row.used, row.available]),
    ['Planned kg for approved sessions', r.feeding.expected], ['Actual kg for those sessions', r.feeding.actual],
    ['Variance kg', r.feeding.variance], ['Poultry feed consumed UGX', r.feeding.cost ?? 'Unpriced'],
    ['Layer feed kg', r.feeding.layerKg], ['Layer feed per 30 eggs UGX', r.feeding.perTray ?? 'Unavailable'], [],
    ['Batch', 'Planned kg for approved sessions', 'Actual kg', 'Eggs collected'],
    ...r.feeding.batches.map(b => [b.label,b.expected,b.actual,b.eggs]),
  ];
}
