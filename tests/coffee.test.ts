import test from 'node:test';
import { withFieldWorkers } from './input-attendance';
import assert from 'node:assert/strict';
import { applyAction, emptyState } from '../lib/domain';
import { estateStock } from '../lib/tea-inputs';
import { coffeeSummary, coffeeBatchBalance } from '../lib/coffee';
import { cropStock, coffeeStockReport, harvestRegister } from '../lib/crop-stock';
import { receiptBook, salesDocument } from '../lib/sales-receipt';
import { buildAttention } from '../lib/attention';
import { previousWeekDrafts } from '../lib/drafts';
import { activityLabel } from '../lib/audit';
import { coffeeLedger, managerLedger } from '../lib/coffee-sales';
import { enterpriseSales } from '../lib/enterprise-sales';
import { buildAnalytics } from '../lib/analytics';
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

const contact = {managerEmail:manager.email, buyerAddress:'Market Road', buyerPhone:'0700000001', method:'cash'};
function priced(s:EstateState,product='Cherry') {
  const members=[{...manager,authUserId:manager.id,active:true}];
  return act({...s,members},'coffee.price',{effectiveFrom:'2026-12-11',product,unit:'kg',price:5000},manager);
}
function review(s:EstateState,decision='approve') {
  return act(s,'sale.review',{id:s.coffeeTransactions!.at(-1)!.id,decision,reason:'Wrong buyer'},manager);
}
function approvedSale(s:EstateState,sale:Record<string,unknown>) {
  s=priced(s,String(sale.product));
  return review(act(s,'sale.save',{...sale,...contact,priceId:s.coffeePrices![0].id}));
}

