import { stockKey, voidDay } from './crop-stock';
import { livestockSummary } from './livestock';
import type { EstateState, Sale } from './types';

// Existing invoices predate manager review and keep their original payment history.
export function activeInvoice(sale: Sale, through?: string) {
  const status=sale.hassStatus ?? sale.coffeeStatus;
  if (status && status !== 'approved') return false;
  return !sale.voided || (sale.crop!=='tea' && !!through && voidDay(sale.voided.at) > through);
}

export function cropPrice(state: EstateState, crop:'coffee'|'hass', product:string, unit:string, day:string) {
  const key = stockKey(crop, product, unit);
  const prices=crop==='coffee'?state.coffeePrices:state.hassPrices;
  return prices?.filter(p => p.effectiveFrom <= day && stockKey(crop,p.product,p.unit) === key)
    .sort((a,b) => b.effectiveFrom.localeCompare(a.effectiveFrom) || b.sequence - a.sequence)[0];
}

export function pendingCropPayments(state: Pick<EstateState,'coffeeTransactions'|'hassTransactions'>, through?:string) {
  const amounts=new Map<string,number>();
  for (const e of [...state.coffeeTransactions ?? [], ...state.hassTransactions ?? []]) {
    if (e.kind!=='payment' || !e.saleId || e.status!=='pending' || !e.amount || (through && e.date>through)) continue;
    amounts.set(e.saleId,(amounts.get(e.saleId) || 0)+e.amount);
  }
  return amounts;
}

export function pendingCropPayment(state: Pick<EstateState,'coffeeTransactions'|'hassTransactions'>, saleId:string) {
  return pendingCropPayments(state).get(saleId) || 0;
}

export function repeatedCropSale(state:EstateState, sale:Pick<Sale,'crop'|'date'|'buyer'|'product'|'unit'|'quantity'>) {
  const name = (s:string) => s.trim().toLowerCase().replace(/\s+/g,' ');
  return state.sales.some(s => s.crop === sale.crop && !s.voided && (s.hassStatus ?? s.coffeeStatus) !== 'rejected' &&
    s.date === sale.date && name(s.buyer) === name(sale.buyer) && s.quantity === sale.quantity &&
    stockKey(s.crop,s.product,s.unit) === stockKey(sale.crop,sale.product,sale.unit));
}

// Use separate ledgers for the transfers. A crop payment cannot fund a livestock refund.
export function coffeeLedger(state:EstateState, through?:string) {
  return livestockSummary((state.coffeeTransactions ?? []).filter(e=>!through || e.date<=through));
}

export function managerLedger(state:EstateState, through?:string) {
  return livestockSummary([...(state.livestockEntries ?? []), ...(state.coffeeTransactions ?? [])]
    .filter(e=>!through || e.date<=through));
}
