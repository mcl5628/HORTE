'use client';

import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { ArrowRight, Banknote, CalendarDays, ChevronLeft, ChevronRight, ClipboardCheck, Download, ListChecks, Plus, UserRound, Wallet } from 'lucide-react';
import { addDays, currency, exportCSV, mondayOf, money, number, prettyDate, todayKampala } from '@/lib/format';
import { crewLabel, currentAllocation } from '@/lib/plan-crews';
import { AllocationHistory, DailyCrews } from './plan-crews';
import { comparePlan, planResults } from '@/lib/plan-comparisons';
import { livestockSector, planClosure, planStatus, productionUnits, progressLabels, sectorNames,
  type PlanEdition, type PlanSector, type PlanTask, type WeeklyPlan } from '@/lib/weekly-plans';
import type { EstateState, PageProps } from '@/lib/types';
import { PlanArt } from './plan-art';
import { inputsText, PlanEditor, shortDay, type PlanContext } from './plan-editor';
import { Badge, Button, Empty, Field, Help, Input, Modal, PageHeading, Panel, Select, Submit } from './ui';

type Result=ReturnType<typeof comparePlan>;
const tabs=['Overview','Allocate workers','Awaiting approval','Daily progress','Performance','History'] as const;
type Tab=typeof tabs[number];
const pending=(plan?:WeeklyPlan)=>!!plan?.draft?.submitted && !plan.draft.returned;
const cash=(amount:number|null)=>amount===null?'—':money(amount);
const fmt=(amount:number|null)=>amount===null?'—':number(amount,3);
const range=(week:string)=>prettyDate(week)+' – '+prettyDate(addDays(week,6));
const sign=(s:PlanEdition['entered'])=>s.name+' · '+new Date(s.at).toLocaleString('en-GB',{dateStyle:'medium',timeStyle:'short',timeZone:'Africa/Kampala'});

function Status({plan}:{plan?:WeeklyPlan}) {
  return <Badge tone={!plan || plan.draft?'amber':'green'}>{planStatus(plan)}</Badge>;
}
function ActivityList({edition,plan}:{edition:PlanEdition;plan?:WeeklyPlan}) {
  return <div className="plan-activities">
    <p><strong>{edition.supervisor}</strong> · {edition.reference}</p>
    <small>Entered by {sign(edition.entered)}</small>
    {edition.submitted && <small>Submitted by {sign(edition.submitted)}</small>}
    {edition.approved && <small>Approved by {sign(edition.approved)}</small>}
    {edition.superseded && <small>Replaced by {sign(edition.superseded)}</small>}
    {edition.returned && <small>{edition.declined?'Declined':'Returned'} by {sign(edition.returned)} · {edition.feedback}</small>}
    {edition.amendment && <Help>Amendment · {edition.amendment}</Help>}
    {edition.noWork && <Help>No work allocated · {edition.noWork}</Help>}
    {[...edition.tasks].sort((a,b)=>a.date.localeCompare(b.date)).map(t=>{
      const progress=plan?.progress.find(p=>p.taskId===t.id);
      return <div className="plan-line" key={t.id}>
        <div><strong>{shortDay(t.date)} · {t.activity}</strong>
          <p>{t.location} · {t.workers} workers · {crewLabel(t,edition.tasks)} · {t.production?'Production target':'Target'} {fmt(t.target)} {t.unit}</p>
          {t.inputs.length>0 && <small>{inputsText(t)}</small>}
          {t.carryFrom && <small>Carried forward · {t.carryReason}</small>}
          {progress && <small>{progressLabels[progress.status]} · {fmt(progress.quantity)} {t.unit} · {progress.workers} workers · {progress.reference} · {sign(progress.recorded)} {progress.reason} {progress.correction}</small>}
        </div>
      </div>;
    })}
  </div>;
}

