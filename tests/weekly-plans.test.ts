import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, emptyState } from '../lib/domain';
import { mondayOf } from '../lib/format';
import { buildAttention } from '../lib/attention';
import { previousWeekDrafts } from '../lib/drafts';
import { dayAllocation, carryOptions, type PlanTask, planSectors, planStock, weekPlan, type PlanSector } from '../lib/weekly-plans';
import { crewAvailability, crewCount, currentAllocation } from '../lib/plan-crews';
import { comparePlan, planBudget, planSupplies } from '../lib/plan-comparisons';
import type { Actor, EstateState, Role } from '../lib/types';
import { withFieldWorkers } from './input-attendance';

const week='2026-12-14',next='2026-12-21',today='2026-12-16';
const now=new Date(today+'T08:00:00+03:00');
const user=(role:Role):Actor=>({id:role,roles:[role],name:role,email:role+'@example.test',today});
const clerk=user('clerk'),manager=user('manager');
const task={date:week,activity:'Weed',location:'Block A',workers:2,target:10,unit:'rows'};
const book={supervisor:'Field supervisor',reference:'Book 1 p 5',tasks:[task]};
const result={status:'partial',quantity:6,workers:2,reason:'Heavy rain',reference:'Book 1 p 6'};
type Data=Record<string,unknown>;
const clockAt=(day:string,time='10:00:00')=>new Date(day+'T'+time+'+03:00');
function act(s:EstateState,type:string,p:Data={},actor=clerk,sector:PlanSector='coffee',workDate=week,at=clockAt(workDate)) {
  const weekStart=mondayOf(workDate);
  const version=dayAllocation(s,workDate,sector)?.version;
  if (!type.startsWith('plan.')) return applyAction(s,{type,payload:{weekStart,...p}},actor,now);
  return applyAction(s,{type,payload:{weekStart,workDate,version,sector,...p}},actor,at);
}
function approve(s:EstateState,sector:PlanSector='coffee',data:Data=book,workDate=week) {
  return act(act(s,'plan.submit',data,clerk,sector,workDate),'plan.review',{decision:'approve'},manager,sector,workDate);
}
test('book plans use only the clerk and an independent manager, with history, version checks and alerts',()=>{
  let s=emptyState();
  delete s.weeklyPlans;
  for (const role of ['manager','director','supervisor'] as const)
    assert.throws(()=>act(s,'plan.submit',book,user(role)));
  assert.throws(()=>act(s,'plan.submit',{...book,reference:' '}));
  s=act(s,'plan.save',book);
  assert.equal(previousWeekDrafts(s,clerk,new Date('2026-12-23T12:00Z')).some(d=>d.kind==='plan'),false);
  assert.throws(()=>act(s,'plan.review',{decision:'approve'},manager));
  const stale=s.weeklyPlans![0].version;
  s=act(s,'plan.submit',book);
  assert.ok(buildAttention(s,manager,now).some(a=>a.view==='plans' && a.target?.weekStart===week));
  const edited=act(s,'plan.save',book);
  assert.ok(edited.weeklyPlans![0].history[0].superseded);
  assert.equal(edited.weeklyPlans![0].draft?.submitted,undefined);
  assert.throws(()=>act(s,'plan.review',{decision:'approve',version:stale},manager),/changed/);
  assert.throws(()=>act(s,'plan.review',{decision:'approve'},clerk));
  assert.throws(()=>act(s,'plan.review',{decision:'approve'},{...manager,id:clerk.id}));
  assert.throws(()=>act(s,'plan.review',{decision:'return'},manager),/reason/);
  s=act(s,'plan.review',{decision:'return',reason:'Check crew'},manager);
  assert.ok(buildAttention(s,clerk,clockAt(week)).some(a=>a.view==='plans'));
  s=approve(s);
  const p=s.weeklyPlans![0];
  assert.equal(p.history[0].feedback,'Check crew');
  assert.equal(p.approved?.submitted?.id,clerk.id);
  assert.equal(p.approved?.approved?.id,manager.id);
  assert.equal(s.audit.at(-1)?.action,'plan.review');
  assert.throws(()=>act(s,'plan.submit',book),/amendment/);
  assert.throws(()=>act(s,'plan.review',{decision:'approve'},manager));
});