test('coffee payments need the designated manager, reserve stock and only reach the director once',()=>{
  const date='2026-12-11';
  const harvest=save(emptyState(),'harvest',{harvestForm:'Cherry'});
  let s=priced(approve(harvest,harvest.coffeeEntries![0].id));
  const invoice={...contact,priceId:s.coffeePrices![0].id,date,crop:'coffee',product:'Cherry',quantity:20,unit:'kg',
    price:5000,buyer:'Shop',paymentReference:'CF-01',amount:60000};
  for(const changes of [{price:2},{priceId:'old'},{buyerPhone:''},{buyerAddress:''},{managerEmail:''},{amount:100001}])
    assert.throws(()=>act(s,'sale.save',{...invoice,...changes}));
  s=act(s,'sale.save',invoice);
  const id=s.sales[0].id;
  assert.equal(receiptBook(s,'numbered')[0].stamp,'Pending');
  assert.equal(receiptBook(s).length,0);
  assert.equal(enterpriseSales(s,date,date,date).total,0);
  const row=coffeeStockReport(s,date,date)[0];
  assert.deepEqual([row.reserved,row.sold,row.available],[20,0,80]);
  assert.equal(coffeeLedger(s).held,0);
  assert.equal(coffeeLedger(s).awaiting,60000);
  assert.equal(buildAttention(s,manager,NOW).find(e=>e.id==='coffee-sales')?.target?.productionTab,'Crop sales');
  assert.equal(previousWeekDrafts(s,manager,new Date('2026-12-15T07:00:00Z')).find(d=>d.sourceId===s.coffeeTransactions![0].id)?.view,'production');
  assert.throws(()=>act(s,'receipt.print',{id,receiptSerial:1,received:0}),/cannot be printed/);
  assert.throws(()=>salesDocument(s,s.sales[0]),/approved/);
  assert.throws(()=>act(s,'sale.save',{...invoice,paymentReference:'CF-02'}),/Matching/);
  const pending={id:s.coffeeTransactions![0].id,decision:'approve'};
  assert.throws(()=>act(s,'sale.review',pending,{...manager,id:'other'}),/assigned/);
  assert.throws(()=>act(s,'livestock.review',{...pending,fund:'coffee'},manager),/Crop sales/);
  const transfer={fund:'coffee',date,amount:60000,reference:'TRANSFER-1',method:'mobile'};
  assert.throws(()=>act(s,'livestock.handover',transfer,manager),/exceeds/);
  const rejected=review(s,'reject');
  assert.equal(cropStock(rejected,date)[0].available,100);
  assert.equal(receiptBook(rejected,'numbered')[0].stamp,'Void');
  assert.equal(act(rejected,'sale.save',invoice).sales[1].receiptSerial,2);
  s=review(s);
  assert.throws(()=>review(s),/assigned/);
  const receipt=salesDocument(s,s.sales[0]);
  assert.equal(receipt.approvedBy,manager.name);
  assert.equal(receipt.payments[0].reference,'CF-01');
  assert.equal(receipt.balance,40000);
  assert.equal(managerLedger(s).held,60000);
  assert.equal(enterpriseSales(s,date,date,date).collected,60000);
  const payment={...contact,id,amount:40000,date:manager.today,reference:'CF-02'};
  s=act(s,'sale.collect',payment);
  assert.equal(salesDocument(s,s.sales[0]).pending,40000);
  assert.equal(enterpriseSales(s,date,manager.today!,manager.today!).due,0);
  assert.equal(enterpriseSales(s,date,date,manager.today!).due,40000);
  assert.throws(()=>act(s,'sale.collect',{...payment,reference:'CF-03'}),/pending/);
  assert.equal(review(s,'reject').sales[0].received,60000);
  s=review(s);
  assert.equal(salesDocument(s,s.sales[0]).balance,0);
  assert.equal(enterpriseSales(s,date,date,manager.today!).collected,60000);
  assert.equal(coffeeLedger(s,date).held,60000);
  assert.throws(()=>act(s,'livestock.handover',{...transfer,fund:undefined},manager),/exceeds/);
  s=act(s,'livestock.handover',transfer,manager);
  assert.equal(coffeeLedger(s).pendingHandover,60000);
  assert.equal(buildAttention(s,director,NOW).find(e=>e.id==='coffee-handovers')?.target?.recordId,s.coffeeTransactions!.at(-1)!.id);
  assert.match(activityLabel(s.audit.find(a=>a.action==='livestock.handover')!),/Coffee/);
  assert.equal(managerLedger(s).held,100000);
  assert.throws(()=>act(s,'livestock.handover',{...transfer,reference:'T2'},manager),/exceeds/);
  const confirm={id:s.coffeeTransactions!.at(-1)!.id,fund:'coffee',decision:'approve'};
  s=act(s,'livestock.receive',confirm,director);
  assert.equal(managerLedger(s).held,40000);
  assert.equal(coffeeLedger(s).pendingHandover,0);
  assert.equal(coffeeLedger(s).handedOver,60000);
  assert.throws(()=>act(s,'livestock.receive',confirm,director),/no longer/);
});

test('coffee review retains quoted prices, isolates historical cash and allows director reassignment',()=>{
  const date='2026-12-11';
  const harvest=save(emptyState(),'harvest',{harvestForm:'Cherry'});
  let s=priced(approve(harvest,harvest.coffeeEntries![0].id));
  const invoice={...contact,priceId:s.coffeePrices![0].id,date,crop:'coffee',product:'Cherry',quantity:5,unit:'kg',
    price:5000,buyer:'Shop',paymentReference:'PAYMENT-01',amount:5000};
  s.sales.push({id:'legacy',date,crop:'coffee',product:'Cherry',quantity:10,unit:'kg',price:5000,total:50000,
    received:50000,buyer:'Shop',reference:'Book 1 / 00001'});
  s=act(s,'sale.save',invoice);
  s=act(s,'coffee.price',{effectiveFrom:date,product:'Cherry',unit:'kg',price:6000},manager);
  assert.throws(()=>act(s,'sale.save',{...invoice,buyer:'Another shop'}),/current coffee price/);
  const replacement={...manager,id:'new-manager',email:'replacement@horte.test'};
  s.members[0].active=false;
  s.members.push({...replacement,authUserId:replacement.id,active:true});
  const id=s.coffeeTransactions![0].id;
  const resolution={fund:'coffee',id,note:'Verified with the buyer'};
  const rejected=act(s,'livestock.resolve',{...resolution,decision:'reject'},director);
  assert.equal(rejected.sales[1].coffeeStatus,'rejected');
  assert.equal(cropStock(rejected,date)[0].available,90);
  s=act(s,'livestock.resolve',{...resolution,decision:'reassign',managerEmail:replacement.email},director);
  s=act(s,'sale.review',{id,decision:'approve'},replacement);
  assert.equal(s.sales[1].total,25000);
  assert.equal(coffeeLedger(s).held,5000);
  assert.equal(coffeeLedger(s).holders.get(replacement.id)?.held,5000);
});