function Resources({row,review=false}:{row:Result;review?:boolean}) {
  const unit=productionUnits[row.sector];
  return <div className="stack">
    <div className="plan-figures">
      <div>Peak crew<strong>{row.peak}</strong></div>
      <div>Worker-days<strong>{number(row.workerDays)}</strong></div>
      {row.recruited!==null && <div>Recruited<strong>{row.recruited}</strong></div>}
      {unit && <div>Production target<strong>{fmt(row.target)} {unit}</strong></div>}
      {!livestockSector(row.sector) && <div>Estimated wages<strong>{row.plannedCost===null?'Check rates':cash(row.plannedCost)}</strong></div>}
    </div>
    {review && <div className="crew-review">{row.days.filter(d=>d.planned>0).map(d=>
      <div key={d.date}><strong>{shortDay(d.date)}</strong>
        <span>{d.planned} allocated · {fmt(d.available)} available</span>
        <Badge tone={d.available===null?'neutral':d.planned>d.available?'red':d.planned===d.available?'green':'amber'}>{d.allocationStatus}</Badge>
      </div>)}</div>}
    {!review && <div className="table-wrap"><table className="data-table">
      <thead><tr><th>Day</th><th>Original crew</th><th>Allocated</th><th>Available</th><th>{row.recruited===null?'Book crew':'Present'}</th>
        {unit && <><th>Target ({unit})</th><th>Register ({unit})</th></>}
        {row.recruited!==null && <><th>Planned wages</th><th>Payroll</th></>}</tr></thead>
      <tbody>{row.days.map(d=><tr key={d.date}><td>{shortDay(d.date)}</td><td>{d.planned}</td><td>{d.allocated}</td><td>{fmt(d.available)}</td><td>{fmt(d.present)}</td>
        {unit && <><td>{fmt(d.target)}</td><td>{fmt(d.actual)}</td></>}
        {row.recruited!==null && <><td>{cash(d.estimate)}</td><td>{cash(d.wages)}</td></>}</tr>)}</tbody>
    </table></div>}
    {row.materials.length>0 && <div className="table-wrap"><table className="data-table"><thead><tr>
      <th>Store product</th><th>Planned</th><th>Approved use</th><th>Still needed across sectors</th><th>Available</th></tr></thead>
      <tbody>{row.materials.map(m=><tr key={m.key}><td>{m.product} ({m.unit})</td><td>{fmt(m.planned)}</td>
        <td>{fmt(m.used)}</td><td>{fmt(m.needed)}</td><td>{fmt(m.stock)}</td></tr>)}</tbody>
    </table></div>}
    {row.flags.length>0 && <Help tone="warning"><strong>Check these differences</strong><ul>{row.flags.map((message,i)=><li key={i}>{message}</li>)}</ul></Help>}
  </div>;
}

function Review({context,complete}:{context:PlanContext;complete:()=>void}) {
  const {state,weekStart,workDate,actor,sector,plan,dispatch,busy}=context;
  const frozen=workDate!==(actor.today || todayKampala());
  const [returning,setReturning]=useState(false);
  const draft=plan?.draft;
  if (!draft || !pending(plan)) return <Panel><Empty title="No submission to review" description="Submitted allocations appear here."/></Panel>;
  const row=comparePlan(state,weekStart,sector,actor.today || todayKampala(),draft,undefined,workDate);
  async function decide(decision:string,reason?:string) {
    if (await dispatch('plan.review',{weekStart,workDate,sector,version:plan?.version,decision,reason})) complete();
  }
  return <Panel><div className="stack">
    <div className="panel-header"><h2>{sectorNames[sector]} · {plan?.approved?'Proposed amendment':'Submitted allocation'}</h2><Status plan={plan}/></div>
    {frozen && <Help>Entries for {prettyDate(workDate)} are locked. The manager can review this submission. Declining it will keep the record closed.</Help>}
    <ActivityList edition={draft}/>
    {plan?.approved && <details><summary>Current approved version</summary><ActivityList edition={plan.approved}/></details>}
    <Resources row={row} review/>
    {actor.roles.includes('manager') && (returning?<form className="stack" onSubmit={e=>{
      e.preventDefault(); void decide('return',String(new FormData(e.currentTarget).get('reason')));
    }}>
      <Field label={frozen?'Reason for declining':'What should the clerk correct?'}><Input required maxLength={500} name="reason"/></Field>
      <div className="form-actions"><Button type="button" variant="ghost" onClick={()=>setReturning(false)}>Cancel</Button><Submit busy={busy}>{frozen?'Confirm decline':'Confirm return'}</Submit></div>
    </form>:<div className="form-actions">
      <Button variant="secondary" disabled={busy} onClick={()=>setReturning(true)}>{frozen?'Decline allocation':'Return for correction'}</Button>
      <Button disabled={busy} onClick={()=>decide('approve')}>Approve allocation</Button>
    </div>)}
  </div></Panel>;
}

