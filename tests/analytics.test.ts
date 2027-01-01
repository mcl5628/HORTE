import { farmReport, reportPeriod } from '../lib/farm-report';
import { enterpriseSales } from '../lib/enterprise-sales';
import { livestockCsv } from '../lib/livestock-report';
import type { LivestockEntry } from '../lib/livestock';
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAnalytics, analyticsRange, analyticsWeek, previousAnalyticsRange } from '../lib/analytics';
import { applyAction, emptyState } from '../lib/domain';
import { summaryCsv } from '../lib/analytics-csv';
import { addDays } from '../lib/format';
import type { EstateState, Person, FoodEntry, CoffeeEntry } from '../lib/types';

const MON='2026-12-07', TUE='2026-12-08', WED='2026-12-09';
test('analytics defaults to the selected Kampala week without future dates',()=>{
  assert.deepEqual(analyticsWeek(MON),{from:MON,to:MON,days:1});
  assert.deepEqual(analyticsWeek(WED),{from:MON,to:WED,days:3});
  assert.deepEqual(analyticsWeek('2027-01-01'),{from:'2026-12-28',to:'2027-01-01',days:5});
  assert.deepEqual(analyticsWeek('2027-01-01',MON),{from:MON,to:'2026-12-13',days:7});
  assert.deepEqual(analyticsWeek('2026-12-13'),{from:MON,to:'2026-12-13',days:7});
  assert.deepEqual(analyticsWeek(WED,'2026-12-14'),analyticsWeek(WED));
});
const NOW=new Date('2026-12-09T04:30:00Z'); // 07:30 Uganda time
const afterCutoff=new Date('2026-12-09T06:10:00Z'); // 09:10 Uganda time
const person=(id:string,team:Person['team'],recruitedOn=MON):Person=>({id,workerNo:id,name:id,kind:'casual',team,active:true,recruitmentWeek:MON,recruitedOn,recruitmentSequence:1});

