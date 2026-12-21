'use client';

import { useMemo, useState } from 'react';
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { addDays, number, prettyDate } from '@/lib/format';
import { animalLabel, animalRegister, type Species } from '@/lib/animals';
import { approvedValue, curveData, sessionIndex, trend } from '@/lib/animal-production';
import type { LivestockEntry } from '@/lib/livestock';
import { Badge, Button, Empty, Field, Help, Input, Panel, Select } from './ui';

const colours = ['#246649','#bf6a24','#3e68a5','#984f85','#178286','#805c31','#5e50ad','#7c9226'];
const day = (s: string) => prettyDate(s,{ day:'numeric',month:'short' });
const show = (v: number | null) => v == null ? '—' : number(v,3);

export function AnimalAnalytics({ entries, today, initial }: { entries: LivestockEntry[]; today: string; initial: string }) {
  const [species,setSpecies] = useState<Species>(() => animalRegister(entries).find(a => a.id === initial)?.species || 'cattle');
  const [selected,setSelected] = useState<string[]>(initial ? [initial] : []);
  const [mode,setMode] = useState('compare');
  const [range,setRange] = useState('30');
  const [from,setFrom] = useState(addDays(today,-29));
  const [to,setTo] = useState(today);
  const milk = species === 'cattle', unit = milk ? ' L' : ' eggs';
  const start = range === 'custom' ? from : addDays(today,1-Number(range));
  const end = range === 'custom' ? to : today;
  const valid = !!start && !!end && start <= end && end <= today && start >= '1900-01-01' && addDays(start,365) >= end;
  const { rows, producers } = useMemo(() => valid ? curveData(entries,species,start,end) : { rows:[], producers:[] },
    [valid, entries,species,start,end]);
  const sessions = sessionIndex(entries);
  const focus = selected.length ? producers.filter(a => selected.includes(a.id)) : producers;
  const single = focus[0];
  const split = mode === 'sessions';
  const herd = mode === 'herd';
  const lines = herd ? [{ key:'total', label: milk ? 'Whole herd' : 'All batches' }] : split ?
    [{key:'morning',label:'Morning'},{key:'evening',label:'Evening'}] : focus.map(a => ({ key:a.id, label:animalLabel(a) }));
  const moving = !split && (herd || focus.length === 1);
  const points = rows.map((r,i) => {
    const pair = single && sessions(r.date,single.id);
    const week = moving && i >= 6 ? rows.slice(i-6,i+1).map(day => herd ? day.herd : day.values[single.id]) : [];
    const average = week.length === 7 && week.every(v => v != null) ? week.reduce<number>((n,v) => n + (v ?? 0),0) / 7 : null;
    return { date:r.date, average, total:r.herd, ...r.values, morning:approvedValue(pair?.morning), evening:approvedValue(pair?.evening) };
  });
  const allStats = producers.map(a => ({ a, ...trend(rows.map(r => r.values[a.id] ?? null)) }));
  const visibleStats = allStats.filter(s => herd || (split ? s.a.id === single?.id : focus.includes(s.a)));
  const hasPoints = herd ? rows.some(r => r.herd != null) : split ? points.some(p => p.morning != null || p.evening != null)
    : visibleStats.some(s => s.count);
  return <div className="stack">
    <Panel className="panel-pad stack">
      <div className="heading-actions">
        <Field label="Production"><Select value={species} onChange={e => {
          setSpecies(e.target.value as Species); setSelected([]); setMode('compare');
        }}><option value="cattle">Milk · litres</option><option value="birds">Eggs · count</option></Select></Field>
        <Field label="Chart"><Select value={mode} onChange={e => setMode(e.target.value)}>
          <option value="compare">{milk ? 'Compare cows' : 'Compare batches'}</option>
          {milk && <option value="sessions">Morning vs evening</option>}
          <option value="herd">{milk ? 'Whole herd' : 'All batches combined'}</option>
        </Select></Field>
        <Field label="Period"><Select value={range} onChange={e => setRange(e.target.value)}>
          {[7,30,90].map(n => <option key={n} value={n}>Last {n} days</option>)}<option value="custom">Custom dates</option>
        </Select></Field>
        {range === 'custom' && <>
          <Field label="From"><Input type="date" value={from} max={to} onChange={e => setFrom(e.target.value)}/></Field>
          <Field label="Through"><Input type="date" value={to} max={today} min={from} onChange={e => setTo(e.target.value)}/></Field>
        </>}
      </div>
      {!valid ? <Help>Choose a valid period of up to 366 days ending today or earlier.</Help> : <>
        {!herd && (split ? <Field label="Cow"><Select value={single?.id || ''} onChange={e => setSelected([e.target.value])}>
          {producers.map(a => <option key={a.id} value={a.id}>{animalLabel(a)}</option>)}</Select></Field> :
          <div className="heading-actions"><Button variant={selected.length ? 'secondary' : 'primary'} onClick={() => setSelected([])}>All</Button>
            {producers.map(a => <button className={'btn btn-' + (selected.includes(a.id) ? 'primary' : 'secondary')} key={a.id}
              aria-pressed={selected.includes(a.id)} onClick={() => setSelected(ids => ids.includes(a.id) ? ids.filter(id => id !== a.id) : [...ids,a.id])}>{animalLabel(a)}</button>)}
          </div>)}
        <div><h2>{milk ? 'Milk yield' : 'Egg production'} · {day(start)} – {prettyDate(end)}</h2>
          <p className="muted">{split ? 'Each session appears once approved.' : milk ? 'Both sessions must be approved for a daily total.' : 'Approved daily egg counts.'}
            {herd && ' All active producers must have complete records.'} Gaps indicate missing or incomplete data.</p></div>
        {hasPoints ? <div style={{ width:'100%', height:340, minWidth:0 }}>
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={points} margin={{left:0,right:16,top:12,bottom:8}}>
              <CartesianGrid vertical={false} stroke="#e1e8df" strokeDasharray="4 4"/>
              <XAxis dataKey="date" tickFormatter={day} minTickGap={22} tick={{fontSize:12}} axisLine={false} tickLine={false}/>
              <YAxis width={54} tick={{fontSize:12}} axisLine={false} tickLine={false} allowDecimals={milk}/>
              <Tooltip labelFormatter={label => prettyDate(String(label))} formatter={value => number(Number(value),3) + unit}/>
              <Legend wrapperStyle={{fontSize:13}}/>
              {lines.map((l,i) => <Line key={l.key} dataKey={l.key} name={l.label} stroke={colours[i % colours.length]}
                strokeWidth={2.5} type="monotone" dot={{r:2.5}} activeDot={{r:5}} connectNulls={false} isAnimationActive={false}/>)}
              {points.some(p => p.average != null) && <Line dataKey="average" name="7-day average" stroke="#b06016"
                strokeWidth={2} strokeDasharray="5 4" dot={false} connectNulls={false} isAnimationActive={false}/>}
            </LineChart>
          </ResponsiveContainer>
        </div> : <Empty title="No approved points to plot" description="Check production records, selected animals or the date range."/>}
      </>}
    </Panel>
    {visibleStats.length > 0 && <Panel>
      <div className="panel-header"><div><h2>Daily performance</h2>
        <p>Latest complete day compared with the previous calendar day. A decline of 20% or more against seven complete prior days is flagged.</p></div></div>
      <div className="table-wrap"><table className="data-table"><thead><tr><th>{milk ? 'Cow' : 'Batch'}</th><th>Latest</th><th>Change</th>
        <th>Daily average</th><th>Complete days</th><th>Period total</th></tr></thead>
        <tbody>{visibleStats.map(s => <tr key={s.a.id}><td><Button variant="ghost" onClick={() => {setSelected([s.a.id]); setMode('compare');}}>{animalLabel(s.a)}</Button></td>
          <td>{s.last == null ? '—' : <>{show(s.last)}{unit}<small>{prettyDate(rows[s.lastIndex].date)}</small></>}</td>
          <td><Badge tone={s.delta == null || s.delta === 0 ? 'neutral' : s.delta > 0 ? 'green' : 'red'}>
            {s.delta == null ? 'No comparison' : s.delta === 0 ? 'Stable' : (s.delta > 0 ? '↑ +' : '↓ ') + show(s.delta) + unit}</Badge>
            {s.falling && <div><Badge tone="amber">Below 7-day average by ≥20%</Badge></div>}</td>
          <td>{show(s.mean)}</td><td>{s.count}</td><td>{s.count ? show(s.sum) + unit : '—'}</td></tr>)}</tbody>
      </table></div>
    </Panel>}
  </div>;
}