test('one independent plan per sector, holidays, shortened weeks and Sunday animal care',()=>{
  assert.equal(buildAttention(emptyState(),clerk,clockAt('2026-12-12')).some(a=>a.view==='plans'),false);
  let s=act(emptyState(),'calendar.save',{days:['work','holiday','work','closed','closed','closed']},manager);
  for (const date of ['2026-12-15','2026-12-17','2026-12-20'])
    assert.throws(()=>act(s,'plan.submit',{...book,tasks:[{...task,date}]},clerk,'coffee',date),/closed/);
  assert.throws(()=>act(s,'plan.submit',{...book,tasks:[]}));
  assert.throws(()=>act(s,'plan.submit',{...book,tasks:[{...task,target:1.2,production:true}]},clerk,'poultry'));
  for (const sector of planSectors) {
    const animal=sector==='poultry'||sector==='cattle';
    s=approve(s,sector,{...book,tasks:animal?[{...task,date:'2026-12-20',production:true}]:[],noWork:'Field resting'},animal?'2026-12-20':week);
  }
  assert.equal(s.weeklyPlans?.length,6);
  assert.equal(weekPlan(s,week,'poultry')?.approved?.tasks[0].unit,'eggs');
  assert.equal(weekPlan(s,week,'cattle')?.approved?.tasks[0].unit,'litres');
  assert.equal(comparePlan(s,week,'cattle',today).plannedCost,null);
  assert.throws(()=>act(s,'plan.progress',{...result,taskId:weekPlan(s,week,'cattle')?.approved?.tasks[0].id},clerk,'cattle'));
});

test('amendments preserve the live edition and cannot overwrite progress during review',()=>{
  let s=approve(emptyState());
  const original=s.weeklyPlans![0].approved!.tasks[0];
  s=act(s,'plan.submit',{...book,tasks:[],noWork:'Weather',amendment:'Rain'});
  assert.equal(s.weeklyPlans![0].approved!.tasks[0].target,10);
  const entry={...result,taskId:original.id};
  assert.throws(()=>act(s,'plan.progress',{...entry,reason:''}));
  assert.throws(()=>act(s,'plan.progress',entry,manager));
  s=act(s,'plan.progress',entry);
  assert.throws(()=>act(s,'plan.review',{decision:'approve'},manager),/Progress/);
  s=act(s,'plan.review',{decision:'return',reason:'Keep report'},manager);
  assert.throws(()=>act(s,'plan.submit',{...book,amendment:'Rain'}),/Keep all/);
  s=approve(s,'coffee',{...book,amendment:'Add work',tasks:[original,{...task,workers:0,activity:'Inspect'}]});
  assert.equal(s.weeklyPlans![0].history.length,2);
  assert.equal(s.weeklyPlans![0].progress[0].quantity,6);
  assert.throws(()=>act(s,'plan.progress',entry),/correction/);
  s=act(s,'plan.progress',{...entry,correction:'Book corrected',quantity:7});
  assert.equal(s.weeklyPlans![0].progress.length,1);
  assert.throws(()=>act(s,'plan.exception',{date:today,reference:'Page 8',note:'Emergency repair'}),/allocation date/);
  s=act(s,'plan.exception',{date:week,reference:'Page 8',note:'Emergency repair'});
  assert.equal(s.weeklyPlans![0].exceptions.length,1);
});

test('carry forward only remaining work once, with explanation and source link',()=>{
  let s=approve(emptyState());
  const taskId=s.weeklyPlans![0].approved!.tasks[0].id;
  s=act(s,'plan.progress',{...result,taskId});
  assert.equal(carryOptions(s,next,'coffee')[0].remaining,4);
  const carry={...task,date:next,carryFrom:taskId,target:4,carryReason:'Rain'};
  const submit=(tasks:Data[])=>act(s,'plan.submit',{...book,tasks},clerk,'coffee',next);
  assert.throws(()=>submit([{...carry,target:10}]));
  assert.throws(()=>submit([{...carry,carryReason:''}]));
  assert.throws(()=>submit([carry,carry]));
  s=submit([carry]);
  assert.throws(()=>act(s,'plan.progress',{...result,taskId,correction:'Change'},clerk,'coffee',week,clockAt(next)),/locked/);
  assert.equal(s.weeklyPlans?.length,2);
});

