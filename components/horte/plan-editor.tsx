'use client';

import { useMemo, useState, type FormEvent } from 'react';
import { LockKeyhole, Plus, SlidersHorizontal, Trash2 } from 'lucide-react';
import { money, number, prettyDate, todayKampala } from '@/lib/format';
import type { PageProps } from '@/lib/types';
import { newId } from '@/lib/id';
import { crewAvailability, crewIssue, crewLabel, crewLocked } from '@/lib/plan-crews';
import { CrewSummary } from './plan-crews';
import { planBudget, planSupplies } from '@/lib/plan-comparisons';
import { carryOptions, livestockSector, planClosure, planStock, productionUnits, sectorNames,
  type PlanSector, type PlanTask, type WeeklyPlan } from '@/lib/weekly-plans';
import { Badge, Button, Field, Help, Input, Modal, Panel, Select } from './ui';

export type PlanContext = PageProps & {workDate:string;sector:PlanSector;plan?:WeeklyPlan};
export const shortDay=(day:string)=>prettyDate(day,{weekday:'short',day:'numeric',month:'short'});
export const inputsText=(task:PlanTask)=>task.inputs.map(i=>i.product+' · '+number(i.quantity,3)+' '+i.unit).join(', ');

function CrewPicker({source,options,onChange}:{source?:string;options:PlanTask[];onChange:(id?:string)=>void}) {
  return <label className="crew-picker">Labour
    <Select value={source || ''} onChange={e=>onChange(e.target.value || undefined)}>
      <option value="">Separate crew</option>
      {options.map(t=><option key={t.id} value={t.id}>Shared crew · {t.activity} · {t.location} ({t.workers})</option>)}
    </Select>
  </label>;
}

