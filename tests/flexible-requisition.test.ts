import test from 'node:test';
import assert from 'node:assert/strict';
import { addDays } from '../lib/format';
import { applyAction, emptyState, getWeek, previewRequisition, requisitionsForWeek, requisitionWindow, availableRequisitionExpenses } from '../lib/domain';
import { summarizeRequisition } from '../lib/requisition-summary';
import { requisitionPdf } from '../lib/requisition-pdf';
import { visibleState } from '../lib/server';
import { overviewFunding, overviewLeaf } from '../lib/overview';
import type { Actor, EstateState, Expense, Person } from '../lib/types';
const MON='2026-12-14', TUE='2026-12-15', WED='2026-12-16', THU='2026-12-17', PRIOR='2026-12-07';
const clerk:Actor={id:'clerk',name:'Clerk',email:'clerk@example.test',roles:['clerk']};
const manager:Actor={id:'manager',name:'Manager',email:'manager@example.test',roles:['manager']};
const director:Actor={id:'director',name:'Director',email:'director@example.test',roles:['director']};
const instant=(d:string,h='16:00')=>new Date(`${d}T${h}:00+03:00`);
const act=(state:EstateState,type:string,payload:Record<string,unknown>,d=WED,h='07:00',actor:Actor=clerk)=>applyAction(state,{type,payload},{...actor,today:d},instant(d,h));
const worker=(id:string,team:Person['team']):Person=>({id,workerNo:id,name:id,kind:'casual',team,active:true,recruitmentWeek:MON,recruitedOn:MON});
function fixture(){const s=emptyState();s.weeklyCasualStart=MON;s.weeklyPluckerStart=MON;
 s.people=[worker('TEA-001','tea_casuals'),worker('CF-001','coffee'),worker('PLC-001','tea_pluckers')];
 for(const team of ['tea_casuals','coffee','tea_pluckers'] as const)s.rates.push({id:team,team,amount:team==='tea_pluckers'?300:5000,effectiveFrom:MON,reason:'Agreed rate',createdAt:'2026-12-01T00:00:00Z',createdBy:'manager'});
 for(const d of [MON,TUE,WED])s.attendance.push({id:`tea-${d}`,personId:'TEA-001',date:d,team:'tea_casuals',status:'present',source:'Clerk'});
 s.attendance.push({id:'coffee-TUE',personId:'CF-001',date:TUE,team:'coffee',status:'present',source:'Clerk'});
 for(const [d,kg] of [[MON,12],[TUE,0],[WED,18]] as const)s.dailyPluckingReports!.push({id:'report-'+d,date:d,weekStart:MON,deliveryId:'delivery-'+d,totalKg:kg,rows:[{workerId:'PLC-001',workerNo:'PLC-001',name:'PLC-001',kg}],source:'Field book',createdAt:instant(d).toISOString(),createdBy:'clerk',createdByName:'Clerk'});
 return s; }
function expense(id:string,date:string,amount:number,paid=0):Expense{return {id,date,crop:'tea',category:'fuel',asset:'Tractor',supplier:'Fuel vendor',description:'Diesel for work',amount,paid,reference:id,approvedAt:instant(date).toISOString(),approvedBy:'manager',approvedByName:'Manager'};}

