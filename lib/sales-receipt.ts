import { EGGS_PER_TRAY } from './eggs';
import { reversalFor } from './livestock-ledger';
import { livestockSummary, livestockUnits, products, type LivestockEntry, type Product } from './livestock';
import { CROP_LABELS, type EstateState, type Sale } from './types';
import { pageLabel, pageNumber } from './receipt-numbers';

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
  if (sale.receiptSerial) return pageLabel(sale.receiptSerial);
  const key = sale.id.replace(/^(livestock|sale)_/, '').replaceAll('-', '').toUpperCase();
  const originalDate = 'kind' in sale ? sale.date : sale.originalDate ?? sale.date;
  return ['HORTE', 'kind' in sale ? 'L' : 'C', originalDate.replaceAll('-', ''), key.slice(0, 16)].join('-');
}

type PageStamp = 'Pending' | 'Void' | 'Cancelled';
function saleSummary(sale: SoldItem, received: number, pending: number, stamp?: PageStamp, reason?: string) {
  const livestock = 'kind' in sale;
  const trays = livestock && sale.product === 'eggs' && sale.priceUnit === 'tray';
  const item = livestock ? [products[sale.product!], sale.animalLabel].filter(Boolean).join(' · ')
    : CROP_LABELS[sale.crop] + ' · ' + sale.product;
  const quantity = trays ? sale.quantity! / EGGS_PER_TRAY : sale.quantity!;
  const unit = livestock ? sale.product === 'eggs' && !trays ? 'egg' : livestockUnits[sale.product!] : sale.unit;
  const price = livestock ? sale.unitPrice! : sale.price;
  const total = sale.total!;
  const balance = total - received;
  const documentType = received > 0 ? 'Sales receipt' : 'Sales invoice';
  const status = received === 0 ? 'Unpaid' : balance > 0 ? 'Part paid' : 'Paid in full';
  return { reference: saleReference(sale), receiptSerial: sale.receiptSerial, documentType, status:stamp || status, stamp, reason,
    issuedBy:livestock ? sale.recordedName : sale.issuedBy, date: sale.date, buyer: sale.buyer, item, quantity, unit, price, total,
    buyerPhone: sale.buyerPhone, buyerAddress: sale.buyerAddress, received, pending, balance,
    saleReference: livestock || sale.reference === saleReference(sale) ? undefined : sale.reference,
    approvedBy: livestock ? sale.reviewedName : undefined };
}

type BookSource = Pick<EstateState, 'sales' | 'livestockEntries'>;
export type BookFilter = {
  query: string; product: 'all' | Sale['crop'] | Product; status: 'all' | 'Paid in full' | 'Part paid' | 'Unpaid' | PageStamp;
  from: string; to: string;
};

// One entry per sale. Build balances once and leave the full collection history
// to the document preview so browsing the book never scans the audit log per row.
export function receiptBook(state: BookSource, scope: 'active' | 'numbered' | 'archive' = 'active') {
  const include = (sale: SoldItem) => scope === 'active' || Boolean(sale.receiptSerial) === (scope === 'numbered');
  const crops = state.sales.filter(include).map(sale => ({ sale, product: sale.crop, ...saleSummary(sale, sale.received, 0) }));
  const entries = state.livestockEntries ?? [];
  const livestock = livestockSummary(entries).sales.filter(({sale}) => include(sale)).map(({ sale, confirmed, pending }) =>
    ({ sale, product: sale.product!, ...saleSummary(sale, confirmed, pending) }));
  if (scope === 'numbered') {
    const cancelled = new Map(entries.filter(e => e.kind === 'reversal' && e.status === 'approved').map(e => [e.saleId,e]));
    for (const sale of entries) {
      if (sale.kind !== 'sale' || !sale.receiptSerial) continue;
      const reversal = cancelled.get(sale.id);
      if (sale.status === 'approved' && !reversal) continue;
      const stamp = reversal ? 'Cancelled' : sale.status === 'rejected' ? 'Void' : 'Pending';
      livestock.push({sale,product:sale.product!,...saleSummary(sale,0,0,stamp,reversal?.note || sale.reason)});
    }
    return [...crops,...livestock].sort((a,b) => b.receiptSerial! - a.receiptSerial!);
  }
  return [...crops,...livestock].sort((a,b) => b.date.localeCompare(a.date) || b.reference.localeCompare(a.reference));
}

export function filterReceiptBook(rows: ReturnType<typeof receiptBook>, filter: BookFilter) {
  const query = filter.query.trim().toLowerCase();
  return rows.filter(row => (!filter.from || row.date >= filter.from) && (!filter.to || row.date <= filter.to)
    && (filter.product === 'all' || row.product === filter.product)
    && (filter.status === 'all' || row.status === filter.status)
    && (!query || [row.reference, row.receiptSerial && pageNumber(row.receiptSerial), row.sale.reference, row.item, row.buyer, row.buyerPhone, row.buyerPhone?.replace(/\D/g,'')]
      .join(' ').toLowerCase().includes(query)));
}

export function wasPrinted(state: Pick<EstateState,'audit'>, sale: SoldItem, received: number) {
  return !!sale.receiptSerial && state.audit.some(event => {
    if (event.action !== 'receipt.print') return false;
    try {
      const {after} = JSON.parse(event.detail);
      return after.id === sale.id && after.receiptSerial === sale.receiptSerial && after.received === received;
    } catch { return false; }
  });
}

export function salesDocument(state: Source, sale: SoldItem) {
  const payments: Payment[] = [];
  let received = 0, pending = 0;
  if ('kind' in sale) {
    if (reversalFor(state.livestockEntries ?? [], sale.id)?.status === 'approved')
      throw new Error('A reversed invoice cannot be printed.');
    if (sale.kind !== 'sale' || sale.status !== 'approved' || !sale.product || !sale.quantity || !sale.unitPrice || !sale.total)
      throw new Error('Only an approved livestock sale can be printed.');
    for (const e of [sale, ...(state.livestockEntries ?? []).filter(e => e.kind === 'payment' && e.saleId === sale.id)]) {
      if (!e.amount || e.status === 'rejected') continue;
      if (e.status === 'pending') { pending += e.amount; continue; }
      received += e.amount;
      payments.push({ date: e.date, amount: e.amount, reference: e.reference,
        method: e.method === 'mobile' ? 'Mobile Money' : e.method === 'cash' ? 'Cash' : undefined });
    }
  } else {
    received = sale.received;
    payments.push(...cropPayments(state, sale));
  }
  return { ...saleSummary(sale,received,pending), payments: payments.sort((a,b) => a.date.localeCompare(b.date)) };
}
