'use client';

import { useMemo, useState } from 'react';
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { number, prettyDate } from '@/lib/format';
import { animalLabel, animalRegister, eggIntervals, sessionNames, type Species } from '@/lib/animals';
import { approvedValue, curveData, sessionIndex, trend } from '@/lib/animal-production';
import type { LivestockEntry } from '@/lib/livestock';
import { eggLabel } from '@/lib/eggs';
import { Badge, Button, Empty, Field, Panel, Select } from './ui';

const colours = ['#246649','#bf6a24','#3e68a5','#984f85','#178286','#805c31','#5e50ad','#7c9226'];
const day = (s: string) => prettyDate(s,{ day:'numeric',month:'short' });
const show = (v: number | null) => v == null ? '—' : number(v,3);

export function AnimalAnalytics({ entries, today, initial, start, end }: {
  entries: LivestockEntry[]; today: string; initial: string; start: string; end: string;
}) {
  const [species,setSpecies] = useState<Species>(() => animalRegister(entries).find(a => a.id === initial)?.species || 'cattle');
  const [selected,setSelected] = useState<string[]>(initial ? [initial] : []);
  const [mode,setMode] = useState('compare');
  const milk = species === 'cattle', unit = milk ? ' L' : ' eggs';
  const display = (value: number) => milk ? show(value) + unit : eggLabel(value);
  const through = useMemo(() => entries.filter(e => e.date <= end), [entries,end]);
  const { rows, producers, periodTotals } = useMemo(() => curveData(through,species,start,end), [through,species,start,end]);
  const sessions = sessionIndex(through);
  const focus = selected.length ? producers.filter(a => selected.includes(a.id)) : producers;
  const single = focus[0];
  const split = mode === 'sessions';
  const herd = mode === 'herd';
  const lines = herd ? [{ key:'total', label: milk ? 'Whole herd' : 'All batches' }] : split ?
    eggIntervals.filter(key => !milk || key !== 'afternoon').map(key => ({key, label:sessionNames[key]})) :
    focus.map(a => ({ key:a.id, label:animalLabel(a) }));
  const moving = !split && (herd || focus.length === 1);
  const points = rows.map((r,i) => {
    const pair = single && sessions(r.date,single.id);
    const week = moving && i >= 6 ? rows.slice(i-6,i+1).map(day => herd ? day.herd : day.values[single.id]) : [];
    const average = week.length === 7 && week.every(v => v != null) ? week.reduce<number>((n,v) => n + (v ?? 0),0) / 7 : null;
    return { date:r.date, average, total:r.herd, ...r.values, morning:approvedValue(pair?.morning),
      afternoon:approvedValue(pair?.afternoon), evening:approvedValue(pair?.evening) };
  });
  const allStats = producers.map(a => {
    const stats = trend(rows.map(r => r.values[a.id] ?? null));
    const latest = rows[stats.lastIndex]?.date;
    const day = latest ? sessions(latest, a.id) : {};
    const inProgress = !milk && (Object.values(day).some(e => e.status === 'pending') ||
      (latest === today && !day.daily && !day.evening));
    return { a, ...stats, inProgress, recorded: periodTotals.get(a.id) };
  });
  const visibleStats = allStats.filter(s => herd || (split ? s.a.id === single?.id : focus.includes(s.a)));
  const hasPoints = herd ? rows.some(r => r.herd != null) : split ? points.some(p => p.morning != null || p.afternoon != null || p.evening != null)
    : visibleStats.some(s => s.count);
  return <div className="stack">
    <Panel className="panel-pad stack">
      <div className="heading-actions">
        <Field label="Production"><Select value={species} onChange={e => {
          setSpecies(e.target.value as Species); setSelected([]); setMode('compare');
        }}><option value="cattle">Milk · litres</option><option value="birds">Eggs · count</option></Select></Field>
        <Field label="Chart"><Select value={mode} onChange={e => setMode(e.target.value)}>
          <option value="compare">{milk ? 'Compare cows' : 'Compare batches'}</option>
          <option value="sessions">{milk ? 'Morning vs evening' : 'Compare collection intervals'}</option>
          <option value="herd">{milk ? 'Whole herd' : 'All batches combined'}</option>
        </Select></Field>
      </div>
        {!herd && (split ? <Field label={milk ? 'Cow' : 'Batch'}><Select value={single?.id || ''} onChange={e => setSelected([e.target.value])}>
          {producers.map(a => <option key={a.id} value={a.id}>{animalLabel(a)}</option>)}</Select></Field> :
          <div className="heading-actions"><Button variant={selected.length ? 'secondary' : 'primary'} onClick={() => setSelected([])}>All</Button>
            {producers.map(a => <button className={'btn btn-' + (selected.includes(a.id) ? 'primary' : 'secondary')} key={a.id}
              aria-pressed={selected.includes(a.id)} onClick={() => setSelected(ids => ids.includes(a.id) ? ids.filter(id => id !== a.id) : [...ids,a.id])}>{animalLabel(a)}</button>)}
          </div>)}
        <div><h2>{milk ? 'Milk yield' : 'Egg production'} · {day(start)} – {prettyDate(end)}</h2>
          <p className="muted">{split ? milk ? 'Each session appears once approved.' : 'Approved collections by interval. Older daily totals appear in Compare batches.' :
            milk ? 'Both sessions must be approved for a daily total.' : 'Each day shows the sum of approved egg collections so far.'}
            {herd && ' All active producers must have complete records.'} Gaps indicate missing or incomplete data.</p></div>
        {hasPoints ? <div style={{ width:'100%', height:340, minWidth:0 }}>
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={points} margin={{left:0,right:16,top:12,bottom:8}}>
              <CartesianGrid vertical={false} stroke="#e1e8df" strokeDasharray="4 4"/>
              <XAxis dataKey="date" tickFormatter={day} minTickGap={22} tick={{fontSize:12}} axisLine={false} tickLine={false}/>
              <YAxis width={54} tick={{fontSize:12}} axisLine={false} tickLine={false} allowDecimals={milk}/>
              <Tooltip labelFormatter={label => prettyDate(String(label))} formatter={value => display(Number(value))}/>
              <Legend wrapperStyle={{fontSize:13}}/>
              {lines.map((l,i) => <Line key={l.key} dataKey={l.key} name={l.label} stroke={colours[i % colours.length]}
                strokeWidth={2.5} type="monotone" dot={{r:2.5}} activeDot={{r:5}} connectNulls={false} isAnimationActive={false}/>)}
              {points.some(p => p.average != null) && <Line dataKey="average" name="7-day average" stroke="#b06016"
                strokeWidth={2} strokeDasharray="5 4" dot={false} connectNulls={false} isAnimationActive={false}/>}
            </LineChart>
          </ResponsiveContainer>
        </div> : milk && !split && visibleStats.some(s=>s.recorded) ?
          <Empty title="No complete days to plot" description="Approved milk is included below. Choose Morning vs evening to see individual sessions."/> :
          <Empty title="No approved points to plot" description="Check production records, selected animals or the date range."/>}
    </Panel>
    {visibleStats.length > 0 && <Panel>
      <div className="panel-header"><div><h2>Daily performance</h2>
        <p>{milk ? 'Period totals include all approved milk. Daily averages and changes use complete days only.' :
          'Daily totals include approved collections. The change is held while approvals are pending or today’s evening collection is outstanding.'}</p></div></div>
      <div className="table-wrap"><table className="data-table"><thead><tr><th>{milk ? 'Cow' : 'Batch'}</th><th>Latest</th><th>Change</th>
        <th>Daily average</th><th>{milk ? 'Complete days' : 'Days recorded'}</th><th>Period total</th></tr></thead>
        <tbody>{visibleStats.map(s => <tr key={s.a.id}><td><Button variant="ghost" onClick={() => {setSelected([s.a.id]); setMode('compare');}}>{animalLabel(s.a)}</Button></td>
          <td>{s.last == null ? '—' : <>{display(s.last)}<small>{prettyDate(rows[s.lastIndex].date)}</small></>}</td>
          <td>{s.inProgress ? <Badge tone="blue">In progress</Badge> : <><Badge tone={s.delta == null || s.delta === 0 ? 'neutral' : s.delta > 0 ? 'green' : 'red'}>
            {s.delta == null ? 'No comparison' : s.delta === 0 ? 'Stable' : (s.delta > 0 ? '↑ +' : '↓ ') + show(s.delta) + unit}</Badge>
            {s.falling && <div><Badge tone="amber">Below 7-day average by ≥20%</Badge></div>}</>}</td>
          <td>{show(s.mean)}</td><td>{s.count}</td><td>{s.recorded ? display(s.recorded.quantity) : '—'}
            {!!s.recorded?.partialDays && <small>Includes {s.recorded.partialDays} partial {s.recorded.partialDays===1?'day':'days'}</small>}
          </td></tr>)}</tbody>
      </table></div>
    </Panel>}
  </div>;
}