const plan = { weekStart: MON, paymentDate: THU, requestLeafKg: 18, paymentLeafKg: 20 };
test('legacy duplicate supplier invoices cannot enter requisitions or receive fresh funding', () => {
  const s = fixture();
  s.expenses = [expense('INV-001', MON, 80000)];
  const duplicate = {...expense('other', TUE, 88000), supplier:' FUEL   Vendor ', reference:'inv 001'};
  const conflict = (state: EstateState) => ({...state, expenses:[...state.expenses, duplicate]});
  assert.throws(() => act(conflict(s), 'requisition.submit', plan), /Duplicate supplier invoice/);
  const old = {...s.expenses[0], reference:''};
  assert.throws(() => act({...s,expenses:[old,{...old,id:'copy'}]}, 'requisition.submit', plan), /missing references/);
  const pending = {...duplicate, approvedAt:undefined};
  assert.throws(() => act({...s,expenses:[...s.expenses,pending]}, 'expense.approve',
    {id:pending.id,expectedVersion:null}, WED,'07:00',manager), /Duplicate supplier invoice/);
  const submitted = act(s, 'requisition.submit', plan);
  const id = getWeek(submitted, MON).requisition!.id;
  const review = {weekStart:MON,id};
  assert.throws(() => act(conflict(submitted),'requisition.approve',review,WED,'09:00',manager), /Duplicate supplier invoice/);
  const approved = act(submitted,'requisition.approve',review,WED,'09:00',manager);
  assert.throws(() => act(conflict(approved),'requisition.sendDirector',review,WED,'09:30',manager), /Duplicate supplier invoice/);
  const sent = act(approved,'requisition.sendDirector',review,WED,'09:30',manager);
  assert.throws(() => act(conflict(sent),'transfer.send',{weekStart:MON, requestId:id,amount:80000,wages:0},
    WED,'10:00',director), /Duplicate supplier invoice/);
});
test('requisition rejects legacy zero rates and estimates or individual wages that round to zero', () => {
  const s=fixture();
  s.rates.find(r=>r.team==='coffee')!.amount=0;
  assert.throws(()=>act(s,'requisition.submit',plan),/rate/i);
  assert.throws(()=>act(fixture(),'requisition.submit',{...plan,paymentLeafKg:0.001}),/round to zero/);
  const tiny=fixture();
  tiny.dailyPluckingReports![0].rows[0].kg=0.001;
  tiny.dailyPluckingReports![0].totalKg=0.001;
  assert.throws(()=>act(tiny,'requisition.submit',plan),/round to zero/);
});

