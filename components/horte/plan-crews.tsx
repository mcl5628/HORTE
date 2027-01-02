'use client';

import { useState, type FormEvent } from 'react';
import { money, prettyDate, todayKampala } from '@/lib/format';
import { crewAvailability, crewCount, crewLabel, crewStatus, currentAllocation, type Allocation } from '@/lib/plan-crews';
import { livestockSector, planClosure, type PlanTask } from '@/lib/weekly-plans';
import type { PlanContext } from './plan-editor';
import { Badge, Button, Field, Help, Input, Modal, Submit } from './ui';

type SummaryProps={
  available:number|null; allocated:number; source:string; estimate?:number|null;
  edit?:(value:number|null)=>void;
};

export function CrewSummary({available,allocated,source,estimate,edit}:SummaryProps) {
  const tone=available===null?'neutral':allocated>available?'red':allocated===available?'green':'amber';
  return <div className="crew-summary">
    {edit?<label>{source} <Input type="number" min={0} max={100000000} step={1} placeholder="Crew" value={available ?? ''}
      onChange={e=>edit(e.target.value===''?null:Number(e.target.value))}/></label>:<span>{source} <strong>{available ?? '—'}</strong></span>}
    <span>Allocated <strong>{allocated}</strong></span>
    <span>Unallocated <strong>{available===null?'—':Math.max(0,available-allocated)}</strong></span>
    {estimate!==undefined && <span>Wages <strong>{estimate===null?'Check rates':money(estimate)}</strong></span>}
    <Badge tone={tone}>{crewStatus(allocated,available)}</Badge>
  </div>;
}

export function AllocationHistory({allocations,tasks}:{allocations?:Allocation[];tasks:PlanTask[]}) {
  if (!allocations?.length) return null;
  return <details className="crew-history"><summary>Allocation history ({allocations.length})</summary>
    {[...allocations].reverse().map((allocation,i)=><div key={i}>
      <strong>{prettyDate(allocation.date)} · {allocation.available} available · {allocation.reference}{allocation.superseded?' · Replaced by later approval':''}</strong>
      <p>{allocation.assignments.map(a=>(a.activity ?? tasks.find(t=>t.id===a.taskId)?.activity ?? 'Previous activity')+' '+a.workers).join(' · ')}</p>
      <small>{allocation.reason} · {allocation.recorded.name} · {new Date(allocation.recorded.at).toLocaleString('en-GB',{timeZone:'Africa/Kampala'})}</small>
    </div>)}
  </details>;
}

function ReviseCrew({context,tasks,date,present,close}:{
  context:PlanContext;tasks:PlanTask[];date:string;present:number|null;close:()=>void;
}) {
  const {dispatch,weekStart,sector,plan,busy}=context;
  const previous=currentAllocation(plan,date);
  const [available,setAvailable]=useState(String(present ?? previous?.available ?? plan?.approved?.expected?.[date] ?? ''));
  const [counts,setCounts]=useState(()=>tasks.map(task=>String(
    previous?.assignments.find(a=>a.taskId===task.id)?.workers ?? task.workers)));
  const assignments=tasks.map((task,i)=>({taskId:task.id,workers:Number(counts[i])}));
  const allocated=crewCount(tasks,assignments);
  const excess=tasks.some((t,i)=>t.sharedWith && Number(counts[i])>Number(counts[tasks.findIndex(s=>s.id===t.sharedWith)]));
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields=Object.fromEntries(new FormData(event.currentTarget));
    if (await dispatch('plan.allocate',{...fields,weekStart,sector,date,workDate:date,version:plan?.version,assignments,available:Number(available)})) close();
  }
  return <Modal open onClose={close} title="Revise crew allocation" description={prettyDate(date)+' · Record the supervisor’s split. The original approval and payroll stay unchanged.'}>
    <form className="stack" onSubmit={submit}>
      {present===null && <Field label="Available permanent workers"><Input type="number" min={0} required value={available} onChange={e=>setAvailable(e.target.value)}/></Field>}
      {tasks.map((task,i)=><Field key={task.id} label={task.activity+' · '+task.location}
        hint={crewLabel(task,tasks)+' · '+task.workers+' approved'}>
        <Input type="number" min={0} step={1} required value={counts[i]} onChange={e=>setCounts(counts.map((v,j)=>j===i?e.target.value:v))}/>
      </Field>)}
      <CrewSummary available={available===''?null:Number(available)} source={present===null?'Available':'Present'} allocated={allocated}/>
      {excess && <Help tone="warning">Reduce the shared assignment to fit its source crew.</Help>}
      <Field label="Reason for the revised allocation"><Input name="reason" required maxLength={500}/></Field>
      <Field label="Supervisor’s book and page"><Input name="reference" required maxLength={120}/></Field>
      <div className="form-actions"><Submit busy={busy || excess || allocated>Number(available)}>Save allocation</Submit></div>
    </form>
  </Modal>;
}

export function DailyCrews({context,date,tasks}:{context:PlanContext;date:string;tasks:PlanTask[]}) {
  const {state,plan,weekStart,sector,actor}=context;
  const [open,setOpen]=useState(false);
  const today=actor.today || todayKampala();
  const {roster,present,confirmed}=crewAvailability(state,weekStart,sector,date,today);
  const revised=currentAllocation(plan,date);
  const livestock=livestockSector(sector);
  const available=livestock?revised?.available ?? plan?.approved?.expected?.[date] ?? null:
    present ?? roster ?? plan?.approved?.expected?.[date] ?? null;
  const assigned=crewCount(tasks,revised?.assignments);
  return <div className="crew-day">
    <div className="crew-day-heading">
      <strong>{prettyDate(date,{weekday:'long',month:'short',day:'numeric'})} · {crewCount(tasks)} approved</strong>
      {actor.roles.includes('clerk') && date===today && !planClosure(state,sector,date) &&
        <Button variant="secondary" disabled={!livestock && !confirmed} onClick={()=>setOpen(true)}>Revise allocation</Button>}
    </div>
    <CrewSummary available={available} allocated={assigned}
      source={livestock?'Book crew':confirmed?'Present':present!==null?'Checked in':roster!==null?'Recruited':'Expected'}/>
    {!livestock && date===today && !confirmed && <small>Complete morning attendance before revising allocations.</small>}
    {date===today && confirmed && assigned!==present && <Help tone="warning">Attendance differs from the allocation. Check the supervisor’s split for this day.</Help>}
    {revised && <p>Revised · {revised.reason} · {revised.reference}</p>}
    {open && <ReviseCrew context={context} date={date} tasks={tasks} present={present} close={()=>setOpen(false)}/>}
  </div>;
}