test('planned labour snapshots rates and compares with attendance without generating pay or production',()=>{
  let s=emptyState();
  for (const team of ['coffee','tea_pluckers'] as const)
    s.rates.push({id:team,team,amount:team==='coffee'?5000:300,effectiveFrom:week,createdAt:now.toISOString(),createdBy:'m',reason:'Rate'});
  s=approve(s,'coffee',{...book,tasks:[task,{...task,workers:0,activity:'Inspect'}]});
  s=approve(s,'tea_pluckers',{...book,tasks:[{...task,target:100.5}]});
  assert.equal(comparePlan(s,week,'tea_pluckers',today).plannedCost,30150);
  assert.deepEqual(s.attendance,[]);
  assert.deepEqual(s.weighings,[]);
  assert.deepEqual(s.weeks,[]);
  withFieldWorkers(s,'coffee',week);
  s.rates[0].amount=6000;
  const row=comparePlan(s,week,'coffee',today);
  assert.equal(row.peak,2);
  assert.equal(row.days[0].present,1);
  assert.equal(row.plannedCost,10000);
  assert.equal(row.actualCost,6000);
  assert.ok(row.flags.some(f=>f.includes('Day closed')));
});

test('cross-sector commitments flag insufficient stock without creating issues',()=>{
  let s=act(emptyState(),'teaInput.save',{kind:'opening',date:'2026-12-10',product:'Plant food',category:'Fertilizer',
    unit:'kg',quantity:50,reference:'OP',reorderAt:10,fields:['coffee','tea','hass']});
  const {id,version}=s.teaInputEntries![0];
  s=act(s,'teaInput.approve',{id,version},manager);
  const key=planStock(s,'coffee',today)[0].key;
  const data={...book,tasks:[{...task,inputs:[{key,quantity:30}]}]};
  s=approve(approve(s,'coffee',data),'hass',data);
  const row=comparePlan(s,week,'coffee',today);
  assert.equal(row.materials[0].stock,50);
  assert.equal(row.materials[0].needed,60);
  assert.ok(row.flags.some(f=>f.includes('short by 10')));
  assert.equal(s.teaInputEntries?.length,1);
});

test('weighings and morning attendance are separate from supervisor progress',()=>{
  let s=approve(emptyState(),'tea_pluckers',{...book,tasks:[{...task,target:100}]});
  const taskId=s.weeklyPlans![0].approved!.tasks[0].id;
  s=act(s,'plan.progress',{...result,taskId,status:'completed',quantity:100},clerk,'tea_pluckers');
  assert.ok(comparePlan(s,week,'tea_pluckers',today).flags.some(m=>m.includes('register missing')));
  s.people.push({id:'p',name:'Worker',workerNo:'P',kind:'casual',team:'tea_pluckers',active:true,recruitmentWeek:week});
  s.morningPluckerMarks=[{id:'mark',date:week,personId:'p',present:true,weekStart:week,markedBy:'c',markedAt:now.toISOString()}];
  for (const kg of [50,56]) s.weighings.push({id:String(kg),date:week,workerId:'p',round:String(kg),block:'A',kg,source:'Book'});
  const row=comparePlan(s,week,'tea_pluckers',today);
  assert.equal(row.actual,106);
  assert.equal(row.days[0].present,1);
  assert.ok(row.flags.some(m=>m.includes('differs from production')));
});
test('poultry planning uses feed in kg and does not create another expense or feed issue',()=>{
  let s=act(emptyState(),'feed.save',{date:week,kind:'purchase',supplier:'Mill',reference:'FOOD1',
    lines:[{group:'poultry',product:'Layers mash',unit:'bag',kgPerBag:50,quantity:2,price:90000}]});
  const entry=s.feedEntries![0];
  s=act(s,'feed.approve',{id:entry.id,expectedVersion:entry.version},manager);
  const stock=planStock(s,'poultry',today)[0];
  const before=s.expenses;
  const data={...book,tasks:[{...task,date:today,inputs:[{key:stock.key,quantity:101.25}],activity:'Feed layers'}]};
  assert.throws(()=>approve(s,'cattle',data,today));
  s=approve(s,'poultry',data,today);
  assert.deepEqual(s.expenses,before);
  assert.equal(s.feedEntries?.length,1);
  const row=comparePlan(s,week,'poultry',today);
  assert.equal(row.materials[0].stock,100);
  assert.ok(row.flags.some(m=>m.includes('short by 1.25')));
});

