import { EGGS_PER_TRAY } from './eggs';
import { reversalFor } from './livestock-ledger';
import { livestockUnits, products, type LivestockEntry } from './livestock';
import { CROP_LABELS, type EstateState, type Sale } from './types';

export type SoldItem = LivestockEntry | Sale;
type Payment = { date: string; amount: number; method?: string; reference?: string };
type Source = Pick<EstateState, 'audit' | 'livestockEntries'>;

// Older crop sales keep their dated collections in the audit trail. The sale's
// received amount remains authoritative if some historical detail is missing.
function cropPayments(state: Source, sale: Sale) {
  const payments: Payment[] = [];
  for (const event of state.audit) {
    if (event.action !== 'sale.collect') continue;
    try {
      const detail = JSON.parse(event.detail);
      const item = detail?.context;
      if (detail?.after?.id === sale.id && Number.isSafeInteger(item?.amount) && item.amount > 0 &&
          typeof item.reference === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(item.date))
        payments.push({ amount: item.amount, reference: item.reference, date: item.date });
    } catch { /* Older activity descriptions may be plain text. */ }
  }
  return payments.reduce((sum, p) => sum + p.amount, 0) === sale.received ? payments : [];
}

export function saleReference(sale: SoldItem) {
  const key = sale.id.replace(/^(livestock|sale)_/, '').replaceAll('-', '').toUpperCase();
  const originalDate = 'kind' in sale ? sale.date : sale.originalDate ?? sale.date;
  return ['HORTE', 'kind' in sale ? 'L' : 'C', originalDate.replaceAll('-', ''), key.slice(0, 16)].join('-');
}

export function salesDocument(state: Source, sale: SoldItem) {
  const livestock = 'kind' in sale;
  const payments: Payment[] = [];
  let received = 0, pending = 0, item: string, quantity: number, unit: string, price: number;
  if (livestock) {
    if (reversalFor(state.livestockEntries ?? [], sale.id)?.status === 'approved')
      throw new Error('A reversed invoice cannot be printed.');
    if (sale.kind !== 'sale' || sale.status !== 'approved' || !sale.product || !sale.quantity || !sale.unitPrice || !sale.total)
      throw new Error('Only an approved livestock sale can be printed.');
    const trays = sale.product === 'eggs' && sale.priceUnit === 'tray';
    item = [products[sale.product], sale.animalLabel].filter(Boolean).join(' · ');
    quantity = trays ? sale.quantity / EGGS_PER_TRAY : sale.quantity;
    unit = sale.product === 'eggs' && !trays ? 'egg' : livestockUnits[sale.product];
    price = sale.unitPrice;
    for (const e of [sale, ...(state.livestockEntries ?? []).filter(e => e.kind === 'payment' && e.saleId === sale.id)]) {
      if (!e.amount || e.status === 'rejected') continue;
      if (e.status === 'pending') { pending += e.amount; continue; }
      received += e.amount;
      payments.push({ date: e.date, amount: e.amount, reference: e.reference,
        method: e.method === 'mobile' ? 'Mobile Money' : e.method === 'cash' ? 'Cash' : undefined });
    }
  } else {
    item = CROP_LABELS[sale.crop] + ' · ' + sale.product;
    quantity = sale.quantity;
    unit = sale.unit;
    price = sale.price;
    received = sale.received;
    payments.push(...cropPayments(state, sale));
  }
  const total = sale.total!;
  const balance = total - received;
  const documentType = received > 0 ? 'Sales receipt' : 'Sales invoice';
  const status = received === 0 ? 'Unpaid' : balance > 0 ? 'Part paid' : 'Paid in full';
  const reference = saleReference(sale);
  return { reference, documentType, status, date: sale.date, buyer: sale.buyer, item, quantity, unit, price, total,
    received, pending, balance, payments: payments.sort((a,b) => a.date.localeCompare(b.date)),
    saleReference: livestock ? undefined : sale.reference, approvedBy: livestock ? sale.reviewedName : undefined };
}
