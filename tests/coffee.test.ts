import test from 'node:test';
import { withFieldWorkers } from './input-attendance';
import assert from 'node:assert/strict';
import { applyAction, emptyState } from '../lib/domain';
import { estateStock } from '../lib/tea-inputs';
import { coffeeSummary, coffeeBatchBalance } from '../lib/coffee';
import { cropStock } from '../lib/crop-stock';
import type { Actor, EstateState } from '../lib/types';

const NOW = new Date('2026-12-12T15:00:00+03:00');
const clerk: Actor = { id:'coffee-clerk', email:'clerk@horte.test',name:'Clerk',roles:['clerk'],today:'2026-12-12' };
const manager: Actor = { id:'coffee-manager', email:'manager@horte.test',name:'Manager',roles:['manager'],today:'2026-12-12' };
const director: Actor = { id:'director',email:'director@horte.test',name:'Director',roles:['director'],today:'2026-12-12' };
const act = (state:EstateState,type:string,payload:Record<string,unknown>,actor=clerk)=>applyAction(state,{type,payload},actor,NOW);
function stock(state=emptyState(),product='Fertilizer',unit='kg') {
  withFieldWorkers(state, 'coffee', '2026-12-11');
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

test('coffee sales count approved stock once and drying consumes the fresh batch',()=>{
  let s=save(emptyState(),'harvest',{harvestForm:'Cherry'});
  const harvest=s.coffeeEntries![0];
  assert.equal(cropStock(s,clerk.today!).length,0);
  s=approve(s,harvest.id);
  assert.equal(cropStock(s,clerk.today!)[0].available,100);
  const record={crop:'coffee',date:harvest.date,block:' BLOCK  a ',grade:'Cherry',quantity:100,unit:'kg'};
  assert.throws(()=>act(s,'production.save',record),/already has a harvest/);
  const manual=act(emptyState(),'production.save',record);
  assert.throws(()=>save(manual,'harvest'),/already has a harvest/);
  assert.equal(cropStock({...s,production:manual.production},clerk.today!)[0].available,100);
  s=save(s,'drying',{batchId:harvest.id,date:'2026-12-12',quantity:36});
  const drying=s.coffeeEntries![1];
  const sale={date:harvest.date,crop:'coffee',product:'Cherry',quantity:1,unit:'kg',price:5000,buyer:'Shop',reference:'S1'};
  assert.throws(()=>approve(act(s,'sale.save',sale),drying.id),/Insufficient stock/);
  s=approve(s,drying.id);
  assert.deepEqual(cropStock(s,clerk.today!).map(r=>r.available),[0,36]);
  assert.throws(()=>act(s,'sale.save',sale),/Insufficient stock/);
  assert.equal(act(s,'sale.save',{...sale,product:'Dried coffee',date:drying.date,quantity:36}).sales.length,1);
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


test('coffee: repeated store applications cannot deduct twice, including imported pending copies',()=>{
  const input={quantity:20,reference:'APP 12',productBatch:'Lot A'};
  const pending=save(stock(),'input',input);
  const row=pending.coffeeEntries![0];
  assert.throws(()=>save(pending,'input',{...input,item:'FERTILIZER',block:'block   a',reference:'app  12'}),/Duplicate/);
  const edited=save(pending,'input',{...input,id:row.id,version:row.version,notes:'Reviewed source'});
  const s=approve(edited,row.id);
  assert.equal(estateStock(s,clerk.today!)[0].balance,130);
  assert.throws(()=>save(s,'input',input),/Duplicate/);
  assert.doesNotThrow(()=>save(s,'input',{...input,block:'Block B'}));
  assert.doesNotThrow(()=>save(s,'input',{...input,productBatch:'Lot B'}));
  s.coffeeEntries!.push({...row,id:'older-copy'});
  assert.throws(()=>approve(s,'older-copy'),/Duplicate/);
  assert.equal(estateStock(s,clerk.today!)[0].balance,130);
});

test('coffee: repeated fresh loads require separate book lines and cancelled rows release their references',()=>{
  const wet={quantity:200,bags:8,reference:'PICK-11'};
  const pending=save(emptyState(),'harvest',wet);
  const {id,version}=pending.coffeeEntries![0];
  const returned=act(pending,'coffee.return',{id,version,reason:'Review weight'},manager);
  assert.throws(()=>save(returned,'harvest',wet),/Duplicate/);
  const cancelled=act(returned,'coffee.cancel',{id,version:returned.coffeeEntries![0].version,reason:'Wrong entry'});
  const copy=save(cancelled,'harvest',wet);
  const s=approve(copy,copy.coffeeEntries!.at(-1)!.id);
  assert.throws(()=>save(s,'harvest',{...wet,reference:'pick-11',item:'Fresh cherries'}),/Duplicate/);
  const next=save(s,'harvest',{...wet,reference:'PICK-12'});
  assert.notEqual(next.coffeeEntries![1].id,next.coffeeEntries![2].id);
  assert.equal(coffeeSummary(next,'2026-12-11','2026-12-11').harvestedKg,200);
  next.coffeeEntries![2].reference=wet.reference;
  assert.throws(()=>approve(next,next.coffeeEntries![2].id),/Duplicate/);
});

test('coffee: drying must keep the approved block and only one active result even on late approval',()=>{
  const s=save(emptyState(),'harvest',{quantity:200});
  const batchId=s.coffeeEntries![0].id;
  const harvested=approve(s,batchId);
  const dry={batchId,quantity:80,moisturePct:12.5,storage:'Warehouse B'};
  assert.throws(()=>save(harvested,'drying',{...dry,block:'Block Z'}),/block must match/);
  const pending=save(harvested,'drying',dry);
  const entry=pending.coffeeEntries![1];
  const mismatch=structuredClone(pending);
  mismatch.coffeeEntries![1].block='Block Z';
  assert.throws(()=>approve(mismatch,entry.id),/block must match/);
  const done=approve(pending,entry.id);
  done.coffeeEntries!.push({...entry,id:'old-drying'});
  assert.throws(()=>approve(done,'old-drying'),/already has/);
  assert.equal(coffeeSummary(done,'2026-12-11','2026-12-12').driedKg,80);
  const cancelled=act(pending,'coffee.cancel',{id:entry.id,version:entry.version,reason:'Correction'});
  assert.doesNotThrow(()=>save(cancelled,'drying',dry));
});

test('coffee: earlier corrections stay in their week and sub-gram values cannot post as zero',()=>{
  const pending=save(emptyState(),'harvest',{date:'2026-12-04'});
  const {id,version}=pending.coffeeEntries![0];
  const returned=act(pending,'coffee.return',{id,version,reason:'Correct the date'},manager);
  const edit={id,version:returned.coffeeEntries![0].version};
  assert.throws(()=>save(returned,'harvest',{...edit,date:'2026-12-10'}),/original week/);
  assert.equal(save(returned,'harvest',{...edit,date:'2026-12-03'}).coffeeEntries![0].id,id);
  for(const kind of ['input','harvest'] as const) assert.throws(()=>save(stock(),kind,{quantity:1e-9}),/positive quantity/);
  assert.doesNotThrow(()=>save(emptyState(),'harvest',{quantity:0.001}));
  pending.coffeeEntries![0].quantity=0;
  assert.throws(()=>approve(pending,id),/positive quantity/);
});

test('coffee: director is view-only; approved record is immutable',()=>{
  let s=save(emptyState(),'harvest');
  assert.throws(()=>act(s,'coffee.save',{kind:'input'},director),/role/);
  const id=s.coffeeEntries![0].id;
  s=approve(s,id);
  assert.throws(()=>act(s,'coffee.cancel',{id,version:s.coffeeEntries![0].version,reason:'Delete'},clerk),/cancel/);
});
