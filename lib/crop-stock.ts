import type { Crop, EstateState, Production, Sale } from './types';

export const cropUnits = ['kg', 'crates', 'cartons', 'fruit', 'bags'];
const clean = (value = '') => value.trim().replace(/\s+/g, ' ').toLowerCase();
const source = (crop: Crop, date: string, block: string) => JSON.stringify([crop, date, clean(block)]);
export const stockKey = (crop: Crop, product: string, unit: string) =>
  JSON.stringify([crop, clean(product) || 'ungraded', clean(unit)]);

export function checkHarvestSource(state: EstateState, crop: Crop, date: string, block: string, manual: boolean) {
  const key = source(crop, date, block);
  const overlap = manual
    ? (crop === 'coffee' ? state.coffeeEntries : state.hassEntries)?.some(e =>
        e.kind === 'harvest' && e.status !== 'cancelled' && source(crop, e.date, e.block) === key)
    : state.production.some(e => source(e.crop, e.date, e.block) === key);
  if (overlap) throw new Error('This block already has a harvest for that date in ' +
    (manual ? (crop === 'coffee' ? 'Coffee' : 'Hass') : 'Production & sales') + '. Use the original register to avoid counting it twice.');
}

export function checkProduction(state: EstateState, entry: Production) {
  if (entry.crop === 'tea') throw new Error('Use the plucking register for tea.');
  if (!cropUnits.includes(entry.unit)) throw new Error('Choose a valid harvest unit.');
  checkHarvestSource(state, entry.crop, entry.date, entry.block, true);
  if (state.production.some(e => e.id !== entry.id && e.date === entry.date && clean(e.block) === clean(entry.block) &&
    stockKey(e.crop,e.grade,e.unit) === stockKey(entry.crop,entry.grade,entry.unit)))
    throw new Error('This block already has a harvest for this date, grade and unit. Edit the existing quantity.');
}

// Use thousandths throughout. A later harvest must never fund an earlier sale.
type Balance = { key: string; crop: Crop; product: string; unit: string; changes: Map<string, bigint> };
function movements(state: EstateState, omitSale?: string) {
  const balances = new Map<string, Balance>();
  const registered = new Set<string>();
  function post(crop: Crop, product: string, unit: string, date: string, quantity: number) {
    const key = stockKey(crop, product, unit);
    const row = balances.get(key) ?? { key, crop, product: product || 'Ungraded', unit, changes: new Map<string,bigint>() };
    row.changes.set(date, (row.changes.get(date) ?? 0n) + BigInt(Math.round(quantity * 1000)));
    balances.set(key, row);
  }
  const coffee = (state.coffeeEntries ?? []).filter(e => e.status === 'approved');
  const batches = new Map(coffee.filter(e => e.kind === 'harvest').map(e => [e.id, e]));
  for (const e of batches.values()) {
    registered.add(source('coffee', e.date, e.block));
    post('coffee', e.harvestForm || e.item, 'kg', e.date, e.quantity);
  }
  for (const e of coffee) {
    if (e.kind !== 'drying' || !e.batchId) continue;
    const batch = batches.get(e.batchId);
    if (!batch) continue;
    post('coffee', batch.harvestForm || batch.item, 'kg', e.date, -batch.quantity);
    post('coffee', 'Dried coffee', 'kg', e.date, e.quantity);
  }
  for (const e of state.hassEntries ?? []) {
    if (e.status !== 'approved' || e.kind !== 'harvest') continue;
    registered.add(source('hass', e.date, e.block));
    // Crates and fruit counts describe the same kilograms, not additional stock.
    post('hass', e.grade || e.item, 'kg', e.date, e.quantity);
  }
  for (const e of state.production) {
    if (e.crop !== 'tea' && !registered.has(source(e.crop, e.date, e.block)))
      post(e.crop, e.grade, e.unit, e.date, e.quantity);
  }
  for (const s of state.sales) {
    if (s.id !== omitSale && s.crop !== 'tea') post(s.crop, s.product, s.unit, s.date, -s.quantity);
  }
  return balances;
}

export function cropStock(state: EstateState, date: string, omitSale?: string) {
  return [...movements(state, omitSale).values()].map(({changes, ...row}) => {
    let balance = 0n;
    for (const [day, delta] of changes) if (day <= date) balance += delta;
    let available = balance;
    for (const day of [...changes.keys()].filter(d => d > date).sort()) {
      balance += changes.get(day)!;
      if (balance < available) available = balance;
    }
    return { ...row, available: Number(available) / 1000 };
  });
}

export function checkSaleStock(state: EstateState, sale: Sale) {
  if (sale.crop === 'tea') return;
  const key = stockKey(sale.crop, sale.product, sale.unit);
  const row = cropStock(state, sale.date, sale.id).find(r => r.key === key);
  if (!row || sale.quantity > row.available)
    throw new Error(`Insufficient stock for ${sale.product}. Available on ${sale.date} after other sales and drying: ${Math.max(0, row?.available ?? 0)} ${sale.unit}.`);
}

// Compare each date so unrelated pre-existing shortfalls do not freeze corrections.
export function checkStockChange(before: EstateState, after: EstateState) {
  const prior = movements(before);
  const next = movements(after);
  for (const [key, row] of prior) {
    const updated = next.get(key)?.changes;
    let oldQty = 0n, newQty = 0n;
    for (const day of [...new Set([...row.changes.keys(), ...updated?.keys() ?? []])].sort()) {
      oldQty += row.changes.get(day) ?? 0n;
      newQty += updated?.get(day) ?? 0n;
      if (newQty < 0n && newQty < oldQty)
        throw new Error(`Insufficient stock for ${row.product} on ${day}. Check recorded sales and drying before changing this harvest.`);
    }
  }
}
