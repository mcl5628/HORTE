import { deliveryFieldKg, receiptFactoryShares, receiptPeriodShare } from './domain';
import type { Delivery, EstateState, FactoryReceipt } from './types';

export function loadComparison(state: EstateState, delivery: Delivery) {
  const fieldKg = deliveryFieldKg(delivery);
  let matchedFieldKg = 0;
  let factoryKg = 0;
  let allocated = false;
  const receipts: { receipt: FactoryReceipt; fieldKg: number; factoryKg: number; allocated: boolean }[] = [];
  for (const receipt of state.receipts) {
    const coverage = receipt.coverage.find(c => c.deliveryId === delivery.id);
    if (!coverage) continue;
    const factoryPart = receiptFactoryShares(receipt).find(part => part.deliveryId === delivery.id)?.factoryKg || 0;
    matchedFieldKg += coverage.fieldKg;
    factoryKg += factoryPart;
    allocated ||= receipt.coverage.length > 1;
    receipts.push({ receipt, fieldKg: coverage.fieldKg, factoryKg: factoryPart, allocated: receipt.coverage.length > 1 });
  }
  matchedFieldKg = Number(matchedFieldKg.toFixed(3));
  factoryKg = Number(factoryKg.toFixed(3));
  const pendingKg = Math.max(0, Number((fieldKg - matchedFieldKg).toFixed(3)));
  const varianceKg = Number((factoryKg - matchedFieldKg).toFixed(3));
  const variancePct = matchedFieldKg > 0 ? varianceKg / matchedFieldKg * 100 : null;
  const status = fieldKg === 0 ? 'No leaf' : pendingKg === 0 ? 'Matched' : matchedFieldKg > 0 ? 'Partial receipt' : 'Awaiting receipt';
  return { fieldKg, matchedFieldKg, factoryKg, pendingKg, varianceKg, variancePct, allocated, receipts, status };
}

export function deliveryCsv(state: EstateState, deliveries: Delivery[]) {
  return [
    ['Load', 'Dispatch date', 'Factory', 'Transporter', 'Vehicle', 'Field kg', 'Matched field kg',
      'Factory kg for matched portion', 'Factory allocation method', 'Variance kg', 'Variance %', 'Pending field kg', 'Status'],
    ...deliveries.map(d => {
      const c = loadComparison(state, d);
      const matched = c.matchedFieldKg > 0;
      const method = !matched ? c.status : c.allocated ? 'Proportional allocation across loads' : 'Receipt measurement';
      return [d.code, d.date, d.factory, d.transporter, d.vehicle, c.fieldKg, c.matchedFieldKg,
        matched ? c.factoryKg : null, method, matched ? c.varianceKg : null, c.variancePct, c.pendingKg, c.status];
    }),
  ];
}

export function periodReceiptRows(receipts: FactoryReceipt[], deliveries: Delivery[], query: string) {
  const codes = new Map(deliveries.map(d => [d.id, d.code]));
  const ids = new Set(codes.keys());
  return receipts.filter(r => r.coverage.some(c => ids.has(c.deliveryId)))
    .map(receipt => {
      const share = receiptPeriodShare(receipt, ids);
      const loads = share.included.map(c => codes.get(c.deliveryId) ?? c.deliveryId);
      return { receipt, share, loads, split: loads.length < receipt.coverage.length };
    })
    .filter(({ receipt, loads }) => [receipt.number, receipt.notes, ...loads].join(' ').toLowerCase().includes(query))
    .sort((a, b) => b.receipt.date.localeCompare(a.receipt.date));
}

export function receiptCsv(rows: ReturnType<typeof periodReceiptRows>, period: string) {
  return [
    ['Receipt number', 'Factory date', 'Received date', 'Loads in period', 'Period field kg', 'Period factory kg',
      'Original billable kg (reference only)', 'Notes', 'Dispatch period', 'Original field kg (reference only)',
      'Original measured factory kg (reference only)', 'Covers other periods'],
    ...rows.map(({ receipt, share, loads, split }) => [
      receipt.number, receipt.date, receipt.receivedDate, loads.join('; '), share.fieldKg, share.factoryKg,
      receipt.billableKg, receipt.notes, period, share.originalFieldKg, receipt.factoryKg, split ? 'Yes' : 'No',
    ]),
  ];
}
