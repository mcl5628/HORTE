import { addDays, mondayOf } from './format';
import { casualClock } from './casual-register';
import { crewAvailability, crewCount, crewIssue, crewLocked, currentAllocation, type Allocation } from './plan-crews';
import { newId } from './id';
import { closure } from './work-calendar';
import { estateStock } from './tea-inputs';
import { feedBalances } from './feed';
import { TEAM_LABELS, TEAMS, type Action, type Actor, type EstateState, type Team } from './types';

export const planSectors = [...TEAMS,'cattle','poultry'] as const;
export type PlanSector = typeof planSectors[number];
export const sectorNames = {...TEAM_LABELS,cattle:'Cattle',poultry:'Poultry'};
export const productionUnits:Partial<Record<PlanSector,string>> = {
  tea_pluckers:'kg', coffee:'kg', hass:'kg', cattle:'litres', poultry:'eggs',
};
export const livestockSector = (sector:PlanSector):sector is 'cattle'|'poultry' =>
  sector==='cattle' || sector==='poultry';
export function dayAllocation(state:EstateState,date:string,sector:PlanSector) {
  return state.weeklyPlans?.find(p=>p.workDate===date && p.sector===sector);
}

/** Read-only totals for recruitment, payroll, Store and weekly analytics.
 * A daily record always retains its own signatures and version for all writes. */
export function weekPlan(state:EstateState,week:string,sector:PlanSector) {
  const rows=(state.weeklyPlans ?? []).filter(p=>p.weekStart===week && p.sector===sector);
  const days=rows.filter(p=>p.workDate);
  if (!days.length) return rows[0];
  if (days.length===1) return days[0];
  const approved=days.flatMap(p=>p.approved?[p.approved]:[]);
  return {...days[0],workDate:undefined,draft:days.find(p=>p.draft?.submitted && !p.draft.returned)?.draft,
    approved:approved.length?{...approved[0],tasks:approved.flatMap(a=>a.tasks),
      rates:Object.assign({},...approved.map(a=>a.rates)),expected:Object.assign({},...approved.map(a=>a.expected))}:undefined,
    progress:days.flatMap(p=>p.progress),allocations:days.flatMap(p=>p.allocations ?? []),
    exceptions:days.flatMap(p=>p.exceptions),history:[]};
}
export const planDays = (week:string,sector:PlanSector) =>
  Array.from({length:livestockSector(sector)?7:6},(_,i)=>addDays(week,i));
export const planClosure = (state:EstateState,sector:PlanSector,date:string) =>
  livestockSector(sector)?undefined:closure(state,date);

export type PlanInput = {key:string;product:string;unit:string;quantity:number};
export type PlanTask = {
  id:string; date:string; activity:string; location:string; workers:number;
  target:number; unit:string; production:boolean; inputs:PlanInput[];
  sharedWith?:string; carryFrom?:string; carryReason?:string;
};
type Signature = {id:string;name:string;at:string};
export type PlanEdition = {
  supervisor:string; reference:string; tasks:PlanTask[]; noWork:string; amendment:string;
  expected?:Record<string,number>; entered:Signature; submitted?:Signature; returned?:Signature; feedback?:string;
  declined?:boolean; superseded?:Signature; approved?:Signature; rates?:Record<string,number|null>;
};
export const progressLabels = {completed:'Completed',partial:'Partly completed',postponed:'Postponed',cancelled:'Cancelled'};
export type Progress = {taskId:string;status:keyof typeof progressLabels;quantity:number;workers:number;
  reference:string;reason:string;recorded:Signature;correction?:string};
export type WeeklyPlan = {
  id:string; weekStart:string; workDate?:string; sector:PlanSector; version:string; draft?:PlanEdition;
  allocations?:Allocation[]; approved?:PlanEdition; history:PlanEdition[]; progress:Progress[];
  exceptions:{date:string;note:string;reference:string;recorded:Signature}[];
};

