import { ATTENDANCE_CUTOFF, casualClock, currentPerson } from './casual-register';
import type { EstateState } from './types';
import type { PlanSector, PlanTask, WeeklyPlan } from './weekly-plans';

export type Assignment = {taskId:string; workers:number; activity?:string};
export type Allocation = {
  date:string; available:number; assignments:Assignment[]; reason:string; reference:string;
  recorded:{id:string;name:string;at:string}; superseded?:{id:string;name:string;at:string};
};

export function crewIssue(tasks:PlanTask[]) {
  for (const task of tasks) {
    if (!task.sharedWith) continue;
    const source=tasks.find(t=>t.id===task.sharedWith && t.date===task.date);
    if (!source || source.sharedWith || source===task || !source.workers)
      return 'Choose a separate crew from the same day for '+task.activity+'.';
    if (!task.workers || task.workers>source.workers)
      return 'Share between 1 and '+source.workers+' workers from '+source.activity+'.';
  }
}

export function crewLabel(task:PlanTask,tasks:PlanTask[]) {
  const source=task.sharedWith && tasks.find(t=>t.id===task.sharedWith);
  return source?'Shared with '+source.activity+' · '+source.location:task.workers?'Separate crew':'Crew already counted';
}

// A group can work on successive tasks. Its largest single assignment counts once.
export function crewCount(tasks:PlanTask[],assignments?:Assignment[]) {
  const groups=new Map<string|PlanTask,number>();
  for (const task of tasks) {
    const count=assignments?assignments.find(a=>a.taskId===task.id)?.workers ?? 0:task.workers;
    const key=task.sharedWith || task.id || task;
    groups.set(key,Math.max(groups.get(key) ?? 0,count));
  }
  return [...groups.values()].reduce((a,b)=>a+b,0);
}

export function currentAllocation(plan:WeeklyPlan|undefined,date:string) {
  return plan?.allocations?.findLast(a=>a.date===date && !a.superseded);
}

export function crewLocked(plan:WeeklyPlan|undefined,task:PlanTask) {
  return !!plan && plan.progress.some(p=>p.taskId===task.id ||
    plan.approved?.tasks.some(t=>t.id===p.taskId && t.sharedWith===task.id));
}

export function crewStatus(allocated:number,available:number|null) {
  if (available===null) return 'Availability pending';
  if (available===allocated) return 'Fully allocated';
  return allocated>available?'Overallocated by '+(allocated-available):'Underallocated by '+(available-allocated);
}

export function crewAvailability(state:EstateState,week:string,sector:PlanSector,date:string,today:string,now=new Date()) {
  if (sector==='cattle' || sector==='poultry') return {roster:null,present:null,confirmed:false};
  const people=state.people.filter(p=>p.team===sector && p.kind==='casual' && p.active && currentPerson(p,week,state));
  const ids=new Set(people.filter(p=>(p.recruitedOn || week)<=date).map(p=>p.id));
  const roster=people.length?ids.size:null;
  if (date>today) return {roster,present:null,confirmed:false};
  if (sector==='tea_pluckers') {
    const report=state.morningPluckerReports?.find(r=>r.date===date);
    if (report) return {roster,present:report.rows.filter(m=>m.present).length,confirmed:true};
    const marks=state.morningPluckerMarks?.filter(m=>m.date===date && ids.has(m.personId));
    if (marks?.length) return {roster,present:marks.filter(m=>m.present).length,confirmed:marks.length===ids.size};
  }
  const rows=state.attendance.filter(a=>a.team===sector && a.date===date && ids.has(a.personId));
  const clock=casualClock(now);
  // Weekly day-paid registers store positive check-ins. An empty register becomes
  // zero only once marking closes, never while the clerk is still checking in.
  const closed=sector!=='tea_pluckers' && !!state.weeklyCasualStart && week>=state.weeklyCasualStart &&
    (date<today || (clock.today===today && clock.minutes>=ATTENDANCE_CUTOFF));
  const confirmed=ids.size>0 && (closed || rows.length===ids.size);
  const present=rows.length || confirmed?rows.filter(a=>a.status==='present').length:null;
  return {roster,present,confirmed};
}