function ProgressPanel({context}:{context:PlanContext}) {
  const {actor,dispatch,busy,sector,weekStart,plan}=context;
  const [task,setTask]=useState<PlanTask>();
  const [status,setStatus]=useState('completed');
  const [exception,setException]=useState(false);
  const today=actor.today || todayKampala(), clerk=actor.roles.includes('clerk') && context.workDate===today && !planClosure(context.state,sector,today);
  if (!plan?.approved) return <Panel><Empty title="No approved allocation yet" description={context.workDate<today?'This day closed without an approved allocation.':'Daily progress opens after the manager approves this sector’s allocation.'}/></Panel>;
  const tasks=plan.approved.tasks;
  const revised=(t:PlanTask)=>currentAllocation(plan,t.date)?.assignments.find(a=>a.taskId===t.id)?.workers;
  const prior=plan.progress.find(p=>p.taskId===task?.id);
  async function save(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data=Object.fromEntries(new FormData(event.currentTarget));
    const payload={weekStart,sector,workDate:context.workDate,version:plan?.version,...data};
    const ok=exception?await dispatch('plan.exception',payload):await dispatch('plan.progress',{...payload,taskId:task?.id,status,
      quantity:Number(data.quantity),workers:Number(data.workers)});
    if (ok) {setTask(undefined);setException(false);}
  }
  return <Panel><div className="stack">
    <div className="panel-header"><div><h2>Supervisor’s daily results</h2><p>{plan.approved.supervisor} · {plan.approved.reference}</p></div>
      {clerk && <Button variant="secondary" onClick={()=>setException(true)}>Explain unplanned work</Button>}</div>
    {clerk && <Help>Record the book figures here. Enter attendance, production and inputs separately in their usual registers.</Help>}
    {[context.workDate].map(date=>{
      const daily=tasks.filter(t=>t.date===date);
      if (!daily.length) return null;
      return <section key={date} className="crew-progress">
        <DailyCrews context={context} date={date} tasks={daily}/>
        {daily.map(item=>{
      const p=plan.progress.find(r=>r.taskId===item.id);
      return <div className="plan-line" key={item.id}><div>
        <strong>{shortDay(item.date)} · {item.activity} · {item.location}</strong>
        <p>Target {fmt(item.target)} {item.unit} · {item.workers} planned {revised(item)!==undefined && <>· {revised(item)} revised </>}· {crewLabel(item,tasks)}</p>
        {p && <><p>{progressLabels[p.status]} · {fmt(p.quantity)} {item.unit} · {number(100*p.quantity/item.target,1)}% · {p.workers} workers</p>
          <small>{p.reference} · {sign(p.recorded)} · {p.reason} {p.correction}</small></>}
      </div>
      {clerk && item.date===today?<Button variant={p?'secondary':'primary'} onClick={()=>{setStatus(p?.status || 'completed');setTask(item);}}>
        {p?'Correct progress':'Record progress'}</Button>:!p && <Badge>{item.date<today?'Closed without report':'Awaiting report'}</Badge>}
      </div>;
        })}
      </section>;
    })}
    <AllocationHistory allocations={plan.allocations} tasks={tasks}/>
    {plan.exceptions.map((e,i)=><Help key={i}>{shortDay(e.date)} · {e.note} · {e.reference} · {sign(e.recorded)}</Help>)}
    {(task || exception) && <Modal open onClose={()=>{setTask(undefined);setException(false);}} title={task?.activity || 'Explain an exception'}
      description={task?shortDay(task.date)+' · Target '+fmt(task.target)+' '+task.unit:sectorNames[sector]}>
      <form className="stack" onSubmit={save}>
        {task?<><Field label="Progress"><Select value={status} onChange={e=>setStatus(e.target.value)}>
          {Object.entries(progressLabels).map(([key,label])=><option key={key} value={key}>{label}</option>)}
        </Select></Field>
        <Field label={'Actual quantity ('+task.unit+')'}><Input name="quantity" key={status} type="number" min={0}
          defaultValue={status==='cancelled'||status==='postponed'?0:prior?.quantity} step={task.unit==='eggs'?1:0.001} required/></Field>
        <Field label="Workers used" hint={crewLabel(task,tasks)+' · Enter the people who did this task.'}><Input name="workers" type="number" min={0} max={revised(task)} step={1} defaultValue={prior?.workers ?? revised(task)} required/></Field>
        <Field label="Explanation" hint="Required for unfinished work or extra workers."><Input name="reason" required={status!=='completed'} defaultValue={prior?.reason} maxLength={500}/></Field>
        {prior && <Field label="Reason for correction"><Input name="correction" required maxLength={500}/></Field>}</>:<>
        <Field label="Date"><Select name="date">{[context.workDate].map(date=><option key={date} value={date}>{shortDay(date)}</option>)}</Select></Field>
        <Field label="What changed and why?"><Input name="note" maxLength={500} required/></Field></>}
        <Field label="Supervisor’s book and page"><Input name="reference" required maxLength={120} defaultValue={prior?.reference}/></Field>
        <div className="form-actions"><Submit busy={busy}>{task?'Save progress':'Save explanation'}</Submit></div>
      </form>
    </Modal>}
  </div></Panel>;
}

