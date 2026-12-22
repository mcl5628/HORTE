import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, emptyState } from '../lib/domain';
import { availableForSale, livestockSummary, sellingPrice } from '../lib/livestock';
import { salesDocument } from '../lib/sales-receipt';
import { eggCount, eggLabel, eggStockThrough } from '../lib/eggs';
import { animalRegister, saleAnimals, unassigned } from '../lib/animals';
import { curveData, dayTotal, sessionIndex, trend } from '../lib/animal-production';
import { buildAttention } from '../lib/attention';
import { transferReferenceUsed } from '../lib/mobile-money';
import type { Actor, Role } from '../lib/types';

const today = '2026-12-20';
function account(role: Role, id: string = role): Actor {
  return { id, email: id + '@example.test', name: id, today, roles: [role] };
}
const clerk = account('clerk'), manager = account('manager'), other = account('manager','other'), director = account('director');
const cash = { method: 'cash', managerEmail: manager.email, reference: 'RC-12' };
function farm() {
  let state = emptyState();
  state.members = [manager,other].map(a => ({ ...a, authUserId: a.id, active: true }));
  function act(actor: Actor, type: string, payload: Record<string, unknown>) {
    state = applyAction(state, { type: 'livestock.' + type, payload: { date: today, ...payload } }, actor);
    return type === 'price' ? state.livestockPrices!.at(-1)!.id : state.livestockEntries!.at(-1)!.id;
  }
  const record = (payload: Record<string, unknown>) => act(clerk, 'record', payload);
  const approve = (id: string, actor = manager) => act(actor, 'review', { id, decision: 'approve' });
  const reject = (id: string) => act(manager, 'review', { id, decision: 'reject', reason: 'Correction needed' });
  const summary = () => livestockSummary(state.livestockEntries);
  const alerts = (a: Actor) => buildAttention(state,a).filter(item => item.view === 'livestock');
  return { act, record, approve, reject, summary, alerts, read: () => state };
}
const production = { kind: 'production', product: 'milk', quantity: 4.125 };
const cow = { kind: 'register', product: 'cattle', code: 'UG-001', name: 'Bella', stage: 'milking', count: 1, source: 'opening' };
const batch = { kind: 'register', product: 'birds', code: 'P-01', stage: 'layer', count: 6, source: 'existing' };

test('egg intervals for one batch can be submitted together and approved in any order', () => {
  const f = farm();
  const animalId = f.record({ ...batch, source: 'opening', count: 80 });
  f.approve(animalId);
  const collect = (session: string, quantity: number, note = '') =>
    f.record({ kind: 'production', product: 'eggs', session, quantity, note, animalId });
  const curve = () => curveData(f.read().livestockEntries!, 'birds', today, today).rows[0];
  const morningId = collect('morning', 19);
  const afternoonId = collect('afternoon', 11);
  const eveningId = collect('evening', 6);
  assert.equal(curve().values[animalId], null);
  assert.equal(f.summary().stock.eggs, 0);
  assert.throws(() => collect('morning', 20), /already/);
  assert.throws(() => collect('daily', 36), /already/);
  assert.throws(() => collect('overnight', 4), /morning/);
  f.approve(afternoonId);
  assert.equal(curve().herd, 11);
  f.approve(morningId);
  assert.equal(curve().values[animalId], 30);
  assert.equal(eggStockThrough(f.read().livestockEntries!, today).trays, 1);
  assert.throws(() => collect('afternoon', 5), /already/);
  f.reject(eveningId);
  assert.throws(() => collect('evening', 0), /zero/);
  f.approve(collect('evening', 5));
  const row = sessionIndex(f.read().livestockEntries!)(today, animalId);
  assert.equal(row.evening?.quantity, 5);
  assert.equal(dayTotal(row, 'birds'), 35);
  assert.equal(curve().herd, 35);
  assert.equal(f.summary().stock.eggs, 35);
  assert.equal(eggStockThrough(f.read().livestockEntries!, today).loose, 5);
});