test('coffee sales count approved stock once and drying consumes the fresh batch',()=>{
  let s=save(emptyState(),'harvest',{harvestForm:'Cherry'});
  const harvest=s.coffeeEntries![0];
  assert.equal(cropStock(s,clerk.today!).length,0);
  s=approve(s,harvest.id);
  assert.equal(cropStock(s,clerk.today!)[0].available,100);
  const record={crop:'coffee',date:harvest.date,block:' BLOCK  a ',grade:'Cherry',quantity:100,unit:'kg'};
  assert.throws(()=>act(s,'production.save',record),/already has a harvest/);
  assert.throws(()=>act(emptyState(),'production.save',record),/manager approval/);
  const manual=emptyState();
  manual.production.push({...record,crop:'coffee',id:'old',notes:''});
  assert.equal(harvestRegister(manual)[0].batch,false);
  assert.equal(harvestRegister({...s,production:manual.production}).length,1);
  assert.equal(harvestRegister(s)[0].id,harvest.id);
  assert.throws(()=>save(manual,'harvest'),/already has a harvest/);
  assert.equal(cropStock({...s,production:manual.production},clerk.today!)[0].available,100);
  s=save(s,'drying',{batchId:harvest.id,date:'2026-12-12',quantity:36});
  const drying=s.coffeeEntries![1];
  const sale={...contact,date:harvest.date,crop:'coffee',product:'Cherry',quantity:1,unit:'kg',price:5000,buyer:'Shop',reference:'S1'};
  assert.throws(()=>act(s,'sale.save',sale),/Insufficient stock/);
  assert.throws(()=>act(s,'sale.save',{...sale,date:drying.date}),/Insufficient stock/);
  s=approve(s,drying.id);
  assert.deepEqual(cropStock(s,clerk.today!).map(r=>r.available),[0,36]);
  assert.throws(()=>act(s,'sale.save',sale),/Insufficient stock/);
  assert.equal(approvedSale(s,{...sale,product:'Dried coffee',date:drying.date,quantity:36}).sales.length,1);
});