type WeekProps={state:EstateState;week:string;today:string};

function useApprovedResults({state,week,today}:WeekProps) {
  return useMemo(()=>state.weeklyPlans?.some(p=>p.weekStart===week && p.approved)
    ?planResults(state,week,today).filter(r=>r.edition):[],[state,week,today]);
}

export function ApprovedPlanCosts(props:WeekProps) {
  const rows=useApprovedResults(props).filter(r=>r.recruited!==null);
  if (!rows.length) return null;
  return <details className="plan-links">
    <summary>Approved labour allocations · {range(props.week)}</summary>
    <p>Use these estimates for comparison. The requisition still uses the attendance, weighing and payment estimates entered separately.</p>
    {rows.map(row=><div key={row.sector}>
      <strong>{sectorNames[row.sector]} · {cash(row.plannedCost)} estimated · {cash(row.actualCost)} recorded</strong>
      <p>{row.days.filter(d=>d.planned).map(d=>shortDay(d.date)+' · '+d.planned+' workers'+
        (row.sector==='tea_pluckers'?' · '+fmt(d.target)+' kg':'')).join(' / ') || 'No work allocated'}</p>
    </div>)}
  </details>;
}

export function PlanSupplies(props:WeekProps & {feed:boolean}) {
  const rows=useApprovedResults(props).filter(r=>(r.sector==='poultry')===props.feed && r.materials.length);
  if (!rows.length) return null;
  return <details className="plan-links">
    <summary>Approved input allocations · {range(props.week)}</summary>
    <p>Remaining need combines approved allocations across sectors. Planning does not reserve or issue stock.</p>
    {rows.map(row=><div key={row.sector}>
      <strong>{sectorNames[row.sector]}</strong>
      {row.materials.map(m=><p key={m.key}>{m.product} ({m.unit}) · {fmt(m.planned)} planned · {fmt(m.used)} used · {fmt(m.needed)} still needed · {fmt(m.stock)} available
        {m.needed>m.stock && <Badge tone="amber">Short by {fmt(m.needed-m.stock)} {m.unit}</Badge>}</p>)}
    </div>)}
  </details>;
}