test('legacy daily eggs, zero intervals and milk retain separate recording rules', () => {
  const f = farm();
  const a = f.record({ ...batch, source: 'opening' });
  f.approve(a);
  const b = f.record({ ...batch, source: 'opening', code: 'P-2' });
  f.approve(b);
  const eggs = { kind: 'production', product: 'eggs', quantity: 3, animalId: a };
  const daily = f.record({ ...eggs, session: 'daily' });
  assert.throws(() => f.record({ ...eggs, session: 'afternoon' }), /already/);
  f.approve(daily);
  assert.throws(() => f.record({ ...eggs, session: 'morning' }), /already/);
  f.approve(f.record({ ...eggs, animalId: b, session: 'afternoon', quantity: 0, note: 'None collected' }));
  const day = curveData(f.read().livestockEntries!, 'birds', today, today).rows[0];
  assert.equal(day.values[b], 0);
  assert.equal(day.herd, 3);
  const cowId = f.record(cow);
  f.approve(cowId);
  assert.throws(() => f.record({ ...production, animalId: cowId, session: 'afternoon' }), /evening/);
});

test('egg sales use whole trays at the exact tray price and leave loose eggs in stock', () => {
  assert.equal(eggLabel(eggCount(0,0)), '0 eggs');
  assert.equal(eggLabel(eggCount(0,1)), '1 egg');
  assert.equal(eggLabel(eggCount(1,0)), '1 tray (30 eggs)');
  assert.equal(eggLabel(65), '2 trays + 5 loose (65 eggs)');
  for (const [trays, loose] of [[0,30], [1.5,0], [0,1.5], [-1,2], [1,-1], [Number.MAX_SAFE_INTEGER,0]])
    assert.throws(() => eggCount(trays, loose));
  const f = farm();
  const animalId = f.record({ ...batch, source: 'opening', count: 80 });
  f.approve(animalId);
  f.approve(f.record({ kind: 'production', product: 'eggs', session: 'daily', animalId, quantity: eggCount(2,5) }));
  assert.equal(f.summary().stock.eggs, 65);
  assert.throws(() => f.act(manager, 'price', { product: 'eggs', effectiveFrom: today, unitPrice: 500 }), /tray/);
  f.act(manager, 'price', { product: 'eggs', effectiveFrom: today, unitPrice: 14000, priceUnit: 'tray' });
  const order = { kind: 'sale', product: 'eggs', buyer: 'Market' };
  assert.throws(() => f.record({ ...order, quantity: eggCount(1,4) }), /full trays/);
  f.approve(f.record({ ...order, quantity: eggCount(2,0) }));
  assert.equal(f.summary().sold, 28000);
  assert.equal(f.summary().sales[0].sale.priceUnit, 'tray');
  assert.equal(f.summary().stock.eggs, 5);
  assert.throws(() => f.record({ ...order, quantity: 30 }), /stock/);
  f.approve(f.record({ kind: 'loss', product: 'eggs', quantity: eggCount(0,2), note: 'Broken' }));
  assert.equal(f.summary().stock.eggs, 3);
});

test('approved loose collections pool across batches and weeks without a second opening count', () => {
  const f = farm();
  const register = (code: string) => {
    const id = f.record({ ...batch, code, source: 'opening', count: 50, date: '2026-12-10' });
    f.approve(id);
    return id;
  };
  const a = register('A'), b = register('B');
  const collect = (animalId: string, date: string, quantity: number) =>
    f.record({ kind: 'production', product: 'eggs', session: 'daily', animalId, date, quantity });
  const stock = (day: string) => eggStockThrough(f.read().livestockEntries!, day);
  f.approve(collect(a, '2026-12-12', 12));
  const late = collect(b, '2026-12-13', 7);
  f.approve(collect(a, '2026-12-14', 11));
  assert.equal(stock('2026-12-14').stock, 23);
  f.approve(late);
  assert.equal(stock('2026-12-13').loose, 19);
  const monday = stock('2026-12-14');
  assert.equal(monday.carried, 19);
  assert.equal(monday.collected, 11);
  assert.equal(monday.trays, 1);
  assert.equal(monday.loose, 0);
  f.approve(collect(b, '2026-12-14', 22));
  f.approve(collect(a, '2026-12-15', 13));
  f.reject(collect(b, '2026-12-15', 29));
  assert.equal(stock('2026-12-15').trays, 2);
  assert.equal(stock('2026-12-15').loose, 5);
  f.approve(f.record({ kind: 'use', product: 'eggs', quantity: 2, note: 'Kitchen' }));
  f.approve(f.record({ kind: 'loss', product: 'eggs', quantity: 1, note: 'Broken' }));
  assert.equal(stock(today).stock, f.summary().stock.eggs);
  const next = stock('2026-12-28');
  assert.equal(next.carried, 62);
  assert.equal(next.loose, 2);
  assert.equal(next.collected, 0);
  assert.equal(next.opening, 0);
});

