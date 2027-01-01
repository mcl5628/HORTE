import { activeInvoice, pendingCropPayments } from './coffee-sales';
import { periodCash } from './analytics-cash';
import { products } from './livestock';
import { livestockReport } from './livestock-report';
import { CROP_LABELS, type Crop, type EstateState } from './types';

// Invoice dates determine sales. Collections can settle invoices from earlier periods.
export function enterpriseSales(state: EstateState, from: string, to: string, today: string) {
  const livestock = livestockReport(state, from, to);
  const { buyers } = periodCash(state, from, to, today);
  const crops: Record<Crop, number> = {tea:0, coffee:0, hass:0};
  const pending=pendingCropPayments(state,to);
  let awaitingCollection=0;
  for (const sale of state.sales) {
    if (!activeInvoice(sale,to) || sale.date>to) continue;
    awaitingCollection+=pending.get(sale.id) || 0;
    if (sale.date >= from) crops[sale.crop] += sale.total;
  }
  const rows = [
    ...(Object.keys(crops) as Crop[]).map(crop => ({label:CROP_LABELS[crop], value:crops[crop]})),
    ...livestock.rows.map(r => ({label:products[r.product], value:r.value})),
  ];
  const total = rows.reduce((n,row) => n + row.value, 0);
  return {
    rows, total, livestock, buyers,
    collected: buyers.inPeriod + livestock.collected,
    due: buyers.dueAtEnd === null ? null : buyers.dueAtEnd - awaitingCollection + livestock.due,
  };
}