function stock(): EstateState {
  const s=emptyState();s.weeklyCasualStart=MON;s.weeklyPluckerStart=MON;
  s.people=[person('tea','tea_casuals'),person('cof','coffee'),person('hass','hass',TUE),person('plc','tea_pluckers')];
  s.attendance=[{id:'a1',personId:'tea',date:MON,team:'tea_casuals',status:'present',source:'book'},
    {id:'a2',personId:'cof',date:MON,team:'coffee',status:'present',source:'book'},
    {id:'a3',personId:'tea',date:TUE,team:'tea_casuals',status:'present',source:'book'},
    {id:'a4',personId:'hass',date:TUE,team:'hass',status:'present',source:'book'}];
  s.rates=[{id:'r1',team:'tea_casuals',amount:5000,effectiveFrom:MON,reason:'approved',createdAt:MON,createdBy:'manager'},
    {id:'r2',team:'coffee',amount:5000,effectiveFrom:MON,reason:'approved',createdAt:MON,createdBy:'manager'},
    {id:'r3',team:'hass',amount:5000,effectiveFrom:MON,reason:'approved',createdAt:MON,createdBy:'manager'},
    {id:'r4',team:'tea_pluckers',amount:300,effectiveFrom:MON,reason:'approved',createdAt:MON,createdBy:'manager'}];
  s.weighings=[{id:'weight',workerId:'plc',date:MON,round:'AM',kg:10,block:'1',source:'plucking book'}];
  s.dailyPluckingReports=[{id:'report',date:MON,weekStart:MON,deliveryId:'delivery',totalKg:10,rows:[{workerId:'plc',workerNo:'plc',name:'plc',kg:10}],source:'plucking book',createdAt:MON,createdBy:'clerk',createdByName:'Clerk'}];
  s.deliveries=[{id:'delivery',code:'D1',date:MON,factory:'Muzizi',transporter:'Truck',vehicle:'001',allocations:[{weighingId:'weight',kg:10}]},
    {id:'pending-delivery',code:'D2',date:TUE,factory:'Muzizi',transporter:'Truck',vehicle:'001',allocations:[{weighingId:'weight',kg:2}]}];
  s.receipts=[{id:'receipt',number:'F1',date:TUE,receivedDate:TUE,factoryKg:9,billableKg:null,coverage:[{deliveryId:'delivery',fieldKg:10}]}];
  s.cash=[{id:'cash',weekStart:MON,type:'receipt',date:TUE,amount:20000,managerId:'manager',reference:'DIRECTOR',recordedBy:'clerk'}];
  s.payments=[{id:'p1',weekStart:MON,workerId:'tea',date:TUE,amount:5000,managerId:'manager',acknowledgement:'signed',recordedBy:'clerk'}];
  s.expenses=[{id:'approved-exp',date:TUE,crop:'tea',category:'fuel',asset:'Tractor',supplier:'Supplier',description:'Diesel',amount:80000,paid:20000,reference:'E1',approvedAt:'2026-12-08T12:00:00Z'},
    {id:'draft-exp',date:TUE,crop:'tea',category:'fuel',asset:'Tractor',supplier:'Supplier',description:'Unapproved',amount:999999,paid:0,reference:'E2'}];
  s.foodEntries=[{id:'f1',item:'beans',kind:'opening',date:MON,quantityKg:20,source:'BOOK',status:'approved',version:'1',recordedAt:MON,recordedBy:'clerk',recordedByName:'Clerk'},
    {id:'f2',item:'beans',kind:'usage',date:TUE,quantityKg:5,source:'BOOK',status:'approved',version:'2',recordedAt:TUE,recordedBy:'clerk',recordedByName:'Clerk'},
    {id:'f3',item:'beans',kind:'restock',date:TUE,quantityKg:200,source:'BOOK',status:'pending',version:'3',recordedAt:TUE,recordedBy:'clerk',recordedByName:'Clerk'}] as FoodEntry[];
  s.coffeeEntries=[{id:'c1',kind:'harvest',date:TUE,item:'cherries',block:'Coffee A',quantity:100,unit:'kg',reference:'BOOK',status:'approved',version:'1',recordedAt:TUE,recordedBy:'clerk',recordedByName:'Clerk'},
    {id:'c2',kind:'drying',date:WED,item:'dried',block:'Coffee A',quantity:60,unit:'kg',reference:'BOOK',batchId:'c1',status:'approved',version:'1',recordedAt:WED,recordedBy:'clerk',recordedByName:'Clerk'},
    {id:'c3',kind:'input',date:TUE,item:'chemical',block:'Coffee A',quantity:99,unit:'litres',reference:'BOOK',status:'pending',version:'1',recordedAt:TUE,recordedBy:'clerk',recordedByName:'Clerk'}] as CoffeeEntry[];
  s.sales=[{id:'sale',date:TUE,crop:'coffee',buyer:'Buyer',product:'Coffee',quantity:20,unit:'kg',price:2000,total:40000,received:30000,reference:'sale-ref'}];
  return s;
}

test('enterprise sales separate invoice dates, collections, livestock cash and pending sales',()=>{
  const s=stock();
  s.audit.push({id:'collection',actor:'c',actorId:'c',at:WED,action:'sale.collect',
    detail:JSON.stringify({after:{id:'sale'},context:{date:WED,amount:30000}})});
  const invoice:LivestockEntry={id:'milk',kind:'sale',date:TUE,product:'milk',quantity:1,total:2000,
    amount:500,status:'approved',recordedAt:TUE,recordedBy:'clerk',recordedName:'Clerk',reviewedBy:'manager',note:''};
  s.livestockEntries=[invoice,{...invoice,id:'pending',status:'pending',amount:1000},
    {...invoice,id:'handover',date:WED,kind:'handover',product:undefined,quantity:undefined,recordedBy:'manager',amount:300}];
  const sold=enterpriseSales(s,MON,TUE,WED);
  assert.deepEqual(sold.rows.filter(r=>r.value),[{label:'Coffee',value:40000},{label:'Milk',value:2000}]);
  assert.deepEqual([sold.total,sold.collected,sold.due,sold.livestock.awaiting],[42000,500,41500,1000]);
  const later=enterpriseSales(s,WED,WED,WED);
  assert.deepEqual([later.total,later.collected,later.due,later.livestock.held],[0,30000,11500,200]);
  s.audit=[];
  assert.equal(enterpriseSales(s,MON,TUE,WED).due,null);
});