test('legacy egg prices convert once for new sales and past partial sales retain their totals', () => {
  const f = farm();
  f.approve(f.record({ kind: 'opening', product: 'eggs', quantity: 70 }));
  const state = f.read();
  state.livestockPrices = [{ id: 'old', product: 'eggs', unitPrice: 500, effectiveFrom: today, sequence: 1,
    recordedAt: today, recordedBy: manager.id, recordedName: manager.name, note: '' }];
  state.livestockEntries!.push({ ...state.livestockEntries![0], id: 'old-sale', kind: 'sale', buyer: 'Store',
    quantity: 4, unitPrice: 500, priceId: 'old', total: 2000 });
  f.approve(f.record({ kind: 'sale', product: 'eggs', quantity: 60, buyer: 'Market' }));
  assert.deepEqual(f.summary().sales.map(s => s.sale.total), [2000, 30000]);
  assert.equal(f.summary().stock.eggs, 6);
  assert.equal(f.read().livestockPrices![0].unitPrice, 500);
  assert.equal(f.summary().sales[0].sale.unitPrice, 500);
  assert.equal(f.summary().sales[1].sale.unitPrice, 15000);
});
function morning(f: ReturnType<typeof farm>) {
  f.act(manager, 'price', { product: 'milk', effectiveFrom: today, unitPrice: 2000 });
  const animalId = f.record(cow);
  f.approve(animalId);
  f.approve(f.record({ ...production, animalId, session:'morning' }));
}
const sale = { kind: 'sale', product: 'milk', quantity: 3.125, unitPrice: 2000, buyer: 'Shop', amount: 4000, ...cash };

test('pending stock is reserved once and confirmed receipts exclude pending and rejected payments', () => {
  const f = farm();
  morning(f);
  const id = f.record(sale);
  const entries = () => f.read().livestockEntries!;
  const document = () => salesDocument(f.read(), entries().find(e => e.id === id)!);
  assert.throws(document, /approved/);
  assert.equal(f.summary().stock.milk, 4.125);
  assert.equal(f.summary().reserved.milk, 3.125);
  assert.equal(f.summary().available.milk, 1);
  assert.equal(availableForSale(entries(), 'milk', today), 1);
  f.approve(id);
  assert.equal(f.summary().reserved.milk, 0);
  assert.equal(f.summary().soldQuantity.milk, 3.125);
  assert.equal(f.summary().available.milk, 1);
  const first = document();
  assert.equal(first.status, 'Part paid');
  assert.equal(first.received, 4000);
  assert.equal(first.balance, 2250);
  const payment = { kind:'payment', saleId:id, amount:2250, ...cash, reference:'RC-13' };
  const p = f.record(payment);
  assert.equal(document().pending, 2250);
  assert.equal(document().balance, 2250);
  assert.equal(document().payments.length, 1);
  f.reject(p);
  assert.equal(document().pending, 0);
  f.approve(f.record(payment));
  const before = structuredClone(f.read());
  assert.equal(document().reference, first.reference);
  assert.equal(document().status, 'Paid in full');
  assert.equal(document().balance, 0);
  assert.deepEqual(document().payments.map(p => p.reference), ['RC-12','RC-13']);
  assert.equal(f.summary().available.milk, 1);
  assert.deepEqual(f.read(), before);
});