export function planStatus(plan?:WeeklyPlan) {
  if (!plan) return 'Missing';
  if (plan.draft) {
    const status=plan.draft.declined?'Declined':plan.draft.returned?'Returned':plan.draft.submitted?'Awaiting approval':'Draft';
    return plan.approved?'Amendment · '+status:status;
  }
  if (!plan.approved) return 'Missing';
  if (!plan.approved.tasks.length) return 'No work allocated';
  if (!plan.progress.length) return 'Approved';
  if (plan.progress.length<plan.approved.tasks.length) return 'In progress';
  return plan.progress.every(r=>r.status==='completed')?'Completed':'Unfinished';
}

export function planStock(state:EstateState,sector:PlanSector,day:string) {
  if (sector==='cattle' || sector==='tea_pluckers') return [];
  if (sector==='poultry') return feedBalances(state,day).map(s=>({
    key:s.key,product:s.product,unit:'kg',balance:s.availableKg,
  }));
  const field=sector==='tea_casuals'?'tea':sector;
  return estateStock(state,day).filter(s=>s.fields.includes(field)).map(s=>({
    key:s.key,product:s.product,unit:s.unit,balance:s.balance,
  }));
}

export function lockedPlanRate(plan:WeeklyPlan|undefined,date:string) {
  if (!plan) return;
  const approved=plan.approved;
  if (approved?.rates && approved.tasks.some(t=>t.date===date && crewLocked(plan,t)))
    return approved.rates[date];
}

export function carryOptions(state:EstateState,date:string,sector:PlanSector) {
  const previous=(state.weeklyPlans ?? []).filter(p=>p.workDate && p.workDate<date && p.sector===sector && p.approved)
    .sort((a,b)=>b.workDate!.localeCompare(a.workDate!))[0];
  return (previous?.approved?.tasks ?? []).flatMap(task=>{
    const report=previous?.progress.find(r=>r.taskId===task.id);
    if (!report || !['partial','postponed'].includes(report.status)) return [];
    return [{task,remaining:Math.round((task.target-report.quantity)*1000)/1000}];
  });
}

function field(value:unknown,label:string,optional=false,limit=250) {
  if (value==null && optional) return '';
  if (typeof value!=='string' || (!optional && !value.trim()) || value.trim().length>limit)
    throw Error('Enter '+label+' (up to '+limit+' characters).');
  return value.trim();
}
function amount(value:unknown,label:string,whole=false,zero=false) {
  if (typeof value!=='number' || !Number.isFinite(value) || value<0 || value>100000000 ||
    (!zero && value<0.001) || (whole?!Number.isSafeInteger(value):Math.abs(Math.round(value*1000)-value*1000)>0.000001))
    throw Error('Enter a valid '+label+(whole?' in whole numbers.':' with up to three decimal places.'));
  return Math.round(value*1000)/1000;
}
function object(value:unknown):Record<string,unknown> {
  if (!value || Array.isArray(value) || typeof value!=='object') throw Error('Invalid activity details.');
  return value as Record<string,unknown>;
}
function checkDays(state:EstateState,plan:WeeklyPlan,tasks:PlanTask[]) {
  for (const t of tasks) {
    if (t.date!==plan.workDate) throw Error('Every activity must be on the allocation date.');
    const closed=planClosure(state,plan.sector,t.date);
    if (closed && !crewLocked(plan,t)) throw Error(t.date+' is closed for '+closed+'. Move or remove the activity.');
  }
}

