import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, emptyState } from '../lib/domain';
import { teaCanApprove, teaCanRecord, teaInputSummary, teaStockBalances } from '../lib/tea-inputs';
import { previousWeekDrafts } from '../lib/drafts';
import { buildAttention } from '../lib/attention';
import type { Actor, EstateState, TeaInputEntry } from '../lib/types';

const NOW = new Date('2026-12-16T11:00:00+03:00');
const clerk: Actor = { id:'tea-clerk', name:'Clerk', email:'clerk@horte.test', roles:['clerk'], today:'2026-12-16' };
const manager: Actor = { id:'tea-manager', name:'Manager', email:'manager@horte.test', roles:['manager'], today:'2026-12-16' };
const director: Actor = { id:'tea-director', name:'Director', email:'director@horte.test', roles:['director'], today:'2026-12-16' };
const supervisor: Actor = { id:'tea-supervisor', name:'Supervisor', email:'sup@horte.test', roles:['supervisor'], team:'tea_casuals', today:'2026-12-16' };
const base = { kind:'opening', date:'2026-12-09', category:'Chemical', product:'Weed Control', quantity:20, unit:'litres', reference:'STORE-001', reorderAt:5, supplier:'Supplier' };
const apply = { kind:'application', date:'2026-12-10', category:'Chemical', product:'Weed Control', quantity:3.75, unit:'litres', reference:'FIELD-010', block:'Tea Block A', applicationMethod:'Sprayer', purpose:'Field maintenance', areaAcres:2 };
function act(state: EstateState, type: string, payload: Record<string, unknown>, actor: Actor = clerk): EstateState { return applyAction(state, { type, payload }, actor, NOW); }
function save(state: EstateState, values: Record<string, unknown> = base) { return act(state, 'teaInput.save', values); }
function approve(state: EstateState, index: number) {
  const entry = state.teaInputEntries![index];
  return act(state, 'teaInput.approve', { id:entry.id, version:entry.version }, manager);
}

test('tea stock does not change until manager approves opening balances and applications', () => {
  let state = save(emptyState());
  assert.equal(state.teaInputEntries?.[0].status,'pending');
  assert.equal(teaStockBalances(state.teaInputEntries!, '2026-12-16').length, 0);
  state = approve(state, 0);
  assert.deepEqual(teaStockBalances(state.teaInputEntries!, '2026-12-09').map(s=>[s.received,s.used,s.balance,s.reorderAt]), [[20,0,20,5]]);
  state = save(state, apply);
  assert.equal(teaInputSummary(state,'2026-12-01','2026-12-16').applicationCount,0);
  assert.equal(teaStockBalances(state.teaInputEntries!, '2026-12-16')[0].balance,20);
  state = approve(state,1);
  const stock = teaStockBalances(state.teaInputEntries!, '2026-12-16')[0];
  assert.deepEqual({received:stock.received,used:stock.used,balance:stock.balance},{received:20,used:3.75,balance:16.25});
  const report = teaInputSummary(state,'2026-12-10','2026-12-10');
  assert.equal(report.applicationCount,1);
  assert.equal(report.openingCount,0);
  assert.deepEqual(report.usage.map(u=>[u.product,u.quantity,u.unit]),[['Weed Control',3.75,'litres']]);
  assert.equal(report.blocks[0].areaAcres,2);
  assert.equal(report.stock[0].balance,16.25,'report includes earlier receipts in stock as-of date');
  assert.equal(teaStockBalances(state.teaInputEntries!,'2026-12-09')[0].balance,20);
});