test('credit sales deduct whole trays at sale once, with no proof of payment until receipt', () => {
  const f = farm();
  f.approve(f.record({kind:'opening', date:'2026-12-18', product:'eggs', quantity:65}));
  f.act(manager,'price',{product:'eggs', effectiveFrom:today, priceUnit:'tray', unitPrice:14000});
  const sale = { kind:'sale', product:'eggs', quantity:60, buyer:'Shop' };
  const rejected = f.record(sale);
  assert.equal(availableForSale(f.read().livestockEntries!, 'eggs', '2026-12-19'), 5);
  f.reject(rejected);
  assert.equal(f.summary().available.eggs, 65);
  const id = f.record(sale);
  f.approve(id);
  const invoice = salesDocument(f.read(), f.read().livestockEntries!.find(e=>e.id===id)!);
  assert.equal(invoice.documentType, 'Sales invoice');
  assert.equal(invoice.quantity, 2);
  assert.equal(invoice.unit, 'tray');
  assert.equal(invoice.balance, 28000);
  assert.equal(f.summary().stock.eggs, 5);
  assert.throws(() => f.record({ ...sale, quantity:30 }), /stock/);
});

test('sale picker removes reserved tags and reduces batch counts until rejection or approval', () => {
  const f = farm();
  const tag = f.record(cow);
  f.approve(tag);
  const flock = f.record({ ...batch, source:'opening' });
  f.approve(flock);
  for (const product of ['birds','cattle']) f.act(manager,'price',{product, effectiveFrom:today,unitPrice:10000});
  const available = (species:'birds'|'cattle') => saleAnimals(f.read().livestockEntries!, species, today);
  const id = f.record({kind:'sale',product:'cattle',animalId:tag,quantity:1,buyer:'Buyer'});
  assert.equal(available('cattle').length, 0);
  f.reject(id);
  assert.equal(available('cattle').length, 1);
  const birdSale = f.record({kind:'sale',product:'birds',animalId:flock,quantity:4,buyer:'Buyer'});
  assert.equal(available('birds')[0].count,2);
  f.approve(birdSale);
  assert.equal(available('birds')[0].count,2);
  assert.equal(f.summary().available.birds,2);
});

test('manager alone publishes prices, and the server locks each sale to the applicable version', () => {
  const f = farm();
  const price = { product: 'eggs', effectiveFrom: '2026-12-19', unitPrice: 15000, priceUnit: 'tray' };
  const order = { kind: 'sale', product: 'eggs', buyer: 'Market', quantity: 90, date: '2026-12-19' };
  f.approve(f.record({ kind: 'opening', product: 'eggs', quantity: 300, date: '2026-12-17' }));
  for (const role of [clerk, director]) assert.throws(() => f.act(role, 'price', price), /role/);
  for (const change of [{ unitPrice: 0 }, { unitPrice: 1.5 }, { unitPrice: null }, { product: 'tea' },
    { effectiveFrom: '2026-02-30' }, { animalId: 'not-a-batch' }])
    assert.throws(() => f.act(manager, 'price', { ...price, ...change }));
  assert.throws(() => f.record(order), /manager/);
  const first = f.act(manager, 'price', price);
  assert.throws(() => f.act(manager, 'price', price), /already/);
  assert.throws(() => f.record({ ...order, date: '2026-12-18' }), /manager/);
  assert.throws(() => f.record({ ...order, unitPrice: 1 }), /match/);
  const original = f.record(order);
  f.act(manager, 'price', { ...price, effectiveFrom: '2026-12-21', unitPrice: 18000 });
  const updated = f.act(manager, 'price', { ...price, unitPrice: 15500 });
  assert.throws(() => f.record({ ...order, priceId: first }), /match/);
  f.approve(original);
  f.approve(f.record({ ...order, date: today, priceId: updated }));
  const sales = f.summary().sales;
  assert.deepEqual(sales.map(s => s.sale.total), [45000, 46500]);
  assert.deepEqual(sales.map(s => s.sale.priceId), [first, updated]);
  assert.equal(sellingPrice(f.read().livestockPrices!.slice().reverse(), 'eggs', today)?.unitPrice, 15500);
  assert.equal(sellingPrice(f.read().livestockPrices, 'eggs', '2026-12-21')?.unitPrice, 18000);
  assert.equal(f.read().livestockPrices![0].recordedBy, manager.id);
});

