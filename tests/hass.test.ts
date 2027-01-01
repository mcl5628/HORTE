import test from 'node:test';
import { withFieldWorkers } from './input-attendance';
import assert from 'node:assert/strict';
import { applyAction, emptyState } from '../lib/domain';
import { hassCanApprove, hassCanRecord, hassSummary } from '../lib/hass';
import { managerLedger } from '../lib/coffee-sales';
import { buildAnalytics } from '../lib/analytics';
import { enterpriseSales } from '../lib/enterprise-sales';
import { receiptBook, salesDocument } from '../lib/sales-receipt';
import { cropStock, hassStockReport, harvestRegister } from '../lib/crop-stock';
import { estateStock, teaInputSummary } from '../lib/tea-inputs';
import { previousWeekDrafts } from '../lib/drafts';
import { buildAttention } from '../lib/attention';
import type { Action, Actor, EstateState, HassEntry } from '../lib/types';

const NOW = new Date('2026-12-16T11:00:00+03:00');
const clerk: Actor = { id: 'hass-clerk', email: 'clerk@horte.test', name: 'Clerk', roles: ['clerk'], today: '2026-12-16' };
const manager: Actor = { id: 'hass-manager', email: 'manager@horte.test', name: 'Manager', roles: ['manager'], today: '2026-12-16' };
const director: Actor = { id: 'hass-director', email: 'director@horte.test', name: 'Director', roles: ['director'], today: '2026-12-16' };
const supervisor: Actor = { id: 'hass-supervisor', email: 'supervisor@horte.test', name: 'Supervisor', roles: ['supervisor'], team: 'hass' };
const act = (state: EstateState, type: string, payload: Record<string, unknown>, actor = clerk) => applyAction(state, { type, payload } satisfies Action, actor, NOW);
const inputPayload = { kind: 'input', date: '2026-12-15', block: 'Hass Block A', item: 'Fertilizer', quantity: 20, unit: 'kg', reference: 'HASS-BOOK-1', inputCategory: 'Fertilizer' };
const harvestPayload = { kind: 'harvest', date: '2026-12-15', block: 'Hass Block A', item: 'Hass avocados', quantity: 140.5, unit: 'kg', reference: 'HASS-BOOK-2', grade: 'Grade A', fruitCount: 420, crates: 16, destination: 'Packing shed', variety: 'Hass' };
function stock(state=emptyState(),product='Fertilizer',unit='kg') {
  withFieldWorkers(state, 'hass', '2026-12-08', '2026-12-15');
  state = act(state,'teaInput.save',{kind:'opening', date:'2026-12-01',category:'Fertilizer',product,unit,quantity:150,fields:['hass'],reference:'OPEN'});
  const {id,version}=state.teaInputEntries!.at(-1)!;
  return act(state,'teaInput.approve',{id,version},manager);
}
function save(state: EstateState, kind: HassEntry['kind'], extra: Record<string, unknown> = {}) {
  return act(state, 'hass.save', { ...(kind === 'input' ? inputPayload : harvestPayload), ...extra });
}
function approve(state: EstateState, index = 0) {
  const entry = state.hassEntries![index];
  return act(state, 'hass.approve', { id: entry.id, version: entry.version }, manager);
}

test('Hass sales use approved grade kilograms once, without adding crates or fruit twice',()=>{
  const draft=save(emptyState(),'harvest');
  assert.equal(cropStock(draft,clerk.today!).length,0);
  const s=approve(draft);
  assert.deepEqual(cropStock(s,clerk.today!).map(r=>[r.product,r.available,r.unit]),[['Grade A',140.5,'kg']]);
  assert.throws(()=>act(s,'production.save',{...harvestPayload,crop:'hass'}),/already has a harvest/);
  assert.equal(harvestRegister(s)[0].id,s.hassEntries![0].id);
  assert.throws(()=>save(s,'harvest',{quantity:150}),/Duplicate/);
  const rejected=approve(save(s,'harvest',{grade:'Rejected',quantity:20}),1);
  const summary=hassSummary(rejected,harvestPayload.date,clerk.today!);
  assert.deepEqual([summary.harvestedKg,summary.rejectedKg],[160.5,20]);
  assert.equal(cropStock(rejected,clerk.today!).length,1);
  assert.throws(()=>act(rejected,'hass.price',{effectiveFrom:harvestPayload.date,product:'Rejected',unit:'kg',price:500},manager),/saleable/);
  for (const changes of [{unit:'crates'},{unit:'fruit'},{product:'Rejected'},{product:' REJECTED '},{quantity:140.501},{date:'2026-12-14'},{product:'Grade B'}])
    assert.throws(()=>act(rejected,'sale.save',{...invoice,...changes}),/Insufficient stock|Rejected fruit/);
});

