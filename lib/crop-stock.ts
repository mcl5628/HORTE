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
  const name=entry.crop==='coffee'?'Coffee':'Hass';
  throw new Error('Record harvests in '+name+' for manager approval. Earlier manual records are read-only.');
}

// Project approved batches into the register without writing a second harvest.
export function harvestRegister(state: EstateState) {
  const approved = (state.coffeeEntries ?? []).filter(e => e.kind === 'harvest' && e.status === 'approved');
  const hass = (state.hassEntries ?? []).filter(e=>e.kind==='harvest' && e.status==='approved');
  const sources = new Set([...approved.map(e=>source('coffee',e.date,e.block)),...hass.map(e=>source('hass',e.date,e.block))]);
  const manual = state.production.filter(e => !sources.has(source(e.crop, e.date, e.block)));
  return [
    ...manual.map(e => ({...e, batch:false, origin:'Earlier manual entry'})),
    ...hass.map(e=>({
      id:e.id,date:e.date,crop:'hass' as const,block:e.block,grade:e.grade || e.item,quantity:e.quantity,
      unit:'kg',notes:e.notes || '',batch:true,origin:'Hass · '+e.reference,
    })),
    ...approved.map(e => ({
      id:e.id, date:e.date, crop:'coffee' as const, block:e.block, grade:e.harvestForm || e.item,
      quantity:e.quantity, unit:'kg', notes:e.notes || '', batch:true, origin:'Coffee · ' + e.reference,
    })),
  ];
}

export function voidDay(at:string) {
  return new Date(Date.parse(at) + 3 * 60 * 60 * 1000).toISOString().slice(0,10);
}

type CoffeeFlow = 'restored' | 'harvest' | 'manual' | 'processed' | 'dried' | 'reserved' | 'sold';
function coffeeMovements(state: EstateState, post: (product:string, unit:string, date:string, kind:CoffeeFlow, quantity:number)=>void,
  omitSale?:string) {
  const batches = new Map<string,{grade:string; quantity:number}>();
  for (const row of harvestRegister(state)) {
    if (row.crop !== 'coffee') continue;
    if (row.batch) batches.set(row.id, row);
    post(row.grade, row.unit, row.date, row.batch ? 'harvest' : 'manual', row.quantity);
  }
  for (const e of state.coffeeEntries ?? []) {
    if (e.kind !== 'drying' || !e.batchId || e.status === 'cancelled') continue;
    const batch = batches.get(e.batchId);
    if (!batch) continue;
    // Returned batches stay reserved until corrected or explicitly cancelled.
    post(batch.grade, 'kg', e.date, e.status === 'approved' ? 'processed' : 'reserved', batch.quantity);
    if (e.status === 'approved') post('Dried coffee', 'kg', e.date, 'dried', e.quantity);
  }
  for (const sale of state.sales) {
    if (sale.crop !== 'coffee' || sale.coffeeStatus === 'rejected' || sale.id === omitSale) continue;
    post(sale.product, sale.unit, sale.date, sale.coffeeStatus === 'pending' ? 'reserved' : 'sold', sale.quantity);
    if (sale.voided) post(sale.product, sale.unit, voidDay(sale.voided.at), 'restored', sale.quantity);
  }
}

export function coffeeStockReport(state: EstateState, from:string, to:string) {
  const rows = new Map<string, {product:string; unit:string; opening:number; reserved:number; harvest:number;
    manual:number; processed:number; dried:number; restored:number; sold:number}>();
  coffeeMovements(state,(product,unit,date,kind,quantity)=>{
    if (date > to) return;
    const key = stockKey('coffee',product,unit);
    const row = rows.get(key) ?? {product:product || 'Ungraded',unit,opening:0,reserved:0,harvest:0,manual:0,processed:0,dried:0,restored:0,sold:0};
    const units = Math.round(quantity * 1000);
    if (kind === 'reserved' || date >= from) row[kind] += units;
    else row.opening += kind === 'sold' || kind === 'processed' ? -units : units;
    rows.set(key,row);
  });
  return [...rows.values()].map(r=>{
    const closing = r.opening + r.harvest + r.manual + r.dried + r.restored - r.processed - r.sold;
    return {product:r.product,unit:r.unit,opening:r.opening/1000,harvest:r.harvest/1000,manual:r.manual/1000,
      processed:r.processed/1000,dried:r.dried/1000,restored:r.restored/1000,sold:r.sold/1000,closing:closing/1000,
      reserved:r.reserved/1000,available:(closing-r.reserved)/1000};
  });
}