test('a specific animal price takes priority until the manager restores the product price', () => {
  const f = farm();
  const animalId = f.record(cow);
  f.approve(animalId);
  const base = { product: 'cattle', effectiveFrom: today, unitPrice: 700000 };
  const standard = f.act(manager, 'price', base);
  const offer = { ...base, animalId, unitPrice: 900000 };
  assert.throws(() => f.act(manager, 'price', { ...offer, product: 'birds' }));
  const special = f.act(manager, 'price', offer);
  const order = { kind: 'sale', product: 'cattle', animalId, quantity: 1, buyer: 'Market' };
  assert.throws(() => f.record({ ...order, unitPrice: base.unitPrice }), /match/);
  const first = f.record(order);
  assert.equal(f.read().livestockEntries!.at(-1)?.priceId, special);
  f.reject(first);
  f.act(manager, 'price', { ...offer, unitPrice: null });
  f.approve(f.record(order));
  assert.equal(f.summary().sold, base.unitPrice);
  assert.equal(f.summary().sales[0].sale.priceId, standard);
});

test('only the named manager can acknowledge sales and buyer payments, including on Sunday', () => {
  const f = farm();
  morning(f);
  const id = f.record(sale);
  assert.equal(f.summary().held, 0);
  assert.equal(f.summary().awaiting, 4000);
  assert.equal(f.alerts(manager).length, 1);
  assert.equal(f.alerts(other).length, 0);
  assert.throws(() => f.approve(id,other));
  assert.throws(() => f.approve(id,director));
  assert.throws(() => f.approve(id,clerk));
  f.approve(id);
  assert.throws(() => f.approve(id), /no longer/);
  assert.equal(f.summary().stock.milk, 1);
  assert.equal(f.summary().sold, 6250);
  assert.equal(f.summary().due, 2250);
  assert.equal(f.summary().held, 4000);
  const pay = { ...cash, kind: 'payment', saleId: id, amount: 2250, method: 'mobile' };
  assert.throws(() => f.record({ ...pay, reference: 'rc 12' }), /unique/);
  assert.throws(() => f.record({ ...pay, amount: 2251, reference: 'M2' }), /exceeds/);
  assert.throws(() => f.record({ ...pay, reference: 'M2', date: '2026-12-19' }), /precede/);
  const receipt = f.record({ ...pay, reference: 'M2' });
  assert.ok(transferReferenceUsed(f.read(), 'm-2'));
  assert.equal(f.summary().due, 0);
  assert.equal(f.summary().awaiting, 2250);
  assert.throws(() => f.record({ ...pay, reference: 'M3' }), /exceeds/);
  f.reject(receipt);
  assert.equal(f.summary().due, 2250);
  f.approve(f.record({ ...pay, reference: 'M2' }));
  assert.equal(f.summary().held, 6250);
  assert.equal(f.summary().stock.milk, 1);
  assert.equal(f.summary().awaiting, 0);
  assert.deepEqual(f.read().cash, []);
  assert.deepEqual(f.read().weeks, []);
  assert.deepEqual(f.read().sales, []);
});

test('handover reserves only the recording manager’s confirmed proceeds until director acknowledgement', () => {
  const f = farm();
  morning(f);
  const id = f.record(sale);
  const transfer = { amount: 3000, method: 'cash', reference: 'H1' };
  assert.throws(() => f.act(manager,'handover',transfer), /exceeds/);
  f.approve(id);
  assert.throws(() => f.act(other,'handover',transfer), /exceeds/);
  assert.throws(() => f.act(manager,'handover',{ ...transfer, date: '2026-12-19' }), /exceeds/);
  const handover = f.act(manager,'handover',transfer);
  assert.throws(() => f.act(manager,'handover',{ ...transfer, reference: 'H2' }), /exceeds/);
  assert.equal(f.alerts(director).length, 1);
  assert.equal(f.summary().held, 4000);
  assert.equal(f.summary().holders.get(manager.id)?.pending, 3000);
  assert.throws(() => f.approve(handover, other));
  f.act(director,'receive',{ id: handover, decision: 'reject', reason: 'Not received' });
  assert.equal(f.summary().pendingHandover, 0);
  const second = f.act(manager,'handover',transfer);
  f.act(director,'receive',{ id: second, decision: 'approve' });
  assert.equal(f.alerts(director).length, 0);
  assert.equal(f.summary().held, 1000);
  assert.equal(f.summary().handedOver, 3000);
  assert.equal(f.summary().due, 2250);
});