const date=harvestPayload.date;
const price={product:'Grade A',unit:'kg',effectiveFrom:date,price:2000};
const invoice={date,crop:'hass',product:'Grade A',quantity:10,unit:'kg',price:2000,buyer:'Buyer',buyerPhone:'0700000001',buyerAddress:'Town'};
const priced=()=>act(approve(save(emptyState(),'harvest')),'hass.price',price,manager);

test('Hass payments go directly to the director, with stock reserved and receipts locked until confirmed',()=>{
  let s=priced();
  const sale={...invoice,priceId:s.hassPrices![0].id,method:'mobile',amount:15000,paymentReference:'HA-P1'};
  for(const changes of [{priceId:'fake'},{price:4000},{managerEmail:manager.email},{buyerPhone:''},{buyerAddress:''},{amount:20001}])
    assert.throws(()=>act(s,'sale.save',{...sale,...changes}));
  s=act(s,'sale.save',sale);
  const id=s.sales[0].id;
  const review={id:s.hassTransactions![0].id,decision:'approve'};
  assert.equal(receiptBook(s,'numbered')[0].stamp,'Pending');
  assert.equal(enterpriseSales(s,date,date,date).total,0);
  assert.equal(cropStock(s,date)[0].available,130.5);
  assert.equal(hassStockReport(s,date,date)[0].reserved,10);
  assert.throws(()=>act(s,'receipt.print',{id,receiptSerial:1,received:0}),/cannot be printed/);
  assert.throws(()=>act(s,'sale.save',{...sale,paymentReference:'H2'}),/Matching/);
  assert.throws(()=>act(s,'sale.save',{...sale,quantity:130.501}),/Insufficient stock/);
  assert.equal(buildAttention(s,director,NOW).find(e=>e.id==='hass-receipts')?.target?.recordId,review.id);
  assert.equal(previousWeekDrafts(s,director,new Date('2026-12-22T07:00:00Z')).find(d=>d.sourceId===review.id)?.view,'production');
  assert.throws(()=>act(s,'sale.review',review,manager),/director/);
  assert.throws(()=>act(s,'sale.review',review,clerk),/role/);
  const refused=act(s,'sale.review',{...review,decision:'reject',reason:'Wrong buyer'},director);
  assert.equal(cropStock(refused,date)[0].available,140.5);
  assert.equal(receiptBook(refused,'numbered')[0].stamp,'Void');
  s=act(s,'sale.review',review,director);
  assert.throws(()=>act(s,'sale.review',review,director),/pending/);
  assert.equal(cropStock(s,date)[0].available,130.5);
  assert.equal(salesDocument(s,s.sales[0]).approvedBy,director.name);
  assert.equal(salesDocument(s,s.sales[0]).balance,5000);
  assert.equal(managerLedger(s).held,0);
  const collection={date:clerk.today,id,amount:5000,method:'cash',reference:'HA-P2'};
  assert.throws(()=>act(s,'sale.collect',{...collection,reference:'HA P1'}),/reference/);
  s=act(s,'sale.collect',collection);
  assert.throws(()=>act(s,'sale.collect',{...collection,reference:'HA-P3'}),/pending/);
  assert.equal(enterpriseSales(s,date,clerk.today!,clerk.today!).due,0);
  s=act(s,'sale.review',{...review,id:s.hassTransactions!.at(-1)!.id},director);
  assert.equal(managerLedger(s).held,0);
  assert.equal(salesDocument(s,s.sales[0]).payments.length,2);
  assert.equal(enterpriseSales(s,date,date,clerk.today!).collected,15000);
  assert.equal(enterpriseSales(s,clerk.today!,clerk.today!,clerk.today!).collected,5000);
  assert.equal(hassStockReport(s,clerk.today!,clerk.today!)[0].opening,130.5);
  assert.equal(receiptBook(s,'numbered').length,1);
  const first=buildAnalytics(s,date,date,NOW);
  assert.equal(first.hass.paidToDirector,15000);
  assert.equal(first.hass.stock[0].closing,130.5);
  assert.equal(buildAnalytics(s,clerk.today!,clerk.today!,NOW).hass.paidToDirector,5000);
});