function ActivityForm({context,task,tasks,save,close}:{context:PlanContext;tasks:PlanTask[];task:PlanTask;save:(t:PlanTask)=>void;close:()=>void}) {
  const {sector,state,weekStart,actor}=context;
  const date=context.workDate;
  const [source,setSource]=useState(task.sharedWith);
  const [workers,setWorkers]=useState(String(task.workers));
  const parent=tasks.some(t=>t.sharedWith===task.id);
  const options=tasks.filter(t=>t.date===date && t.id!==task.id && !t.sharedWith && t.workers>0);
  const capacity=options.find(t=>t.id===source)?.workers;
  const [production,setProduction]=useState(task.production);
  const [inputs,setInputs]=useState(()=>task.inputs.map(i=>({...i,quantity:String(i.quantity)})));
  const today=actor.today || todayKampala();
  const stock=planStock(state,sector,date && date<today?date:today);
  const unit=productionUnits[sector];
  const locked=!!task.carryFrom;
  function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data=new FormData(event.currentTarget);
    save({...task,date,production,sharedWith:source,activity:String(data.get('activity')).trim(),location:String(data.get('location')).trim(),
      workers:Number(data.get('workers')),unit:production?unit!:String(data.get('unit')).trim(),
      target:Number(data.get('target')),inputs:inputs.map(i=>({...i,quantity:Number(i.quantity)})),carryReason:locked?String(data.get('carryReason')).trim():undefined});
  }
  return <Modal open onClose={close} title={locked?'Carry forward unfinished work':'Activity details'} description={sectorNames[sector]} wide>
    <form className="stack" onSubmit={submit}>
      <div className="form-grid">
        <Field label="Work day"><Input value={prettyDate(date)} readOnly/></Field>
        <Field label="Activity"><Input name="activity" required maxLength={250} defaultValue={task.activity}/></Field>
        <Field label="Block or location"><Input name="location" required maxLength={250} defaultValue={task.location}/></Field>
        <Field label="Workers needed" hint={source?'These workers are counted once with their original crew.':'Use a separate crew for work done at the same time.'}>
          <Input type="number" name="workers" min={1} max={capacity ?? 100000000} step={1} value={workers} onChange={e=>setWorkers(e.target.value)} required/>
        </Field>
        {!parent && !!options.length && <div className="full">
          <CrewPicker options={options} source={source} onChange={id=>{
            setSource(id);
            if (id) setWorkers(String(options.find(t=>t.id===id)!.workers));
          }}/>
          <small>Choose a shared crew when the same people move to this activity later. Reduce the number if only part of the crew moves.</small>
        </div>}
        {unit && sector!=='tea_pluckers' && <Field label="Measure against" className="full">
          <Select disabled={locked} value={production?'production':'task'} onChange={e=>setProduction(e.target.value==='production')}>
            <option value="task">Supervisor’s book</option>
            <option value="production">{sector==='poultry'?'Egg collection':sector==='cattle'?'Milk production':'Approved harvest'} · {unit}</option>
          </Select>
        </Field>}
        <Field label="Target"><Input name="target" type="number" min={production && unit==='eggs'?1:0.001}
          step={production && unit==='eggs'?1:0.001} required readOnly={locked} defaultValue={task.target || ''}/></Field>
        <Field label="Unit"><Input key={String(production)} name="unit" maxLength={32} required readOnly={production || locked}
          defaultValue={production?unit:task.production?'':task.unit} placeholder="acres, rows, tasks…"/></Field>
        {locked && <Field label="Why was this work carried forward?" className="full"><Input name="carryReason" required maxLength={500} defaultValue={task.carryReason}/></Field>}
      </div>
      {sector!=='cattle' && sector!=='tea_pluckers' && <>
        <div className="section-heading"><h3>{sector==='poultry'?'Poultry feed':'Store inputs'}</h3>
          <Button type="button" variant="secondary" disabled={!stock.length || inputs.length>=stock.length}
            onClick={()=>setInputs([...inputs,{key:'',product:'',unit:'',quantity:''}])}><Plus/>Add input</Button></div>
        {!stock.length && <Help>No assigned products in Store for this sector and date.</Help>}
        {inputs.map((i,index)=><div className="plan-input" key={index}>
          <Field label="Product · stock on hand"><Select required value={stock.some(s=>s.key===i.key)?i.key:''} onChange={e=>{
            const product=stock.find(s=>s.key===e.target.value);
            setInputs(inputs.map((x,k)=>k===index?{...i,key:product?.key || '',product:product?.product || '',unit:product?.unit || ''}:x));
          }}><option value="">Choose a product</option>{stock.map(item=><option key={item.key} value={item.key}
            disabled={inputs.some((x,k)=>k!==index && x.key===item.key)}>{item.product} · {number(item.balance,3)} {item.unit}</option>)}</Select></Field>
          <Field label={'Quantity '+i.unit}><Input type="number" min="0.001" step="0.001" required value={i.quantity}
            onChange={e=>setInputs(inputs.map((x,k)=>k===index?{...x,quantity:e.target.value}:x))}/></Field>
          <Button type="button" variant="ghost" aria-label="Remove input" onClick={()=>setInputs(inputs.filter((_,k)=>k!==index))}><Trash2/></Button>
        </div>)}
      </>}
      <div className="form-actions"><Button variant="secondary" type="button" onClick={close}>Cancel</Button>
        <Button type="submit" disabled={!date || !!planClosure(state,sector,date)}>Keep activity</Button></div>
    </form>
  </Modal>;
}

// Keep incomplete numeric fields editable. Only actual entries are sent to the server.
type Entry=Omit<PlanTask,'workers'|'target'> & {workers:string;target:string};
const entry=(task:PlanTask):Entry=>({...task,workers:String(task.workers),target:String(task.target)});
const identified=(item:Entry):Entry=>item.id?item:{...item,id:'draft_'+newId()};
const asTask=(item:Entry):PlanTask=>({...item,workers:Number(item.workers),target:Number(item.target)});
const weekday=(date:string)=>prettyDate(date,{weekday:'long'});
const dayMonth=(date:string)=>prettyDate(date,{day:'numeric',month:'short'});

function blank(sector:PlanSector,date:string):Entry {
  const plucking=sector==='tea_pluckers';
  return {date,id:'',activity:plucking?'Tea plucking':'',location:'',workers:'',target:'',
    unit:productionUnits[sector] ?? '',production:plucking,inputs:[]};
}

