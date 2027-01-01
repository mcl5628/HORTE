'use client';

import { readWeighingDraft, writeWeighingDraft, type WeighingDraft } from '@/lib/weighing-draft';
import { closure } from '@/lib/work-calendar';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { addDays, exportCSV, hasRole, money, mondayOf, number, prettyDate, weekDates, weekLabel } from '@/lib/format';
import { casualClock } from '@/lib/casual-register';
import { morningWeighingZeros } from '@/lib/morning-pluckers';
import { isWeeklyPlucker, pluckerDayEditable, pluckerRecruitmentWeek } from '@/lib/plucker-register';
import { calculatePayroll, getWeek } from '@/lib/domain';
import { RegisterRate } from './register-rate';
import type { PageProps, Person } from '@/lib/types';
import { Badge, Button, Empty, Field, Help, Input, PageHeading, Panel, SearchInput, Stat } from './ui';

const dayNames = ['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
const kgLabel = (v: number) => `${number(v,3)} kg`;
const sumKg = (values: number[]) => values.reduce((sum,v)=>sum+Math.round(v*1000),0)/1000;
const validKg = (v: string) => /^\d+(?:\.\d{1,3})?$/.test(v.trim()) && Number.isFinite(Number(v)) && Number(v) <= 1_000_000_000_000;

export function WeeklyPluckerRegister(props: PageProps) {

  // Explicit draft/attention targets keep their original week until Current register is chosen.
  const [follow,setFollow]=useState(() => !props.initialRecordWeek);
  const {actor,weekStart}=props;
  return <WeekSheet key={JSON.stringify([actor.online, actor.id, actor.roles, weekStart])} {...props} follow={follow} setFollow={setFollow}/>;
}

function WeekSheet(props: PageProps & {follow:boolean; setFollow:(value:boolean)=>void}) {
  const {state,actor,dispatch,busy,notify,weekStart,setWeekStart,selectedDate,setSelectedDate,follow,setFollow}=props;
  const [now,setNow]=useState(()=>new Date());
  const [search,setSearch]=useState('');
  useEffect(()=>{const timer=window.setInterval(()=>setNow(new Date()),15000);return()=>window.clearInterval(timer)},[]);
  const clock=casualClock(now), currentWeek=addDays(mondayOf(clock.today),clock.day===0?7:0);
  const maxWeek=pluckerRecruitmentWeek(state,now)>currentWeek?pluckerRecruitmentWeek(state,now):currentWeek;
  const dates=weekDates(weekStart), date=dates.includes(selectedDate)?selectedDate:dates.includes(clock.today)?clock.today:dates[0];
  const writable=hasRole(actor,'clerk'), canSeeWages=hasRole(actor,'clerk','manager','director');
  const final=!!getWeek(state,weekStart).final;
  const [drafts,setDrafts]=useState(() => {
    const days: Record<string, ReturnType<typeof readWeighingDraft>> = {};
    if (writable) for (const d of dates) days[d]=readWeighingDraft(actor,d);
    return days;
  });
  const submitted=(d:string)=>final || state.dailyPluckingReports?.some(r=>r.date===d) || state.deliveries.some(r=>r.date===d);
  const hasDraft=(d:string)=>!!drafts[d] && !submitted(d) && !closure(state,d);
  const dirty=dates.some(hasDraft);
  const temporary=dates.some(d=>hasDraft(d) && drafts[d]?.temporary);
  // A report completed elsewhere takes precedence over an unfinished local copy.
  useEffect(()=>{
    if (!writable) return;
    for (const d of weekDates(weekStart)) {
      if (drafts[d] && (final || state.dailyPluckingReports?.some(r=>r.date===d) || state.deliveries.some(r=>r.date===d))) {
        writeWeighingDraft(actor,d,null);
      }
    }
  },[actor, drafts, final, state.dailyPluckingReports, state.deliveries, weekStart, writable]);
  useEffect(()=>{if(follow&&weekStart<currentWeek&&!dirty) setWeekStart(currentWeek)},[follow,currentWeek,weekStart,dirty,setWeekStart]);
  useEffect(()=>{if(!temporary)return;const warn=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=''};window.addEventListener('beforeunload',warn);return()=>window.removeEventListener('beforeunload',warn)},[temporary]);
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
  const morningZeros=useMemo(()=>dayLocked ? new Set<string>() : morningWeighingZeros(state,date),[state,date,dayLocked]);
  const automaticZero=(p:Person)=>eligible(p)&&saved(p)===null&&morningZeros.has(p.id);
  const initialValue=(p:Person)=>automaticZero(p)?'0':String(saved(p)??'');
  const draft=hasDraft(date) ? drafts[date]?.draft : undefined;
  const dayDraft: Record<string,string> = {};
  for (const p of people) {
    if (draft && eligible(p) && Object.hasOwn(draft.weights,p.id)) {
      const weight=draft.weights[p.id];
      if (automaticZero(p) && (weight.trim()==='' || weight==='0')) continue;
      dayDraft[p.id]=weight;
    }
  }
  const value=(p:Person)=>dayDraft[p.id]??initialValue(p);
  const changed=Object.entries(dayDraft);
  const changedInvalid=changed.some(([id,v])=>!validKg(v)||!people.some(p=>p.id===id&&canEdit(p)));
  const draftTotal=sumKg(people.filter(eligible).map(p=>validKg(value(p))?Number(value(p)):0));
  const dayCount=people.filter(p=>eligible(p)&&saved(p)!==null).length;
  const weekKg=sumKg(rows.map(r=>r.quantity));
  const eligiblePeople=people.filter(eligible);
  const autoCount=eligiblePeople.filter(p=>automaticZero(p)&&!Object.hasOwn(dayDraft,p.id)).length;
  const overrides=eligiblePeople.filter(p=>automaticZero(p)&&Number(value(p))>0);
  const incomplete=eligiblePeople.filter(p=>!validKg(value(p))).length;
  const visible=people.filter(p=>(date>clock.today || eligible(p)) && `${p.workerNo} ${p.name}`.toLowerCase().includes(search.trim().toLowerCase()));
  const dateText=prettyDate(date,{weekday:'long',day:'numeric',month:'short'});
  const visibleBlanks=visible.filter(p=>canEdit(p)&&value(p)==='');
  function switchWeek(week:string){setFollow(week===currentWeek);setWeekStart(week);setSearch('')}
  function updateDraft(weights: WeighingDraft['weights'], source: string) {
    const next=Object.keys(weights).length || source ? {weights,source} : null;
    const persisted=writeWeighingDraft(actor,date,next);
    setDrafts(old=>({...old,[date]:next ? {draft:next,temporary:!persisted} : undefined}));
    if (!next && !persisted) notify('Could not remove this draft from browser storage. Check the register when you reopen it.', 'error');
  }
  function edit(p:Person,v:string){
    const changes={...dayDraft};
    if(v===initialValue(p) || (v==='' && automaticZero(p))) delete changes[p.id];
    else changes[p.id]=v;
    updateDraft(changes,draft?.source??'');
  }
  function discard(){
    if(window.confirm(`Discard all draft kilograms and the book reference for ${dateText}, including hidden workers?`)) updateDraft({},'');
  }
  async function saveDay(e:FormEvent){
    e.preventDefault();
    if(!writable||dayLocked||!eligiblePeople.length||incomplete||changedInvalid||busy)return;
    const review=overrides.length ? `Check positive weights for ${overrides.map(p=>p.workerNo).join(', ')} marked absent in the morning.\n\n` : '';
    if(!window.confirm(review+`Create the final leaf report for ${dateText} (${kgLabel(draftTotal)}, ${eligiblePeople.length} workers, ${eligiblePeople.filter(p=>Number(value(p))===0).length} at zero)? All individual kilograms and the field figure will be locked. ${draftTotal===0?'No factory receipt is required.':'A delivery will be generated automatically.'}`))return;
    if(await dispatch('plucker.createReport',{weekStart,date,source:draft?.source??'',entries:eligiblePeople.map(p=>({personId:p.id,kg:Number(value(p))}))})){
      updateDraft({},'');notify(`${dateText}: final leaf report created. ${draftTotal===0?'No factory receipt is required.':'The field figure is now in Tea & factory.'}`);
    }
  }
  function fillZero(){
    if (busy || !visibleBlanks.length) return;
    if (!window.confirm(`Set ${visibleBlanks.length} visible blank entr${visibleBlanks.length===1?'y':'ies'} to 0 kg for ${dateText}? Hidden workers will stay unchanged.`)) return;
    const changes={...dayDraft};
    for (const p of visibleBlanks) changes[p.id]='0';
    updateDraft(changes,draft?.source??'');
  }
  function download(){exportCSV(`HORTE-pluckers-${weekStart}.csv`,[['Week beginning','Worker ID','Full name','Recruited on',...dates,'Total kg',...(canSeeWages?['Earned UGX']:[])],...rows.map(r=>[weekStart,r.workerNo,r.name,people.find(p=>p.id===r.workerId)?.recruitedOn,...r.daily.map(d=>d.status==='outside_week'?'Off':d.status==='not_recruited'?'Not recruited':d.quantity===null?'Pending':d.quantity),r.quantity,...(canSeeWages?[r.gross]:[])])])}
  const dayEditable=writable&&!dayLocked&&date<=clock.today&&!!state.weeklyPluckerStart;
  return <div className="stack weekly-casual-register weekly-plucker-register">
    <PageHeading eyebrow="TEA OPERATIONS · DAILY WEIGHING" title="Tea pluckers register" description="Morning absences fill in 0 kg. Check the weights and create the final leaf report after the last weighing."><Button variant="secondary" disabled={!rows.length||dirty} onClick={download}>Export weekly sheet</Button><Button variant="secondary" disabled={dirty} onClick={()=>window.print()}>Print register</Button></PageHeading>
    <div className="toolbar casual-week-toolbar" style={{justifyContent:'space-between'}}><div className="toolbar"><Button variant="secondary" aria-label="Previous week" onClick={()=>switchWeek(addDays(weekStart,-7))}>‹</Button><strong>{weekLabel(weekStart)}</strong><Button variant="secondary" aria-label="Next week" disabled={weekStart>=maxWeek} onClick={()=>switchWeek(addDays(weekStart,7))}>›</Button><Button variant="ghost" onClick={()=>switchWeek(currentWeek)}>Current register</Button></div><div className="casual-clock"><span>Uganda time</span><strong>{clock.localTime.slice(0,5)}</strong><Badge tone={final?'blue':'neutral'}>{final?'Approved · locked':'Daily weighing'}</Badge></div></div>
    <div className="stat-grid casual-stats"><Stat label="Recruited this week" value={people.length} note="Weekly PLC IDs"/><Stat label="Daily field figure" value={report?kgLabel(report.totalKg):'Not finalised'} note={report?`${dateText} · Locked report`:`${dateText} · ${dayCount} previously saved`}/><Stat label="Weekly field kilograms" value={kgLabel(weekKg)} note="From saved entries"/>{canSeeWages&&<RegisterRate state={state} team="tea_pluckers" weekStart={weekStart} date={date}/>}</div>
    {weekStart>clock.today&&<Help>Recruitment for this upcoming week is open. Daily kilogram entry begins on the first working day.</Help>}
    {!state.weeklyPluckerStart&&<Help tone="warning">The weekly plucker register migration is required. Ask the administrator to repair the database.</Help>}
    <Panel className="casual-daily-panel casual-screen-only"><div className="casual-layout"><nav className="casual-days" aria-label="Working days"><div className="casual-day-caption">WORKING DAYS</div>{dates.map((d,i)=>{const total=sumKg(rows.map(r=>r.daily[i]?.quantity??0));return <button type="button" key={d} className={`casual-day ${d===date?'selected':''}`} aria-pressed={d===date} onClick={()=>setSelectedDate(d)}><span><strong>{dayNames[i]}</strong><small>{prettyDate(d,{day:'numeric',month:'short'})}{hasDraft(d)?' · Draft':''}</small></span><span className="casual-day-count">{closure(state,d)?'Off':d>clock.today?'—':kgLabel(total)}</span></button>})}<div className="casual-off">Sunday · Off duty</div></nav>
      <div className="casual-day-content">{closed ? <Help>{dateText} · {closed}. No weighing or leaf report required.</Help> : <><div className="casual-recruit-head"><div><h2>{dateText}</h2><p className="muted">Enter the net field kilograms plucked by each worker.</p></div><Badge tone={dayLocked?'blue':dayEditable?'green':'neutral'}>{report?'Report created · locked':dayLocked?'Locked':dayEditable?'Entry open':'Read only'}</Badge></div>
      <Help>{report?(report.totalKg===0?'Final report locked at 0 kg. No factory receipt is required.':'Final daily leaf report. Individual quantities and field total are locked. View the linked delivery in Tea & factory.'):previousDelivery?'An earlier delivery already exists for this date. Its records are preserved and cannot be duplicated.':final?'Approved payroll is locked.':date>clock.today?'Future dates cannot accept actual kilograms.':!writable?'Read-only view. The clerk creates the final daily report.':'Enter the remaining weights, including 0 when a present plucker collected no leaf. Creating the report locks the day. Only positive field totals require a factory receipt.'}</Help>
      <div className="toolbar"><SearchInput value={search} onChange={setSearch} placeholder="Find PLC ID or name"/><span className="muted">{eligiblePeople.length-incomplete} of {eligiblePeople.length} entered · {incomplete} pending{draft&&!drafts[date]?.temporary?' · Draft saved in this browser':''}</span></div>
      {autoCount>0&&<Help>{autoCount} of {eligiblePeople.length} pluckers automatically entered at 0 kg from morning attendance. {writable && 'Change a zero only if the weighing book shows an actual weight.'}</Help>}
      {overrides.length>0&&<Help tone="warning">Verify positive weights for pluckers marked absent in the morning. Check {overrides.map(p=>p.workerNo).join(', ')} before submitting.</Help>}
      {temporary&&<Help tone="warning">Browser storage is unavailable. Drafts kept in memory can be lost on reload or logout. Keep a copy of your entries.</Help>}
      <form className="plucker-day-form" onSubmit={saveDay}>{visible.length?<div className="plucker-list"><div className="plucker-row plucker-row-header"><span>Worker ID</span><span>Full name</span><span>Field kilograms</span></div>{visible.map(p=>{const allowed=canEdit(p),entered=saved(p),before=date<(p.recruitedOn||weekStart),inputValue=before?'':value(p);return <div className={`plucker-row ${entered!==null&&!before?'plucker-recorded':''}`} key={p.id}><span className="casual-worker-id">{p.workerNo}</span><div className="casual-worker-name"><strong>{p.name}</strong></div><div className="plucker-kg-cell">{before?<span className="muted">Not recruited</span>:date>clock.today?<span className="muted">Upcoming</span>:<><div className="plucker-kg-input"><Input type="text" inputMode="decimal" aria-label={`Kilograms for ${p.workerNo} ${p.name} on ${date}`} aria-invalid={inputValue!==''&&!validKg(inputValue)} placeholder="—" value={inputValue} disabled={!allowed||busy} onFocus={e=>{if(automaticZero(p)&&inputValue==='0')e.target.select()}} onChange={e=>edit(p,e.target.value)} autoComplete="off"/><span>kg</span></div>{inputValue!==''&&!validKg(inputValue)?<small className="plucker-error">Enter a non-negative number (up to 3 decimals).</small>:Object.hasOwn(dayDraft,p.id)?<small className="muted">Draft</small>:automaticZero(p)?<small className="muted">Absent · Auto 0 kg</small>:null}</>}</div></div>})}</div>:<Empty title={people.length?'No matching pluckers':'No pluckers recruited yet'} description={people.length?'Try another name or PLC ID.':'Create pluckers on the Recruitment page at any time.'}/>}
      {dayEditable&&people.some(eligible)&&<><div className="plucker-source"><Field label="Book / page reference (optional)"><Input maxLength={250} disabled={busy} value={draft?.source??''} onChange={e=>updateDraft(dayDraft,e.target.value)} placeholder="Supervisor’s plucking book, page…"/></Field><Button type="button" variant="secondary" disabled={busy||!visibleBlanks.length} onClick={fillZero}>Set visible blanks to 0 ({visibleBlanks.length})</Button></div><div className="plucker-save"><div><span className="muted">Field total before submission</span><strong>{kgLabel(draftTotal)}</strong></div><div className="plucker-actions">{draft&&<Button type="button" variant="ghost" disabled={busy} onClick={discard}>Discard draft</Button>}<Button type="submit" disabled={busy||!eligiblePeople.length||incomplete>0||changedInvalid}>{busy?'Creating…':'Create report'}</Button></div></div>{(changedInvalid||incomplete>0)&&<Help tone="warning">Complete every eligible plucker’s kilograms before creating the report. Blank is not zero.</Help>}</>}
      </form></>}</div></div></Panel>
    {report&&<Panel className="casual-summary"><div className="casual-recruit-head"><div><h2>Final daily leaf report</h2><p className="muted">{dateText} · Created by {report.createdByName} · {new Date(report.createdAt).toLocaleString('en-GB',{timeZone:'Africa/Kampala'})} EAT</p></div><Badge tone="green">Submitted · read only</Badge></div><div className="table-wrap"><table className="data-table"><thead><tr><th>Worker ID</th><th>Name</th><th className="numeric">Field kg</th></tr></thead><tbody>{report.rows.map(r=><tr key={r.workerId}><td>{r.workerNo}</td><td>{r.name}</td><td className="numeric">{number(r.kg,3)}</td></tr>)}</tbody><tfoot><tr><th colSpan={2}>Final field figure</th><th className="numeric">{kgLabel(report.totalKg)}</th></tr></tfoot></table></div>{report.source&&<p className="muted">Source: {report.source}</p>}<Help>{report.totalKg===0?'No leaf was dispatched. No factory weight is expected.':'The field figure is linked to the same date in Tea & factory. Factory weight does not change this report or plucker wages.'}</Help></Panel>}
    <Panel className="casual-summary"><div className="casual-recruit-head"><div><h2>Weekly plucking sheet</h2><p className="muted">{weekLabel(weekStart)} · Saved individual field kilograms</p></div><Badge tone={final?'green':'amber'}>{final?'Approved':'Not yet approved'}</Badge></div><div className="table-wrap"><table className="data-table casual-summary-table"><thead><tr><th>Worker ID / Name</th>{dates.map((d,i)=><th key={d} className="numeric">{dayNames[i].slice(0,3)}<small>{prettyDate(d,{day:'numeric',month:'short'})}</small></th>)}<th className="numeric">Total kg</th>{canSeeWages&&<th className="numeric">Wages</th>}</tr></thead><tbody>{rows.map(r=><tr key={r.workerId}><th scope="row"><span className="casual-worker-id">{r.workerNo}</span><div>{r.name}</div></th>{r.daily.map(d=><td key={d.date} className="numeric">{d.status==='outside_week'?'Off':d.status==='not_recruited'?'N/R':d.quantity===null?'—':number(d.quantity,3)}</td>)}<td className="numeric"><strong>{number(r.quantity,3)}</strong></td>{canSeeWages&&<td className="numeric">{money(r.gross)}{r.missingRates>0&&<div className="muted">Rate needed</div>}</td>}</tr>)}</tbody>{rows.length>0&&<tfoot><tr><th>Field total</th>{dates.map((d,i)=><th className="numeric" key={d}>{closure(state,d)?'Off':d>clock.today?'—':number(sumKg(rows.map(r=>r.daily[i]?.quantity??0)),3)}</th>)}<th className="numeric">{number(weekKg,3)}</th>{canSeeWages&&<th className="numeric">{money(rows.reduce((sum,r)=>sum+r.gross,0))}</th>}</tr></tfoot>}</table></div>{!rows.length&&<p className="muted">No recruits in this week.</p>}<p className="muted">N/R = before recruitment · — = not entered or upcoming · 0 = confirmed no plucking. Wages use field kilograms and dated manager rates, not factory weights. Create a final daily report to transfer the field figure into deliveries.</p></Panel>
  </div>;
}