test('Hass credit sale retains its quoted price and voiding restores only on the void date',()=>{
  let s=priced();
  s=act(s,'sale.save',{...invoice,priceId:s.hassPrices![0].id,quantity:18.125});
  s=act(s,'hass.price',{...price,price:3000},manager);
  s=act(s,'sale.review',{id:s.hassTransactions![0].id,decision:'approve'},director);
  assert.equal(s.sales[0].total,36250);
  s=act(s,'sale.void',{id:s.sales[0].id,reason:'No delivery',stockVerified:true},manager);
  assert.equal(hassStockReport(s,date,date)[0].closing,122.375);
  assert.equal(hassStockReport(s,clerk.today!,clerk.today!)[0].closing,140.5);
  assert.equal(enterpriseSales(s,date,date,clerk.today!).total,36250);
});

test('Hass input and harvest are separate saved records; only approved entries reach reports', () => {
  let state = save(stock(), 'input', { quantity: 22.5 });
  state = save(state, 'harvest');
  assert.equal(state.hassEntries?.length, 2);
  assert.ok(state.hassEntries?.every(e => e.status === 'pending' && e.id.startsWith('hass_')));
  let report = hassSummary(state, '2026-12-01', '2026-12-16');
  assert.equal(report.harvestedKg, 0);
  assert.equal(report.inputs, 0);
  state = approve(state);
  report = hassSummary(state, '2026-12-01', '2026-12-16');
  assert.equal(report.inputs, 1);
  assert.equal(report.inputTotals.kg, 22.5);
  assert.equal(report.harvestedKg, 0);
  state = approve(state, 1);
  report = hassSummary(state, '2026-12-01', '2026-12-16');
  assert.equal(report.harvestBatches, 1);
  assert.equal(report.harvestedKg, 140.5);
  assert.deepEqual({ fruits: report.fruits, crates: report.crates }, { fruits: 420, crates: 16 });
  assert.deepEqual(report.blocks, [{ block: 'Hass Block A', kg: 140.5, batches: 1, fruits: 420, crates: 16 }]);
});

test('Hass input units remain separate and approved harvests are grouped by block', () => {
  let state = emptyState();
  for (const [unit, quantity] of [['kg', 4.25], ['litres', 1.5], ['pieces', 125], ['bags', 2]] as const) {
    state = stock(state,`Input ${unit}`,unit);
    state = save(state, 'input', { unit, quantity, item: `Input ${unit}`, reference: `REF-${unit}` });
    state = approve(state, state.hassEntries!.length - 1);
  }
  state = save(state, 'harvest', { date: '2026-12-14', quantity: 100, block: 'Block B', fruitCount: 700, crates: 12 });
  state = approve(state, state.hassEntries!.length - 1);
  state = save(state, 'harvest', { date: '2026-12-15', quantity: 12.375, block: 'Block B', fruitCount: 200, crates: 3 });
  state = approve(state, state.hassEntries!.length - 1);
  const report = hassSummary(state, '2026-12-14', '2026-12-15');
  assert.deepEqual(report.inputTotals, { kg: 4.25, litres: 1.5, pieces: 125, bags: 2 });
  assert.equal(report.harvestedKg, 112.375);
  assert.deepEqual(report.blocks, [{ block: 'Block B', kg: 112.375, batches: 2, fruits: 900, crates: 15 }]);
  assert.equal(hassSummary(state, '2026-12-14', '2026-12-14').harvestedKg, 100);
  assert.equal(hassSummary(state, '2026-12-16', '2026-12-16').harvestBatches, 0);
});

test('Hass approval is manager-only, independent of record entry, and locks the record', () => {
  let state = save(emptyState(), 'harvest');
  const entry = state.hassEntries![0];
  assert.equal(hassCanRecord(clerk), true);
  assert.equal(hassCanRecord(manager), false);
  assert.equal(hassCanApprove(manager, entry), true);
  assert.equal(hassCanApprove({ ...manager, id: clerk.id }, entry), false);
  assert.throws(() => act(state, 'hass.approve', { id: entry.id, version: entry.version }, clerk), /role/);
  assert.throws(() => act(state, 'hass.approve', { id: entry.id, version: entry.version }, director), /role/);
  assert.throws(() => act(state, 'hass.save', harvestPayload, manager), /role/);
  assert.throws(() => act(state, 'hass.save', harvestPayload, director), /role/);
  assert.throws(() => act(state, 'hass.save', harvestPayload, supervisor), /role/);
  state = approve(state);
  const approved = state.hassEntries![0];
  assert.equal(approved.status, 'approved');
  assert.equal(approved.approvedBy, manager.id);
  assert.throws(() => act(state, 'hass.save', { ...harvestPayload, id: entry.id, version: approved.version }), /Approved or cancelled/);
  assert.throws(() => act(state, 'hass.cancel', { id: entry.id, version: approved.version, reason: 'Undo' }), /cancel/);
  assert.throws(() => act(state, 'hass.approve', { id: entry.id, version: approved.version }, manager), /separate manager/);
});