test('overview keeps the manager handoff private, targets the selected request and observes noon EAT', () => {
  let s = fixture();
  s.expenses = [expense('fuel',MON,7500,2000), expense('earlier',PRIOR,5000),
    { ...expense('pending',WED,8000), approvedAt: undefined }];
  const at = (actor: Actor, time = '09:00') => overviewFunding(s, actor, MON, instant(WED,time))!;
  assert.equal(at(clerk).action, 'Prepare request');
  assert.equal(at(clerk).pendingCount, 1);
  assert.equal(at(clerk).automaticBalance, 5500);
  assert.equal(at(clerk).earlierCount, 1);
  assert.equal(at(clerk,'12:00').action, undefined);
  assert.equal(at({...clerk,roles:['supervisor']}), null);
  s = act(s,'requisition.submit',plan);
  const id = getWeek(s,MON).requisition!.id;
  assert.equal(at(manager).requestId, id);
  assert.equal(at(manager).action, 'Review request');
  assert.equal(at(manager,'12:00').status, 'Expired');
  assert.equal(at(manager,'12:00').amounts, null);
  s = act(s,'requisition.approve',{weekStart:MON,id},WED,'09:00',manager);
  assert.equal(at(manager).action, 'Review and send');
  assert.equal(at(director).amounts, null);
  assert.equal(at(director).requestId, undefined);
  assert.equal(at(director).pendingCount, 0);
  s = act(s,'requisition.sendDirector',{weekStart:MON,id},WED,'09:30',manager);
  const released = at(director,'13:00');
  assert.equal(released.action, 'View requisition');
  assert.equal(released.amounts?.total, 50500);
  assert.equal(released.amounts?.estimated, 21400);
  assert.equal(released.amounts?.casuals, 2);
  assert.deepEqual(released.amounts?.leaf.map(e => e.kg), [18,20]);
  assert.match(released.detail,/Thu,? 17 Dec/);
  assert.equal(overviewFunding(s, manager, PRIOR, instant(WED))?.action, undefined);
});
test('overview chart distinguishes missing weights from zero and never plots estimated leaf', () => {
  let s = act(fixture(),'requisition.submit',plan);
  const id = getWeek(s,MON).requisition!.id;
  s = act(s,'requisition.approve',{weekStart:MON,id},WED,'09:00',manager);
  s = act(s,'requisition.sendDirector',{weekStart:MON,id},WED,'09:30',manager);
  const weight = {id:'a',workerId:'PLC-001',date:MON,kg:12.123,round:'AM',block:'',source:'Book'};
  s.weighings = [weight, {...weight,id:'b',round:'PM',kg:1.234}, {...weight,id:'c',date:TUE,kg:0}];
  const { series, fieldKg, end } = overviewLeaf(s,MON);
  assert.equal(end,THU);
  assert.equal(fieldKg,13.357);
  assert.deepEqual(series.map(d => d.kg),[13.357,0,null,null]);
  assert.equal(overviewLeaf(s,PRIOR).series.length,6);
});
test('morning request separates actual work from estimates with dated rates and excludes pending, paid and unselected expenses', () => {
  const s = fixture();
  s.dailyPluckingReports!.pop();
  s.rates.push({ ...s.rates[2], effectiveFrom: THU, amount: 400 });
  s.rates.push({ ...s.rates[1], effectiveFrom: THU, amount: 5500 });
  s.expenses = [
    expense('fuel', MON, 5000, 1200), expense('tools', WED, 4000), expense('paid', TUE, 300, 300),
    { ...expense('pending', TUE, 100), approvedAt: undefined }, expense('older', '2026-11-02', 200),
  ];
  const result = act(s, 'requisition.submit', { ...plan, requestLeafKg: 11.115, paymentLeafKg: 12.003 });
  const r = getWeek(result, MON).requisition!;
  assert.equal(r.cutoffDate, WED);
  assert.equal(r.paymentDate, THU);
  assert.deepEqual(r.expenses.map(item => item.requested), [3800, 4000]);
  assert.deepEqual(r.leafEstimates.map(e => [e.date,e.kg,e.rate,e.amount]), [[WED,11.115,300,3335],[THU,12.003,400,4801]]);
  assert.equal(r.actualCasual, 20000);
  assert.equal(r.estimatedCasual, 10500);
  assert.equal(r.actualLeaf, 3600);
  assert.equal(r.total, 50036);
  assert.equal(summarizeRequisition(r).estimates.length, 4);
  assert.deepEqual(result.attendance, s.attendance);
  assert.deepEqual(result.weighings, s.weighings);
  assert.deepEqual(result.dailyPluckingReports, s.dailyPluckingReports);
  assert.deepEqual(result.cash, []);
  const withEarlier = act(s, 'requisition.submit', { ...plan, expenseIds: ['older'], reasons: { older: 'Still outstanding since November.' } });
  assert.equal(getWeek(withEarlier, MON).requisition?.total, 55500);
});
test('estimates need both quantities, accept explicit zero, and cannot bypass rates or final payroll', () => {
  const s = fixture();
  for (const requestLeafKg of [undefined, null, -2, '5', 0.0001, Infinity])
    assert.throws(() => act(s,'requisition.submit',{...plan,requestLeafKg}), /leaf|finite number/i);
  assert.throws(() => act(s,'requisition.submit',{...plan,paymentLeafKg:undefined}), /green leaf/);
  const zero = act(s,'requisition.submit',{...plan,paymentLeafKg:0,requestLeafKg:0});
  assert.equal(getWeek(zero, MON).requisition?.estimatedLeaf, 0);
  s.rates.pop();
  assert.throws(() => act(s,'requisition.submit',plan), /plucking rate/);
  s.weeks.push({...getWeek(s, MON),final:{id:'paid',approvedBy:'manager',approvedAt:instant(WED).toISOString(),rows:[],total:0}});
  assert.throws(() => act(s,'requisition.submit',plan), /Final payroll/);
});
test('changed attendance, expenses, rates or cash require correction before approval and release', () => {
  const submitted = act(fixture(), 'requisition.submit', plan);
  const review = { weekStart: MON, id: getWeek(submitted, MON).requisition!.id };
  const approved = act(submitted,'requisition.approve',review,WED,'08:00',manager);
  for (const [state, op] of [[submitted,'requisition.approve'],[approved,'requisition.sendDirector']] as const) {
    const changed = (mutate: (s: EstateState) => void) => {
      const s = structuredClone(state);
      mutate(s);
      assert.throws(() => act(s, op, review, WED, '09:00', manager), /changed/);
    };
    changed(s => s.attendance.pop());
    changed(s => s.expenses.push(expense('new', WED, 800)));
    changed(s => s.rates.push({ ...s.rates[0], effectiveFrom: THU, amount: 6000 }));
    changed(s => s.cash.push({id:'cash',weekStart:MON,date:WED,type:'receipt',amount:2000,managerId:'manager',reference:'Received',recordedBy:'clerk'}));
    assert.throws(() => act(state, op, review, WED, '12:00', manager), /noon/);
  }
  const released = act(approved,'requisition.sendDirector',review,WED,'11:59',manager);
  const pdf = Buffer.from(requisitionPdf(getWeek(released,MON).requisition!)).toString('latin1');
  const text = Array.from(pdf.matchAll(/<([0-9a-f]+)> Tj/g), m => Buffer.from(m[1],'hex').toString('latin1')).join(' ');
  assert.match(text,/Intended payment: 17 Dec 2026/);
  assert.match(text,/Request day leaf.*18 kg/);
  assert.match(text,/Payment day leaf.*20 kg/);
  assert.match(text,/UGX 45,000/);
});
test('preparation opens before attendance closes on Monday through Friday',()=>{
 for(const d of [MON,TUE,WED,THU,'2026-12-18'])assert.equal(requisitionWindow(MON,instant(d,'07:00')),true);
 assert.equal(requisitionWindow(MON,instant('2026-12-21','07:00')),false);
});
test('an unreleased request expires at noon and frees expenses for a different payday', () => {
  const source = fixture();
  source.expenses.push(expense('tractor',MON,7000));
  let s = act(source, 'requisition.submit', plan);
  const id = getWeek(s,MON).requisition!.id;
  s = act(s,'requisition.approve',{weekStart:MON,id},WED,'11:10',manager);
  assert.deepEqual(availableRequisitionExpenses(s,MON,WED,instant(WED,'11:59')),[]);
  assert.equal(availableRequisitionExpenses(s,MON,WED,instant(WED,'12:00')).length,1);
  assert.throws(()=>act(s,'requisition.sendDirector',{weekStart:MON,id},THU,'08:00',manager),/expired/);
  s = act(s,'requisition.submit',{...plan,paymentDate:'2026-12-18'},THU,'07:30');
  const replacement = getWeek(s,MON).requisition!;
  assert.equal(replacement.expenseTotal,7000);
  assert.equal(replacement.kind,'regular');
  assert.equal(replacement.actualLeaf,9000);
  assert.equal(visibleState(s,director).weeks[0].requisition,undefined);
});
test('historical actual-work summaries still show only reported kg and casual days',()=>{
 const s=fixture();const {snapshot,issues}=previewRequisition(s,MON,WED,[],{},instant(WED));
 assert.deepEqual(issues,[]);
 assert.equal(snapshot.actualCasual,4*5000);assert.equal(snapshot.actualLeaf,30*300);
 assert.equal(snapshot.wages,29000);assert.equal(snapshot.estimatedLeaf,0);assert.equal(snapshot.estimatedCasual,0);
 assert.equal(snapshot.cutoffDate,WED);assert.equal(snapshot.wageLines?.length,6);
 assert.equal(snapshot.leafEstimates.length,0);assert.equal(snapshot.casualEstimates.length,0);
});
test('previous-week expenses need a reason and are frozen into the request',()=>{
 let s=fixture();s.expenses=[expense('prev',PRIOR,40000,10000),expense('this',MON,25000)];
 assert.match(previewRequisition(s,MON,WED,['prev'],{},instant(WED)).issues.join(' '),/Explain why/);
 assert.throws(()=>act(s,'requisition.submit',{...plan,expenseIds:['prev'],reasons:{}},WED),/Explain why/);
 s=act(s,'requisition.submit',{...plan,expenseIds:['prev'],reasons:{prev:'Invoice reached us after earlier funding was approved.'}},WED);
 const r=getWeek(s,MON).requisition!;
 assert.equal(r.total,100000);assert.equal(r.expenses[0].carryReason,'Invoice reached us after earlier funding was approved.');
 assert.equal(r.directorSubmittedAt,undefined);
 assert.equal(visibleState(s,director).weeks.find(w=>w.weekStart===MON)?.requisition,undefined);
 assert.equal(visibleState(s,director).weeks.find(w=>w.weekStart===MON)?.requisitions?.length,0);
 assert.throws(()=>act(s,'requisition.sendDirector',{weekStart:MON,id:r.id},WED,'10:00',manager),/approval/);
 s=act(s,'requisition.approve',{weekStart:MON,id:r.id},WED,'10:00',manager);
 assert.equal(visibleState(s,director).weeks.find(w=>w.weekStart===MON)?.requisition,undefined);
 s=act(s,'requisition.sendDirector',{weekStart:MON,id:r.id},WED,'10:05',manager);
 assert.equal(visibleState(s,director).weeks.find(w=>w.weekStart===MON)?.requisition?.id,r.id);
 assert.throws(()=>act(s,'requisition.sendDirector',{weekStart:MON,id:r.id},WED,'10:06',manager),/already been submitted/);
});
test('a missed expense waits for a later week and a claimed invoice never appears again',()=>{
 let s=fixture();s.expenses=[expense('prev',PRIOR,40000,10000)];
 s=act(s,'requisition.submit',{...plan,expenseIds:['prev'],reasons:{prev:'Supplier sent the invoice after funding finished.'}});
 const original=structuredClone(getWeek(s,MON).requisition!);
 s=act(s,'requisition.approve',{weekStart:MON,id:original.id},WED,'09:30',manager);
 s=act(s,'requisition.sendDirector',{weekStart:MON,id:original.id},WED,'09:40',manager);
 s.expenses.push(expense('new',WED,5000));
 assert.throws(()=>act(s,'requisition.submit',plan,WED,'10:00'),/later week/);
 assert.equal(requisitionsForWeek(getWeek(s,MON)).length,1);
 const next=addDays(MON,7);
 assert.deepEqual(availableRequisitionExpenses(s,next,next,instant(next)).map(e=>e.id),['new']);
 const nextPlan={weekStart:next,paymentDate:addDays(next,1),expenseIds:['new'],requestLeafKg:0,paymentLeafKg:0};
 assert.throws(()=>act(s,'requisition.submit',nextPlan,next,'09:00'),/Explain why/);
 const later=act(s,'requisition.submit',{...nextPlan,reasons:{new:'Missed in the field expense book last week.'}},next,'09:00');
 assert.equal(getWeek(later,next).requisition!.expenseTotal,5000);
 assert.equal(getWeek(later,MON).requisition!.expenseTotal,30000);
});
test('manager return retains audit and permits corrected replacement; director never sees returned',()=>{
 let s=fixture();s=act(s,'requisition.submit',{...plan,expenseIds:[],reasons:{}},WED);
 const id=getWeek(s,MON).requisition!.id;
 s=act(s,'requisition.return',{weekStart:MON,id,reason:'Correct the source attendance before funding.'},WED,'09:30',manager);
 assert.equal(visibleState(s,director).weeks[0].requisition,undefined);
 s=act(s,'requisition.submit',{...plan,expenseIds:[],reasons:{}},WED,'09:40');
 assert.equal(requisitionsForWeek(getWeek(s,MON)).length,2);
 assert.throws(()=>act(s,'requisition.approve',{weekStart:MON,id},WED,'10:00',manager),/returned/);
});
test('future work and missing leaf reports cannot enter actual-work requisition',()=>{
 const s=fixture();assert.throws(()=>previewRequisition(s,MON,THU,[],{},instant(WED)),/Work cutoff/);
 s.dailyPluckingReports!.pop();assert.match(previewRequisition(s,MON,WED,[],{},instant(WED)).issues.join(' '),/final daily leaf report/);
});

