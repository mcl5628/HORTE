import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, emptyState } from '../lib/domain';
import { foodBalances } from '../lib/food';
import { foodStockAlerts } from '../lib/food-stock';
import { buildAttention } from '../lib/attention';
import { previousWeekDrafts } from '../lib/drafts';
import type { Actor, EstateState, FoodEntry, FoodItem } from '../lib/types';

const DAY = '2026-12-15', WEEK='2026-12-14', TIME=new Date('2026-12-15T10:15:00+03:00');
const clerk: Actor = { id:'c', email:'clerk@horte.test', name:'Estate clerk', roles:['clerk'], today:DAY };
const manager: Actor = { id:'m', email:'manager@horte.test', name:'Estate manager', roles:['manager'], today:DAY };
const director: Actor = { id:'d', email:'director@horte.test', name:'Director', roles:['director'], today:DAY };
const INPUT={date:DAY,source:'STORES-015',issuedKg:{beans:.8,posho:1,salt:.5}};

function base(): EstateState {
  const s=emptyState();s.weeklyPluckerStart=WEEK;
  s.people=[{id:'staff-1',workerNo:'STF-001',name:'Staff one',kind:'staff',team:'tea_pluckers',active:true},
    {id:'plc-1',workerNo:'PLC-001',name:'Plucker one',kind:'casual',team:'tea_pluckers',active:true,recruitmentWeek:WEEK,recruitedOn:WEEK}];
  s.attendance=[{id:'att-staff',personId:'staff-1',date:DAY,team:'tea_pluckers',status:'present',source:'Staff register'}];
  s.morningPluckerReports=[{id:'morning',date:DAY,weekStart:WEEK,rows:[{workerId:'plc-1',workerNo:'PLC-001',name:'Plucker one',present:true}],presentCount:1,createdAt:'2026-12-15T05:00:00Z',createdBy:'c',createdByName:'Clerk',source:'Morning book',submittedAfterCutoff:false}];
  for(const item of ['posho','beans','salt'] as FoodItem[]) {
    s.foodEntries!.push({id:'opening-'+item,date:WEEK,item,kind:'opening',quantityKg:10,source:'COUNT-'+item,status:'approved',version:'v1',recordedAt:'2026-12-14T06:00:00Z',recordedBy:'c',recordedByName:'Clerk',approvedAt:'2026-12-14T06:05:00Z',approvedBy:'m',approvedByName:'Manager'});
  }
  return s;
}
const act=(s:EstateState,type:string,payload:Record<string,unknown>,actor:Actor=clerk)=>applyAction(s,{type,payload},actor,TIME);
const submit=(s:EstateState,input:Record<string,unknown>=INPUT)=>act(s,'foodReport.submit',input);

// 2 people => 0.5 kg posho, 0.4 beans, 0.5 salt.
const two={beans:.4,posho:.5,salt:.5};

test('daily food report consolidates all foods, stays pending, and approval posts exactly three approved movements',()=>{
  const first=submit(base(),{...INPUT,issuedKg:two});const report=first.foodDailyReports![0];
  assert.equal(report.status,'pending');assert.equal(report.totalPeople,2);assert.deepEqual(report.recommendedKg,two);
  assert.equal(first.foodEntries!.length,3,'pending reports never change stock');
  const next=act(first,'foodReport.approve',{id:report.id,expectedVersion:report.version},manager);
  assert.equal(next.foodDailyReports![0].status,'approved');
  assert.equal(next.foodEntries!.length,6);assert.deepEqual(next.foodEntries!.filter(e=>e.reportId===report.id).map(e=>e.item).sort(),['beans','posho','salt']);
  assert.deepEqual(Object.fromEntries(foodBalances(next,DAY).map(b=>[b.item,b.balanceKg])),{beans:9.6,posho:9.5,salt:9.5});
  assert.equal(first.foodEntries!.length,3,'original state is never changed');
  assert.throws(()=>act(next,'foodReport.approve',{id:report.id,expectedVersion:report.version},manager),/changed/);
  assert.throws(()=>act(next,'food.save',{kind:'usage',item:'beans',date:DAY,quantityKg:1,source:'DUPLICATE'},clerk),/consolidated food report/);
  assert.ok(next.audit.some(a=>a.action==='foodReport.approve'));
});