function RegisterLine({sector,item,tasks,active,locked,closed,change,remove,details}:{
  tasks:PlanTask[];
  sector:PlanSector;item:Entry;active:boolean;locked:boolean;closed:boolean;
  change:(item:Entry)=>void;remove:()=>void;details:()=>void;
}) {
  const parent=tasks.some(t=>t.sharedWith===item.id);
  const options=tasks.filter(t=>t.date===item.date && t.id!==item.id && !t.sharedWith && t.workers>0);
  const unit=productionUnits[sector], fixed=!!item.carryFrom || sector==='tea_pluckers';
  const inputs=sector!=='tea_pluckers' && sector!=='cattle';
  const label=sector==='cattle'?'Milk':sector==='poultry'?'Eggs':'Harvest';
  const update=(fields:Partial<Entry>)=>change({...item,...fields});
  return <div className="register-line">
    {locked || closed?<div className="register-frozen">
      <strong>{item.activity} · {item.location}</strong>
      <span>{item.workers} workers · {item.target} {item.unit}</span>
      {locked?<Badge>Progress recorded</Badge>:<Badge tone="amber">Move or remove this activity</Badge>}
    </div>:<>
      <Field label="Activity"><Input value={item.activity} placeholder="Activity" required={active} maxLength={250}
        onChange={e=>update({activity:e.target.value})}/></Field>
      <Field label="Location"><Input value={item.location} placeholder="Block or location" required={active} maxLength={250}
        onChange={e=>update({location:e.target.value})}/></Field>
      <Field label="Workers"><Input type="number" value={item.workers} min={item.workers==='0' && item.id && !item.id.startsWith('draft_')?0:1} max={options.find(t=>t.id===item.sharedWith)?.workers ?? 100000000} step={1} placeholder="—"
        required={active} onChange={e=>update({workers:e.target.value})}/></Field>
      <Field label="Target"><Input type="number" value={item.target} placeholder="—" readOnly={!!item.carryFrom}
        min={item.unit==='eggs'?1:0.001} step={item.unit==='eggs'?1:0.001} max={100000000}
        required={active} onChange={e=>update({target:e.target.value})}/></Field>
      <Field label="Unit">{fixed || item.production?<span className="register-unit">{item.unit}</span>:
        <Input placeholder="Unit" maxLength={32} value={item.unit} required={active} onChange={e=>update({unit:e.target.value})}/>}</Field>
    </>}
    {!locked && <div className="register-tools">
      <button type="button" title="Activity details" onClick={details}>
        <SlidersHorizontal/>{closed?'Move':inputs?'Inputs':'Details'}
      </button>
      <button type="button" aria-label={'Remove activity on '+weekday(item.date)} title="Remove activity" disabled={!active || parent} onClick={remove}><Trash2/></button>
    </div>}
    {active && <div className="crew-line">
      {locked || closed || parent || !options.length?<span>{crewLabel(asTask(item),tasks)}{parent?' · Used again later':''}</span>:
        <CrewPicker options={options} source={item.sharedWith} onChange={id=>update({sharedWith:id,
          workers:id?String(options.find(t=>t.id===id)!.workers):item.workers})}/>}
    </div>}
    {unit && !fixed && !locked && !closed && <label className="register-production">
      <input type="checkbox" checked={item.production} onChange={e=>update({production:e.target.checked,unit:e.target.checked?unit:''})}/>
      {label} target ({unit})
    </label>}
    {item.inputs.length>0 && <small>{inputsText(asTask(item))}</small>}
    {item.carryFrom && <small>Carried forward · {item.carryReason}</small>}
  </div>;
}