test('team summary counts distinct workers and separates casual days from field kg', () => {
  const {snapshot} = previewRequisition(fixture(), MON, WED, [], {}, instant(WED));
  const before = structuredClone(snapshot);
  const summary = summarizeRequisition(snapshot);
  assert.deepEqual(snapshot, before);
  assert.equal(summary.workers, 3);
  assert.equal(summary.casualDays, 4);
  assert.equal(summary.fieldKg, 30);
  assert.deepEqual(summary.teams.map(t => [t.team, t.workers, t.quantity, t.wages]), [
    ['tea_pluckers', 1, 30, 9000],
    ['tea_casuals', 1, 3, 15000],
    ['coffee', 1, 1, 5000],
    ['hass', 0, 0, 0],
  ]);
  assert.doesNotMatch(JSON.stringify(summary), /PLC-001|TEA-001|CF-001/);
});

test('mixed rates keep each rounded wage and exact kilograms in the summary', () => {
  const {snapshot} = previewRequisition(fixture(), MON, WED, [], {}, instant(WED));
  const plucker = snapshot.wageLines!.find(l => l.team === 'tea_pluckers')!;
  snapshot.wageLines = [
    {...plucker, date:MON, quantity:1.005, rate:300, amount:302},
    {...plucker, date:TUE, quantity:1.005, rate:300, amount:302},
    {...plucker, date:WED, quantity:2.125, rate:360, amount:765},
  ];
  const summary = summarizeRequisition({...snapshot, actualLeaf:1369, actualCasual:0, wages:1369});
  const tea = summary.teams.find(t => t.team === 'tea_pluckers')!;
  assert.equal(tea.workers, 1);
  assert.equal(tea.quantity, 4.135);
  assert.equal(tea.wages, 1369);
  assert.equal(tea.rate, 'Multiple');
});