test('approved application requires stock on its date; backdated issues cannot produce historical deficits', () => {
  let state = save(emptyState(),{...base,date:'2026-12-12',quantity:10});
  state = approve(state,0);
  assert.throws(()=>save(state,{...apply,date:'2026-12-11',quantity:1}),/Insufficient approved tea input stock/);
  assert.equal(state.teaInputEntries!.length,1);
  // Add an earlier opening balance before approving the field use.
  state = save(state,{...base,kind:'restock',date:'2026-12-10',quantity:3,reference:'RESTOCK-OLDER'});
  state = approve(state,1);
  state = save(state,{...apply,date:'2026-12-11',quantity:1});
  state = approve(state,2);
  assert.equal(teaStockBalances(state.teaInputEntries!,'2026-12-11')[0].balance,2);
  assert.throws(()=>save(state,{...apply,date:'2026-12-13',quantity:13,reference:'FIELD-OVERDRAW'}),/Insufficient approved tea input stock/);
  state = save(state,{...apply,date:'2026-12-13',quantity:12,reference:'FIELD-ONE'});
  state = save(state,{...apply,date:'2026-12-13',quantity:1,reference:'FIELD-TWO'});
  state = approve(state,4);
  assert.throws(()=>approve(state,3),/Insufficient approved tea input stock/);
});

test('chemicals, fertilizer and units stay separate; same product case and whitespace are one stock key', () => {
  let state = save(emptyState(),base); state = approve(state,0);
  state = save(state,{...base,kind:'restock',product:'  weed   control  ',quantity:5,reference:'NEW-001'}); state = approve(state,1);
  state = save(state,{...base,category:'Fertilizer',quantity:12,unit:'kg',reference:'FERT-01'}); state = approve(state,2);
  state = save(state,{...base,product:'Weed Control',unit:'bags',quantity:2,reorderAt:0,reference:'BAGS-01'}); state = approve(state,3);
  assert.equal(teaStockBalances(state.teaInputEntries!,'2026-12-16').length,3);
  assert.equal(teaStockBalances(state.teaInputEntries!,'2026-12-16').find(s=>s.category==='Chemical'&&s.unit==='litres')?.balance,25);
  state = save(state,{...apply,quantity:21,date:'2026-12-10',reference:'SPRAY-BIG'}); state = approve(state,4);
  assert.equal(teaInputSummary(state,'2026-12-01','2026-12-16').lowStock.length,1); // 25 - 21 = 4 litres, below the recorded 5-litre threshold.
});

test('a tea product has one opening balance and additional deliveries are restocks', () => {
  let state = save(emptyState());
  assert.throws(() => save(state, { ...base, product:'  weed control ' }), /opening balance already exists/);
  state = approve(state,0);
  assert.throws(() => save(state, { ...base, quantity:4 }), /opening balance already exists/);
  state = save(state, { ...base, kind:'restock', quantity:4, reference:'NEXT-BATCH' });
  state = approve(state,1);
  assert.equal(teaStockBalances(state.teaInputEntries!, '2026-12-16')[0].balance,24);
});

test('stock warnings and manager-review reminders respond only to approved records and role', () => {
  let state = save(emptyState()); state = approve(state,0);
  state = save(state,{...apply,quantity:17,date:'2026-12-15'});
  assert.equal(buildAttention(state,manager,NOW).find(a=>a.id==='tea-input-approval')?.count,1);
  assert.equal(buildAttention(state,clerk,NOW).some(a=>a.id==='tea-input-approval'),false);
  assert.equal(buildAttention(state,director,NOW).some(a=>a.id==='tea-input-approval'),false);
  assert.equal(buildAttention(state,manager,NOW).some(a=>a.id.startsWith('tea-low:')),false);
  state = approve(state,1);
  assert.equal(buildAttention(state,manager,NOW).find(a=>a.id.startsWith('tea-low:'))?.view,'inputs');
  assert.equal(buildAttention(state,director,NOW).some(a=>a.id.startsWith('tea-low:')),true);
  assert.equal(buildAttention(state,manager,NOW).some(a=>a.id==='tea-input-approval'),false);
  const report=teaInputSummary(state,'2026-12-01','2026-12-16');
  assert.equal(report.lowStock[0].balance,3);
});

