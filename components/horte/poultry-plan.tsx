'use client';

import { useState } from 'react';
import { birdStages } from '@/lib/animals';
import { feedProducts, feedingSessions, planFor, sessionKeys, type BirdStage, type FeedingSession } from '@/lib/feed';
import { prettyDate, todayKampala } from '@/lib/format';
import type { PageProps } from '@/lib/types';
import { Button, Field, Help, Input, Modal, Panel, Select } from './ui';

export function PoultryPlan({ state, actor, dispatch, busy }: PageProps) {
  const today = actor.today ?? todayKampala();
  const [stage, setStage] = useState<BirdStage>('layer');
  const [date, setDate] = useState(today);
  const [product, setProduct] = useState('');
  const [grams, setGrams] = useState('');
  const [sessions, setSessions] = useState<FeedingSession[]>([]);
  const [open, setOpen] = useState(false);
  const plans = [...(state.feedPlans ?? [])].sort((a,b) => b.effectiveFrom.localeCompare(a.effectiveFrom));
  const choices = [...new Set([...feedProducts.poultry, ...plans.map(p => p.product),
    ...(state.feedEntries ?? []).filter(e => e.status === 'approved').flatMap(e => e.lines.filter(l => l.group === 'poultry').map(l => l.product))])];
  const existing = plans.find(p => p.stage === stage && p.effectiveFrom === date);
  function loadStage(value: BirdStage, start: string) {
    const plan = planFor(state, value, start);
    setStage(value);
    setDate(start);
    setProduct(plan?.product ?? '');
    setGrams(plan ? String(plan.grams) : '');
    setSessions(plan?.sessions ?? []);
  }
  return <Panel>
    <div className="toolbar">
      <h2>Daily rations</h2>
      {actor.roles.includes('manager') && <Button disabled={busy} onClick={() => { loadStage(stage,today); setOpen(true); }}>Set ration</Button>}
    </div>
    {!plans.length ? <Help>The manager sets the feed, grams per bird and feeding sessions for each growth stage.</Help> :
      <div className="table-wrap"><table className="data-table">
        <thead><tr><th>Growth stage</th><th>Feed</th><th>g / bird / day</th><th>Sessions</th><th>From</th><th>Set by</th></tr></thead>
        <tbody>{plans.map(p => <tr key={p.id}>
          <td>{birdStages[p.stage]}<small>{p.effectiveFrom > today ? 'Upcoming' : planFor(state,p.stage,today)?.id === p.id ? 'Current' : 'Previous'}</small></td>
          <td>{p.product}</td><td>{p.grams}</td><td>{p.sessions.map(s => feedingSessions[s]).join(', ')}</td>
          <td>{prettyDate(p.effectiveFrom)}</td><td>{p.recordedByName}</td>
        </tr>)}</tbody></table></div>}
    <Modal open={open} title="Set daily ration" description="Apply this ration to all active batches at the selected growth stage." onClose={() => setOpen(false)}>
      <form className="stack" onSubmit={async event => {
        event.preventDefault();
        if (!busy && sessions.length && await dispatch('feed.plan', { stage, grams: Number(grams), sessions,
          effectiveFrom: date, product, replaceId: existing?.id })) setOpen(false);
      }}>
        <div className="form-grid">
          <Field label="Growth stage"><Select value={stage} onChange={e => loadStage(e.target.value as BirdStage,date)}>
            {Object.entries(birdStages).map(([key,label]) => <option key={key} value={key}>{label}</option>)}
          </Select></Field>
          <Field label="Effective from"><Input type="date" required value={date} onChange={e => setDate(e.target.value)}/></Field>
          <Field label="Feed product"><Select required value={product} onChange={e => setProduct(e.target.value)}>
            <option value="">Select feed</option>{choices.map(p => <option key={p}>{p}</option>)}
          </Select></Field>
          <Field label="Grams per bird per day"><Input value={grams} required type="number" min="1" step="1" onChange={e => setGrams(e.target.value)}/></Field>
        </div>
        <fieldset className="feed-item"><legend>Daily sessions</legend>
          <div className="tea-inline-actions">{sessionKeys.map(s => <label key={s}>
            <input type="checkbox" checked={sessions.includes(s)} onChange={e => setSessions(e.target.checked ? [...sessions,s] : sessions.filter(v => v !== s))}/> {feedingSessions[s]}
          </label>)}</div>
          <small>HORTE splits the daily grams equally across selected sessions, including weekends and holidays.</small>
        </fieldset>
        {existing && <Help tone="warning">This replaces the ration starting on {prettyDate(date)}. A ration already used in a feeding record is locked. Choose a later date for changes.</Help>}
        <div className="form-actions">
          <Button type="button" variant="secondary" onClick={() => setOpen(false)}>Cancel</Button>
          <Button type="submit" disabled={busy || !sessions.length}>{existing ? 'Replace ration' : 'Save ration'}</Button>
        </div>
      </form>
    </Modal>
  </Panel>;
}