test('approvals reserve stock, reject fractional animals and protect past daily balances', () => {
  const f = farm();
  const birds = { kind: 'opening', product: 'birds', quantity: 4, date: '2026-12-18' };
  assert.throws(() => f.record({ ...birds, quantity: 1.5 }));
  assert.throws(() => f.record({ ...birds, kind: 'production' }));
  assert.throws(() => f.act(manager, 'record', birds));
  assert.throws(() => f.act(clerk, 'record', { kind: 'handover' }));
  const first = f.record(birds);
  assert.throws(() => f.approve(first, { ...clerk, roles: ['clerk','manager'] }));
  assert.throws(() => f.record(birds));
  f.approve(first);
  const sell = { ...birds, kind: 'sale', date: '2026-12-19', buyer: 'Buyer', unitPrice: 12000 };
  f.act(manager, 'price', { product: 'birds', effectiveFrom: sell.date, unitPrice: sell.unitPrice });
  const pending = f.record(sell);
  assert.throws(() => f.record(sell), /stock/);
  f.reject(pending);
  f.approve(f.record(sell));
  assert.equal(f.summary().stock.birds, 0);
  assert.equal(f.summary().due, 48000);
  f.approve(f.record({ kind: 'addition', product: 'birds', quantity: 6, note: 'New chicks' }));
  assert.throws(() => f.record({ ...birds, kind: 'loss', quantity: 1, note: 'Death' }), /stock/);
  const animalId = f.record(batch);
  f.approve(animalId);
  f.approve(f.record({ kind: 'production', product: 'eggs', quantity: 42, animalId }));
  f.approve(f.record({ kind: 'use', product: 'eggs', quantity: 6, note: 'Staff meals' }));
  assert.equal(f.summary().stock.eggs, 36);
  assert.throws(() => f.record({ ...production, date: '2026-12-21' }), /future/);
});

test('existing opening stock can be tagged exactly once without double counting', () => {
  const f = farm();
  f.approve(f.record({kind:'opening',product:'cattle',quantity:2}));
  const id = f.record({...cow,source:'existing'});
  assert.throws(() => f.record({...cow,code:' ug-001 '}), /already/);
  assert.throws(() => f.record({...cow,code:''}));
  assert.throws(() => f.record({...cow,code:'UG-2',count:2}));
  assert.throws(() => f.record({...cow,code:'UG-2',sex:'Male'}));
  assert.throws(() => f.record({...production,animalId:id,session:'morning'}));
  f.approve(id);
  const second = f.record({...cow,name:'',code:'UG-2',stage:'maleCalf',source:'existing'});
  assert.equal(unassigned(f.read().livestockEntries!, 'cattle'),0);
  assert.throws(() => f.record({...cow,code:'UG-3',source:'existing'}), /unassigned/);
  assert.throws(() => f.record({kind:'loss',quantity:1,product:'cattle',note:'Death'}), /unassigned/);
  f.approve(second);
  assert.equal(f.summary().stock.cattle,2);
  assert.throws(() => f.record({...production,animalId:second,session:'morning'}),/milking/);
  assert.throws(() => f.record({kind:'change',animalId:second,stage:'milking',note:'Wrong sex'}));
  const exit = {kind:'sale',animalId:second,quantity:1,product:'cattle',unitPrice:500000,buyer:'Buyer'};
  f.act(manager, 'price', { product: 'cattle', effectiveFrom: today, unitPrice: exit.unitPrice });
  const saleId = f.record(exit);
  assert.throws(() => f.record(exit));
  f.approve(saleId);
  assert.equal(f.summary().stock.cattle,1);
  assert.equal(animalRegister(f.read().livestockEntries!).find(a => a.id === second)?.count,0);
});

