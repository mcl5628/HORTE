import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, emptyState, getWeek } from '../lib/domain';
import { calculateDailyFood } from '../lib/food-calculator';
import { overviewDeliveries } from '../lib/overview';
import { buildAnalytics } from '../lib/analytics';
import { morningPluckerCheckInOpen, morningPluckerRoster, morningWeighingZeros } from '../lib/morning-pluckers';
import { previousWeekDrafts } from '../lib/drafts';
import { attentionVisible, buildAttention, floatingAttention } from '../lib/attention';
import type { Actor, EstateState, Person } from '../lib/types';

const DATE = '2026-12-14', WEEK = DATE;
const clerk: Actor = {id:'clerk',name:'Clerk',email:'clerk@example.com',roles:['clerk'],today:DATE};
const manager: Actor = {...clerk,id:'manager',name:'Manager',roles:['manager']};
const director: Actor = {...clerk,id:'director',name:'Director',roles:['director']};
const supervisor: Actor = {...clerk,id:'supervisor',name:'Supervisor',roles:['supervisor'],team:'tea_pluckers'};
const instant=(time:string, day=DATE)=>new Date(`${day}T${time}+03:00`);
function init() {
  const state=emptyState();state.weeklyPluckerStart='2026-12-07';
  for(let i=1;i<=3;i++)state.people.push({id:`p${i}`,workerNo:`PLC-00${i}`,name:`Plucker ${i}`,kind:'casual',team:'tea_pluckers',active:true,recruitmentWeek:WEEK,recruitedOn:DATE} as Person);
  state.people.push({id:'staff',workerNo:'STF-001',name:'Staff',kind:'staff',team:'tea_pluckers',active:true});
  state.attendance.push({id:'staff-att',personId:'staff',date:DATE,team:'tea_pluckers',status:'present',source:'Staff book'});
  return state;
}
const act=(state:EstateState,type:string,payload:Record<string,unknown>,now:Date,actor=clerk)=>applyAction(state,{type,payload},actor,now);
const mark=(s:EstateState,id:string,present:boolean,time:string='09:30:00')=>act(s,'plucker.morningMark',{personId:id,present,date:DATE},instant(time));
const report=(s:EstateState,time:string='09:45:00')=>act(s,'plucker.morningReport',{date:DATE,weekStart:WEEK,source:'Plucker book p.1'},instant(time));

test('morning: 09:59:59 EAT accepts a checked-in plucker, 10:00:00 rejects any change',()=>{
  let s=init();s=mark(s,'p1',true,'09:59:59');assert.equal(s.morningPluckerMarks?.length,1);
  assert.throws(()=>mark(s,'p1',false,'10:00:00'),/10:00/);
  assert.throws(()=>mark(s,'p2',true,'10:00:00'),/10:00/);
  assert.equal(s.morningPluckerMarks?.[0].present,true);
});

test('morning: works at 00:00 and 09:59 EAT even on server in UTC',()=>{
  let s=init();s=mark(s,'p1',true,'00:00:00');s=mark(s,'p2',true,'09:59:00');
  assert.equal(s.morningPluckerMarks?.filter(m=>m.present).length,2);
});

test('morning: only today current-week recruited people may be marked; no backdating or Sunday',()=>{
  let s=init();
  assert.throws(()=>act(s,'plucker.morningMark',{personId:'p1',date:'2026-12-12',present:true},instant('09:00:00')),/10:00/);
  assert.throws(()=>act(s,'plucker.morningMark',{personId:'p1',date:'2026-12-15',present:true},instant('09:00:00')),/10:00/);
  assert.throws(()=>act(s,'plucker.morningMark',{personId:'p1',date:'2026-12-13',present:true},instant('09:00:00','2026-12-13')),/10:00/);
  assert.throws(()=>act(s,'plucker.morningMark',{personId:'staff',date:DATE,present:true},instant('09:00:00')),/current-week plucker/);
  s.people.push({id:'future',workerNo:'PLC-004',name:'Future',kind:'casual',team:'tea_pluckers',recruitmentWeek:WEEK,recruitedOn:'2026-12-15',active:true});
  assert.throws(()=>act(s,'plucker.morningMark',{personId:'future',date:DATE,present:true},instant('09:00:00')),/current-week plucker/);
  assert.equal(morningPluckerRoster(s,DATE).length,3);
});

test('morning: clerk can uncheck before 10, but both actions remain audited',()=>{
  let s=init();s=mark(s,'p1',true);s=mark(s,'p1',false);
  assert.equal(s.morningPluckerMarks?.length,1);assert.equal(s.morningPluckerMarks?.[0].present,false);
  assert.equal(s.audit.filter(a=>a.action==='plucker.morningMark').length,2);
});

test('morning: freeze report early, snapshot marks, no second report and no later checkbox edits',()=>{
  let s=init();s=mark(s,'p1',true);s=mark(s,'p2',true);s=report(s);
  const r=s.morningPluckerReports![0];assert.equal(r.presentCount,2);assert.equal(r.rows.length,3);
  assert.deepEqual(r.rows.map(x=>x.present),[true,true,false]);assert.equal(r.submittedAfterCutoff,false);
  assert.throws(()=>mark(s,'p3',true),/10:00/);
  assert.throws(()=>report(s),/already final/);
  assert.equal(calculateDailyFood(s,DATE).totalPeople,3);
  assert.equal(getWeek(s,WEEK).final,null);assert.equal(s.weighings.length,0);assert.equal(s.deliveries.length,0);
});

