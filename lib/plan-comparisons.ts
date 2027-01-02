import { calculateAmount, calculatePayroll, rateFor } from './domain';
import { currentPerson } from './casual-register';
import { crewAvailability, crewCount, crewStatus, currentAllocation } from './plan-crews';
import { feedKey } from './feed';
import { addDays, money, number, prettyDate } from './format';
import { stockEntries } from './livestock-ledger';
import { inputLedger, teaStockKey } from './tea-inputs';
import type { EstateState } from './types';
import {
  livestockSector, lockedPlanRate, planClosure, planDays, dayAllocation, planSectors, planStock, weekPlan,
  type PlanEdition, type PlanSector, type PlanTask,
} from './weekly-plans';

const sum=(values:number[])=>Math.round(values.reduce((n,x)=>n+x,0)*1000)/1000;
export function plannedWorkers(tasks:PlanTask[],date:string) {
  return crewCount(tasks.filter(t=>t.date===date));
}
export function crewRequired(tasks:PlanTask[]) {
  return Math.max(0,...Array.from(new Set(tasks.map(t=>t.date)),date=>plannedWorkers(tasks,date)));
}
function output(state:EstateState,sector:PlanSector,date:string) {
  if (sector==='tea_pluckers') {
    const weights=state.weighings.filter(w=>w.date===date);
    return weights.length?sum(weights.map(w=>w.kg)):null;
  }
  if (sector==='coffee' || sector==='hass') {
    const rows=(sector==='coffee'?state.coffeeEntries:state.hassEntries)?.filter(e=>
      e.status==='approved' && e.kind==='harvest' && e.date===date);
    return rows?.length?sum(rows.map(r=>r.quantity)):null;
  }
  if (sector==='tea_casuals') return null;
  const rows=stockEntries(state.livestockEntries || []).filter(e=>e.date===date && e.status==='approved' &&
    e.kind==='production' && e.product===(sector==='cattle'?'milk':'eggs'));
  return rows.length?sum(rows.map(e=>e.quantity || 0)):null;
}

/** Compare Store commitments without placing a reservation or creating an issue. */
export function planSupplies(state:EstateState,sector:PlanSector,week:string,today:string,tasks:PlanTask[],workDate?:string) {
  const start=workDate ?? week, end=workDate ?? addDays(week,6), asOf=today<end?today:end;
  const rows=new Map<string,{key:string;product:string;unit:string;planned:number;used:number;stock:number;needed:number}>();
  const stock=planStock(state,sector,asOf);
  const row=(key:string,product:string,unit:string)=>{
    if (!rows.has(key)) rows.set(key,{key,product,unit,planned:0,used:0,needed:0,stock:stock.find(s=>s.key===key)?.balance ?? 0});
    return rows.get(key)!;
  };
  for (const task of tasks) for (const input of task.inputs) row(input.key,input.product,input.unit).planned+=input.quantity;
  const field=sector==='tea_casuals'?'tea':sector;
  const issues=inputLedger(state).filter(e=>e.kind==='application' && e.status==='approved' && e.date>=start && e.date<=asOf);
  for (const e of issues) if (e.field===field) row(teaStockKey(e),e.product,e.unit).used+=e.quantity;
  if (sector==='poultry') {
    for (const e of state.feedEntries || []) if (e.status==='approved' && e.kind==='feeding' && e.date>=start && e.date<=asOf)
      for (const line of e.lines) if (line.group==='poultry') row(feedKey(line),line.product,'kg').used+=line.kg;
  }
  for (const r of rows.values()) {
    r.planned=sum([r.planned]);
    r.used=sum([r.used]);
    r.needed=Math.max(0,r.planned-r.used);
    if (sector==='poultry') {
      // A lot can expire before its planned feeding day.
      for (const date of new Set(tasks.map(t=>t.date).filter(d=>d>=today))) {
        const available=planStock(state,sector,date).find(s=>s.key===r.key)?.balance || 0;
        const later=sum(tasks.filter(t=>t.date>=date).flatMap(t=>t.inputs.filter(i=>i.key===r.key).map(i=>i.quantity)));
        if (later>available) r.stock=Math.min(r.stock,available+Math.max(0,r.needed-later));
      }
    } else {
      for (const otherSector of planSectors) {
        if (otherSector===sector) continue;
        const other=workDate?dayAllocation(state,workDate,otherSector):weekPlan(state,week,otherSector);
        if (!other?.approved) continue;
        const assigned=sum(other.approved.tasks.flatMap(t=>t.inputs.filter(i=>i.key===r.key).map(i=>i.quantity)));
        const otherField=other.sector==='tea_casuals'?'tea':other.sector;
        const spent=sum(issues.filter(e=>e.field===otherField && teaStockKey(e)===r.key).map(e=>e.quantity));
        r.needed+=Math.max(0,assigned-spent);
      }
    }
    r.needed=sum([r.needed]);
  }
  return [...rows.values()];
}

// A payroll validation error should still allow the clerk to prepare a plan.
function readPayroll(state:EstateState,week:string) {
  try { return {rows:calculatePayroll(state,week),error:''}; }
  catch (error) {
    return {rows:[],error:error instanceof Error?error.message:'Check the payroll register.'};
  }
}
function estimateCost(quantity:number,rate?:number|null) {
  if (!quantity) return 0;
  if (quantity<0 || quantity>1e12 || !rate || rate<1 || !Number.isSafeInteger(Math.round(quantity*rate))) return null;
  return calculateAmount(quantity,rate);
}