test('expense-only request has zero workers and retains the outstanding balance', () => {
  const s = emptyState();
  s.expenses = [expense('fuel', MON, 38000, 3000)];
  const {snapshot, issues} = previewRequisition(s, MON, WED, ['fuel'], {}, instant(WED));
  assert.deepEqual(issues, []);
  const summary = summarizeRequisition(snapshot);
  assert.equal(summary.workers, 0);
  assert.equal(summary.fieldKg, 0);
  assert.equal(summary.casualDays, 0);
  assert.equal(snapshot.total, 35000);
  assert.deepEqual(summary.funding.at(-1), ['Approved unpaid expenses', 35000]);
});

test('approved PDF stays one page for a large workforce and omits worker details', () => {
  const s = fixture();
  for (let i = 0; i < 150; i++) {
    const person = worker('HIDDEN-ID-' + i, 'tea_casuals');
    person.name = 'Private Worker ' + i;
    s.people.push(person);
    s.attendance.push({id:'a-' + i, personId:person.id, date:MON, team:person.team, status:'present', source:'Book'});
  }
  // Persisted, pre-estimate requests must retain the original one-page PDF.
  const { snapshot } = previewRequisition(s, MON, WED, [], {}, instant(WED));
  const at = instant(WED).toISOString();
  const r = { ...snapshot, id: 'legacy', submittedAt: at, submittedBy: clerk.id, submittedByName: clerk.name,
    approvedAt: at, approvedByName: manager.name, directorSubmittedAt: at, directorSubmittedByName: manager.name };
  const pdf = Buffer.from(requisitionPdf(r)).toString('latin1');
  const text = Array.from(pdf.matchAll(/<([0-9a-f]+)> Tj/g), m => Buffer.from(m[1],'hex').toString('latin1')).join(' ');
  assert.match(pdf, /\/Type \/Pages \/Count 1 /);
  assert.match(text, /Wages by team/);
  assert.match(text, /153 workers/);
  assert.match(text, /UGX 779,000/);
  assert.doesNotMatch(text, /HIDDEN-ID|Private Worker|PLC-001|TEA-001|CF-001/);
  assert.equal(r.wageLines?.length, 156);
});