function readTasks(state:EstateState,plan:WeeklyPlan,items:unknown,today:string) {
  if (!Array.isArray(items) || items.length>100) throw Error('Enter up to 100 activities per sector day.');
  const {sector}=plan;
  const previous=plan.draft?.tasks ?? plan.approved?.tasks ?? [];
  const ids=new Set<string>(), linked=new Set<string>();
  // Resolve provisional links atomically when the allocation is submitted.
  const keys=new Map<string,string>();
  for (const item of items) {
    const key=object(item).id;
    if (typeof key==='string' && key.startsWith('draft_')) {
      if (keys.has(key)) throw Error('An activity cannot appear twice.');
      keys.set(key,newId());
    }
  }
  const tasks:PlanTask[]=items.map(item=>{
    const t=object(item);
    const old=previous.find(p=>p.id===t.id) ?? plan.approved?.tasks.find(p=>p.id===t.id);
    const temporary=keys.get(String(t.id));
    if (t.id && !old && !temporary) throw Error('This activity does not belong to the current allocation.');
    const id=old?.id ?? temporary ?? newId();
    if (ids.has(id)) throw Error('An activity cannot appear twice.');
    ids.add(id);
    const original=plan.approved?.tasks.find(p=>p.id===id);
    if (original && crewLocked(plan,original)) return original;
    const date=field(t.date,'a date'), production=sector==='tea_pluckers' || t.production===true;
    if (date!==plan.workDate) throw Error('Every activity must be on the allocation date.');
    const unit=production?productionUnits[sector]:field(t.unit,'a target unit',false,32);
    if (!unit) throw Error('Choose a valid activity type.');
    const target=amount(t.target,'target',unit==='eggs');
    const inputs=t.inputs ?? [];
    if (!Array.isArray(inputs) || inputs.length>20) throw Error('Check the activity inputs.');
    const used=new Set<string>();
    const stock=inputs.length?planStock(state,sector,date<today?date:today):[];
    const task:PlanTask={
      id,date,activity:field(t.activity,'the activity'),location:field(t.location,'the block or location'),
      workers:amount(t.workers,'worker count',true,true),production,unit,target,
      inputs:inputs.map(value=>{
        const row=object(value);
        const product=stock.find(s=>s.key===row.key);
        if (!product || used.has(product.key)) throw Error('Select each assigned Store product only once per activity.');
        used.add(product.key);
        return {key:product.key,unit:product.unit,product:product.product,quantity:amount(row.quantity,'input quantity')};
      }),
    };
    if (t.sharedWith!=null) {
      const source=field(t.sharedWith,'a separate crew');
      task.sharedWith=keys.get(source) ?? source;
    }
    if (t.carryFrom) {
      const source=carryOptions(state,plan.workDate!,sector).find(c=>c.task.id===t.carryFrom);
      if (!source || linked.has(source.task.id) || source.task.unit!==unit || target!==source.remaining ||
          source.task.production!==production) throw Error('Carry forward the remaining target once, in the original unit.');
      linked.add(source.task.id);
      task.carryFrom=source.task.id;
      task.carryReason=field(t.carryReason,'the reason for carrying work forward',false,500);
    }
    return task;
  });
  const issue=crewIssue(tasks);
  if (issue) throw Error(issue);
  if (plan.approved?.tasks.some(t=>crewLocked(plan,t) && !ids.has(t.id))) throw Error('Keep all activities with recorded progress.');
  const carried=tasks.flatMap(t=>t.carryFrom?[t.carryFrom]:[]);
  if (new Set(carried).size!==carried.length) throw Error('This activity has already been carried forward.');
  checkDays(state,plan,tasks);
  for (const date of new Set(tasks.map(t=>t.date))) {
    if (!tasks.some(t=>t.date===date && t.workers>0)) throw Error('Include the crew size at least once on '+date+'.');
  }
  return tasks;
}

function allocate(state:EstateState,plan:WeeklyPlan,p:Action['payload'],today:string,recorded:Signature) {
  const date=field(p.date,'the allocation date');
  const tasks=plan.approved?.tasks.filter(t=>t.date===date);
  if (!tasks?.length || date>today || planClosure(state,plan.sector,date)) throw Error('Choose an open approved work day on or before today.');
  const attendance=crewAvailability(state,plan.weekStart,plan.sector,date,today,new Date(recorded.at));
  const available=livestockSector(plan.sector)?amount(p.available,'available workers',true,true)
    :attendance.confirmed?attendance.present:null;
  if (available===null) throw Error('Finish the attendance register before revising crews.');
  if (!Array.isArray(p.assignments) || p.assignments.length!==tasks.length) throw Error('Allocate every activity for this day.');
  const rows=p.assignments.map(object);
  const assignments=tasks.map(t=>{
    const row=rows.find(r=>r.taskId===t.id);
    if (!row) throw Error('Include each activity once.');
    const workers=amount(row.workers,'allocated workers',true,true);
    const report=plan.progress.find(r=>r.taskId===t.id);
    if (report && report.workers>workers) throw Error('The allocation is below the workers already reported for '+t.activity+'.');
    return {taskId:t.id,workers,activity:t.activity};
  });
  for (const t of tasks) if (t.sharedWith && assignments.find(a=>a.taskId===t.id)!.workers>assignments.find(a=>a.taskId===t.sharedWith)!.workers)
    throw Error('Shared workers exceed their source crew.');
  if (crewCount(tasks,assignments)>available) throw Error('Allocate no more than '+available+' available workers.');
  (plan.allocations ??= []).push({date,available,assignments,recorded,
    reason:field(p.reason,'the revised allocation reason',false,500),reference:field(p.reference,'the supervisor book reference',false,120)});
}