/** The register preview and manager review use the same dated wage calculation. */
export function planBudget(state:EstateState,week:string,sector:PlanSector,tasks:PlanTask[],rates?:PlanEdition['rates']) {
  const plan=weekPlan(state,week,sector);
  const livestock=livestockSector(sector);
  const days=planDays(week,sector).map(date=>{
    const planned=plannedWorkers(tasks,date);
    const target=sum(tasks.filter(t=>t.date===date && t.production).map(t=>t.target));
    const locked=lockedPlanRate(plan,date);
    const rate=livestock?null:rates?rates[date]:locked!==undefined?locked:rateFor(state,sector,date)?.amount;
    const estimate=livestock?null:estimateCost(sector==='tea_pluckers'?target:planned,rate);
    return {date,planned,target,estimate};
  });
  return {days,workerDays:sum(days.map(d=>d.planned)),target:sum(days.map(d=>d.target)),
    peak:Math.max(0,...days.map(d=>d.planned)),
    plannedCost:days.some(d=>d.estimate===null)?null:sum(days.map(d=>d.estimate!))};
}

export function comparePlan(state:EstateState,week:string,sector:PlanSector,today:string,
  submission?:PlanEdition, payroll=readPayroll(state,week),workDate?:string) {
  const plan=workDate?dayAllocation(state,workDate,sector):weekPlan(state,week,sector);
  const edition=submission ?? plan?.approved;
  const tasks=edition?.tasks ?? [], progress=plan?.progress || [];
  const livestock=livestockSector(sector);
  const roster=state.people.filter(p=>p.kind==='casual' && p.team===sector && currentPerson(p,week,state));
  const budget=planBudget(state,week,sector,tasks,edition?.rates);
  const {peak}=budget;
  const flags:string[]=[];
  if (edition && !livestock && payroll.error) flags.push('Payroll unavailable · '+payroll.error);
  const days=budget.days.filter(d=>!workDate || d.date===workDate).map(({date,planned,target,estimate})=>{
    const daily=tasks.filter(t=>t.date===date);
    const reported=progress.filter(p=>daily.some(t=>t.id===p.taskId));
    const actual=date<=today?output(state,sector,date):null;
    const pay=payroll.rows.flatMap(p=>p.daily.filter(d=>d.team===sector && d.date===date));
    const wages=livestock || payroll.error || pay.some(p=>p.status==='rate_needed')?null:sum(pay.map(p=>p.amount ?? 0));
    const availability=crewAvailability(state,week,sector,date,today);
    const revision=edition===plan?.approved?currentAllocation(plan,date):undefined;
    const allocated=revision?crewCount(daily,revision.assignments):planned;
    const present=livestock?(reported.length?crewCount(daily,reported):null):availability.present;
    const available=livestock?revision?.available ?? edition?.expected?.[date] ?? null:
      availability.confirmed?present:availability.roster ?? edition?.expected?.[date] ?? null;
    const allocationStatus=crewStatus(allocated,available);
    const issue=(text:string)=>flags.push(prettyDate(date)+' · '+text);
    if (edition) {
      const closed=planClosure(state,sector,date);
      if (closed && daily.length>reported.length) issue(closed+' · revise scheduled work');
      if (!livestock && planned>0 && estimate===null) issue('Check the wage rate and planned quantity');
      if (!livestock && !payroll.error && wages===null) issue('Recorded work needs a wage rate');
      if (estimate!==null && wages!==null && wages>estimate) issue('Labour exceeds the allocation by '+money(wages-estimate));
      if (!daily.length && (present || actual || wages)) issue('Recorded work outside the allocation');
      else if (daily.length && available!==null && available!==allocated) issue(allocationStatus);
      else if (actual && !target) issue('Production outside the allocation');
      if (daily.length && date<today && reported.length<daily.length) issue('Day closed without complete progress');
      const production=daily.filter(t=>t.production);
      const reports=reported.filter(r=>production.some(t=>t.id===r.taskId));
      if (production.length && reports.length===production.length && (actual!==null || reports.some(r=>r.quantity>0)) && actual!==sum(reports.map(r=>r.quantity)))
        issue(actual===null?'Production register missing':'Book output differs from production register');
    }
    return {date,planned,allocated,available,allocationStatus,present,target,actual,estimate,wages};
  });
  const materials=planSupplies(state,sector,week,today,tasks,workDate);
  if (edition) {
    if (!workDate && !livestock && roster.length>peak) flags.push('Recruitment exceeds peak crew by '+(roster.length-peak));
    for (const m of materials) {
      if (m.used>m.planned) flags.push(m.product+' · '+(m.planned?'above allocation by ':'unplanned use of ')+number(m.used-m.planned,3)+' '+m.unit);
      if (m.needed>m.stock && (workDate ?? addDays(week,6))>=today) flags.push(m.product+' · Store short by '+number(m.needed-m.stock,3)+' '+m.unit);
    }
  }
  const completed=tasks.filter(t=>progress.some(p=>p.taskId===t.id && p.status==='completed')).length;
  const repeated=progress.filter(p=>p.status!=='completed' && tasks.some(t=>t.id===p.taskId && t.carryFrom));
  if (repeated.length) flags.push(repeated.length+' carried activities still unfinished');
  return {sector,plan,edition,days,flags,materials,completed,total:tasks.length,peak,recruited:livestock?null:roster.length,
    workerDays:budget.workerDays,plannedCost:budget.plannedCost,
    actualCost:days.some(d=>d.wages===null)?null:sum(days.map(d=>d.wages!)),
    target:budget.target,actual:sum(days.map(d=>d.actual ?? 0))};
}
export function planResults(state:EstateState,week:string,today:string,workDate?:string) {
  const payroll=readPayroll(state,week);
  return planSectors.map(sector=>comparePlan(state,week,sector,today,undefined,payroll,workDate));
}