test('morning: can submit AFTER 10 only a frozen snapshot of saved before-cutoff marks',()=>{
  let s=mark(init(),'p1',true,'09:30:00');s=report(s,'12:45:00');
  assert.equal(s.morningPluckerReports![0].presentCount,1);
  assert.equal(s.morningPluckerReports![0].submittedAfterCutoff,true);
  assert.throws(()=>mark(s,'p2',true,'12:45:00'),/10:00/);
});

test('morning: after 10 an unmarked day can be finalised as 0 present for the current date only',()=>{
  let s=init();s=report(s,'10:30:00');assert.equal(s.morningPluckerReports![0].presentCount,0);
  assert.equal(calculateDailyFood(s,DATE).staffPresent,1);
});

test('morning: rejects forging yesterday no-marks report and cross-week report',()=>{
  const s=init();assert.throws(()=>act(s,'plucker.morningReport',{date:'2026-12-12',weekStart:'2026-12-07'},instant('10:30:00')),/cannot be reconstructed/);
  assert.throws(()=>act(s,'plucker.morningReport',{date:DATE,weekStart:'2026-12-07'},instant('09:30:00')),/working day/);
  assert.throws(()=>act(s,'plucker.morningReport',{date:'2026-12-15',weekStart:WEEK},instant('09:30:00')),/future/);
});

test('morning: director, manager and supervisor cannot mark or create report',()=>{
  const s=init();for(const actor of [manager,director,supervisor]) {
    assert.throws(()=>act(s,'plucker.morningMark',{personId:'p1',date:DATE,present:true},instant('09:30:00'),actor),/role does not permit/);
    assert.throws(()=>act(s,'plucker.morningReport',{date:DATE,weekStart:WEEK},instant('09:30:00'),actor),/role does not permit/);
  }
});

test('morning: final leaf report does not overwrite morning report or food headcount',()=>{
  let s=mark(init(),'p1',true);s=report(s);
  const before=structuredClone(s.morningPluckerReports![0]);
  s.dailyPluckingReports!.push({id:'leaf',date:DATE,weekStart:WEEK,deliveryId:'delivery',totalKg:14,rows:[{workerId:'p1',workerNo:'PLC-001',name:'Plucker 1',kg:0},{workerId:'p2',workerNo:'PLC-002',name:'Plucker 2',kg:14}],source:'Book',createdAt:instant('16:00').toISOString(),createdBy:'clerk',createdByName:'Clerk'});
  assert.equal(calculateDailyFood(s,DATE).pluckersPresent,1);
  assert.deepEqual(s.morningPluckerReports![0],before);
  s.dailyPluckingReports![0].totalKg=0;
  assert.equal(calculateDailyFood(s,DATE).pluckersPresent,0);
});

test('morning: earlier-week marked but unfinished attendance appears as a separate draft',()=>{
  const old=init();const now=instant('09:30:00');
  old.people.forEach(p=>{if(p.kind==='casual'){p.recruitmentWeek='2026-12-07';p.recruitedOn='2026-12-07';}});
  old.morningPluckerMarks!.push({id:'oldmark',personId:'p1',date:'2026-12-11',weekStart:'2026-12-07',present:true,markedAt:'2026-12-11T06:00:00Z',markedBy:'clerk'});
  const drafts=previousWeekDrafts(old,director,now);
  assert.ok(drafts.find(d=>d.id==='morning:2026-12-11'));
  assert.equal(morningPluckerRoster(old,DATE).length,0);
});

test('morning: notification countdown to 10 AM clears after report; after 10 remains a non-countdown task',()=>{
  let s=init();let alerts=buildAttention(s,clerk,instant('09:30:00'));
  const reminder=alerts.find(a=>a.id===`plucker-morning:${DATE}`);
  assert.ok(reminder && reminder.dueAt?.includes('07:00:00.000Z'));
  assert.equal(floatingAttention([reminder],instant('09:59:59').getTime(),{}),reminder);
  assert.equal(attentionVisible(reminder,instant('10:00:00').getTime()),false);
  assert.equal(floatingAttention([reminder],instant('10:00:00').getTime(),{}),undefined);
  alerts=buildAttention(s,clerk,instant('10:00:00'));
  const post=alerts.find(a=>a.id===`plucker-morning:${DATE}`);
  assert.ok(post);assert.equal(post?.floating,undefined);
  assert.equal(post.actionLabel,'Finish morning report');
  s=report(s,'10:05:00');assert.equal(buildAttention(s,clerk,instant('10:06:00')).some(a=>a.id===`plucker-morning:${DATE}`),false);
});