test('analytics validates inclusive dates, prevents extremely long or inverted periods',()=>{
  assert.deepEqual(analyticsRange(MON,TUE),{from:MON,to:TUE,days:2});
  assert.deepEqual(previousAnalyticsRange(MON,TUE),{from:'2026-12-05',to:'2026-12-06'});
  assert.equal(previousAnalyticsRange('1900-01-01','1900-01-02'),null);
  assert.throws(()=>analyticsRange('2026-02-30',TUE),/calendar/);
  assert.throws(()=>analyticsRange(TUE,MON),/start date/);
  assert.throws(()=>analyticsRange('2025-01-01',TUE),/366 days/);
});
test('analytics excludes unapproved expenses, coffee inputs and food restocks from approved totals',()=>{
  const result=buildAnalytics(stock(),MON,WED,NOW);
  assert.equal(result.expenses.approvedAmount,80000);
  assert.equal(result.expenses.awaitingCount,1);
  assert.equal(result.foods.usedKg,5);
  assert.equal(result.foods.rows.find(r=>r.item==='beans')?.balanceKg,15);
  assert.equal(result.foods.pendingCount,1);
  assert.equal(result.coffee.harvestedKg,100);
  assert.equal(result.coffee.driedKg,60);
  assert.equal(result.coffee.inputCount,0);
  assert.equal(result.coffee.awaitingCount,1);
  assert.equal(result.coffee.meanRecoveryPct,60);
  assert.equal(result.sales.recordedTotal,40000);
  assert.equal(result.sales.receivedTotal,30000);
});
test('analytics attributes receipt to field delivery date and computes matched-only variance',()=>{
  const r=buildAnalytics(stock(),MON,WED,NOW);
  assert.equal(r.tea.fieldKg,12);
  assert.equal(r.tea.factoryKg,9);
  assert.equal(r.tea.matchedFieldKg,10);
  assert.equal(r.tea.pendingKg,2);
  assert.equal(r.tea.varianceKg,-1);
  assert.equal(r.tea.variancePercent,-10);
  assert.equal(r.tea.deliveries,2);
  assert.equal(r.tea.receipts,1);
  assert.equal(r.daily[0].factoryKg,9);
  assert.equal(r.daily[1].factoryKg,0);
  assert.equal(r.workforce.completedLeafReports,1);
  assert.equal(r.workforce.pluckersWorkedDays,1);
});
test('analytics records weekly eligible attendance and treats current morning unmarked as unconfirmed',()=>{
  const r=buildAnalytics(stock(),MON,WED,NOW);
  assert.equal(r.workforce.registered,3);
  assert.equal(r.workforce.sector.find(s=>s.team==='hass')?.registered,1);
  assert.equal(r.daily[0].casualEligible,2,'Hass worker was not recruited Monday');
  assert.equal(r.daily[0].casualPresent,2);
  assert.equal(r.daily[1].casualEligible,3);
  assert.equal(r.daily[1].casualPresent,2);
  assert.equal(r.daily[2].casualEligible,3);
  assert.equal(r.daily[2].casualUnconfirmed,3);
  const after=buildAnalytics(stock(),MON,WED,afterCutoff);
  assert.equal(after.daily[2].casualAbsent,3);
  assert.equal(after.daily[2].casualUnconfirmed,0);
  assert.equal(after.daily[2].casualPresent,0);
});
test('analytics separates earnings from cash paid, counts cash held through as-of date',()=>{
  const r=buildAnalytics(stock(),MON,WED,NOW);
  assert.equal(r.payroll.wagesPaid,5000);
  assert.equal(r.payroll.cashReceived,20000);
  assert.equal(r.payroll.cashBalanceAllWeeks,15000);
  assert.equal(r.payroll.wagesEarned,23000,'4 casual worker-days at 5000 plus 10 kg at 300');
});
test('dated receipts and supplier payments stay in their cash periods, including older invoices', () => {
  let state = stock();
  state.sales[0].received = 0;
  const manager={id:'m',name:'Manager',email:'m@test',roles:['manager' as const]};
  state.members.push({...manager,authUserId:manager.id,active:true});
  state.expenses[0].paid = 0;
  const later = '2026-12-14', now = new Date('2026-12-16T09:00:00Z');
  for (const [date, collection, payment] of [[TUE, 30000, 20000], [later, 10000, 60000]] as const) {
    const actor = { id: 'c', name: 'Clerk', email: 'c@test', today: later, roles: ['clerk' as const] };
    state = applyAction(state, { type: 'sale.collect', payload: { id:'sale', amount:collection, reference:'sale-'+date, date, managerEmail:manager.email,method:'cash' } }, actor, now);
    state = applyAction(state, {type:'sale.review',payload:{id:state.coffeeTransactions!.at(-1)!.id,decision:'approve'}},manager,now);
    state = applyAction(state, { type: 'expense.pay', payload: { id:'approved-exp', amount:payment, reference:'supplier-'+date, date } }, actor, now);
  }
  const first = buildAnalytics(state, MON, '2026-12-13', now);
  const second = buildAnalytics(state, later, '2026-12-16', now);
  assert.deepEqual(first.cashFlow.buyers, { inPeriod:30000, dueAtEnd:10000, undated:0 });
  assert.deepEqual(first.cashFlow.suppliers, { inPeriod:20000, dueAtEnd:60000, undated:0 });
  assert.deepEqual(second.cashFlow.buyers, { inPeriod:10000, dueAtEnd:0, undated:0 });
  assert.deepEqual(second.cashFlow.suppliers, { inPeriod:60000, dueAtEnd:0, undated:0 });
  assert.equal(second.cashFlow.byCrop.coffee, 10000);
  assert.equal(second.sales.recordedTotal, 0);
  assert.equal(second.expenses.approvedAmount, 0);
  assert.deepEqual(summaryCsv(second).find(r=>r[0] === later)?.slice(13,15), [10000,60000]);
  assert.equal(summaryCsv(first).find(r=>r[0] === 'Buyer collections in period')?.[1], 30000);
});