export function saleableHass(grade:string, unit:string) {
  return unit==='kg' && clean(grade)!=='rejected';
}

type HassFlow='harvest'|'legacy'|'reserved'|'sold'|'restored';
function hassMovements(state:EstateState, post:(product:string,date:string,kind:HassFlow,qty:number)=>void,omitSale?:string) {
  for (const row of harvestRegister(state)) {
    if (row.crop!=='hass' || !saleableHass(row.grade,row.unit)) continue;
    post(row.grade || 'Ungraded',row.date,row.batch?'harvest':'legacy',row.quantity);
  }
  for (const sale of state.sales) {
    if (sale.crop!=='hass' || sale.hassStatus==='rejected' || sale.id===omitSale || !saleableHass(sale.product,sale.unit)) continue;
    post(sale.product,sale.date,sale.hassStatus==='pending'?'reserved':'sold',sale.quantity);
    if (sale.voided) post(sale.product,voidDay(sale.voided.at),'restored',sale.quantity);
  }
}

export function hassStockReport(state:EstateState,from:string,to:string) {
  const rows=new Map<string,Record<HassFlow|'opening',number> & {grade:string}>();
  hassMovements(state,(grade,date,kind,qty)=>{
    if (date>to) return;
    const key=clean(grade);
    const row=rows.get(key) ?? {grade,opening:0,harvest:0,legacy:0,sold:0,reserved:0,restored:0};
    const weight=Math.round(qty*1000);
    if (date>=from || kind==='reserved') row[kind]+=weight;
    else row.opening+=kind==='sold'?-weight:weight;
    rows.set(key,row);
  });
  return [...rows.values()].map(r=>{
    const closing=r.opening+r.harvest+r.legacy+r.restored-r.sold;
    return {grade:r.grade,opening:r.opening/1000,harvest:r.harvest/1000,legacy:r.legacy/1000,sold:r.sold/1000,
      restored:r.restored/1000,closing:closing/1000,reserved:r.reserved/1000,available:(closing-r.reserved)/1000};
  });
}

// Use thousandths throughout. A later harvest must never fund an earlier sale.
type Balance = { key: string; crop: Crop; product: string; unit: string; changes: Map<string, bigint> };
function movements(state: EstateState, omitSale?: string) {
  const balances = new Map<string, Balance>();
  function post(crop: Crop, product: string, unit: string, date: string, quantity: number) {
    const key = stockKey(crop, product, unit);
    const row = balances.get(key) ?? { key, crop, product: product || 'Ungraded', unit, changes: new Map<string,bigint>() };
    row.changes.set(date, (row.changes.get(date) ?? 0n) + BigInt(Math.round(quantity * 1000)));
    balances.set(key, row);
  }
  coffeeMovements(state,(product,unit,date,kind,quantity) =>
    post('coffee', product, unit, date, ['processed','reserved','sold'].includes(kind) ? -quantity : quantity), omitSale);
  hassMovements(state,(grade,date,kind,qty)=>
    post('hass',grade,'kg',date,kind==='sold' || kind==='reserved' ? -qty : qty),omitSale);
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
  if (sale.crop==='hass' && !saleableHass(sale.product,sale.unit))
    throw new Error('Hass sales require kilograms (kg). Rejected fruit cannot be sold.');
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