test('Hass validates work date, units, quantity, grade, fruit counts, references and input category', () => {
  const state = emptyState();
  const invalid = (kind: HassEntry['kind'], payload: Record<string, unknown>, expected: RegExp) =>
    assert.throws(() => save(state, kind, payload), expected);
  invalid('harvest', { date: '2026-12-17' }, /future/);
  invalid('harvest', { date: '2026-02-30' }, /valid activity date/);
  invalid('harvest', { quantity: -1 }, /positive/);
  invalid('harvest', { quantity: 0 }, /positive/);
  invalid('harvest', { quantity: Number.NaN }, /positive/);
  invalid('harvest', { quantity: 1.0001 }, /3 decimal/);
  invalid('harvest', { unit: 'crates' }, /kilograms/);
  invalid('harvest', { fruitCount: 2.3 }, /whole number/);
  invalid('harvest', { crates: -1 }, /whole number/);
  invalid('harvest', { grade: 'Best' }, /valid harvest grade/);
  invalid('harvest', { block: '' }, /required/);
  invalid('harvest', { reference: '' }, /required/);
  invalid('input', { unit: 'gallons' }, /valid input unit/);
  invalid('input', { inputCategory: 'Made-up' }, /valid input category/);
  invalid('input', { areaAcres: -2 }, /zero or a positive/);
  invalid('input', { supplier: 'x'.repeat(151) }, /too long/);
});

test('returned Hass entries can be edited and resubmitted; stale versions and invalid cancellations are rejected', () => {
  let state = save(stock(), 'input');
  const first = state.hassEntries![0];
  assert.throws(() => act(state, 'hass.return', { id: first.id, version: first.version, reason: '' }, manager), /required/);
  state = act(state, 'hass.return', { id: first.id, version: first.version, reason: 'Verify input supplier' }, manager);
  const returned = state.hassEntries![0];
  assert.equal(returned.status, 'returned');
  assert.throws(() => act(state, 'hass.approve', { id: first.id, version: first.version }, manager), /changed/);
  assert.throws(() => act(state, 'hass.save', { ...inputPayload, id: first.id, version: first.version }), /changed/);
  state = save(state, 'input', { id: first.id, version: returned.version, supplier: 'Approved supplier' });
  assert.equal(state.hassEntries![0].status, 'pending');
  assert.equal(state.hassEntries![0].supplier, 'Approved supplier');
  assert.equal(state.hassEntries![0].recordedBy, first.recordedBy);
  const pending = state.hassEntries![0];
  assert.throws(() => act(state, 'hass.cancel', { id: pending.id, version: pending.version, reason: '' }), /required/);
  state = act(state, 'hass.cancel', { id: pending.id, version: pending.version, reason: 'Duplicate supervisor entry' });
  assert.equal(state.hassEntries![0].status, 'cancelled');
  assert.equal(hassSummary(state, '2026-12-01', '2026-12-16').inputs, 0);
});

test('Hass drafts preserve old dates and attention alerts use the assigned role only', () => {
  let state = save(stock(), 'input', { date: '2026-12-08' });
  const first = state.hassEntries![0];
  state = save(state, 'harvest', { date: '2026-12-15' });
  const current = state.hassEntries![1];
  const futureWeek = new Date('2026-12-16T12:00:00+03:00');
  const previous = previousWeekDrafts(state, clerk, futureWeek);
  const draft = previous.find(x => x.sourceId === first.id)!;
  assert.equal(draft.kind, 'hass');
  assert.equal(draft.target.recordId, first.id);
  assert.equal(draft.weekStart, '2026-12-07');
  assert.equal(draft.view, 'hass');
  assert.equal(previous.some(x => x.sourceId === current.id), false);
  assert.equal(buildAttention(state, manager, futureWeek).find(x => x.id === 'hass-approval')?.count, 1);
  assert.equal(buildAttention(state, director, futureWeek).some(x => x.id === 'hass-approval'), false);
  state = act(state, 'hass.return', { id: current.id, version: current.version, reason: 'Please confirm batch weight' }, manager);
  assert.equal(buildAttention(state, clerk, futureWeek).find(x => x.id === 'hass-returned')?.count, 1);
  assert.equal(buildAttention(state, manager, futureWeek).some(x => x.id === 'hass-returned'), false);
});