test('legacy amounts without trustworthy dates are not backdated or counted twice', () => {
  const s = stock();
  const event = { id:'a', actor:'c', actorId:'c', at:WED, action:'sale.collect',
    detail:JSON.stringify({after:{id:'sale'},context:{date:TUE,amount:10000}}) };
  s.audit.push(event, event, {...event,id:'old',detail:'legacy text'});
  const first = buildAnalytics(s,MON,TUE,NOW);
  assert.deepEqual(first.cashFlow.buyers, { inPeriod:10000,dueAtEnd:null,undated:20000 });
  assert.deepEqual(first.cashFlow.suppliers, { inPeriod:0,dueAtEnd:null,undated:20000 });
  assert.equal(buildAnalytics(s,MON,WED,NOW).cashFlow.buyers.dueAtEnd,10000);
  assert.equal(summaryCsv(first).find(r=>r[0]==='Supplier balance through period end')?.[1], 'Unverified');
});

test('factory gaps, partial matching and dated payment bars agree with the daily export at every scale', () => {
  const s = stock();
  s.deliveries[0].allocations[0].kg = 15;
  const a = buildAnalytics(s,MON,WED,NOW);
  assert.deepEqual(a.series.map(row=>row.factoryKg),[9,null,null]);
  const csv = summaryCsv(a);
  assert.equal(csv.find(r=>r[0]===TUE)?.[2],'');
  assert.deepEqual(csv.find(r=>r[0]===MON)?.slice(11,13),[10,5]);
  assert.deepEqual(csv.find(r=>r[0]===TUE)?.slice(11,13),[0,2]);
  for (const days of [7,90,365]) {
    const b=buildAnalytics(s,addDays(WED,1-days),WED,NOW);
    assert.equal(b.series.reduce((total,row)=>total+row.payments,0),5000);
    assert.equal(b.series.filter(row=>row.factoryKg !== null).length,1);
  }
});