test('coffee: reservations reconcile across periods, returns, cancellation and final approval',()=>{
  const first=save(emptyState(),'harvest',{harvestForm:'Cherry',quantity:100.125});
  const batchId=first.coffeeEntries![0].id;
  const fresh=approve(first,batchId);
  const date='2026-12-12';
  const dry={batchId,date,quantity:36.5};
  const pending=save(fresh,'drying',dry);
  const row=(s:EstateState)=>coffeeStockReport(s,date,date);
  assert.deepEqual(row(pending),[{product:'Cherry',unit:'kg',opening:100.125,harvest:0,manual:0,processed:0,
    dried:0,sold:0,restored:0,closing:100.125,reserved:100.125,available:0}]);
  const entry=pending.coffeeEntries!.at(-1)!;
  const returned=act(pending,'coffee.return',{id:entry.id,version:entry.version,reason:'Check'},manager);
  assert.equal(row(returned)[0].available,0);
  const correction={id:entry.id,version:returned.coffeeEntries!.at(-1)!.version};
  const cancelled=act(returned,'coffee.cancel',{...correction,reason:'Not dried'});
  assert.equal(row(cancelled)[0].available,100.125);
  const sale={date,crop:'coffee',product:'Cherry',quantity:10,unit:'kg',price:5000,buyer:'Shop'};
  const sold=approvedSale(cancelled,sale);
  assert.throws(()=>save(sold,'drying',dry),/Insufficient stock/);
  assert.throws(()=>approve({...pending,sales:sold.sales},entry.id),/Insufficient stock/);
  const fixed=save(returned,'drying',{...dry,...correction,quantity:36});
  const done=approve(fixed,entry.id);
  const final=row(approvedSale(done,{...sale,product:'Dried coffee'}));
  assert.deepEqual(final.map(r=>[r.processed,r.dried,r.sold,r.closing,r.reserved,r.available]),
    [[100.125,0,0,0,0,0],[0,36,10,26,0,26]]);
});

test('coffee: printed invoices stay immutable and voiding preserves the page while releasing stock',()=>{
  const first=save(emptyState(),'harvest',{harvestForm:'Cherry'});
  const date='2026-12-11';
  const invoice={date,crop:'coffee',product:'Cherry',quantity:20,unit:'kg',price:5000,buyer:'Shop'};
  let s=approvedSale(approve(first,first.coffeeEntries![0].id),invoice);
  const ready={...invoice,...contact,priceId:s.coffeePrices![0].id};
  const page={id:s.sales[0].id,receiptSerial:1,received:0};
  const cancel={id:page.id,reason:'Incorrect buyer',stockVerified:true};
  assert.equal(act(s,'sale.void',cancel,manager).sales[0].voided?.reason,cancel.reason);
  s=act(s,'receipt.print',page);
  assert.throws(()=>act(s,'sale.save',{...invoice,id:page.id,quantity:15}),/Printed/);
  assert.throws(()=>act(s,'sale.void',cancel),/role/);
  assert.throws(()=>act(s,'sale.void',{...cancel,reason:''},manager),/Reason/);
  assert.throws(()=>act(s,'sale.void',{...cancel,stockVerified:false},manager),/Verify/);
  const pay={...contact,id:page.id,date,reference:'TXN-01',amount:1000};
  const paid=act(s,'sale.collect',pay);
  assert.throws(()=>act(paid,'sale.void',cancel,manager),/unpaid/);
  s=act(s,'sale.void',cancel,manager);
  assert.throws(()=>act(s,'sale.collect',pay),/active/);
  assert.throws(()=>act(s,'receipt.print',page),/changed/);
  assert.throws(()=>salesDocument(s,s.sales[0]),/void/);
  assert.equal(receiptBook(s,'numbered')[0].stamp,'Void');
  assert.equal(receiptBook(s).length,0);
  assert.equal(cropStock(s,date)[0].available,80);
  assert.equal(cropStock(s,clerk.today!)[0].available,100);
  assert.equal(coffeeStockReport(s,clerk.today!,clerk.today!)[0].restored,20);
  assert.equal(enterpriseSales(s,date,date,date).total,100000);
  assert.equal(buildAnalytics(s,date,date,NOW).sales.recordedTotal,100000);
  assert.equal(enterpriseSales(s,date,clerk.today!,clerk.today!).total,0);
  const replacement=act(s,'sale.save',ready);
  assert.equal(replacement.sales[1].receiptSerial,2);
  const both=review(act(paid,'sale.save',{...ready,reference:'B-2',distinctSale:true}));
  assert.throws(()=>act(both,'sale.collect',{...pay,id:both.sales[1].id,reference:'txn 01'}),/reference/);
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
  assert.throws(()=>save(s,'harvest',{...wet,quantity:199}),/Duplicate/);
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