test('Hass duplicate applications cannot deduct stock twice, including legacy copies at approval', () => {
  const line = { productBatch: 'Lot 91', applicationMethod: 'Spot placement' };
  const pending = save(stock(), 'input', line);
  const original = pending.hassEntries![0];
  const balance = (s: EstateState) => estateStock(s, clerk.today!)[0].balance;
  assert.equal(balance(pending), 150);
  assert.throws(() => save(pending, 'input', { ...line, block: 'HASS  Block a', item: 'FERTILIZER', productBatch: 'lot   91' }), /Duplicate/);
  const corrected = save(pending, 'input', { ...line, id: original.id, version: original.version, areaAcres: 2.5 });
  const done = approve(corrected);
  assert.equal(balance(done), 130);
  assert.throws(() => save(done, 'input', line), /Duplicate/);
  assert.doesNotThrow(() => save(done, 'input', { productBatch: 'Lot 92' }));
  assert.doesNotThrow(() => save(done, 'input', { ...line, reference: 'NEXT-LINE' }));
  done.hassEntries!.push({ ...original, id: 'imported-copy' });
  assert.throws(() => approve(done, 1), /Duplicate/);
  assert.equal(balance(done), 130);
});

test('Hass harvests reject repeated loads while allowing distinct grades, blocks and references', () => {
  const pending = save(emptyState(), 'harvest');
  const first = pending.hassEntries![0];
  const done = approve(pending);
  assert.throws(() => save(done, 'harvest', { reference: 'hass-book-2', block: 'HASS   block a' }), /Duplicate/);
  assert.doesNotThrow(() => save(done, 'harvest', { grade: 'Grade B' }));
  assert.doesNotThrow(() => save(done, 'harvest', { block: 'Block B' }));
  const separate = save(done, 'harvest', { reference: 'BOOK-3' });
  assert.notEqual(separate.hassEntries![1].id, first.id);
  done.hassEntries!.push({ ...first, id: 'old-copy' });
  assert.throws(() => approve(done, 1), /Duplicate/);
  const report = hassSummary(done, '2026-12-15', '2026-12-16');
  assert.deepEqual([report.harvestBatches, report.harvestedKg, report.fruits, report.crates], [1, 140.5, 420, 16]);
});

test('Hass harvest and store reports group historical blocks across spacing and case', () => {
  let state = approve(save(stock(), 'harvest'));
  state = approve(save(state, 'harvest', { reference:'NEXT', quantity:59.5, fruitCount:180, crates:4 }), 1);
  state = approve(save(state, 'input'), 2);
  state = approve(save(state, 'input', { reference:'NEXT-INPUT' }), 3);
  for (const index of [1, 3]) state.hassEntries![index].block = ' hass  BLOCK a ';
  const report = hassSummary(state, '2026-12-15', '2026-12-16');
  assert.deepEqual(report.blocks, [{block:'Hass Block A', kg:200, batches:2, fruits:600, crates:20}]);
  assert.equal(teaInputSummary(state, '2026-12-15', '2026-12-16', 'hass').blocks.length, 1);
});

test('Hass earlier drafts stay in their week and cancelled entries release their reference', () => {
  const pending = save(emptyState(), 'harvest', { date:'2026-12-08' });
  const {id,version} = pending.hassEntries![0];
  const returned = act(pending, 'hass.return', {id, version, reason:'Confirm fruit count'}, manager);
  const edit = {id, version:returned.hassEntries![0].version};
  assert.throws(() => save(returned,'harvest',{...edit,date:'2026-12-15'}), /original week/);
  assert.throws(() => save(returned,'harvest',{date:'2026-12-08'}), /Duplicate/);
  const fixed = save(returned,'harvest',{...edit,date:'2026-12-09',fruitCount:410});
  assert.equal(fixed.hassEntries![0].id, id);
  assert.ok(previousWeekDrafts(fixed, clerk, NOW).some(row => row.sourceId === id));
  const cancelled = act(returned, 'hass.cancel', {...edit, reason:'Wrong book line'});
  assert.doesNotThrow(() => save(cancelled,'harvest',{date:'2026-12-08'}));
});

test('Hass actions emit auditable before/after changes without touching generic production or payroll', () => {
  const initial = emptyState();
  let state = save(initial, 'harvest');
  assert.equal(initial.hassEntries?.length, 0);
  assert.deepEqual(state.production, []);
  assert.equal(state.audit.at(-1)?.action, 'hass.save');
  assert.equal(state.audit.length, 1);
  state = approve(state);
  assert.equal(state.audit.length, 2);
  assert.equal(state.audit.at(-1)?.action, 'hass.approve');
  assert.deepEqual(state.sales, []);
  assert.deepEqual(state.weeks, []);
});