export function PlanSummary({state,week,today,open}:{state:EstateState;week:string;today:string;open?:()=>void}) {
  const rows=useMemo(()=>state.weeklyPlans?.some(p=>p.weekStart===week)?planResults(state,week,today):[],[state,week,today]);
  if (!rows.length) return <Panel className="plan-summary"><div className="panel-header"><div><h2>Worker allocation</h2>
    <p>No worker allocations for {range(week)}.</p></div>{open && <Button variant="ghost" onClick={open}>Open allocations <ArrowRight/></Button>}</div></Panel>;
  const missing=rows.filter(r=>!r.plan).map(r=>sectorNames[r.sector]);
  const flags=rows.reduce((n,r)=>n+r.flags.length,0);
  return <Panel className="plan-summary"><div className="panel-header"><div><h2>Worker allocation</h2>
    <p>{rows.filter(r=>r.edition).length} sectors with approved allocations · {state.weeklyPlans?.filter(p=>p.workDate && p.weekStart===week && pending(p)).length ?? 0} awaiting approval · {flags} checks</p></div>
    {open && <Button variant="ghost" onClick={open}>Open allocations <ArrowRight/></Button>}</div>
    {missing.length>0 && <p className="muted">Missing · {missing.join(', ')}</p>}
    <div className="plan-bars">{rows.filter(r=>r.edition).map(r=><div key={r.sector}>
      <span>{sectorNames[r.sector]}</span><progress aria-label={sectorNames[r.sector]+' completion'} value={r.completed} max={r.total || 1}/><strong>{r.total?r.completed+' / '+r.total:'No work'}</strong>
    </div>)}</div>
    {rows.some(r=>r.edition) && <details><summary>Targets, actual results and checks · {range(week)}</summary>
      {rows.filter(r=>r.edition).map(r=><div key={r.sector} className="plan-activities">
        <strong>{sectorNames[r.sector]}</strong>
        {productionUnits[r.sector] && <p>Production · {r.days.some(d=>d.actual!==null)?fmt(r.actual):'—'} of {fmt(r.target)} {productionUnits[r.sector]}</p>}
        {r.recruited!==null && <p>Labour · {cash(r.actualCost)} recorded · {cash(r.plannedCost)} planned</p>}
        {r.materials.map(m=><p key={m.key}>{m.product} · {fmt(m.used)} of {fmt(m.planned)} {m.unit} used</p>)}
        {r.flags.map((flag,i)=><small key={i}>{flag}</small>)}
        {r.plan?.exceptions.map((e,i)=><small key={i}>{shortDay(e.date)} · {e.note} · {e.reference}</small>)}
      </div>)}
    </details>}
  </Panel>;
}

function Performance({row}:{row:Result}) {
  const plan=row.plan;
  if (!plan) return <Panel><Empty title="Allocation missing" description="Choose another sector or record an allocation for today."/></Panel>;
  return <Panel><div className="stack">
    <div className="section-heading"><h2>{sectorNames[row.sector]} · Performance</h2><Status plan={plan}/></div>
    {plan.approved?<><Resources row={row}/>
      <Help>{row.completed} of {row.total} activities completed. {row.recruited===null?'Permanent staff are recorded in the supervisor’s book.':'Payroll uses recorded work. Missing or unrecorded values are shown as a dash.'}</Help>
      <ActivityList edition={plan.approved} plan={plan}/>
      <AllocationHistory allocations={plan.allocations} tasks={plan.approved.tasks}/>
    </>:<Help>No approved figures for this sector yet.</Help>}
    {plan.exceptions.map((e,i)=><Help key={i}>{shortDay(e.date)} · {e.note} · {e.reference} · {sign(e.recorded)}</Help>)}
    {plan.draft && <details open={!plan.approved}><summary>Latest submission or draft</summary><ActivityList edition={plan.draft}/></details>}
    {[...plan.history].reverse().map((e,i)=><details key={i}><summary>{e.approved?'Previous approval':e.superseded?'Replaced submission':'Returned for correction'} · {sign(e.approved || e.returned || e.entered)}</summary><ActivityList edition={e}/></details>)}
  </div></Panel>;
}

