import type { EstateState } from './types';

export const pagesPerBook = 99999;
export const bookVolume = (serial: number) => Math.ceil(serial / pagesPerBook);
export const pageNumber = (serial: number) => String((serial - 1) % pagesPerBook + 1).padStart(5,'0');
export const pageLabel = (serial: number) => 'Book ' + bookVolume(serial) + ' / ' + pageNumber(serial);

// The server assigns this inside the revision-guarded sale mutation. Closed
// pages stay in their original ledger and continue to reserve their numbers.
export function nextReceiptSerial(state: Pick<EstateState,'sales'|'livestockEntries'>) {
  let last = 0;
  for (const sale of state.sales) last = Math.max(last, sale.receiptSerial ?? 0);
  for (const entry of state.livestockEntries ?? []) {
    if (entry.kind === 'sale') last = Math.max(last, entry.receiptSerial ?? 0);
  }
  return last + 1;
}

const small = ['zero','one','two','three','four','five','six','seven','eight','nine','ten','eleven','twelve','thirteen',
  'fourteen','fifteen','sixteen','seventeen','eighteen','nineteen'];
const tens = ['','','twenty','thirty','forty','fifty','sixty','seventy','eighty','ninety'];
function words(n: number): string {
  if (n < 20) return small[n];
  if (n < 100) return tens[Math.floor(n / 10)] + (n % 10 ? '-' + small[n % 10] : '');
  const scales = [[1e15,'quadrillion'],[1e12,'trillion'],[1e9,'billion'],[1e6,'million'],[1000,'thousand'],[100,'hundred']] as const;
  const [scale, name] = scales.find(([value]) => n >= value)!;
  const rest = n % scale;
  return words(Math.floor(n / scale)) + ' ' + name + (rest ? (rest < 100 ? ' and ' : ' ') + words(rest) : '');
}

export function shillingsInWords(amount: number) {
  if (!Number.isSafeInteger(amount) || amount < 0) return '';
  const value = words(amount);
  return value[0].toUpperCase() + value.slice(1) + ' Uganda shilling' + (amount === 1 ? '' : 's') + ' only';
}
