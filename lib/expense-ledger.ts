import { transactionKey } from './mobile-money';
import { mondayOf } from './format';
import type { AuditEvent, Expense } from './types';

const supplierKey = (name = '') => name.trim().replace(/\s+/g, ' ').toLowerCase();

// An invoice number belongs to a supplier, regardless of the date or amount typed.
export function invoiceKey(supplier: string, reference: string) {
  if (!reference || !/[\p{L}\p{N}]/u.test(reference)) return '';
  return JSON.stringify([supplierKey(supplier), transactionKey(reference)]);
}

// Original records without voucher numbers can still be compared for exact repeats.
export function fundingInvoiceKey(e: Expense) {
  return invoiceKey(e.supplier, e.reference) ||
    JSON.stringify([supplierKey(e.supplier), e.date, e.amount]);
}

export interface SupplierPayment {
  id: string;
  date?: string;
  reference: string;
  amount?: number;
  recordedAt: string;
  recordedBy: string;
}

// Keep the payment date separate from when a clerk caught up with the books.
// Older events may identify a reference without a usable date or amount.
export function supplierPayments(audit: AuditEvent[]) {
  const byInvoice = new Map<string, SupplierPayment[]>();
  const seen = new Set<string>();
  for (const event of audit) {
    if (event.action !== 'expense.pay' || seen.has(event.id)) continue;
    try {
      const detail = JSON.parse(event.detail);
      const id = detail?.after?.id;
      const { date, reference, amount } = detail?.context ?? {};
      if (typeof id !== 'string' || !detail?.context) continue;
      seen.add(event.id);
      const payments = byInvoice.get(id) ?? [];
      payments.push({
        id: event.id, recordedAt: event.at, recordedBy: event.actor || event.actorId,
        date: typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) &&
          new Date(date).toJSON()?.slice(0, 10) === date ? date : undefined,
        amount: Number.isSafeInteger(amount) && amount > 0 ? amount : undefined,
        reference: typeof reference === 'string' ? reference : '',
      });
      byInvoice.set(id, payments);
    } catch { /* Earlier free-text audit records have no payment fields. */ }
  }
  return byInvoice;
}

export function paymentHistoryNote(invoice: Expense, payments: SupplierPayment[]) {
  const total = payments.reduce((sum, p) => sum + (p.amount ?? 0), 0);
  if (total !== invoice.paid || payments.some(p => !p.date || !p.reference || !p.amount))
    return 'Payment details are incomplete or differ from the invoice. Check the original supplier records.';
  return '';
}

export function expenseCsvRows(invoice: Expense, category: string, crop: string, payments: SupplierPayment[]) {
  // Keep a single set of invoice totals even when there are several instalments.
  const note = paymentHistoryNote(invoice, payments);
  return (payments.length ? payments : [undefined]).map((p, i) => [
    invoice.date, mondayOf(invoice.date), category, crop, invoice.asset, invoice.supplier,
    invoice.description, i ? '' : invoice.amount, invoice.approvedAt ? 'Approved' : 'Awaiting approval',
    invoice.recordedByName, invoice.approvedByName, invoice.approvedAt,
    i ? '' : invoice.paid, i ? '' : invoice.amount - invoice.paid, invoice.reference,
    p?.date, p?.reference, p?.amount, p?.recordedBy, p?.recordedAt, note,
  ]);
}
