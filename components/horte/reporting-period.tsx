'use client';

import { useState } from 'react';
import { CalendarDays } from 'lucide-react';
import { analyticsRange } from '@/lib/analytics';
import { addDays, mondayOf, prettyDate } from '@/lib/format';
import { Button, Field, Input } from './ui';

const presetDays={'7d':7,'30d':30,'90d':90} as const;
type Preset=keyof typeof presetDays|'year';
const shortcuts: [Preset,string][] = [['7d','7 days'],['30d','30 days'],['90d','90 days'],['year','This year']];

export type CustomPeriod = {from:string; to:string; preset?:Preset};
export function ReportingPeriod({today, week, range, setRange}: {
  today: string;
  week: {from:string; to:string};
  range: CustomPeriod | null;
  setRange: (range: CustomPeriod | null) => void;
}) {
  const [custom,setCustom]=useState(!!range);
  const {from,to}=range ?? week;
  const [draftFrom,setDraftFrom]=useState(from),[draftTo,setDraftTo]=useState(to);
  const [error,setError]=useState('');
  const selectedPeriod=prettyDate(from)+' – '+prettyDate(to);
  function showWeek(){
    setCustom(false);setRange(null);setError('');
    setDraftFrom(week.from);setDraftTo(week.to);
  }
  function choose(preset:Preset){
    const start=preset==='year'?`${today.slice(0,4)}-01-01`:addDays(today,1-presetDays[preset]);
    setRange({from:start,to:today,preset});setDraftFrom(start);setDraftTo(today);setError('');
  }
  function applyRange(){
    try {
      analyticsRange(draftFrom,draftTo);
      if(draftTo>today)throw new Error('The reporting period cannot end in the future.');
      setRange({from:draftFrom,to:draftTo});setError('');
    } catch(e){setError(e instanceof Error?e.message:'Invalid reporting period.');}
  }
  return (
    <section className="analytics-filter" aria-label="Reporting period">
      <div className="analytics-filter-top">
        <div className="analytics-period-label">
          <CalendarDays size={20} aria-hidden="true"/>
          <div><strong>Reporting period</strong><small aria-live="polite">{selectedPeriod} · Uganda time</small></div>
        </div>
        <div className="analytics-period-switch" role="group" aria-label="Period options">
          <button type="button" className={`analytics-preset ${!custom?'active':''}`} aria-pressed={!custom} onClick={showWeek}>
            {week.from===mondayOf(today)?'This week':'Selected week'}
          </button>
          <button type="button" className={`analytics-preset ${custom?'active':''}`} aria-pressed={custom}
            aria-expanded={custom} aria-controls="analytics-ranges" onClick={()=>setCustom(true)}>Custom period</button>
        </div>
      </div>
      <div id="analytics-ranges" hidden={!custom}>
        <div className="analytics-preset-row" role="group" aria-label="Quick ranges">
          {shortcuts.map(([id,label])=><button key={id} type="button"
            className={`analytics-preset ${range?.preset===id?'active':''}`} aria-pressed={range?.preset===id}
            onClick={()=>choose(id)}>{label}</button>)}
        </div>
        <form className="analytics-custom" onSubmit={e=>{e.preventDefault();applyRange();}} noValidate>
          <Field label="Start date"><Input type="date" value={draftFrom} max={today} onChange={e=>setDraftFrom(e.target.value)}/></Field>
          <Field label="End date"><Input type="date" value={draftTo} max={today} onChange={e=>setDraftTo(e.target.value)}/></Field>
          <Button type="submit">Apply dates</Button>
        </form>
        {error&&<p className="analytics-error" role="alert">{error}</p>}
      </div>
    </section>
  );
}