test('coffee input quantities stay in their approved units in Analytics and CSV', () => {
  const s=stock();
  for (const [unit,quantity] of [['bags',4],['pieces',15]] as const)
    s.coffeeEntries!.push({...s.coffeeEntries![2], id:unit, unit, quantity, status:'approved'});
  const report=buildAnalytics(s,MON,WED,NOW);
  assert.equal(report.coffee.inputCount,2);
  assert.deepEqual(summaryCsv(report).filter(r=>r[0]==='Coffee inputs'),[['Coffee inputs',4,'bags'],['Coffee inputs',15,'pieces']]);
});

test('analytics earlier drafts remain in their original periods; projection is pure',()=>{
  const s=stock();const before=JSON.stringify(s);
  const current=buildAnalytics(s,'2026-12-14','2026-12-20',new Date('2026-12-18T06:00:00Z'));
  assert.equal(current.expenses.awaitingCount,0);
  assert.equal(current.foods.pendingCount,0);
  assert.equal(current.coffee.awaitingCount,0);
  const earlier=buildAnalytics(s,MON,WED,NOW);
  assert.equal(earlier.pending.expenses,1);
  assert.equal(earlier.pending.foods,1);
  assert.equal(earlier.pending.coffee,1);
  assert.equal(before,JSON.stringify(s),'analytics must never mutate estate records');
});