const repeatable:PlanTask={...task,id:'source',inputs:[],production:false};
test('midnight in Uganda closes every clerk write, even for stale clients, but keeps manager review open',()=>{
  const before=new Date('2026-12-14T20:59:59.999Z'),after=new Date('2026-12-14T21:00:00Z');
  const tomorrow='2026-12-15';
  const s=act(emptyState(),'plan.submit',book,clerk,'coffee',week,before);
  assert.throws(()=>act(s,'plan.save',book,clerk,'coffee',week,after),/locked/);
  assert.throws(()=>act(emptyState(),'plan.submit',{...book,tasks:[{...task,date:tomorrow}]},clerk,'coffee',tomorrow,before),/locked/);
  assert.throws(()=>act(emptyState(),'plan.submit',{...book,tasks:[task,{...task,date:tomorrow}]}),/allocation date/);
  assert.throws(()=>act(emptyState(),'plan.submit',{...book,expected:{[tomorrow]:1}}),/this day/);
  assert.throws(()=>act(s,'plan.submit',{...book,workDate:undefined}),/allocation date/);
  assert.ok(buildAttention(s,manager,after).some(a=>a.target?.recordId===s.weeklyPlans![0].id));
  const approved=act(s,'plan.review',{decision:'approve'},manager,'coffee',week,after);
  const taskId=approved.weeklyPlans![0].approved!.tasks[0].id;
  for (const type of ['plan.save','plan.submit','plan.allocate','plan.progress','plan.exception']) {
    assert.throws(()=>act(approved,type,{...book,...result,date:week,taskId},clerk,'coffee',week,after),/locked/);
  }
  const declined=act(s,'plan.review',{decision:'return',reason:'Incorrect'},manager,'coffee',week,after);
  assert.equal(declined.weeklyPlans![0].draft?.declined,true);
  assert.ok(!buildAttention(declined,clerk,after).some(a=>a.view==='plans'));
  const fresh=act(approved,'plan.save',{...book,tasks:[{...task,date:tomorrow}]},clerk,'coffee',tomorrow,after);
  assert.equal(fresh.weeklyPlans?.length,2);
  assert.deepEqual(fresh.weeklyPlans![0],approved.weeklyPlans![0]);
});
test('late approval preserves the submitted wage rate and original work date',()=>{
  const state=emptyState();
  state.rates.push({id:'day',team:'coffee',amount:5000,effectiveFrom:week,createdAt:now.toISOString(),createdBy:'m',reason:'Rate'});
  const pending=act(state,'plan.submit',book);
  assert.ok(previousWeekDrafts(pending,manager,clockAt(next)).some(d=>d.kind==='plan' && d.date===week));
  assert.ok(!previousWeekDrafts(pending,clerk,clockAt(next)).some(d=>d.kind==='plan'));
  pending.rates[0].amount=6000;
  const reviewed=act(pending,'plan.review',{decision:'approve'},manager,'coffee',week,clockAt(next));
  const record=dayAllocation(reviewed,week,'coffee')!;
  assert.ok(!previousWeekDrafts(reviewed,manager,clockAt(next)).some(d=>d.kind==='plan'));
  assert.equal(record.approved!.rates![week],5000);
  assert.equal(record.approved!.submitted?.at,clockAt(week).toISOString());
  assert.equal(record.approved!.approved?.at,clockAt(next).toISOString());
});
test('the five-day plucking register totals agree with the submitted and approved week',()=>{
  let s=act(emptyState(),'calendar.save',{days:['work','work','holiday','work','work','work']},manager);
  const sector='tea_pluckers';
  s.rates.push({id:'leaf',team:sector,amount:300,effectiveFrom:week,createdAt:now.toISOString(),createdBy:'m',reason:'Rate'});
  const source={...repeatable,id:'',activity:'Tea plucking',unit:'kg',workers:30,target:1200,production:true};
  const dates=[week,'2026-12-15','2026-12-17','2026-12-18','2026-12-19'];
  const tasks=dates.map((date,i)=>({...source,date,target:[1200,1300,1100,1200,900][i]}));
  const budget=planBudget(s,week,sector,tasks);
  assert.equal(budget.workerDays,150);
  assert.equal(budget.peak,30);
  assert.equal(budget.target,5700);
  assert.equal(budget.plannedCost,1710000);
  assert.equal(budget.days[2].estimate,0);
  for (const t of tasks) s=approve(s,sector,{...book,tasks:[t]},t.date);
  assert.equal(comparePlan(s,week,sector,today,undefined,undefined,week).target,1200);
  const approved=weekPlan(s,week,sector)!.approved!;
  assert.equal(new Set(approved.tasks.map(t=>t.id)).size,5);
  const actual=comparePlan(s,week,sector,today);
  assert.equal(actual.plannedCost,budget.plannedCost);
  assert.equal(actual.workerDays,budget.workerDays);
  assert.equal(actual.target,budget.target);
  assert.equal(planBudget(s,week,sector,[{...source,target:-5}]).plannedCost,null);
});
test('copies scale store quantities independently and use daily rates without counting the same crew twice',()=>{
  const s=emptyState();
  for (const [date,amount] of [[week,5000],[today,6000]] as const)
    s.rates.push({id:date,team:'coffee',amount,effectiveFrom:date,createdAt:now.toISOString(),createdBy:'m',reason:'Rate'});
  const source={...repeatable,inputs:[{key:'food',product:'Plant food',unit:'kg',quantity:2}]};
  const copy={...structuredClone(source),id:'second',date:today};
  copy.inputs[0].quantity=3.5;
  assert.equal(source.inputs[0].quantity,2);
  const rows=[source,copy,{...repeatable,workers:0,target:500,unit:'kg',activity:'Harvest',production:true}];
  const budget=planBudget(s,week,'coffee',rows);
  assert.equal(budget.workerDays,4);
  assert.equal(budget.target,500);
  assert.equal(budget.plannedCost,22000);
  assert.equal(planSupplies(s,'coffee',week,today,rows)[0].planned,5.5);
  assert.equal(planBudget(s,week,'poultry',rows).plannedCost,null);
});

