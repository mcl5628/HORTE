import { activeInvoice } from './coffee-sales';
import { casualClock } from './casual-register';
import type { Crop, EstateState } from './types';

export function ugandaDate(timestamp: string) {
  const time = new Date(timestamp);
  return Number.isFinite(time.valueOf()) ? casualClock(time).today : undefined;
}

type Movement = { date: string; amount: number };

// The invoice holds the latest cumulative amount. Only a dated payment event
// can place part of that amount into a particular day or reporting period.
function datedPayments(state: EstateState) {
  const sales = new Map<string, Movement[]>(), expenses = new Map<string, Movement[]>();
  const seen = new Set<string>();
  for (const event of state.audit) {
    if (event.action !== 'sale.review' && event.action !== 'sale.collect' && event.action !== 'expense.pay') continue;
    if (seen.has(event.id)) continue;
    seen.add(event.id);
    try {
      const detail = JSON.parse(event.detail);
      const id = detail?.after?.id;
      const { date, amount } = detail?.context ?? {};
      if (typeof id !== 'string' || !Number.isSafeInteger(amount) || amount <= 0 ||
          typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || ugandaDate(date) !== date) continue;
      const index = event.action === 'expense.pay' ? expenses : sales;
      const list = index.get(id) ?? [];
      list.push({ date, amount });
      index.set(id, list);
    } catch { /* Legacy audit descriptions may be plain text. */ }
  }
  return { sales, expenses };
}

export function periodCash(state: EstateState, from: string, to: string, today: string) {
  const payments = datedPayments(state);
  const daily = new Map<string, { collected: number; paid: number }>();
  const byCrop: Record<Crop, number> = { tea: 0, coffee: 0, hass: 0 };
  function ledger(key: 'collected' | 'paid') {
    let inPeriod = 0, due = 0, undated = 0;
    function invoice(date: string, total: number, settled: number, entries: Movement[] = [], crop?: Crop) {
      if (date > to) return;
      const valid = entries.filter(item => item.date >= date && item.date <= today);
      const known = valid.reduce((sum, item) => sum + item.amount, 0);
      // An inconsistent history cannot substantiate more than the invoice.
      const consistent = known <= settled;
      const missing = consistent ? settled - known : settled;
      undated += missing;
      due += total - (to >= today ? missing : 0);
      if (!consistent) return;
      for (const item of valid) {
        if (item.date > to) continue;
        due -= item.amount;
        if (item.date < from) continue;
        inPeriod += item.amount;
        if (crop) byCrop[crop] += item.amount;
        const day = daily.get(item.date) ?? { collected: 0, paid: 0 };
        day[key] += item.amount;
        daily.set(item.date, day);
      }
    }
    function summary() {
      return { inPeriod, dueAtEnd: undated && to < today ? null : due, undated };
    }
    return { invoice, summary };
  }
  const buyers = ledger('collected'), suppliers = ledger('paid');
  for (const sale of state.sales)
    if (activeInvoice(sale,to)) buyers.invoice(sale.date, sale.total, sale.received, payments.sales.get(sale.id), sale.crop);
  for (const expense of state.expenses) {
    if (!expense.approvedAt) continue;
    suppliers.invoice(expense.date, expense.amount, expense.paid, payments.expenses.get(expense.id));
  }
  return { buyers: buyers.summary(), suppliers: suppliers.summary(), daily, byCrop };
}