test('approved sessions add stock exactly once and curves preserve missing, zero, and dry periods', () => {
  const f = farm();
  const date = '2026-12-17';
  const animalId = f.record({...cow,date});
  f.approve(animalId);
  const am = {...production,animalId,session:'morning',date};
  const pm = {...am,session:'evening',quantity:0};
  assert.throws(() => f.record({...am,session:'night'}));
  assert.throws(() => f.record(production));
  const first = f.record(am);
  assert.throws(() => f.record(am));
  f.approve(first);
  assert.throws(() => f.record(am));
  assert.throws(() => f.record(pm),/zero/);
  const curves = () => curveData(f.read().livestockEntries!,'cattle',date,today).rows;
  assert.equal(curves()[0].values[animalId], null);
  assert.equal(f.summary().stock.milk,4.125);
  const mistake = f.record({...pm,quantity:25});
  assert.equal(curves()[0].herd,null);
  f.reject(mistake);
  f.approve(f.record({...pm,note:'No milk'}));
  assert.equal(curves()[0].herd,4.125);
  assert.throws(() => f.record({kind:'change',animalId,date,stage:'dry',note:'Dry period'}));
  f.approve(f.record({kind:'change',animalId,date:'2026-12-18',stage:'dry',note:'Dry period'}));
  assert.throws(() => f.record({...am,date:'2026-12-19'}));
  f.approve(f.record({kind:'change',animalId,stage:'milking',note:'Resumed'}));
  for (const session of ['morning','evening']) f.approve(f.record({...pm,session,date:today,note:'No milk'}));
  assert.deepEqual(curves().map(r => r.herd),[4.125,null,null,0]);
  assert.equal(trend([4.125,null,null,0]).delta,null);
  assert.equal(trend([10,10,10,10,10,10,10,8]).falling,true);
  assert.equal(trend([5,5.25]).delta,0.25);
  assert.throws(() => f.record({kind:'loss',quantity:1,product:'cattle',animalId,date:'2026-12-19',note:'Death'}));
});

test('splitting a poultry batch preserves stock and permits production only from layers', () => {
  const f = farm();
  const id = f.record({...batch,source:'birth',stage:'chick',sex:'Unknown'});
  f.approve(id);
  const next = {kind:'change',animalId:id,stage:'layer',count:4,note:'Started laying',code:'LAY-01'};
  assert.throws(() => f.record({...next,count:7}));
  const child = f.record(next);
  assert.throws(() => f.record(next));
  f.approve(child);
  assert.equal(f.summary().stock.birds,6);
  const birds = animalRegister(f.read().livestockEntries!);
  assert.equal(birds.find(b => b.id === id)?.count,2);
  assert.equal(birds.find(b => b.id === child)?.count,4);
  const eggs = {kind:'production',product:'eggs',quantity:3,animalId:child};
  assert.throws(() => f.record({...eggs,animalId:id}));
  f.approve(f.record(eggs));
  assert.throws(() => f.record(eggs));
  assert.equal(curveData(f.read().livestockEntries!,'birds',today,today).rows[0].herd,3);
  f.approve(f.record({kind:'health',animalId:child,note:'Vaccination recorded'}));
  assert.equal(f.summary().stock.eggs,3);
});

test('a pending flock loss cannot also be allocated to a later batch split', () => {
  const f = farm();
  const date = '2026-12-19';
  const animalId = f.record({...batch,stage:'chick',sex:'Unknown',source:'birth',date});
  f.approve(animalId);
  const loss = f.record({kind:'loss',product:'birds',animalId,date,quantity:4,note:'Loss'});
  const change = {kind:'change',animalId,stage:'pullet',count:4,code:'P-02',note:'Growing'};
  assert.throws(() => f.record(change), /pending/);
  f.approve(loss);
  assert.throws(() => f.record(change), /exceeds/);
});