const split={...book,tasks:[
  {...task,id:'draft_a',activity:'Panga weeding',workers:18},
  {...task,id:'draft_b',activity:'Chemical spraying',workers:8},
  {...task,id:'draft_c',activity:'Drainage clearing',workers:4},
  {...task,id:'draft_d',activity:'Collect cuttings',workers:10,sharedWith:'draft_a'},
]};
function crews() {
  const state=emptyState(),team='tea_casuals';
  state.weeklyCasualStart=week;
  state.rates.push({id:'day',team,amount:5000,effectiveFrom:week,createdAt:now.toISOString(),createdBy:'m',reason:'Rate'});
  for (let n=0;n<30;n++) {
    const id='w'+n;
    state.people.push({id,name:id,workerNo:id,kind:'casual',team,active:true,recruitmentWeek:week,recruitedOn:week});
    if (n<26) state.attendance.push({id,personId:id,date:week,team,status:'present',source:'Book'});
  }
  return approve(state,team,split);
}
function revision(s:EstateState,counts=[16,7,3,10]){
  return {sector:'tea_casuals',date:week,reason:'Four absent',reference:'Page 5',
    assignments:s.weeklyPlans![0].approved!.tasks.map((t,i)=>({taskId:t.id,workers:counts[i]}))};
}
test('split crews and later shared work count once, with attendance alerts and independent payroll',()=>{
  let s=crews();
  const sector='tea_casuals';
  const approved=s.weeklyPlans![0].approved!;
  assert.equal(approved.tasks[3].sharedWith,approved.tasks[0].id);
  assert.ok(approved.tasks.every(t=>!t.id.startsWith('draft_')));
  const budget=comparePlan(s,week,sector,today);
  assert.equal(budget.workerDays,30);
  assert.equal(budget.peak,30);
  assert.equal(budget.plannedCost,150000);
  assert.equal(budget.actualCost,130000);
  assert.equal(budget.days[0].allocationStatus,'Overallocated by 4');
  const before=new Date(week+'T07:59:00+03:00'),after=new Date(week+'T08:00:00+03:00');
  const alert=(at:Date)=>buildAttention(s,clerk,at).some(item=>item.id.startsWith('allocation:'));
  assert.equal(alert(before),false);
  assert.equal(alert(after),true);
  s=act(s,'plan.allocate',revision(s),clerk,sector);
  assert.equal(alert(after),false);
  const revised=comparePlan(s,week,sector,today);
  assert.equal(revised.days[0].allocated,26);
  assert.equal(revised.days[0].planned,30);
  assert.equal(revised.days[0].allocationStatus,'Fully allocated');
  assert.equal(revised.plannedCost,150000);
  assert.equal(revised.actualCost,130000);
  assert.deepEqual(s.weeklyPlans![0].approved,approved);
  assert.equal(s.audit.at(-1)?.action,'plan.allocate');
  s=act(s,'plan.allocate',revision(s,[15,8,3,10]),clerk,sector);
  assert.equal(s.weeklyPlans![0].allocations?.length,2);
  assert.equal(currentAllocation(s.weeklyPlans![0],week)?.assignments[0].workers,15);
  assert.equal(currentAllocation(s.weeklyPlans![0],week)?.assignments[0].activity,approved.tasks[0].activity);
  assert.throws(()=>act(s,'plan.progress',{...result,taskId:approved.tasks[0].id,workers:16},clerk,sector),/revised allocation/);
  for(const [i,t] of approved.tasks.entries())
    s=act(s,'plan.progress',{...result,taskId:t.id,workers:[15,8,3,10][i]},clerk,sector);
  assert.equal(crewCount(approved.tasks,s.weeklyPlans![0].progress),26);
  assert.throws(()=>act(s,'plan.allocate',revision(s,[14,8,4,10]),clerk,sector),/already reported/);
  assert.throws(()=>act(s,'plan.submit',{...book,amendment:'Remove',tasks:[]},clerk,sector),/Keep all/);
});
test('shared crews require distinct same-day sources and valid sizes',()=>{
  const [a,b,c,d]=split.tasks;
  for (const tasks of [[a,{...d,sharedWith:'unknown'}],[a,{...d,workers:19}],[a,b,{...d,date:today}],
    [a,d,{...c,sharedWith:d.id}],[a,{...d,sharedWith:d.id}],[a,a]])
    assert.throws(()=>act(emptyState(),'plan.submit',{...book,tasks}));
});
test('revised allocation requires a current clerk record, a reason, a book page and valid attendance',()=>{
  const s=crews(),sector='tea_casuals',payload=revision(s);
  const allocate=(p:Data,actor=clerk)=>act(s,'plan.allocate',p,actor,sector);
  for (const actor of [manager,user('director'),user('supervisor')]) assert.throws(()=>allocate(payload,actor));
  for (const data of [{reason:''},{reference:''},{date:next},{version:'stale'},{assignments:[]},
    {assignments:payload.assignments.map(()=>payload.assignments[0])}])
    assert.throws(()=>allocate({...payload,...data}));
  assert.throws(()=>allocate({...revision(s,[18,8,4,10]),available:30}),/26 available/);
  assert.throws(()=>allocate(revision(s,[10,8,4,11])),/source crew/);
  assert.throws(()=>allocate(revision(s,[10,8,4.1,10])),/whole/);
  s.attendance=[];
  assert.equal(crewAvailability(s,week,sector,week,today).present,0);
  assert.throws(()=>allocate(payload),/0 available/);
  const absent=allocate(revision(s,[0,0,0,0]));
  assert.equal(comparePlan(absent,week,sector,today).days[0].allocated,0);
});
test('expected crews apply before recruitment and permanent staff can be revised from the book',()=>{
  const s=approve(emptyState(),'coffee',{...book,expected:{[week]:8}});
  assert.equal(comparePlan(s,week,'coffee',today).days[0].allocationStatus,'Underallocated by 6');
  withFieldWorkers(s,'coffee',week);
  assert.equal(comparePlan(s,week,'coffee',today).days[0].available,1);
  let cattle=approve(emptyState(),'cattle',{...book,expected:{[week]:2}});
  const taskId=cattle.weeklyPlans![0].approved!.tasks[0].id;
  cattle=act(cattle,'plan.allocate',{date:week,available:1,assignments:[{taskId,workers:1}],
    reference:'Cattle page 3',reason:'One on leave'},clerk,'cattle');
  const summary=comparePlan(cattle,week,'cattle',today);
  assert.equal(summary.days[0].allocated,1);
  assert.equal(summary.plannedCost,null);
});

test('a shared progress report cannot exceed its original crew in either reporting order',()=>{
  const s=crews(),[source,,,shared]=s.weeklyPlans![0].approved!.tasks;
  const report=(state:EstateState,taskId:string,workers:number)=>
    act(state,'plan.progress',{...result,taskId,workers},clerk,'tea_casuals');
  assert.throws(()=>report(report(s,source.id,6),shared.id,7),/source crew/);
  assert.throws(()=>report(report(s,shared.id,7),source.id,6),/source crew/);
  assert.throws(()=>report(s,shared.id,19),/source crew/);
});