const manager = { id:'m', email:'m@example.test', name:'Farm manager',roles:['manager' as const] };
test('farm report resolves date ranges, including a leap February and Monday boundaries',()=>{
  assert.deepEqual(reportPeriod('month',WED),{from:'2026-12-01',to:WED,days:9});
  assert.deepEqual(reportPeriod('previous','2024-03-03'),{from:'2024-02-01',to:'2024-02-29',days:29});
  assert.deepEqual(reportPeriod('week',WED),{from:MON,to:WED,days:3});
  assert.deepEqual(reportPeriod('today',WED),{from:WED,to:WED,days:1});
  assert.throws(()=>reportPeriod('custom',WED,TUE,'2026-12-10'),/today/);
  assert.throws(()=>reportPeriod('custom',WED,WED,MON),/start date/);
  assert.throws(()=>reportPeriod('custom',WED,'2026-01-32',WED),/calendar/);
});
test('farm summary isolates drafts, shows only matched factory variance and avoids combining duplicate harvest registers',()=>{
  const s=stock();
  const attrs={date:TUE,block:'North',item:'Hass',unit:'kg' as const,reference:'H1',kind:'harvest' as const,version:'1',recordedAt:TUE,recordedBy:'c',recordedByName:'Clerk'};
  s.hassEntries=[{...attrs,id:'a',status:'approved',quantity:44,fruitCount:15,crates:3},{...attrs,id:'b',status:'returned',quantity:999}];
  s.production=[{id:'p',date:TUE,crop:'hass',block:'North',quantity:44,unit:'kg',grade:'Mixed',notes:''}];
  const before=structuredClone(s);
  const r=farmReport(s,manager,MON,WED,NOW);
  assert.equal(r.scope,'estate');
  assert.deepEqual(r.hass,{kg:44,rejectedKg:0,paidToDirector:0,pendingPayments:0,fruits:15,crates:3,batches:1});
  assert.equal(r.production[0].quantity,44);
  assert.equal(r.pending.hass,1);
  assert.equal(r.tea.pendingKg,2);
  assert.equal(r.tea.varianceKg,-1);
  assert.equal(r.workforce.present,4);
  assert.equal(r.workforce.unconfirmed,3,'Only day-paid workers count here. Pluckers have a separate leaf register.');
  assert.equal(r.sales.outstandingTotal,10000);
  assert.equal(r.expenses.approvedAmount,80000);
  assert.equal(r.expenses.unpaidAmount,60000);
  assert.equal(r.coffee.dried,60);
  assert.equal(r.payroll.paid,5000);
  assert.equal(r.payroll.held,15000);
  assert.equal(r.payroll.final,0);
  assert.equal(r.payroll.provisional,23000);
  assert.equal(r.food[0].closing,15);
  assert.deepEqual(before,s);
});
test('stock in a date range keeps prior balances, separates units and counts shared applications once',()=>{
  const s=stock();
  const common={status:'approved' as const,version:'1',recordedAt:MON,recordedBy:'clerk',recordedByName:'Clerk',block:'A',reference:'A',unit:'kg' as const};
  const product={...common,category:'Fertilizer' as const,product:'NPK'};
  s.teaInputEntries=[
    {...product,id:'kg',date:MON,kind:'opening',quantity:20,reorderAt:10},
    {...product,id:'boxes',date:MON,kind:'opening',quantity:4,unit:'bags'},
    {...product,id:'use',date:TUE,kind:'application',quantity:3},
    {...product,id:'more',date:TUE,kind:'restock',quantity:2},
    {...product,id:'next',date:WED,kind:'restock',quantity:100}];
  const applied={...common,date:TUE,kind:'input' as const,item:'NPK',inputCategory:'Fertilizer',stockLinked:true};
  s.coffeeEntries=[{...applied,id:'coffee',quantity:6.125},{...applied,id:'legacy',stockLinked:undefined,quantity:20}];
  s.hassEntries=[{...applied,id:'hass',quantity:4},{...applied,id:'draft',status:'pending',quantity:6}];
  const r=farmReport(s,manager,TUE,TUE,NOW);
  assert.equal(r.scope,'estate');
  assert.equal(r.inputs.applications,3);
  assert.equal(r.inputs.low,1);
  assert.deepEqual(r.inputs.rows.find(i=>i.unit==='kg'),{product:'NPK',category:'Fertilizer',unit:'kg',broughtForward:20,received:2,tea:3,coffee:6.125,hass:4,closing:8.875,low:true});
  assert.equal(r.inputs.rows.find(i=>i.unit==='bags')?.closing,4);
  assert.equal(r.food[0].opening,20);
  assert.equal(r.food[0].closing,15);
  assert.equal(r.tea.variancePercent,null);
});
test('livestock report separates period movements, reserved stock, collections and closing balances',()=>{
  const s=emptyState();
  const entry = (id:string, kind:LivestockEntry['kind'], data:Partial<LivestockEntry>):LivestockEntry =>
    ({id,kind,product:'eggs',date:TUE,status:'approved',note:'Private register',recordedBy:'c',recordedAt:TUE,
      recordedName:'Clerk',reviewedBy:'m',reviewedName:'Manager',...data});
  s.livestockEntries=[
    entry('opening','opening',{quantity:29,date:MON}),
    entry('first','production',{quantity:15}),entry('second','production',{quantity:16}),
    entry('sale','sale',{quantity:30,total:12000,amount:5000,buyer:'Private buyer'}),
    entry('reserve','sale',{quantity:30,total:12000,status:'pending'}),
    entry('payment','payment',{saleId:'sale',amount:7000,date:WED}),
    entry('hand','handover',{amount:3000,holderId:'m',product:undefined}),
    entry('cow','register',{date:MON,product:'cattle',quantity:1,profile:{code:'1',name:'Cow',species:'cattle',
      stage:'milking',sex:'Female',breed:'',born:'',age:'',source:'opening',count:1}}),
    entry('am','production',{product:'milk',quantity:5.12,session:'morning'}),
    entry('pm','production',{product:'milk',quantity:1.201,session:'evening'}),
    entry('loss','loss',{product:'milk',quantity:.121}),
    entry('reject','production',{product:'milk',quantity:90,status:'rejected'}),
  ];
  const before=structuredClone(s);
  const report=farmReport(s,manager,TUE,TUE,NOW);
  assert.equal(report.scope,'estate');
  const l=report.livestock;
  const analytics=buildAnalytics(s,TUE,TUE,NOW);
  assert.deepEqual(analytics.livestock,l);
  assert.equal(analytics.pending.livestock,1);
  assert.deepEqual([analytics.daily[0].milk,analytics.daily[0].eggs],[6.321,31]);
  assert.deepEqual([analytics.series[0].milk,analytics.series[0].eggs],[6.321,31]);
  const exported=summaryCsv(analytics);
  assert.deepEqual(exported.find(row=>row[0]===TUE)?.slice(-2),[6.321,31]);
  assert.ok(exported.some(row=>row[0]==='Net collections in period UGX' && row[1]===5000));
  assert.deepEqual(exported.find(row=>row.includes('Carried in')),
    ['Product','Unit','Carried in','Added','Produced','Sold','Estate use','Lost','Closing']);
  assert.deepEqual(exported.find(row=>row[0]==='Eggs' && row[1]==='count'),['Eggs','count',29,0,31,30,0,0,30]);
  assert.ok(!exported.some(row=>row.includes('Held by managers UGX')));
  assert.deepEqual(summaryCsv(analytics,true).find(row=>row[0]==='Eggs' && row[1]==='count'),
    ['Eggs','count',29,0,31,30,0,0,30,30,0]);
  assert.ok(summaryCsv(analytics,true).some(row=>row[0]==='Held by managers UGX' && row[1]===2000));
  assert.doesNotMatch(JSON.stringify(exported),/Private buyer|Private register/);
  const nextDay=buildAnalytics(s,WED,WED,NOW);
  assert.deepEqual([nextDay.series[0].milk,nextDay.series[0].eggs],[null,null]);
  assert.deepEqual([nextDay.livestock.sales,nextDay.livestock.collected],[0,7000]);
  assert.equal(report.pending.livestock,1);
  assert.deepEqual(l.rows.find(row=>row.product==='eggs'),{product:'eggs',opening:29,added:0,produced:31,
    sold:30,used:0,lost:0,closing:30,reserved:30,available:0,value:12000,received:5000,outstanding:7000});
  assert.deepEqual([l.milking,l.morning,l.evening,l.milk,l.rows.find(row=>row.product==='milk')?.closing],[1,5.12,1.201,6.321,6.2]);
  assert.deepEqual([l.sales,l.received,l.collected,l.handedOver,l.held,l.due],[12000,5000,5000,3000,2000,7000]);
  const later=farmReport(s,manager,WED,WED,NOW);
  assert.equal(later.scope,'estate');
  assert.deepEqual([later.livestock.sales,later.livestock.collected,later.livestock.held,later.livestock.due],[0,7000,9000,0]);
  const csv=livestockCsv(s,TUE,TUE);
  assert.match(JSON.stringify(csv),/1 tray \+ 1 loose/);
  assert.doesNotMatch(JSON.stringify([csv,l]),/Private buyer|Private register/);
  assert.deepEqual(s,before);
  s.livestockEntries.push(entry('void','reversal',{date:WED,saleId:'sale',refundTotal:12000,directorRefund:3000,holderId:'m'}));
  const corrected=farmReport(s,manager,TUE,WED,NOW);
  assert.equal(corrected.scope,'estate');
  assert.equal(corrected.livestock.sales,0);
  assert.equal(corrected.livestock.held,0);
  assert.equal(corrected.livestock.rows.find(row=>row.product==='eggs')?.closing,60);
  const restored=buildAnalytics(s,WED,WED,NOW).livestock.rows.find(row=>row.product==='eggs')!;
  assert.deepEqual([restored.opening,restored.added,restored.sold,restored.closing],[30,30,0,60]);
  assert.deepEqual(farmReport(s,manager,TUE,TUE,NOW),report,'later reversal leaves the earlier cutoff unchanged');
});