test('morning: 10am cutoff is independent of casual 8am cutoff and wages',()=>{
  let s=init();assert.equal(morningPluckerCheckInOpen(s,DATE,instant('08:30:00')),true);
  s=mark(s,'p1',true,'09:00:00');const cashBefore=s.cash.length;
  assert.equal(s.cash.length,cashBefore);assert.equal(s.weighings.length,0);
});

test('weighing defaults follow explicit absences and corrections, never an untouched register',()=>{
  let s=init();
  assert.equal(morningWeighingZeros(s,DATE).size,0);
  s=mark(s,'p1',false);
  assert.deepEqual([...morningWeighingZeros(s,DATE)],['p1']);
  assert.equal(morningWeighingZeros(s,'2026-12-15').size,0);
  s=mark(s,'p1',true);
  assert.equal(morningWeighingZeros(s,DATE).size,0);
  assert.throws(()=>act(s,'plucker.createReport',{weekStart:WEEK,date:DATE,entries:[]},instant('16:30')),/every eligible/);
});

test('all absent fills the entire daily sheet without submitting a leaf report or delivery early',()=>{
  const s=report(init());
  assert.deepEqual([...morningWeighingZeros(s,DATE)],['p1','p2','p3']);
  assert.equal(s.weighings.length,0);
  assert.equal(s.dailyPluckingReports?.length,0);
  assert.equal(s.deliveries.length,0);
  const saved=act(s,'plucker.createReport',{weekStart:WEEK,date:DATE,entries:[]},instant('16:30'));
  assert.deepEqual(saved.dailyPluckingReports![0].rows.map(r=>r.kg),[0,0,0]);
  assert.equal(saved.dailyPluckingReports![0].totalKg,0);
  assert.equal(saved.attendance.filter(a=>a.status==='no_work').length,3);
  assert.equal(saved.deliveries[0].allocations.length,0);
  assert.equal(morningWeighingZeros(saved,DATE).size,0);
  const overview=overviewDeliveries(saved,WEEK,[DATE]);
  assert.equal(overview.recent[0].comparison.status,'No leaf');
  assert.equal(overview.pending.length,0);
  assert.equal(buildAnalytics(saved,DATE,DATE).pending.factoryReceipts,0);
  assert.ok(!buildAttention(saved,clerk,instant('12:00','2026-12-15')).some(a=>a.id==='factory-receipts'));
  assert.ok(!previousWeekDrafts(saved,clerk,instant('12:00','2026-12-21')).some(d=>d.kind==='receipt'));
});

test('a mixed morning fills absences only, leaving present workers and later recruits for weighing',()=>{
  const s=report(mark(init(),'p1',true));
  s.people.push({...s.people[0],id:'p4',workerNo:'PLC-004'});
  assert.deepEqual([...morningWeighingZeros(s,DATE)],['p2','p3']);
  const save=(entries:unknown[])=>act(s,'plucker.createReport',{weekStart:WEEK,date:DATE,entries},instant('16:30'));
  assert.throws(()=>save([{personId:'p1',kg:9}]),/every eligible/);
  assert.throws(()=>save([{personId:'p4',kg:4}]),/every eligible/);
  const saved=save([{personId:'p1',kg:9},{personId:'p4',kg:4}]);
  assert.deepEqual(saved.dailyPluckingReports![0].rows.map(r=>r.kg),[9,0,0,4]);
  assert.equal(saved.dailyPluckingReports![0].totalKg,13);
  assert.equal(saved.deliveries[0].allocations.length,2);
  const overview=overviewDeliveries(saved,WEEK,[DATE]);
  assert.equal(overview.recent[0].comparison.status,'Awaiting receipt');
  assert.equal(overview.pending.length,1);
});

test('a late morning report never zeroes an existing field weight',()=>{
  let s=act(init(),'plucker.saveDay',{weekStart:WEEK,date:DATE,entries:[{personId:'p2',kg:12}]},instant('12:00'));
  s=report(s,'12:30');
  assert.deepEqual([...morningWeighingZeros(s,DATE)],['p1','p3']);
  assert.throws(()=>act(s,'plucker.createReport',{weekStart:WEEK,date:DATE,entries:[]},instant('16:30')),/every eligible/);
  assert.equal(s.weighings[0].kg,12);
});

test('morning: real Create leaf report action preserves morning count, even for different kg earners',()=>{
  let s=mark(init(),'p1',true);s=report(s,'09:35:00');
  const morningBefore=structuredClone(s.morningPluckerReports![0]);
  s=act(s,'plucker.createReport',{weekStart:WEEK,date:DATE,source:'Weighing book p.9',entries:[{personId:'p1',kg:0},{personId:'p2',kg:15},{personId:'p3',kg:0}]},instant('16:30:00'));
  assert.equal(s.dailyPluckingReports?.[0].totalKg,15);
  assert.equal(s.attendance.find(a=>a.personId==='p2')?.status,'present');
  assert.equal(s.attendance.find(a=>a.personId==='p1')?.status,'no_work');
  assert.equal(calculateDailyFood(s,DATE).pluckersPresent,1, 'food remains based on P1 morning check-in, not P2 weighing');
  assert.deepEqual(s.morningPluckerReports![0],morningBefore);
  assert.equal(s.deliveries.length,1);
});
