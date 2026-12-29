'use client';

import { useEffect, useMemo, useState } from 'react';
import { Archive, ArrowUpRight, CalendarDays, ClipboardCheck, FolderOpen, History } from 'lucide-react';
import type { PageProps } from '@/lib/types';
import { DRAFT_KIND_LABELS, previousWeekDrafts, type DraftKind, type DraftTarget } from '@/lib/drafts';
import { currentWorkWeek } from '@/lib/work-weeks';
import { money, number, prettyDate, todayKampala } from '@/lib/format';
import { Badge, Button, Empty, Help, PageHeading, Panel, SearchInput, Select, Stat } from './ui';

export function DraftsPage({ state, actor, busy, initialRecordWeek, onNavigate }: PageProps & { onNavigate: (view:string,target?:DraftTarget)=>void }) {
  const [today,setToday] = useState(todayKampala);
  const [search,setSearch] = useState('');
  const [week,setWeek] = useState(initialRecordWeek && initialRecordWeek < currentWorkWeek() ? initialRecordWeek : 'all');
  const [kind,setKind] = useState<DraftKind|'all'>('all');
  useEffect(()=>{
    const update=()=>setToday(todayKampala());
    const timer=window.setInterval(update,30000);
    window.addEventListener('focus',update);
    document.addEventListener('visibilitychange',update);
    return()=>{window.clearInterval(timer);window.removeEventListener('focus',update);document.removeEventListener('visibilitychange',update);};
  },[]);
  const drafts=useMemo(()=>previousWeekDrafts(state,actor,new Date(`${today}T12:00:00+03:00`)),[state,actor,today]);
  const weeks=[...new Set(drafts.map(draft=>draft.weekStart))].sort().reverse();
  const query=search.trim().toLowerCase();
  const shown=drafts.filter(draft=>(week==='all'||draft.weekStart===week)&&(kind==='all'||draft.kind===kind)&&`${draft.title} ${draft.detail} ${draft.weekStart} ${draft.date||''} ${draft.status}`.toLowerCase().includes(query));
  const shownWeeks=[...new Set(shown.map(draft=>draft.weekStart))].sort().reverse();
  const awaiting=drafts.filter(draft=>draft.status==='Awaiting approval').length;
  const readonly=actor.roles.includes('director')&&!actor.roles.some(role=>role==='manager'||role==='clerk');

  return <div className="stack weekly-drafts-page">
    <PageHeading eyebrow="MANAGEMENT" title="Previous-week drafts" description="Unfinished work kept with its original week, ready to complete separately."><Badge tone="blue"><History size={14}/>&nbsp;Earlier weeks</Badge></PageHeading>
    <div className="stat-grid draft-stat-grid"><Stat label="Retained drafts" value={drafts.length} note="Unapproved or unfinished activities" icon={<Archive/>}/><Stat label="Earlier weeks" value={weeks.length} note="Each week keeps its own work" icon={<CalendarDays/>}/><Stat label="Awaiting approval" value={awaiting} note="Manager or director review" icon={<ClipboardCheck/>}/></div>
    <Help>These items keep their original dates, source records and approval history. They are separate from this week’s approval queue and countdowns. Open an item to complete it in its original week.{readonly?' The director reviews livestock handovers and sale reversals. The assigned clerk or manager completes other work.':''}</Help>
    <Panel className="draft-filter-panel"><div className="toolbar"><SearchInput value={search} onChange={setSearch} placeholder="Search earlier drafts or original dates"/><div className="toolbar-group"><Select aria-label="Draft work week" value={week} onChange={event=>setWeek(event.target.value)}><option value="all">All earlier weeks</option>{weeks.map(value=><option key={value} value={value}>Week of {prettyDate(value)}</option>)}{week!=='all'&&!weeks.includes(week)&&<option value={week}>Week of {prettyDate(week)}</option>}</Select><Select aria-label="Draft activity type" value={kind} onChange={event=>setKind(event.target.value as DraftKind|'all')}><option value="all">All activities</option>{Object.entries(DRAFT_KIND_LABELS).map(([value,label])=><option key={value} value={value}>{label}</option>)}</Select></div></div></Panel>
    {!shown.length?<Panel><Empty title={drafts.length?'No drafts match this view':'No previous-week drafts'} description={drafts.length?'Choose another week or activity, or clear the search.':'Earlier unfinished records will appear here automatically when a new week begins. Completed approvals remain in their original ledgers.'}/></Panel>:shownWeeks.map(weekStart=><Panel key={weekStart} className="draft-week-panel"><div className="panel-header"><div><h2>Week of {prettyDate(weekStart)}</h2><p>Original work period · complete these records separately</p></div><Badge>{shown.filter(draft=>draft.weekStart===weekStart).length} drafts</Badge></div><div className="draft-record-list">{shown.filter(draft=>draft.weekStart===weekStart).map(draft=><article key={draft.id} className="draft-record"><div className="draft-record-main"><div className="draft-record-kicker"><span>{DRAFT_KIND_LABELS[draft.kind]}</span>{draft.date&&<span>{prettyDate(draft.date)}</span>}</div><h3>{draft.title}</h3><p>{draft.detail}</p><div className="draft-record-values"><Badge tone={draft.status==='Needs correction'?'amber':'neutral'}>{draft.status}</Badge>{draft.quantityKg!==undefined&&<span>{number(draft.quantityKg,3)} kg</span>}{draft.amount!==undefined&&<span>{money(draft.amount)}{draft.kind==='payroll'?' · provisional':draft.kind==='requisition'?' · submitted request':''}</span>}</div></div><Button variant="secondary" disabled={busy} onClick={()=>onNavigate(draft.view,draft.target)} aria-label={`Open ${draft.title} from week of ${weekStart}`}><FolderOpen size={16}/>Open record<ArrowUpRight size={15}/></Button></article>)}</div></Panel>)}
    <p className="draft-footer">Approving a draft updates its original record. Approved stock balances and genuine unpaid wages remain part of the estate’s accounts. Earlier records are never copied into this week automatically.</p>
  </div>;
}