test('clerk-only submission, manager-only approval, director remains read-only',()=>{
  const s=base();
  assert.throws(()=>act(s,'foodReport.submit',INPUT,manager),/role/);
  assert.throws(()=>act(s,'foodReport.submit',INPUT,director),/role/);
  const pending=submit(s,{...INPUT,issuedKg:two});const report=pending.foodDailyReports![0];
  assert.throws(()=>act(pending,'foodReport.approve',{id:report.id,expectedVersion:report.version},clerk),/role/);
  assert.throws(()=>act(pending,'foodReport.approve',{id:report.id,expectedVersion:report.version},director),/role/);
  assert.throws(()=>act(pending,'foodReport.submit',INPUT,clerk),/already exists|locked/);
});

test('rejects duplicate dates, earlier manual usage, missing staff marks or morning reports',()=>{
  const already=base();already.foodEntries!.push({...already.foodEntries![0],id:'old-usage',kind:'usage',date:DAY,quantityKg:1});
  assert.throws(()=>submit(already,{...INPUT,issuedKg:two}),/usage already exists/);
  const noStaff=base();noStaff.attendance=[];
  assert.throws(()=>submit(noStaff,{...INPUT,issuedKg:two}),/Mark attendance/);
  const noMorning=base();noMorning.morningPluckerReports=[];
  assert.throws(()=>submit(noMorning,{...INPUT,issuedKg:two}),/morning attendance/);
  const pending=submit(base(),{...INPUT,issuedKg:two});
  assert.throws(()=>submit(pending,{...INPUT,issuedKg:two}),/already exists/);
});

test('changed actual issue requires manager-facing explanation and stays frozen before approval',()=>{
  assert.throws(()=>submit(base(),INPUT),/Explanation for changed food quantities/);
  const s=submit(base(),{...INPUT,adjustmentReason:'Extra feeding was needed for visiting kitchen workers.'});
  assert.equal(s.foodDailyReports![0].issuedKg.posho,1);
  assert.equal(s.foodDailyReports![0].recommendedKg.posho,.5);
  assert.match(s.foodDailyReports![0].adjustmentReason||'',/Extra feeding/);
  const old=structuredClone(s.foodDailyReports![0]);
  s.morningPluckerReports![0].rows[0].present=false; // even if source changes after submission, snapshot remains stable.
  assert.deepEqual(s.foodDailyReports![0],old);
});

test('manager return and clerk resubmission retains date, requires latest version',()=>{
  const s=submit(base(),{...INPUT,issuedKg:two});const one=s.foodDailyReports![0];
  const returned=act(s,'foodReport.return',{id:one.id,expectedVersion:one.version,reason:'Correct the kitchen source reference.'},manager);
  assert.equal(returned.foodDailyReports![0].status,'returned');
  assert.equal(returned.foodEntries!.length,3);
  assert.throws(()=>act(returned,'foodReport.submit',{...INPUT,id:one.id,expectedVersion:one.version,issuedKg:two},clerk),/changed/);
  const version=returned.foodDailyReports![0].version;
  const again=act(returned,'foodReport.submit',{...INPUT,id:one.id,expectedVersion:version,issuedKg:two,source:'STORES-015-CORR'},clerk);
  assert.equal(again.foodDailyReports![0].status,'pending');assert.equal(again.foodDailyReports![0].id,one.id);
  assert.equal(again.foodDailyReports![0].date,DAY);assert.equal(again.foodDailyReports![0].source,'STORES-015-CORR');
});

test('insufficient stock denies the whole 3-food approval with no partial deduction',()=>{
  const s=base();s.foodEntries!.find(e=>e.item==='salt')!.quantityKg=.25;
  const pending=submit(s,{...INPUT,issuedKg:two}),report=pending.foodDailyReports![0];
  assert.throws(()=>act(pending,'foodReport.approve',{id:report.id,expectedVersion:report.version},manager),/Salt usage exceeds/);
  assert.equal(pending.foodEntries!.length,3);assert.equal(pending.foodDailyReports![0].status,'pending');
});