test('weekly inventory carries in earlier stock without listing earlier activity and rebases custom dates',()=>{
  const s=emptyState();
  const previous='2026-12-24', start='2026-12-28', end='2027-01-01', now=new Date('2027-01-02T08:00:00Z');
  const egg:LivestockEntry={id:'before',kind:'production',product:'eggs',date:previous,quantity:284,
    status:'approved',recordedAt:previous,recordedBy:'c',recordedName:'Clerk',note:''};
  s.livestockEntries=[egg,{...egg,id:'older-sale',kind:'sale',quantity:30,total:12000},
    {...egg,id:'week',date:start,quantity:1185},{...egg,id:'sold',date:end,kind:'sale',quantity:1380,total:598000},
    {...egg,id:'loss',date:end,kind:'loss',quantity:32},{...egg,id:'next',date:'2027-01-02',quantity:99}];
  const weekly=buildAnalytics(s,start,end,now);
  const csv=summaryCsv(weekly);
  assert.deepEqual(csv.find(r=>r[0]==='Eggs' && r[1]==='count'),['Eggs','count',254,0,1185,1380,0,32,27]);
  assert.equal(weekly.livestock.sales,598000);
  assert.deepEqual(weekly.livestock.dailyProduction.map(d=>d.date),[start]);
  assert.ok(!csv.some(r=>r[0]===previous));
  const custom=buildAnalytics(s,previous,end,now).livestock.rows.find(r=>r.product==='eggs')!;
  assert.deepEqual([custom.opening,custom.produced,custom.sold,custom.lost,custom.closing],[0,1469,1410,32,27]);
});