test('role restrictions, approval identity, locking and concurrency version checks', () => {
  let state = save(emptyState());
  const entry=state.teaInputEntries![0];
  assert.equal(teaCanRecord(clerk),true);
  assert.equal(teaCanRecord(manager),false);
  assert.equal(teaCanApprove(manager,entry),true);
  assert.equal(teaCanApprove({...manager,id:clerk.id},entry),false);
  for(const actor of [manager,director,supervisor]) assert.throws(()=>act(state,'teaInput.save',base,actor),/role/);
  for(const actor of [clerk,director,supervisor]) assert.throws(()=>act(state,'teaInput.approve',{id:entry.id,version:entry.version},actor),/role/);
  assert.throws(()=>act(state,'teaInput.approve',{id:entry.id,version:entry.version},{...manager,id:clerk.id}),/separate manager/);
  state=approve(state,0);
  assert.throws(()=>act(state,'teaInput.save',{...base,id:entry.id,version:state.teaInputEntries![0].version}),/Approved or cancelled/);
  assert.throws(()=>act(state,'teaInput.approve',{id:entry.id,version:entry.version},manager),/changed/);
  assert.throws(()=>act(state,'teaInput.cancel',{id:entry.id,version:state.teaInputEntries![0].version,reason:'Duplicate'}),/cancel/);
});

test('return, correction, cancellation and previous-week drafts retain original dates', () => {
  let state=save(approve(save(emptyState()),0),{...apply,date:'2026-12-09'});
  const first=state.teaInputEntries![1];
  assert.equal(previousWeekDrafts(state,clerk,NOW).filter(d=>d.kind==='tea-input').length,1);
  assert.throws(()=>act(state,'teaInput.return',{id:first.id,version:first.version,reason:''},manager),/required/);
  state=act(state,'teaInput.return',{id:first.id,version:first.version,reason:'Check concentration'},manager);
  assert.equal(state.teaInputEntries![1].status,'returned');
  assert.equal(buildAttention(state,clerk,NOW).some(a=>a.id==='tea-input-returned'),false,'older-week drafts are managed separately');
  const returned=state.teaInputEntries![1];
  assert.throws(()=>act(state,'teaInput.save',{...apply,id:first.id,version:first.version}),/changed/);
  state=save(state,{...apply,date:'2026-12-09',quantity:2,id:first.id,version:returned.version});
  assert.equal(state.teaInputEntries![1].status,'pending');
  assert.equal(state.teaInputEntries![1].recordedBy,clerk.id);
  const pending=state.teaInputEntries![1];
  assert.throws(()=>act(state,'teaInput.cancel',{id:pending.id,version:pending.version,reason:''}),/required/);
  state=act(state,'teaInput.cancel',{id:pending.id,version:pending.version,reason:'Duplicate book entry'});
  assert.equal(state.teaInputEntries![1].status,'cancelled');
  assert.equal(previousWeekDrafts(state,clerk,NOW).filter(d=>d.kind==='tea-input').length,0);
});

test('invalid quantities, categories, units, dates, blank source and optional numbers are rejected', () => {
  const invalid = (overrides: Record<string,unknown>, message: RegExp) => assert.throws(()=>save(emptyState(),{...base,...overrides}),message);
  invalid({date:'2026-02-30'},/valid activity date/);
  invalid({date:'2026-12-17'},/future/);
  invalid({kind:'harvest'},/Choose an opening/);
  invalid({category:'All chemicals'},/valid tea input category/);
  invalid({unit:'gallons'},/valid tea input unit/);
  invalid({quantity:-3},/positive/);
  invalid({quantity:0},/positive/);
  invalid({quantity:1.0005},/3 decimal/);
  invalid({quantity:Number.NaN},/positive/);
  invalid({reference:''},/required/);
  invalid({product:''},/required/);
  invalid({reorderAt:-1},/non-negative/);
  invalid({areaAcres:-1,kind:'application',block:'Tea Block A'},/non-negative/);
  invalid({kind:'application',block:''},/required/);
  invalid({notes:'x'.repeat(2001)},/too long/);
});

test('pending or returned entries do not affect stock; empty estate shows no synthetic inventory', () => {
  const state=emptyState();
  assert.deepEqual(state.teaInputEntries,[]);
  assert.equal(teaInputSummary(state,'2026-12-01','2026-12-16').stock.length,0);
  const after=save(state);
  assert.equal(teaStockBalances(after.teaInputEntries!,'2026-12-16').length,0);
  assert.equal(state.teaInputEntries?.length,0,'applyAction is immutable');
});