function PlanTotals({rows,open}:{rows:Result[];open:Result[]}) {
  const active=rows.filter(row=>row.edition);
  const wages=active.filter(row=>row.recruited!==null);
  const completed=active.reduce((n,r)=>n+r.completed,0);
  const total=active.reduce((n,r)=>n+r.total,0);
  const missing=open.filter(r=>!r.plan).length;
  function labour(field:'plannedCost'|'actualCost') {
    if (!wages.length) return <>—</>;
    if (wages.some(row=>row[field]===null)) return <span className="plan-check-rate">Check rates</span>;
    return <><small>UGX</small> {currency(wages.reduce((n,row)=>n+row[field]!,0))}</>;
  }
  return <div className="plan-totals">
    <div className="plan-metric">
      <h2><ClipboardCheck/>Approved sectors</h2>
      <strong>{active.length} <span>/ {open.length}</span></strong>
      <div className="plan-steps" aria-hidden="true">{open.map((row,i)=>
        <i key={row.sector} className={i<active.length?'filled':''}/>)}</div>
    </div>
    <div className="plan-metric">
      <h2><ListChecks/>Activities completed</h2>
      <strong>{completed} <span>/ {total}</span></strong>
      <progress aria-label="Activities completed" value={completed} max={total || 1}/>
    </div>
    <div className="plan-metric">
      <h2><Wallet/>Planned labour</h2><strong>{labour('plannedCost')}</strong>
      <p>Casuals and pluckers</p>
    </div>
    <div className="plan-metric">
      <h2><Banknote/>Recorded labour</h2><strong>{labour('actualCost')}</strong>
      <p>Day’s wages from payroll</p>
    </div>
    <div className="plan-grid-title">
      <h2>Sector allocations</h2>
      <span>{missing?missing+' missing':'All open sectors accounted for'} · {rows.filter(r=>pending(r.plan)).length} awaiting approval</span>
    </div>
  </div>;
}

function SectorCard({row,clerk,closed,show}:{
  row:Result;clerk:boolean;closed?:string;show:(tab:Tab,sector:PlanSector)=>void;
}) {
  const {sector,plan,edition,total,completed,flags}=row;
  const draft=plan?.draft;
  const submitted=pending(plan);
  const source=edition ?? draft;
  const tone=submitted?'pending':draft?.returned?'returned':draft?'draft':edition?'approved':'missing';
  const open=(tab:Tab)=>show(tab,sector);
  const hasActions=clerk || !!plan;
  const checks=edition && flags.length>0 && <span className="plan-checks">{flags.length} {flags.length===1?'check':'checks'}</span>;
  const title=sectorNames[sector];
  return <article className="plan-card" data-sector={sector} aria-label={title}>
    <div className="plan-card-head">
      <PlanArt sector={sector}/>
      <span className="plan-status" data-tone={tone}>{closed && !plan?'Closed':planStatus(plan)}</span>
      <h3>{title}</h3>
    </div>
    <div className="plan-card-body">
      <div className="plan-person"><UserRound aria-hidden="true"/>{source?.supervisor || (closed?'No work on this date':'No allocation recorded')}</div>
      {edition && total>0?<div className="plan-completion">
        <div><span>{completed} of {total} completed {checks}</span><strong>{Math.round(completed/total*100)}%</strong></div>
        <progress aria-label={title+' activities completed'} max={total} value={completed}/>
      </div>:<div className="plan-context">
        {edition?<>No work allocated {checks}</>:draft?.declined?'Declined':draft?.returned?'Correction requested':submitted?'Submitted for review':
          closed || (draft?'Saved as draft':'No activities recorded')}
        {draft && !edition && <span> · {draft.tasks.length} {draft.tasks.length===1?'activity':'activities'}</span>}
      </div>}
    </div>
    {hasActions && <div className="plan-card-actions">
      {submitted && <button className="plan-action" onClick={()=>open('Awaiting approval')}>View submission</button>}
      {clerk && <button className={!submitted && !edition?'plan-action':''} onClick={()=>open('Allocate workers')}>
        {!plan && <Plus/>}{draft?'Edit allocation':edition?'Amend allocation':'Allocate workers'}</button>}
      {edition && clerk && <button onClick={()=>open('Daily progress')}>Progress</button>}
      {plan && <button className="plan-details" onClick={()=>open('Performance')}>
        Details <ArrowRight/>
      </button>}
    </div>}
  </article>;
}