/** Only plan records change here. Actuals always belong to the source registers. */
export function applyPlanAction(state:EstateState,action:Action,actor:Actor,weekStart:string,at:string,
  rate:(team:Team,date:string)=>number|null) {
  const p=action.payload, sector=p.sector as PlanSector;
  const today=casualClock(new Date(at)).today;
  if (!planSectors.includes(sector)) throw Error('Choose a valid sector.');
  const all=state.weeklyPlans ??= [];
  const workDate=field(p.workDate,'the allocation date');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(workDate)) throw Error('Choose a valid allocation date.');
  const current=dayAllocation(state,workDate,sector);
  const review=action.type==='plan.review';
  if (mondayOf(workDate)!==weekStart || workDate>today || (!review && workDate!==today))
    throw Error('Worker allocation is open only for today in Uganda. Earlier days are locked.');
  if (review && (!current || current.weekStart!==weekStart)) throw Error('Choose a submitted allocation for this date.');
  if (!review && planClosure(state,sector,workDate)) throw Error('Worker allocation is closed for '+planClosure(state,sector,workDate)+'.');
  if (p.date!==undefined && p.date!==workDate) throw Error('Use the current allocation date.');
  if (current ? p.version!==current.version : !!p.version) throw Error('The allocation has changed. Refresh and review it.');
  const plan:WeeklyPlan=current?structuredClone(current):{
    id:'plan_'+newId(),weekStart,workDate,sector,version:newId(),history:[],progress:[],exceptions:[],
  };
  const sig={id:actor.id,name:actor.name,at};
  const draft=plan.draft;
  if (action.type!=='plan.review' && actor.roles.includes('manager')) throw Error('Use the separate clerk account for worker allocation.');
  if (action.type==='plan.save' || action.type==='plan.submit') {
    const tasks=readTasks(state,plan,p.tasks,today);
    const edition:PlanEdition={
      tasks,supervisor:field(p.supervisor,'the supervisor name',false,120),reference:field(p.reference,'the supervisor book and page',false,120),
      noWork:tasks.length?'':field(p.noWork,'why no work is allocated',false,500),
      amendment:plan.approved?field(p.amendment,'the amendment reason',false,500):'',entered:sig,
    };
    if (p.expected!=null) {
      const expected=object(p.expected);
      edition.expected={};
      if (Object.keys(expected).some(day=>day!==workDate)) throw Error('Enter expected workers for this day only.');
      if (expected[workDate]!=null) edition.expected[workDate]=amount(expected[workDate],'expected workers',true,true);
    }
    if (action.type==='plan.submit') {
      edition.submitted=sig;
      if (!livestockSector(sector)) {
        const locked=lockedPlanRate(plan,workDate);
        edition.rates={[workDate]:locked===undefined ? rate(sector,workDate) : locked};
      }
    }
    if (draft?.submitted) plan.history.push(draft.returned?draft:{...draft,superseded:sig});
    plan.draft=edition;
  } else if (action.type==='plan.review') {
    if (!draft?.submitted || draft.returned || draft.submitted.id===actor.id || actor.roles.includes('clerk'))
      throw Error('Only an independent manager can review a submitted allocation.');
    if (p.decision==='return') {
      draft.returned=sig;
      if (workDate<today) draft.declined=true;
      draft.feedback=field(p.reason,'the reason for return',false,500);
    } else if (p.decision==='approve') {
      // Past submissions were validated against the work calendar when entered.
      if (workDate===today) checkDays(state,plan,draft.tasks);
      // A pending amendment must not erase activity recorded against the live plan.
      for (const original of plan.approved?.tasks.filter(t=>crewLocked(plan,t)) ?? []) {
        const proposed=draft.tasks.find(t=>t.id===original.id);
        if (!original || JSON.stringify(original)!==JSON.stringify(proposed))
          throw Error('Progress was recorded after this amendment. Return the allocation to preserve that activity.');
      }
      if (plan.approved) plan.history.push(plan.approved);
      draft.approved=sig;
      // Approving a new edition replaces same-day crew adjustments while retaining the audit trail.
      for (const change of plan.allocations ?? []) if (!change.superseded) change.superseded=sig;
      plan.approved=draft;
      delete plan.draft;
    } else throw Error('Choose approval or return.');
  } else if (action.type==='plan.allocate') {
    allocate(state,plan,p,today,sig);
  } else if (action.type==='plan.progress') {
    const task=plan.approved?.tasks.find(t=>t.id===p.taskId);
    if (!task || task.date!==workDate) throw Error('Choose an approved activity for today.');
    const status=p.status as Progress['status'];
    if (typeof status!=='string' || !Object.hasOwn(progressLabels,status)) throw Error('Select a progress status.');
    const qty=amount(p.quantity,'actual quantity',task.unit==='eggs',true);
    if ((status==='completed' && qty<task.target) || (status==='partial' && (!qty || qty>=task.target)) ||
      (['cancelled','postponed'].includes(status) && qty!==0)) throw Error('Check the reported quantity against the target and status.');
    if (planClosure(state,sector,task.date) && qty>0) throw Error('No work can be reported on a closed day.');
    const workers=amount(p.workers,'actual worker count',true,true);
    const allocation=currentAllocation(plan,task.date);
    const assigned=allocation?.assignments.find(a=>a.taskId===task.id)?.workers;
    if (assigned!==undefined && workers>assigned) throw Error('Update the revised allocation before reporting extra workers.');
    const source=plan.approved!.tasks.find(t=>t.id===task.sharedWith);
    if (source && workers>(assigned ?? source.workers)) throw Error('Shared workers exceed their source crew.');
    const daily=plan.approved!.tasks.filter(t=>t.date===task.date);
    const sourceProgress=source && plan.progress.find(r=>r.taskId===source.id);
    if (sourceProgress && sourceProgress.workers<workers)
      throw Error('Shared workers exceed the reported source crew.');
    if (daily.some(t=>t.sharedWith===task.id && plan.progress.some(r=>r.taskId===t.id && r.workers>workers)))
      throw Error('The source crew is smaller than the shared workers already reported.');
    const availability=crewAvailability(state,weekStart,sector,task.date,today,new Date(at));
    const available=livestockSector(sector)?allocation?.available:availability.confirmed?availability.present:null;
    const reports=[...plan.progress.filter(p=>p.taskId!==task.id),{taskId:task.id,workers}];
    if (available!=null && crewCount(daily,reports)>available) throw Error('Reported crews exceed the '+available+' workers available.');
    const old=plan.progress.find(r=>r.taskId===task.id);
    const entry:Progress={taskId:task.id,status,quantity:qty,workers,recorded:sig,
      reference:field(p.reference,'the progress book reference',false,120),
      reason:field(p.reason,'an explanation',status==='completed' && workers<=(assigned ?? task.workers),500),
      correction:old?field(p.correction,'the correction reason',false,500):undefined};
    if (old) plan.progress[plan.progress.indexOf(old)]=entry;
    else plan.progress.push(entry);
  } else if (action.type==='plan.exception') {
    const date=field(p.date,'the date');
    if (!plan.approved || date!==workDate) throw Error('Choose an approved allocation for today.');
    plan.exceptions.push({date,recorded:sig,note:field(p.note,'an explanation',false,500),reference:field(p.reference,'the book reference')});
  } else throw Error('Unknown worker allocation action.');
  plan.version=newId();
  if (current) all[all.indexOf(current)]=plan;
  else all.push(plan);
  return {before:current,after:plan};
}