export function PlanEditor({context,done}:{context:PlanContext;done:(submitted:boolean)=>void}) {
  const {state,weekStart,workDate,sector,plan,dispatch,busy,actor}=context;
  const base=plan?.draft ?? plan?.approved;
  const [entries,setEntries]=useState<Entry[]>(()=>{
    // Progress may have arrived while an amendment was awaiting review.
    const locked=plan?.approved?.tasks.filter(t=>crewLocked(plan,t)) ?? [];
    const current=(base?.tasks ?? []).map(t=>locked.find(l=>l.id===t.id) ?? t);
    return [...current,...locked.filter(l=>!current.some(t=>t.id===l.id))].map(entry);
  });
  const [edit,setEdit]=useState<{task:PlanTask;index:number}>();
  const [expected,setExpected]=useState<Record<string,number>>({...base?.expected});
  const [noWork,setNoWork]=useState(!!base?.noWork && !entries.length);
  const today=actor.today || todayKampala();
  const days=useMemo(()=>[workDate],[workDate]);
  const livestock=livestockSector(sector);
  const open=useMemo(()=>days.filter(day=>!planClosure(state,sector,day)),[days,state,sector]);
  const reported=(item:Entry)=>crewLocked(plan,asTask(item));
  const conflict=entries.some(t=>!open.includes(t.date) && !reported(t));
  const previous=carryOptions(state,workDate,sector).filter(c=>!entries.some(t=>t.carryFrom===c.task.id));
  const supervisors=state.people.filter(p=>p.active && p.kind==='staff' && /supervisor/i.test(p.staffRole || ''));
  const tasks=useMemo(()=>entries.map(asTask).sort((a,b)=>a.date.localeCompare(b.date)),[entries]);
  const eligible=useMemo(()=>tasks.filter(t=>open.includes(t.date) || plan?.progress.some(p=>p.taskId===t.id)),
    [tasks,open,plan]);
  const budget=useMemo(()=>planBudget(state,weekStart,sector,eligible),[state,weekStart,sector,eligible]);
  const materials=useMemo(()=>eligible.some(t=>t.inputs.length)
    ?planSupplies(state,sector,weekStart,today,eligible,workDate).filter(m=>m.planned):[],[state,sector,weekStart,today,workDate,eligible]);
  const unit=productionUnits[sector];
  const invalid=crewIssue(tasks);
  const assignable=open;
  const disabled=busy || today!==workDate || !open.length || !!invalid || conflict || (!tasks.length && !noWork);
  function change(index:number,item:Entry) {
    setEntries(index<0?[...entries,identified(item)]:entries.map((t,i)=>i===index?item:t));
  }
  async function persist(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled) return;
    const submit=(event.nativeEvent as SubmitEvent).submitter?.getAttribute('value')==='submit';
    const fields=Object.fromEntries(new FormData(event.currentTarget));
    if (await dispatch(submit?'plan.submit':'plan.save',{...fields,weekStart,workDate,sector,version:plan?.version,expected,tasks:noWork?[]:tasks}))
      done(submit);
  }
  return <Panel className="plan-editor">
    <div className="panel-header"><div><h2>{plan?.approved?'Amend worker allocation':'Allocate workers'}</h2>
      <p>{sectorNames[sector]} · {prettyDate(workDate)}</p></div>
      <Badge tone="green">Open until midnight</Badge>
    </div>
    {plan?.draft?.submitted && !plan.draft.returned && <Help>Saving changes replaces the pending submission. Submit again for manager approval.</Help>}
    {plan?.draft?.feedback && <Help tone="warning">Returned by {plan.draft.returned?.name} · {plan.draft.feedback}</Help>}
    {plan?.approved && <Help>The current allocation stays active during review. Activities with recorded progress are protected. A new approval replaces earlier crew adjustments.</Help>}
    <form className="stack" onSubmit={persist}>
      <div className="form-grid">
        <Field label="Supervisor’s name"><Input name="supervisor" list="plan-supervisors" required maxLength={120} defaultValue={base?.supervisor}/>
          <datalist id="plan-supervisors">{supervisors.map(p=><option key={p.id} value={p.name}/>)}</datalist></Field>
        <Field label="Supervisor’s book and page"><Input name="reference" required maxLength={120} defaultValue={base?.reference} placeholder="Book 2, page 14"/></Field>
        {plan?.approved && <Field className="full" label="Reason for amendment"><Input required name="amendment" maxLength={500} defaultValue={plan.draft?.amendment}/></Field>}
      </div>
      {!tasks.length && <label className="register-empty"><input type="checkbox" checked={noWork} onChange={e=>setNoWork(e.target.checked)}/> No work for this sector today</label>}
      {noWork?<Field label="Reason for no work"><Input name="noWork" required maxLength={500} defaultValue={base?.noWork}/></Field>:<>
        {!!previous.length && !!assignable.length && <div className="plan-carry"><h3>Unfinished work from the previous allocation</h3>{previous.map(({task,remaining})=>
          <Button type="button" variant="secondary" key={task.id} onClick={()=>setEdit({index:-1,task:{...task,id:'',sharedWith:undefined,date:assignable[0],target:remaining,
            inputs:[],carryFrom:task.id,carryReason:''}})}>Carry forward {task.activity} · {number(remaining,3)} {task.unit}</Button>)}</div>}
        <div className="register-heading">
          <div><h3>Daily activities</h3>
            <p>{livestock?'Animal care includes Sundays and holidays.':'Days follow the estate work calendar.'} Use separate crews for simultaneous jobs. Share a crew when the same workers move to the next job.</p>
          </div>
        </div>
        {!open.length && <Help>This sector is closed today.</Help>}
        {invalid && <Help tone="warning">{invalid}</Help>}
        {conflict && <Help tone="warning">The calendar has changed. Move or remove activities on closed days before saving.</Help>}
        <div className="plan-register">
          <div className="register-columns" aria-hidden="true">
            <span>Day</span><span>Activity</span><span>Location</span><span>Workers</span><span>Target</span><span>Unit</span><span>Actions</span>
          </div>
          {days.map(date=>{
            const closed=planClosure(state,sector,date);
            const items=entries.filter(t=>t.date===date);
            const {roster,present,confirmed}=crewAvailability(state,weekStart,sector,date,today);
            const day=budget.days.find(d=>d.date===date)!;
            return <section key={date} aria-label={weekday(date)} className={'register-day'+(closed?' is-closed':'')}>
              <header><strong>{weekday(date)}</strong><span>{dayMonth(date)}</span>
                {!closed && <button type="button" aria-label={'Add activity on '+weekday(date)} onClick={()=>setEdit({index:-1,
                  task:{...asTask(blank(sector,date)),workers:1}})}><Plus/>Add activity</button>}
              </header>
              <div>
                {closed && <div className="register-closure"><LockKeyhole/>{closed}</div>}
                {(items.length || closed?items:[blank(sector,date)]).map((item,i)=>{
                  const index=entries.indexOf(item);
                  return <RegisterLine key={i} item={item} tasks={tasks} active={index>=0} locked={reported(item)} sector={sector} closed={!!closed}
                    change={next=>change(index,next)} remove={()=>setEntries(entries.filter(t=>t!==item))}
                    details={()=>setEdit({index,task:{...asTask(item),workers:item.workers===''?1:Number(item.workers)}})}/>;
                })}
                {!closed && items.length>0 && <CrewSummary available={confirmed?present:roster ?? expected[date] ?? null}
                  allocated={day.planned} estimate={livestock?undefined:day.estimate} source={confirmed?'Present':roster===null?'Expected':'Recruited'}
                  edit={roster===null?value=>setExpected(prev=>{
                    const next={...prev};
                    if (value===null) delete next[date]; else next[date]=value;
                    return next;
                  }):undefined}/>}
              </div>
            </section>;
          })}
        </div>
        <div className="register-summary" aria-live="polite">
          <div><span>Activities</span><strong>{tasks.length}</strong></div>
          <div><span>Allocated workers</span><strong>{number(budget.workerDays)}</strong></div>
          {unit && <div><span>Production target</span><strong>{number(budget.target,3)} {unit}</strong></div>}
          <div><span>{livestock?'Staffing':'Estimated wages'}</span>
            <strong>{livestock?'Permanent staff':budget.plannedCost===null?'Check wage rates':money(budget.plannedCost)}</strong></div>
        </div>
        {!!materials.length && <section className="register-supplies"><h3>Store requirements</h3>
          <p>Remaining need includes approved allocations in other sectors. Stock is deducted only when issued.</p>
          {materials.map(m=><div key={m.key}>
            <strong>{m.product}</strong><span>Planned {number(m.planned,3)} {m.unit}</span>
            <span>Still needed {number(m.needed,3)} {m.unit}</span><span>Available {number(m.stock,3)} {m.unit}</span>
            {m.needed>m.stock && <Badge tone="amber">Short by {number(m.needed-m.stock,3)} {m.unit}</Badge>}
          </div>)}
        </section>}
      </>}
      <div className="register-submit">
        <p>Submit today’s allocation before midnight. A saved draft cannot be submitted tomorrow.</p>
        <div className="form-actions">
          <Button type="submit" value="draft" variant="secondary" disabled={disabled}>Save draft</Button>
          <Button type="submit" value="submit" disabled={disabled}>Submit for approval</Button>
        </div>
      </div>
    </form>
    {edit && <ActivityForm context={context} task={edit.task} tasks={tasks} close={()=>setEdit(undefined)} save={task=>{
      change(edit.index,entry(task));
      setEdit(undefined);
    }}/>}
  </Panel>;
}