export function WorkerAllocationPage(props:PageProps) {
  const [today,setToday]=useState(todayKampala);
  useEffect(()=>{
    const refresh=()=>setToday(todayKampala());
    const midnight=Date.parse(addDays(today,1)+'T00:00:00+03:00');
    const timer=window.setTimeout(refresh,Math.max(0,midnight-Date.now()));
    document.addEventListener('visibilitychange',refresh);
    window.addEventListener('focus',refresh);
    return ()=>{
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange',refresh);
      window.removeEventListener('focus',refresh);
    };
  },[today]);
  // Remount at midnight so an open form cannot post yesterday's work to a new date.
  return <AllocationDay key={today} {...props} actor={{...props.actor,today}} today={today}/>;
}

function AllocationDay(props:PageProps & {today:string}) {
  const {state,actor,recordId,today}=props;
  const clerk=actor.roles.includes('clerk');
  const records=state.weeklyPlans ?? [];
  const linked=records.find(p=>p.id===recordId && p.workDate);
  const [workDate,setDate]=useState(linked?.workDate ?? today);
  const weekStart=mondayOf(workDate);
  const [sector,select]=useState<PlanSector>(linked?.sector || 'tea_pluckers');
  const [tab,setTab]=useState<Tab>(!linked?'Overview':pending(linked)?'Awaiting approval':
    linked.draft && clerk && linked.workDate===today?'Allocate workers':linked.approved?'Daily progress':'Performance');
  const rows=useMemo(()=>planResults(state,weekStart,today,workDate),[state,weekStart,today,workDate]);
  const row=rows.find(r=>r.sector===sector)!;
  const context={...props,weekStart,workDate,plan:row.plan,sector};
  const queue=records.filter(p=>p.workDate && p.workDate<=today && pending(p)).sort((a,b)=>a.workDate!.localeCompare(b.workDate!));
  const active=rows.filter(r=>r.edition);
  const open=rows.filter(r=>!planClosure(state,r.sector,workDate) || r.plan);
  const show=(view:Tab,selected:PlanSector=sector)=>{select(selected);setTab(view);};
  const change=(date:string)=>{
    if (date>='1900-01-01' && date<=today && date.length===10) {setDate(date);setTab('Overview');}
  };
  const visit=(record:WeeklyPlan,view:Tab)=>{
    if (!record.workDate) return;
    setDate(record.workDate);show(view,record.sector);
  };
  const writable=clerk && workDate===today;
  const closed=planClosure(state,sector,workDate);
  function download(){
    exportCSV('HORTE-worker-allocation-'+workDate+'.csv',[
      ['Work date',workDate],['Sector','Status','Supervisor','Source','Day','Location','Activity','Target','Unit','Crew','Crew type','Revised workers','Inputs','Progress','Actual','Workers','Explanation','Progress source'],
      ...rows.flatMap(r=>(r.edition?.tasks || []).map(t=>{
        const p=r.plan?.progress.find(p=>p.taskId===t.id);
        return [sectorNames[r.sector],planStatus(r.plan),r.edition?.supervisor,r.edition?.reference,t.date,t.location,t.activity,t.target,t.unit,t.workers,crewLabel(t,r.edition!.tasks),
          currentAllocation(r.plan,t.date)?.assignments.find(a=>a.taskId===t.id)?.workers,inputsText(t),
          p?progressLabels[p.status]:workDate<today?'Closed without report':'Awaiting report',p?.quantity,p?.workers,p?.reason,p?.reference];
      })),[],['Sector','Planned wages','Recorded wages','Planned production','Recorded production','Unit','Checks'],
      ...active.map(r=>[sectorNames[r.sector],r.plannedCost,r.actualCost,r.target,r.days.some(d=>d.actual!==null)?r.actual:null,productionUnits[r.sector],r.flags.join(' / ')]),
    ]);
  }
  return <div className="stack weekly-plans">
    <PageHeading eyebrow="ESTATE" title="Worker allocation" description="Assign crews by sector and compare the day’s work with attendance.">
      <Button variant="secondary" disabled={!active.length} onClick={download}><Download/>Export day</Button>
    </PageHeading>
    <Panel className="plan-week"><div className="section-heading"><div className="plan-date"><CalendarDays/><div>
      <strong>{prettyDate(workDate,{weekday:'long',day:'numeric',month:'short',year:'numeric'})}</strong>
      <p className="muted">{workDate===today?'Open until midnight · Uganda time':'Closed · Entries are read-only'}</p>
    </div></div>
      <div className="toolbar-group">
        <Button variant="ghost" aria-label="Previous day" onClick={()=>change(addDays(workDate,-1))}><ChevronLeft/></Button>
        <Input aria-label="Work date" type="date" min="1900-01-01" max={today} value={workDate} onChange={e=>change(e.target.value)}/>
        <Button variant="ghost" aria-label="Next day" disabled={workDate===today} onClick={()=>change(addDays(workDate,1))}><ChevronRight/></Button>
        <Button variant="secondary" onClick={()=>change(today)}>Today</Button>
      </div></div></Panel>
    <div className="tabs" aria-label="Worker allocation sections">{tabs.filter(t=>t!=='Allocate workers'||writable).map(t=>
      <button key={t} className={'tab'+(t===tab?' active':'')} aria-pressed={tab===t} onClick={()=>{
        if (t==='Awaiting approval' && queue.length) visit(queue.find(p=>p.workDate===workDate) || queue[0],t);
        else if (t==='Allocate workers' && closed) show(t,open.find(r=>!planClosure(state,r.sector,workDate))?.sector);
        else show(t);
      }}>{t}{t==='Awaiting approval'?' ('+queue.length+')':''}</button>)}</div>
    {tab==='Overview' && <>
      <PlanTotals rows={rows} open={open}/>
      <div className="plan-cards">{rows.map(r=>{
        const reason=planClosure(state,r.sector,workDate);
        return <SectorCard key={r.sector} row={r} clerk={writable && !reason} closed={reason} show={show}/>;
      })}</div>
    </>}
    {tab==='History'?<Panel><div className="stack"><h2>Allocation history</h2>
      {!records.length && <Help>No allocations recorded yet.</Help>}
      {[...records].sort((a,b)=>(b.workDate ?? b.weekStart).localeCompare(a.workDate ?? a.weekStart)).map(p=>
        p.workDate?<div className="plan-line" key={p.id}><div><strong>{sectorNames[p.sector]} · {prettyDate(p.workDate)}</strong>
          <p>{p.approved?.supervisor || p.draft?.supervisor} · {planStatus(p)}{p.workDate<today?' · Closed':''}</p></div>
          <Button variant="secondary" onClick={()=>visit(p,pending(p)?'Awaiting approval':'Performance')}>View allocation</Button></div>:
          <details key={p.id}><summary>Archived weekly plan · {sectorNames[p.sector]} · {range(p.weekStart)}</summary>
            {p.approved && <ActivityList edition={p.approved} plan={p}/>}
            {p.draft && <ActivityList edition={p.draft}/>}
            {p.history.map((e,i)=><ActivityList key={i} edition={e}/>)}
            <AllocationHistory allocations={p.allocations} tasks={p.approved?.tasks ?? []}/>
          </details>)}
      </div></Panel>:tab!=='Overview' && <>
        {tab==='Awaiting approval'?queue.length>0 && <div className="plan-sector"><Field label="Submitted allocations">
          <Select value={row.plan?.id ?? ''} onChange={e=>visit(queue.find(p=>p.id===e.target.value)!,'Awaiting approval')}>
            {queue.map(p=><option key={p.id} value={p.id}>{prettyDate(p.workDate!)} · {sectorNames[p.sector]}</option>)}
          </Select></Field></div>:
          <div className="plan-sector"><Field label="Sector"><Select value={sector} onChange={e=>select(e.target.value as PlanSector)}>
            {rows.map(r=><option key={r.sector} value={r.sector}>{sectorNames[r.sector]} · {planClosure(state,r.sector,workDate) || planStatus(r.plan)}</option>)}
          </Select></Field></div>}
        <div key={sector+workDate+(row.plan?.version || '')}>
          {tab==='Allocate workers' && writable && (closed?<Help>Closed for {closed}. Choose another sector.</Help>:
            <PlanEditor context={context} done={submitted=>show(submitted?'Awaiting approval':'Overview')}/>)}
          {tab==='Awaiting approval' && <Review context={context} complete={()=>show('Overview')}/>}
          {tab==='Daily progress' && <ProgressPanel context={context}/>}
          {tab==='Performance' && <Performance row={row}/>}
        </div>
      </>}
  </div>;
}
