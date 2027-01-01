'use client';

import { useState } from 'react';
import { birdStages } from '@/lib/animals';
import { feedingBatches, feedProducts, feedingSessions, planFor, rationCoverage, sessionKeys, type BirdStage, type FeedingSession } from '@/lib/feed';
import { number, prettyDate, todayKampala } from '@/lib/format';
import type { PageProps } from '@/lib/types';
import { Button, Field, Help, Input, Modal, Panel, Select } from './ui';

export type RationTarget = { stage: BirdStage; date: string };

export function PoultryPlan({ state, actor, busy, coverage, onSet }: PageProps & {
  coverage: ReturnType<typeof rationCoverage>;
  onSet: (target: RationTarget) => void;
}) {
  const today = actor.today ?? todayKampala();
  const active = coverage.filter(c => c.birds);
  const first = active.find(c => !c.plan) ?? active[0];
  const plans = [...(state.feedPlans ?? [])].sort((a,b) => b.effectiveFrom.localeCompare(a.effectiveFrom));
  return <Panel>
    <div className="toolbar">
      <h2>Daily rations</h2>
      {actor.roles.includes('manager') && <Button disabled={busy} onClick={() => onSet({ stage: first?.stage ?? 'layer', date: today })}>Set ration</Button>}
    </div>
    {!plans.length ? <Help>The manager sets the feed, grams per bird and feeding sessions for each growth stage.</Help> :
      <div className="table-wrap"><table className="data-table">
        <thead><tr><th>Growth stage</th><th>Coverage today</th><th>Feed</th><th>g / bird / day</th><th>Sessions</th><th>From</th><th>Set by</th></tr></thead>
        <tbody>{plans.map(p => {
          const current = planFor(state, p.stage, today)?.id === p.id;
          const group = active.find(c => c.plan?.id === p.id);
          return <tr key={p.id}>
            <td>{birdStages[p.stage]}<small>{p.effectiveFrom > today ? 'Upcoming' : current ? 'Current' : 'Previous'}</small></td>
            <td>{group ? <>
              {number(group.birds)} birds · {number(group.dailyKg, 3)} kg<small>{group.batches.map(b => b.label).join(', ')}</small>
            </> : current ? 'No matching batches' : '—'}</td>
            <td>{p.product}</td><td>{p.grams}</td><td>{p.sessions.map(s => feedingSessions[s]).join(', ')}</td>
            <td>{prettyDate(p.effectiveFrom)}</td><td>{p.recordedByName}</td>
          </tr>;
        })}</tbody></table></div>}
  </Panel>;
}

export function RationDialog({ state, busy, dispatch, target, close }: PageProps & { target: RationTarget; close: () => void }) {
  const initial = planFor(state, target.stage, target.date);
  const [stage, setStage] = useState(target.stage);
  const [date, setDate] = useState(target.date);
  const [product, setProduct] = useState(initial?.product ?? '');
  const [grams, setGrams] = useState(initial ? String(initial.grams) : '');
  const [sessions, setSessions] = useState<FeedingSession[]>(initial?.sessions ?? []);
  const [allowEmpty, setAllowEmpty] = useState(false);
  const plans = state.feedPlans ?? [];
  const choices = [...new Set([...feedProducts.poultry, ...plans.map(p => p.product),
    ...(state.feedEntries ?? []).filter(e => e.status === 'approved').flatMap(e => e.lines.filter(l => l.group === 'poultry').map(l => l.product))])];
  const existing = plans.find(p => p.stage === stage && p.effectiveFrom === date);
  const coverage = rationCoverage(feedingBatches(state, date));
  const selected = coverage.find(c => c.stage === stage)!;
  const disabled = busy || !sessions.length || !date || (!selected.birds && !allowEmpty);
  function loadStage(value: BirdStage) {
    const plan = planFor(state, value, date);
    setStage(value);
    setAllowEmpty(false);
    setProduct(plan?.product ?? '');
    setGrams(plan ? String(plan.grams) : '');
    setSessions(plan?.sessions ?? []);
  }
  return <Modal open title="Set daily ration" description="The ration applies to every active batch in the selected growth stage." onClose={close}>
      <form className="stack" onSubmit={async event => {
        event.preventDefault();
        if (!disabled && await dispatch('feed.plan', { stage, grams: Number(grams), sessions,
          effectiveFrom: date, product, replaceId: existing?.id })) close();
      }}>
        <div className="form-grid">
          <Field label="Growth stage"><Select value={stage} onChange={e => loadStage(e.target.value as BirdStage)}>
            {coverage.map(c => <option key={c.stage} value={c.stage}>{birdStages[c.stage]} · {c.birds ? number(c.birds) + ' birds' : 'No active batches'}</option>)}
          </Select></Field>
          <Field label="Effective from"><Input type="date" required value={date} onChange={e => { setDate(e.target.value); setAllowEmpty(false); }}/></Field>
          <Field label="Feed product"><Select required value={product} onChange={e => setProduct(e.target.value)}>
            <option value="">Select feed</option>{choices.map(p => <option key={p}>{p}</option>)}
          </Select></Field>
          <Field label="Grams per bird per day"><Input value={grams} required type="number" min="1" step="1" onChange={e => setGrams(e.target.value)}/></Field>
        </div>
        {date && (selected.birds ? <Help>
          <strong>{number(selected.birds)} birds in {selected.batches.length} {selected.batches.length === 1 ? 'batch' : 'batches'}
            {Number(grams) > 0 && ' · ' + number(selected.birds * Number(grams) / 1000, 3) + ' kg per day'}</strong>
          {selected.batches.map(b => <div key={b.id}>{b.label} · {number(b.count)} birds</div>)}
        </Help> : <Help tone="warning">
          No active batches match {birdStages[stage]} on {prettyDate(date)}. This ration will cover zero birds on that date.
          <div><label><input type="checkbox" checked={allowEmpty} onChange={e => setAllowEmpty(e.target.checked)}/> Save for future batches</label></div>
        </Help>)}
        <fieldset className="feed-item"><legend>Daily sessions</legend>
          <div className="tea-inline-actions">{sessionKeys.map(s => <label key={s}>
            <input type="checkbox" checked={sessions.includes(s)} onChange={e => setSessions(e.target.checked ? [...sessions,s] : sessions.filter(v => v !== s))}/> {feedingSessions[s]}
          </label>)}</div>
          <small>HORTE splits the daily grams equally across selected sessions, including weekends and holidays.</small>
        </fieldset>
        {existing && <Help tone="warning">This replaces the ration starting on {prettyDate(date)}. A ration already used in a feeding record is locked. Choose a later date for changes.</Help>}
        <div className="form-actions">
          <Button type="button" variant="secondary" onClick={close}>Cancel</Button>
          <Button type="submit" disabled={disabled}>{existing ? 'Replace ration' : 'Save ration'}</Button>
        </div>
      </form>
    </Modal>;
}
