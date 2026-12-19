'use client';

import { closure } from '@/lib/work-calendar';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { addDays, exportCSV, hasRole, money, mondayOf, number, prettyDate, weekDates, weekLabel } from '@/lib/format';
import { casualClock } from '@/lib/casual-register';
import { isWeeklyPlucker, pluckerDayEditable, pluckerRecruitmentWeek } from '@/lib/plucker-register';
import { calculatePayroll, getWeek, rateFor } from '@/lib/domain';
import type { PageProps, Person } from '@/lib/types';
import { Badge, Button, Empty, Field, Help, Input, PageHeading, Panel, SearchInput, Stat } from './ui';

const dayNames = ['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
const kgLabel = (v: number) => `${number(v,3)} kg`;
const sumKg = (values: number[]) => values.reduce((sum,v)=>sum+Math.round(v*1000),0)/1000;
const validKg = (v: string) => /^\d+(?:\.\d{1,3})?$/.test(v.trim()) && Number.isFinite(Number(v)) && Number(v) <= 1_000_000_000_000;

export function WeeklyPluckerRegister(props: PageProps) {
  const {state,actor,dispatch,busy,notify,weekStart,setWeekStart,selectedDate,setSelectedDate}=props;
  const [now,setNow]=useState(()=>new Date());
  // Explicit draft/attention targets keep their original week until Current register is chosen.
  const [follow,setFollow]=useState(() => !props.initialRecordWeek);
  const [search,setSearch]=useState('');
  const [draft,setDraft]=useState<Record<string,Record<string,string>>>({});
  const [source,setSource]=useState<Record<string,string>>({});
  useEffect(()=>{const timer=window.setInterval(()=>setNow(new Date()),15000);return()=>window.clearInterval(timer)},[]);
  const clock=casualClock(now), currentWeek=addDays(mondayOf(clock.today),clock.day===0?7:0);
  const maxWeek=pluckerRecruitmentWeek(state,now)>currentWeek?pluckerRecruitmentWeek(state,now):currentWeek;
  const dates=weekDates(weekStart), date=dates.includes(selectedDate)?selectedDate:dates.includes(clock.today)?clock.today:dates[0];
  const dirty=Object.values(draft).some(d=>Object.keys(d).length>0);
  useEffect(()=>{if(follow&&weekStart<currentWeek&&!dirty) setWeekStart(currentWeek)},[follow,currentWeek,weekStart,dirty,setWeekStart]);
  useEffect(()=>{if(!dirty)return;const warn=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=''};window.addEventListener('beforeunload',warn);return()=>window.removeEventListener('beforeunload',warn)},[dirty]);
  const writable=hasRole(actor,'clerk'), canSeeWages=hasRole(actor,'clerk','manager','director');
  const final=!!getWeek(state,weekStart).final;
  const people=useMemo(()=>state.people.filter(p=>isWeeklyPlucker(p)&&p.recruitmentWeek===weekStart).sort((a,b)=>(a.recruitmentSequence||0)-(b.recruitmentSequence||0)),[state.people,weekStart]);
  const rows=useMemo(()=>{const ids=new Set(people.map(p=>p.id));return calculatePayroll(state,weekStart).filter(r=>r.team==='tea_pluckers'&&ids.has(r.workerId))},[state,weekStart,people,clock.today]);
  const entryMap=useMemo(()=>new Map(rows.map(r=>[r.workerId,r])),[rows]);
  const index=dates.indexOf(date);
  const report=(state.dailyPluckingReports||[]).find(r=>r.date===date);
  const previousDelivery=state.deliveries.some(d=>d.date===date);
  const closed=closure(state,date);
  const dayLocked=!!closed||!!report||previousDelivery||final;
  const saved=(p:Person)=>entryMap.get(p.id)?.daily[index]?.quantity??null;
  const eligible=(p:Person)=>p.active&&date >= (p.recruitedOn||weekStart) && date <= clock.today;
  const canEdit=(p:Person)=>writable&&!dayLocked&&p.active&&pluckerDayEditable(state,p,date,clock.today);
  const value=(p:Person)=>draft[date]?.[p.id]??(saved(p)===null?'':String(saved(p)));
  const dayDraft=draft[date]||{};
  const changed=Object.entries(dayDraft);
  const changedInvalid=changed.some(([id,v])=>!validKg(v)||!people.some(p=>p.id===id&&canEdit(p)));
  const draftTotal=sumKg(people.filter(eligible).map(p=>validKg(value(p))?Number(value(p)):0));
  const dayCount=people.filter(p=>eligible(p)&&saved(p)!==null).length;
  const weekKg=sumKg(rows.map(r=>r.quantity));
  const dailyRate=rateFor(state,'tea_pluckers',date)?.amount;
  const eligiblePeople=people.filter(eligible);
  const incomplete=eligiblePeople.filter(p=>!validKg(value(p))).length;
  const visible=people.filter(p=>(date>clock.today || eligible(p)) && `${p.workerNo} ${p.name}`.toLowerCase().includes(search.trim().toLowerCase()));
  const dateText=prettyDate(date,{weekday:'long',day:'numeric',month:'short'});
  function switchWeek(week:string){if(dirty&&!window.confirm('Discard unsaved kilogram changes?'))return;setDraft({});setSource({});setFollow(week===currentWeek);setWeekStart(week);setSearch('')}
  function edit(p:Person,v:string){setDraft(old=>{const changes={...(old[date]||{})};const original=saved(p);if(v===(original===null?'':String(original)))delete changes[p.id];else changes[p.id]=v;return {...old,[date]:changes}})}
  async function saveDay(e:FormEvent){
    e.preventDefault();
    if(dayLocked||!eligiblePeople.length||incomplete||changedInvalid||busy)return;
    if(!window.confirm(`Create the final leaf report for ${dateText} (${kgLabel(draftTotal)})? All individual kilograms and the field figure will be locked. A delivery will be generated automatically.`))return;
    if(await dispatch('plucker.createReport',{weekStart,date,source:source[date]||'',entries:eligiblePeople.map(p=>({personId:p.id,kg:Number(value(p))}))})){
      setDraft(old=>({...old,[date]:{}}));notify(`${dateText}: final leaf report created. The field figure is now in Tea & factory.`);
    }
  }
  function fillZero(){if(!window.confirm('Set every blank quantity for the selected day to 0 kg? This confirms no plucking for those workers.'))return;setDraft(old=>({...old,[date]:{...(old[date]||{}),...Object.fromEntries(people.filter(p=>canEdit(p)&&value(p)==='').map(p=>[p.id,'0']))}}))}
  function download(){exportCSV(`HORTE-pluckers-${weekStart}.csv`,[['Week beginning','Worker ID','Full name','Recruited on',...dates,'Total kg',...(canSeeWages?['Earned UGX']:[])],...rows.map(r=>[weekStart,r.workerNo,r.name,people.find(p=>p.id===r.workerId)?.recruitedOn,...r.daily.map(d=>d.status==='outside_week'?'Off':d.status==='not_recruited'?'Not recruited':d.quantity===null?'Pending':d.quantity),r.quantity,...(canSeeWages?[r.gross]:[])])])}
  const dayEditable=writable&&!dayLocked&&date<=clock.today&&!!state.weeklyPluckerStart;
  return <div className="stack weekly-casual-register weekly-plucker-register">
    <PageHeading eyebrow="TEA OPERATIONS · DAILY WEIGHING" title="Tea pluckers register" description="Pluckers come from Recruitment. Enter every eligible plucker’s kilograms and create the final leaf report. The delivery field figure is generated automatically."><Button variant="secondary" disabled={!rows.length||dirty} onClick={download}>Export weekly sheet</Button><Button variant="secondary" disabled={dirty} onClick={()=>window.print()}>Print register</Button></PageHeading>
    <div className="toolbar casual-week-toolbar" style={{justifyContent:'space-between'}}><div className="toolbar"><Button variant="secondary" aria-label="Previous week" onClick={()=>switchWeek(addDays(weekStart,-7))}>‹</Button><strong>{weekLabel(weekStart)}</strong><Button variant="secondary" aria-label="Next week" disabled={weekStart>=maxWeek} onClick={()=>switchWeek(addDays(weekStart,7))}>›</Button><Button variant="ghost" onClick={()=>switchWeek(currentWeek)}>Current register</Button></div><div className="casual-clock"><span>Uganda time</span><strong>{clock.localTime.slice(0,5)}</strong><Badge tone={final?'blue':'neutral'}>{final?'Approved · locked':'Daily weighing'}</Badge></div></div>
    <div className="stat-grid casual-stats"><Stat label="Recruited this week" value={people.length} note="Weekly PLC IDs"/><Stat label="Daily field figure" value={report?kgLabel(report.totalKg):'Not finalised'} note={report?`${dateText} · Locked report`:`${dateText} · ${dayCount} previously saved`}/><Stat label="Weekly field kilograms" value={kgLabel(weekKg)} note="From saved entries"/>{canSeeWages&&<Stat label="Rate on selected day" value={dailyRate===undefined?'Not set':money(dailyRate)} note="Per kg · Manager-controlled"/>}</div>
    {weekStart>clock.today&&<Help>Recruitment for this upcoming week is open. Daily kilogram entry begins on the first working day.</Help>}
    {!state.weeklyPluckerStart&&<Help tone="warning">The weekly plucker register migration is required. Ask the administrator to repair the database.</Help>}
    <Panel className="casual-daily-panel casual-screen-only"><div className="casual-layout"><nav className="casual-days" aria-label="Working days"><div className="casual-day-caption">WORKING DAYS</div>{dates.map((d,i)=>{const total=sumKg(rows.map(r=>r.daily[i]?.quantity??0));return <button type="button" key={d} className={`casual-day ${d===date?'selected':''}`} aria-pressed={d===date} onClick={()=>setSelectedDate(d)}><span><strong>{dayNames[i]}</strong><small>{prettyDate(d,{day:'numeric',month:'short'})}{Object.keys(draft[d]||{}).length?' · Unsaved':''}</small></span><span className="casual-day-count">{closure(state,d)?'Off':d>clock.today?'—':kgLabel(total)}</span></button>})}<div className="casual-off">Sunday · Off duty</div></nav>
      <div className="casual-day-content">{closed ? <Help>{dateText} · {closed}. No weighing or leaf report required.</Help> : <><div className="casual-recruit-head"><div><h2>{dateText}</h2><p className="muted">Enter the net field kilograms plucked by each worker.</p></div><Badge tone={dayLocked?'blue':dayEditable?'green':'neutral'}>{report?'Report created · locked':dayLocked?'Locked':dayEditable?'Entry open':'Read only'}</Badge></div>
      <Help>{report?'Final daily leaf report. Individual quantities and field total are locked; view the linked delivery in Tea & factory.':previousDelivery?'An earlier delivery already exists for this date. Its records are preserved and cannot be duplicated.':final?'Approved payroll is locked.':date>clock.today?'Future dates cannot accept actual kilograms.':!writable?'Read-only view. The clerk creates the final daily report.':'Enter all eligible pluckers’ kilograms, including 0 if none were plucked. Create report only after the last weighing. It locks this date and automatically creates the delivery.'}</Help>
      <div className="toolbar"><SearchInput value={search} onChange={setSearch} placeholder="Find PLC ID or name"/><span className="muted">{eligiblePeople.length-incomplete} of {eligiblePeople.length} entered · {incomplete} pending{dirty?' · Unsaved changes':''}</span></div>
      <form className="plucker-day-form" onSubmit={saveDay}>{visible.length?<div className="plucker-list"><div className="plucker-row plucker-row-header"><span>Worker ID</span><span>Full name</span><span>Field kilograms</span></div>{visible.map(p=>{const allowed=canEdit(p),entered=saved(p),before=date<(p.recruitedOn||weekStart),inputValue=before?'':value(p);return <div className={`plucker-row ${entered!==null&&!before?'plucker-recorded':''}`} key={p.id}><span className="casual-worker-id">{p.workerNo}</span><div className="casual-worker-name"><strong>{p.name}</strong></div><div className="plucker-kg-cell">{before?<span className="muted">Not recruited</span>:date>clock.today?<span className="muted">Upcoming</span>:<><div className="plucker-kg-input"><Input type="text" inputMode="decimal" aria-label={`Kilograms for ${p.workerNo} ${p.name} on ${date}`} aria-invalid={inputValue!==''&&!validKg(inputValue)} placeholder="—" value={inputValue} disabled={!allowed||busy} onChange={e=>edit(p,e.target.value)} autoComplete="off"/><span>kg</span></div>{inputValue!==''&&!validKg(inputValue)?<small className="plucker-error">Enter a non-negative number (up to 3 decimals).</small>:Object.hasOwn(dayDraft,p.id)?<small className="muted">Unsaved</small>:null}</>}</div></div>})}</div>:<Empty title={people.length?'No matching pluckers':'No pluckers recruited yet'} description={people.length?'Try another name or PLC ID.':'Create pluckers on the Recruitment page at any time.'}/>}
      {dayEditable&&people.some(eligible)&&<><div className="plucker-source"><Field label="Book / page reference (optional)"><Input maxLength={250} value={source[date]||''} onChange={e=>setSource(old=>({...old,[date]:e.target.value}))} placeholder="Supervisor’s plucking book, page…"/></Field><Button type="button" variant="secondary" disabled={busy||!people.some(p=>canEdit(p)&&value(p)==='')} onClick={fillZero}>Confirm all blank as 0</Button></div><div className="plucker-save"><div><span className="muted">Field total before submission</span><strong>{kgLabel(draftTotal)}</strong></div><div className="plucker-actions">{changed.length>0&&<Button type="button" variant="ghost" disabled={busy} onClick={()=>setDraft(old=>({...old,[date]:{}}))}>Discard changes</Button>}<Button type="submit" disabled={busy||!eligiblePeople.length||incomplete>0||changedInvalid}>{busy?'Creating…':'Create report'}</Button></div></div>{(changedInvalid||incomplete>0)&&<Help tone="warning">Complete every eligible plucker’s kilograms before creating the report. Blank is not zero.</Help>}</>}
      </form></>}</div></div></Panel>
    {report&&<Panel className="casual-summary"><div className="casual-recruit-head"><div><h2>Final daily leaf report</h2><p className="muted">{dateText} · Created by {report.createdByName} · {new Date(report.createdAt).toLocaleString('en-GB',{timeZone:'Africa/Kampala'})} EAT</p></div><Badge tone="green">Submitted · read only</Badge></div><div className="table-wrap"><table className="data-table"><thead><tr><th>Worker ID</th><th>Name</th><th className="numeric">Field kg</th></tr></thead><tbody>{report.rows.map(r=><tr key={r.workerId}><td>{r.workerNo}</td><td>{r.name}</td><td className="numeric">{number(r.kg,3)}</td></tr>)}</tbody><tfoot><tr><th colSpan={2}>Final field figure</th><th className="numeric">{kgLabel(report.totalKg)}</th></tr></tfoot></table></div>{report.source&&<p className="muted">Source: {report.source}</p>}<Help>The field figure is linked to the same date in Tea &amp; factory. Factory weight does not change this report or plucker wages.</Help></Panel>}
    <Panel className="casual-summary"><div className="casual-recruit-head"><div><h2>Weekly plucking sheet</h2><p className="muted">{weekLabel(weekStart)} · Saved individual field kilograms</p></div><Badge tone={final?'green':'amber'}>{final?'Approved':'Not yet approved'}</Badge></div><div className="table-wrap"><table className="data-table casual-summary-table"><thead><tr><th>Worker ID / Name</th>{dates.map((d,i)=><th key={d} className="numeric">{dayNames[i].slice(0,3)}<small>{prettyDate(d,{day:'numeric',month:'short'})}</small></th>)}<th className="numeric">Total kg</th>{canSeeWages&&<th className="numeric">Wages</th>}</tr></thead><tbody>{rows.map(r=><tr key={r.workerId}><th scope="row"><span className="casual-worker-id">{r.workerNo}</span><div>{r.name}</div></th>{r.daily.map(d=><td key={d.date} className="numeric">{d.status==='outside_week'?'Off':d.status==='not_recruited'?'N/R':d.quantity===null?'—':number(d.quantity,3)}</td>)}<td className="numeric"><strong>{number(r.quantity,3)}</strong></td>{canSeeWages&&<td className="numeric">{money(r.gross)}{r.missingRates>0&&<div className="muted">Rate needed</div>}</td>}</tr>)}</tbody>{rows.length>0&&<tfoot><tr><th>Field total</th>{dates.map((d,i)=><th className="numeric" key={d}>{closure(state,d)?'Off':d>clock.today?'—':number(sumKg(rows.map(r=>r.daily[i]?.quantity??0)),3)}</th>)}<th className="numeric">{number(weekKg,3)}</th>{canSeeWages&&<th className="numeric">{money(rows.reduce((sum,r)=>sum+r.gross,0))}</th>}</tr></tfoot>}</table></div>{!rows.length&&<p className="muted">No recruits in this week.</p>}<p className="muted">N/R = before recruitment · — = not entered or upcoming · 0 = confirmed no plucking. Wages use field kilograms and dated manager rates, not factory weights. Create a final daily report to transfer the field figure into deliveries.</p></Panel>
  </div>;
}