test('weekly milk includes partial approved sessions and distinguishes a missing milking from zero',()=>{
  const s=emptyState();
  const entry:LivestockEntry={id:'am',animalId:'cow',kind:'production',product:'milk',date:MON,session:'morning',
    quantity:139,status:'approved',note:'',recordedAt:MON,recordedName:'Clerk',recordedBy:'c'};
  s.livestockEntries=[entry,{...entry,id:'pending',session:'evening',quantity:12,status:'pending'},
    {...entry,id:'next',date:TUE,quantity:20},{...entry,id:'zero',date:TUE,quantity:0,session:'evening'}];
  const data=buildAnalytics(s,MON,WED,NOW);
  assert.equal(data.livestock.milk,159);
  assert.deepEqual(data.livestock.dailyProduction.map(d=>[d.morning,d.evening,d.partialMilk]),[[139,null,true],[20,0,false]]);
  const csv=summaryCsv(data);
  assert.deepEqual(csv.find(r=>r[0]===MON)?.slice(-5),[139,'','Partial',139,'']);
  assert.deepEqual(csv.find(r=>r[0]===TUE)?.slice(-5),[20,0,'',20,'']);
  assert.deepEqual(csv.find(r=>r[0]===WED)?.slice(-5),['','','','','']);
});

test('livestock trends aggregate approved sessions across Sundays and respect reversal dates',()=>{
  const s=emptyState();
  const sunday='2026-12-06';
  const production:LivestockEntry={id:'am',kind:'production',product:'milk',quantity:4.125,date:sunday,
    session:'morning',status:'approved',recordedAt:sunday,recordedBy:'clerk',recordedName:'Clerk',note:''};
  s.livestockEntries=[production,{...production,id:'pm',quantity:2.375,session:'evening'},
    {...production,id:'pending',status:'pending',quantity:50},
    {...production,id:'eggs',product:'eggs',session:'morning',quantity:25},
    {...production,id:'eggs2',product:'eggs',session:'evening',quantity:15},
    {...production,id:'correction',kind:'reversal',saleId:'eggs2',date:MON,quantity:undefined}];
  assert.equal(buildAnalytics(s,sunday,sunday,NOW).livestock.eggs,40);
  for(const n of [7,90,365]){
    const a=buildAnalytics(s,addDays(WED,1-n),WED,NOW);
    assert.equal(a.livestock.milk,6.5);
    assert.equal(a.livestock.eggs,25);
    assert.equal(a.series.reduce((sum,row)=>sum+(row.eggs??0),0),25);
    assert.equal(a.series.reduce((sum,row)=>sum+(row.milk??0),0),6.5);
  }
});

test('team report excludes individual workers and all financial, store and other team sections',()=>{
  const s=stock();
  const actor={...manager,team:'coffee' as const,roles:['supervisor' as const]};
  const r=farmReport(s,actor,MON,WED,NOW);
  assert.equal(r.scope,'team');assert.equal(r.team,'coffee');assert.equal(r.present,1);assert.equal(r.absent,1);
  assert.equal(r.daily[2].pending,true);
  for(const key of ['payroll','expenses','sales','inputs','food','people','workforce','tea','hass','livestock'])assert.ok(!(key in r));
  const tea=farmReport(s,{...actor,team:'tea_pluckers'},MON,WED,NOW);
  assert.equal(tea.scope,'team');assert.equal(tea.kg,10);
  assert.equal(tea.daily[1].kg,null);
  assert.throws(()=>farmReport(s,{...actor,team:undefined},MON,WED,NOW),/assigned team/);
});