test('zero final leaf report uses staff-only headcount without affecting locked reports',()=>{
  const s=base();s.dailyPluckingReports!.push({id:'leaf',date:DAY,weekStart:WEEK,deliveryId:'del',totalKg:0,rows:[],source:'kg book',createdAt:TIME.toISOString(),createdBy:'c',createdByName:'Clerk'});
  const planned=submit(s,{...INPUT,issuedKg:{beans:.2,posho:.25,salt:.5}});
  assert.equal(planned.foodDailyReports![0].pluckersPresent,0);assert.equal(planned.foodDailyReports![0].staffPresent,1);
  assert.deepEqual(planned.foodDailyReports![0].recommendedKg,{posho:.25,beans:.2,salt:.5});
});

test('previous week pending consolidated report stays in older drafts',()=>{
  const s=submit(base(),{...INPUT,issuedKg:two});
  const drafts=previousWeekDrafts(s,clerk,new Date('2026-12-22T08:00:00+03:00'));
  assert.ok(drafts.some(d=>d.id===`food-report:${s.foodDailyReports![0].id}`));
  assert.equal(s.foodDailyReports![0].status,'pending');
});

test('stock alerts use 3 feeding days, skip unapproved restocks, clear after approved restocks',()=>{
  const s=base();const beans=s.foodEntries!.find(e=>e.item==='beans')!;beans.quantityKg=1;
  // Recent approved daily consumption is 0.4 kg, making 3-day reorder point 1.2 kg.
  const usage:FoodEntry={...beans,id:'used-beans',kind:'usage',date:'2026-12-14',quantityKg:.4};s.foodEntries!.push(usage);
  s.foodEntries!.push({...beans,id:'pending-restock',kind:'restock',date:DAY,quantityKg:100,status:'pending'});
  const alerts=foodStockAlerts(s,DAY);const bean=alerts.find(b=>b.item==='beans')!;
  assert.equal(bean.balanceKg,.6);assert.equal(bean.level,'low');assert.equal(bean.dailyNeedKg,.4);
  assert.equal(bean.reorderAtKg,1.2);assert.equal(bean.pendingRestockKg,100);
  const managerAlerts=buildAttention(s,manager,TIME);assert.ok(managerAlerts.some(a=>a.id==='food-low:beans'));
  s.foodEntries!.find(e=>e.id==='pending-restock')!.status='approved';
  assert.equal(foodStockAlerts(s,DAY).find(b=>b.item==='beans')!.level,'healthy');
  assert.ok(!buildAttention(s,manager,TIME).some(a=>a.id==='food-low:beans'));
});

test('empty approved store is critical, new uncounted food has no invented baseline',()=>{
  const s=base();s.foodEntries!.find(e=>e.item==='salt')!.quantityKg=0;
  assert.equal(foodStockAlerts(s,DAY).find(a=>a.item==='salt')!.level,'critical');
  const empty=emptyState();assert.ok(foodStockAlerts(empty,DAY).every(a=>a.level==='not-started'));
});


test('unapproved daily report appears for manager approval; returned report only reminds the clerk',()=>{
  const pending=submit(base(),{...INPUT,issuedKg:two});const report=pending.foodDailyReports![0];
  assert.equal(buildAttention(pending,manager,TIME).find(a=>a.id==='food-report-approval')?.count,1);
  assert.equal(buildAttention(pending,clerk,TIME).some(a=>a.id==='food-report-approval'),false);
  const returned=act(pending,'foodReport.return',{id:report.id,expectedVersion:report.version,reason:'Correct the issue reference in the book.'},manager);
  assert.equal(buildAttention(returned,clerk,TIME).find(a=>a.id==='food-report-returned')?.count,1);
  assert.equal(buildAttention(returned,manager,TIME).some(a=>a.id==='food-report-approval'),false);
});
