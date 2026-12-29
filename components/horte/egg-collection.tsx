'use client';

import { useState, type FormEvent } from 'react';
import { eggWarning, animalLabel, animalRegister, eggIntervals, sessionNames, type EggInterval } from '@/lib/animals';
import { sessionIndex } from '@/lib/animal-production';
import { EGGS_PER_TRAY, eggLabel, eggStockThrough } from '@/lib/eggs';
import { number, todayKampala } from '@/lib/format';
import type { PageProps } from '@/lib/types';
import { Button, Field, Help, Input, Modal, Select, Submit } from './ui';

export type EggSelection = { date: string; batchId?: string; interval?: EggInterval };

export function EggCollection({ props, initial, close, openPoultry }: {
  props: PageProps; initial: EggSelection; close: () => void; openPoultry: () => void;
}) {
  const { actor, state, busy, dispatch } = props;
  const today = actor.today || todayKampala();
  const [date, setDate] = useState(initial.date);
  const [selected, setSelected] = useState(initial.batchId ?? '');
  const [interval, setInterval] = useState<EggInterval | ''>(initial.interval ?? '');
  const [count, setCount] = useState('');
  const entries = state.livestockEntries ?? [];
  const validDate = !!date && date <= today && date >= '1900-01-01';
  const lookup = sessionIndex(entries);
  const batches = validDate ? animalRegister(entries, date).filter(a => a.stage === 'layer' && a.count > 0) : [];
  const batchId = selected || (batches.length === 1 ? batches[0].id : '');
  const batch = batches.find(a => a.id === batchId);
  const row = lookup(date, batchId);
  const available = row.daily ? [] : eggIntervals.filter(s => !row[s]);
  const ready = batch && interval && available.includes(interval);
  const pending = entries.some(e => e.status === 'pending' && e.date <= date &&
    (e.profile?.stage === 'layer' || (e.kind === 'change' && e.stage === 'layer')));
  const total = Number(count);
  const valid = count !== '' && Number.isSafeInteger(total) && total >= 0;
  const daily = Object.values(row).reduce((sum, e) => sum + (e?.quantity || 0), 0);
  const warning = valid && batch ? eggWarning(daily + total, batch.count) : '';
  const trays = Math.floor(total / EGGS_PER_TRAY);
  const loose = total % EGGS_PER_TRAY;
  const stock = validDate ? eggStockThrough(entries, date).stock : 0;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ready || !valid || busy) return;
    const note = new FormData(event.currentTarget).get('note');
    if (await dispatch('livestock.record', {
      date, kind: 'production', product: 'eggs', session: interval, animalId: batchId, quantity: total, note,
    })) close();
  }

  return <Modal open onClose={close} title="Record eggs" description="Enter only the eggs picked up during this collection. Each interval is reviewed separately.">
    <form className="stack" onSubmit={submit}>
      <Field label="Collection date">
        <Input required type="date" min="1900-01-01" max={today} value={date} onChange={e => {
          setDate(e.target.value); setSelected(''); setInterval(''); setCount('');
        }}/>
      </Field>
      {validDate && !batches.length && <>
        <Help>{pending ? 'A laying batch is awaiting manager approval. You can enter its collection once approved.' :
          'No active laying batch is approved for this date. Check the date or open Poultry to register a batch as Laying hens or update its category. The manager must approve it first.'}</Help>
        <Button type="button" onClick={openPoultry}>Open Poultry</Button>
      </>}
      {batches.length > 0 &&
        <Field label="Laying batch">
          <Select required value={batch ? batchId : ''} onChange={e => { setSelected(e.target.value); setInterval(''); setCount(''); }}>
            <option value="">Choose a laying batch</option>
            {batches.map(a => {
              const sessions = lookup(date, a.id);
              return <option key={a.id} value={a.id}>{animalLabel(a)} · {number(a.count)} hens
                {(sessions.daily || eggIntervals.every(s => sessions[s])) && ' · Recorded'}</option>;
            })}
          </Select>
        </Field>}
      {batch && Object.keys(row).length > 0 && <Help>
        {row.daily ? 'A daily total already covers this date.' : !available.length ? 'All three collections have been recorded.' : 'Already recorded for this batch'}
        {[row.daily, ...eggIntervals.map(s => row[s])].map(e => e && <div key={e.id}>
          {sessionNames[e.session!]} · {eggLabel(e.quantity!)} · {e.status === 'pending' ? 'Awaiting manager approval' : 'Approved'}
        </div>)}
      </Help>}
      {batch && available.length > 0 && <>
        <Field label="Collection interval">
          <Select required value={ready ? interval : ''} onChange={e => { setInterval(e.target.value as EggInterval | ''); setCount(''); }}>
            <option value="">Choose an interval</option>
            {eggIntervals.map(s => <option key={s} value={s} disabled={!!row[s]}>{sessionNames[s]}{row[s] && ' · Recorded'}</option>)}
          </Select>
        </Field>
        <Field label="Eggs collected" hint={'Enter a whole number. ' + EGGS_PER_TRAY + ' eggs fill one tray.'}>
          <Input type="number" inputMode="numeric" required disabled={!ready} min={0} step={1} value={count}
            placeholder="e.g. 65" onChange={e => setCount(e.target.value)}/>
        </Field>
        {valid && <div aria-live="polite"><Help>
          <strong>This collection · {number(trays)} {trays === 1 ? 'tray' : 'trays'} + {loose} loose {loose === 1 ? 'egg' : 'eggs'}</strong>
          <div>Approved stock through this date · {eggLabel(stock)}</div>
          <div>With this collection · <strong>{eggLabel(stock + total)}</strong></div>
        </Help></div>}
        {warning && <Help>{warning}</Help>}
        <Field label={warning ? 'Explanation for extra eggs' : valid && total === 0 ? 'Reason for zero eggs' : 'Notes (optional)'}>
          <Input key={date + batchId + interval} name="note" maxLength={250} required={!!warning || (valid && total === 0)}/>
        </Field>
      </>}
      <div className="form-actions">
        <Button type="button" variant="secondary" onClick={close}>Close</Button>
        {batch && available.length > 0 && <Submit busy={busy}>Send to manager</Submit>}
      </div>
    </form>
  </Modal>;
}
