import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, emptyState } from '../lib/domain';
import { coffeeSummary, coffeeBatchBalance } from '../lib/coffee';
import type { Actor, EstateState } from '../lib/types';

const NOW = new Date('2026-12-12T15:00:00+03:00');
const clerk: Actor = { id:'coffee-clerk', email:'clerk@horte.test',name:'Clerk',roles:['clerk'],today:'2026-12-12' };
const manager: Actor = { id:'coffee-manager', email:'manager@horte.test',name:'Manager',roles:['manager'],today:'2026-12-12' };
const director: Actor = { id:'director',email:'director@horte.test',name:'Director',roles:['director'],today:'2026-12-12' };
const act = (state:EstateState,type:string,payload:Record<string,unknown>,actor=clerk)=>applyAction(state,{type,payload},actor,NOW);
function stock(state=emptyState(),product='Fertilizer',unit='kg') {
  state = act(state,'teaInput.save',{kind:'opening', date:'2026-12-01',category:'Fertilizer',product,unit,quantity:150,fields:['coffee'],reference:'OPEN'});
  const {id,version}=state.teaInputEntries!.at(-1)!;
  return act(state,'teaInput.approve',{id,version},manager);
}
const save = (state:EstateState,kind:'input'|'harvest'|'drying',other:Record<string,unknown>={})=>act(state,'coffee.save',{kind,date:'2026-12-11',inputCategory:'Fertilizer',item:kind==='input'?'Fertilizer':'Coffee',block:'Block A',quantity:100,unit:'kg',reference:'BOOK-1',...other});
const approve = (state:EstateState,id:string)=>{const record=state.coffeeEntries!.find(e=>e.id===id)!;return act(state,'coffee.approve',{id,version:record.version},manager)};

test('coffee: input, harvest and drying approval are separated from clerk recording',()=>{
  let s=save(stock(),'input');const input=s.coffeeEntries![0];
  assert.equal(input.status,'pending');assert.equal(coffeeSummary(s,'2026-12-01','2026-12-12').inputs,0);
  assert.throws(()=>act(s,'coffee.approve',{id:input.id,version:input.version},clerk),/role/);
  assert.throws(()=>act(s,'coffee.approve',{id:input.id,version:input.version},director),/role/);
  s=approve(s,input.id);
  assert.equal(coffeeSummary(s,'2026-12-01','2026-12-12').inputs,1);
  assert.throws(()=>save(s,'input',{id:input.id,version:s.coffeeEntries![0].version}),/Approved or cancelled/);
});

test('coffee: drying must reference one approved harvest batch, never more than its wet weight',()=>{
  let s=save(emptyState(),'harvest',{quantity:150});const harvest=s.coffeeEntries![0];
  assert.throws(()=>save(s,'drying',{batchId:harvest.id,quantity:90}),/approved harvest/);
  s=approve(s,harvest.id);
  assert.throws(()=>save(s,'drying',{batchId:harvest.id,quantity:151}),/exceed/);
  s=save(s,'drying',{batchId:harvest.id,date:'2026-12-12',quantity:78});
  assert.throws(()=>save(s,'drying',{batchId:harvest.id,date:'2026-12-12',quantity:2}),/already has/);
  const drying=s.coffeeEntries!.find(e=>e.kind==='drying')!;
  s=approve(s,drying.id);
  assert.equal(coffeeBatchBalance(s.coffeeEntries!,harvest.id).dryKg,78);
  assert.equal(coffeeSummary(s,'2026-12-11','2026-12-11').harvestedKg,150);
  assert.equal(coffeeSummary(s,'2026-12-11','2026-12-11').driedKg,0);
  assert.equal(coffeeSummary(s,'2026-12-12','2026-12-12').driedKg,78);
});

test('coffee: returned entries can be corrected only by clerk; old versions cannot be approved',()=>{
  let s=save(stock(),'input');let entry=s.coffeeEntries![0];
  s=act(s,'coffee.return',{id:entry.id,version:entry.version,reason:'Incorrect supplier'},manager);
  entry=s.coffeeEntries![0];
  assert.equal(entry.status,'returned');
  assert.throws(()=>act(s,'coffee.approve',{id:entry.id,version:'old'},manager),/changed/);
  assert.throws(()=>act(s,'coffee.save',{id:entry.id},manager),/role/);
  s=save(s,'input',{id:entry.id,version:entry.version,reference:'CORRECTED'});
  assert.equal(s.coffeeEntries![0].status,'pending');
  assert.equal(s.coffeeEntries![0].reference,'CORRECTED');
  assert.throws(()=>save(s,'input',{quantity:-1}),/positive quantity/);
  assert.throws(()=>save(s,'input',{date:'2026-12-13'}),/future/);
});

test('coffee: director is view-only; approved record is immutable',()=>{
  let s=save(emptyState(),'harvest');
  assert.throws(()=>act(s,'coffee.save',{kind:'input'},director),/role/);
  const id=s.coffeeEntries![0].id;
  s=approve(s,id);
  assert.throws(()=>act(s,'coffee.cancel',{id,version:s.coffeeEntries![0].version,reason:'Delete'},clerk),/cancel/);
});
