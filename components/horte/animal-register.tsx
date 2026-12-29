'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { Plus } from 'lucide-react';
import { saleReference } from '@/lib/sales-receipt';
import { reversalFor } from '@/lib/livestock-ledger';
import { ageWarning, animalAge, animalAgeLabel, animalLabel, animalRegister, birdStages, cattleStages, eggIntervals, fixedSex, productive, sessionNames, stages, unassigned,
  type Animal, type Species, type Stage, type Session, type EggInterval } from '@/lib/animals';
import { approvedValue, dayTotal, sessionIndex } from '@/lib/animal-production';
import { movements, type LivestockEntry } from '@/lib/livestock';
import { EGGS_PER_TRAY, eggLabel, eggStockThrough } from '@/lib/eggs';
import type { EggSelection } from './egg-collection';
import { money, number, prettyDate, todayKampala } from '@/lib/format';
import type { PageProps } from '@/lib/types';
import { Badge, Button, Empty, Field, Help, Input, Modal, Panel, Select, Stat, Submit } from './ui';

type Props = Pick<PageProps,'actor'|'state'|'dispatch'|'busy'>;
type Edit = { kind: 'register' | 'change' | 'health' | 'production'; species: Species;
  animal?: Animal; session?: Session; date?: string };
const sourceNames: Record<string,string> = { existing: 'Already counted in stock', opening: 'Opening herd or flock',
  birth: 'Born or hatched here', purchase: 'Purchased', other: 'Other arrival', split: 'Split from another batch' };

export function AnimalDetails({ entry: e }: { entry: LivestockEntry }) {
  const p = e.profile;
  const age = p?.born && animalAge(p.born, e.date);
  return <>
    {e.animalLabel && <div><strong>{e.animalLabel}</strong> {e.session && ' · ' + sessionNames[e.session]}</div>}
    {p && <div><strong>{animalLabel(p)}</strong> · {p.count} · {p.sex} · {stages[p.stage]}
      <small className="block">{[sourceNames[p.source], p.breed, age && (p.species === 'cattle' ? 'Born ' : 'Hatched ') + prettyDate(p.born),
        age ? 'Age on entry date: ' + age : p.age && 'Estimated age: ' + p.age].filter(Boolean).join(' · ')}</small></div>}
    {!p && e.stage && <div>New category · {stages[e.stage]}</div>}
  </>;
}

function AnimalForm({ edit, close, props, registerToday }: { edit: Edit; close: () => void; props: Props; registerToday?: string }) {
  const { kind, animal, species, session } = edit;
  const { actor, dispatch, busy, state } = props;
  const today = registerToday || actor.today || todayKampala();
  const cattle = species === 'cattle', register = kind === 'register', change = kind === 'change';
  const items = Object.entries(cattle ? cattleStages : birdStages);
  const [stage, setStage] = useState<Stage | ''>('');
  const [qty, setQty] = useState(String(animal?.count || 1));
  const [value, setValue] = useState('');
  const [date, setDate] = useState(edit.date || today);
  const existing = unassigned(state.livestockEntries || [],species,date);
  const [source, setSource] = useState(existing > 0 ? 'existing' : '');
  const [born, setBorn] = useState('');
  const farmBirth = source === 'birth';
  const ageToday = born && born <= date && animalAge(born, today);
  const split = change && !cattle && Number(qty) < animal!.count;
  const exempt = kind === 'production' && animal?.count === 0;
  const warning = change && stage && animal && ageWarning(animal.stage,stage);
  const required = exempt || change || kind === 'health' || (kind === 'production' && value !== '' && Number(value) === 0);
  const title = register ? cattle ? 'Register cattle' : 'Register poultry batch' :
    kind === 'production' ? sessionNames[session!] + ' milk' : movements[kind];
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (kind === 'production' && !exempt && value === '') return;
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    if (await dispatch('livestock.record', { ...fields, date, kind, animalId: animal?.id,
      ...(register && { product: species, count: Number(qty) }),
      ...(change && !cattle && { count: Number(qty) }),
      ...(kind === 'production' && { product: 'milk', session, notApplicable: exempt, quantity: Number(value) }) })) close();
  }
  return <Modal open onClose={close} title={title} description={animal ? animalLabel(animal) + ' · ' + stages[animal.stage] : 'The manager reviews each registration before it appears in the active register.'}>
    <form className="stack" onSubmit={submit}>
      {register && existing > 0 && <Help>{number(existing)} already counted without profiles. Choose “Already counted in stock” to link these without increasing stock.</Help>}
      <div className="form-grid">
        <Field label={register ? 'Registration date' : 'Date'}><Input type="date" name="date" required value={date} readOnly={!!edit.date}
          min={animal?.date} max={today} onChange={e => setDate(e.target.value)}/></Field>
        {register && <>
          <Field label="Source"><Select required name="source" value={source === 'existing' && existing <= 0 ? '' : source} onChange={e => setSource(e.target.value)}>
            <option value="">Choose source</option>
            {Object.entries(sourceNames).filter(([k]) => k !== 'split' && (k !== 'existing' || existing > 0))
              .map(([k,v]) => <option key={k} value={k}>{v}</option>)}
          </Select></Field>
          <Field label={cattle ? 'Ear tag number *' : 'Batch ID *'}><Input required name="code" maxLength={50} placeholder={cattle ? 'UG-025' : 'PT-001'}/></Field>
          <Field label="Name (optional)"><Input name="name" maxLength={100}/></Field>
        </>}
        {(register || change) && <>
          <Field label={change ? 'New category' : 'Category'}><Select name="stage" required value={stage} onChange={e => setStage(e.target.value as Stage)}>
            <option value="">Choose category</option>
            {items.filter(([key]) => key !== animal?.stage).map(([key,v]) => <option key={key} value={key}>{v}</option>)}
          </Select></Field>
          {register && <Field label="Sex">{stage && fixedSex(stage) ? <Input value={fixedSex(stage)} name="sex" readOnly/> :
            <Select name="sex" required defaultValue="Unknown">{['Unknown','Female','Male','Mixed'].map(s => <option key={s}>{s}</option>)}</Select>}</Field>}
          {!cattle && <Field label={change ? 'Birds changing category' : 'Number of birds'}>
            <Input name="count" required type="number" min={1} max={animal?.count} value={qty} onChange={e => setQty(e.target.value)}/></Field>}
          {split && <Field label="New batch ID" hint="The remaining birds keep the original ID."><Input required name="code" maxLength={50}/></Field>}
        </>}
        {register && <>
          <Field label="Breed"><Input name="breed" maxLength={100}/></Field>
          <Field label={(cattle ? 'Date of birth' : 'Hatch date') + (farmBirth ? ' *' : '')}
            hint={farmBirth && !cattle ? 'Use one hatch date per batch.' : undefined}>
            <Input type="date" name="born" min="1900-01-01" max={date || today} required={farmBirth}
              value={born} onChange={e => setBorn(e.target.value)}/>
          </Field>
          {born || farmBirth ? <div className="field" aria-live="polite"><span>Age today</span>
            <strong>{ageToday || (born ? 'Check the dates' : cattle ? 'Enter the birth date' : 'Enter the hatch date')}</strong>
          </div> : <Field label="Estimated age if date unknown"><Input name="age" maxLength={100} placeholder="e.g. 6 months"/></Field>}
        </>}
        {warning && <Help>{warning}</Help>}
        {exempt && <Help>Evening milking was not applicable after departure. Explain why. The morning yield will be the daily total after manager approval.</Help>}
        {kind === 'production' && !exempt && <Field label="Milk (litres)">
          <Input name="quantity" type="number" min={0} step={0.001} required value={value} onChange={e => setValue(e.target.value)}/>
        </Field>}
        <Field className="full" label={register ? 'Description' : required ? 'Explanation *' : 'Notes'}>
          <Input name="note" maxLength={250} required={required} placeholder={kind === 'health' ? 'Event, action taken and observations' : ''}/>
        </Field>
      </div>
      <div className="form-actions"><Button type="button" variant="secondary" onClick={close}>Cancel</Button>
        <Submit busy={busy}>Send to manager</Submit></div>
    </form>
  </Modal>;
}

export function AnimalRegister({ props, species, analyse, invoice }: { props: Props; species: Species; analyse: (id: string) => void; invoice: (id: string) => void }) {
  const [today, setToday] = useState(todayKampala);
  useEffect(() => {
    const update = () => setToday(todayKampala());
    const timer = window.setInterval(update, 30000);
    window.addEventListener('focus', update);
    document.addEventListener('visibilitychange', update);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', update);
      document.removeEventListener('visibilitychange', update);
    };
  }, []);
  const [edit, setEdit] = useState<Edit | null>(null);
  const [selected, setSelected] = useState('');
  const [query,setQuery] = useState('');
  const entries = props.state.livestockEntries || [];
  const animals = animalRegister(entries).filter(a => a.species === species);
  const profile = animals.find(a => a.id === selected);
  const clerk = props.actor.roles.includes('clerk');
  const cattle = species === 'cattle';
  const count = animals.reduce((n,a) => n + a.count,0);
  const active = animals.reduce((n,a) => n + (productive(a.stage) ? a.count : 0),0);
  const unmatched = unassigned(entries,species);
  const matches = animals.filter(a => [animalLabel(a), a.sex, stages[a.stage], a.breed].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  return <>
    <div className="stat-grid">
      <Stat label={cattle ? 'Registered cattle' : 'Registered birds'} value={number(count)}/>
      <Stat label={cattle ? 'Milking cows' : 'Laying hens'} value={number(active)} note={count ? number(active / count * 100,1) + '% of registered stock' : undefined}/>
      <Stat label={cattle ? 'Dry cows' : 'Non-laying hens'} value={number(animals.reduce((n,a) => n + (a.stage === (cattle ? 'dry' : 'resting') ? a.count : 0),0))}/>
      <Stat label="Awaiting assignment" value={number(unmatched)} note="Already in approved stock"/>
    </div>
    <Panel>
      <div className="toolbar"><Input value={query} aria-label="Search register" placeholder="Search ID, name or category" onChange={e => setQuery(e.target.value)}/>
        {clerk && <Button onClick={() => setEdit({ kind:'register', species })}><Plus size={16}/>{cattle ? 'Register cattle' : 'Register poultry batch'}</Button>}
      </div>
      {!matches.length ? <Empty title="No matching profiles" description="New registrations appear here after manager approval."/> :
        <div className="table-wrap"><table className="data-table"><thead><tr><th>{cattle ? 'Ear tag & name' : 'Batch'}</th><th>Age</th><th>Sex</th><th>Category</th>
          <th>{cattle ? 'Status' : 'Birds'}</th><th>History</th></tr></thead><tbody>
          {matches.map(a => <tr key={a.id}><td><strong>{animalLabel(a)}</strong><small>{a.breed}</small></td>
            <td>{animalAgeLabel(a,today)}{a.closedOn && <small>At exit · {prettyDate(a.closedOn)}</small>}</td><td>{a.sex}</td>
            <td><Badge tone={a.count && productive(a.stage) ? 'green' : 'neutral'}>{stages[a.stage]}</Badge></td>
            <td>{a.count ? cattle ? 'Active' : number(a.count) : 'Closed'}</td>
            <td><Button variant="secondary" onClick={() => setSelected(a.id)}>View profile</Button></td></tr>)}
        </tbody></table></div>}
    </Panel>
    {profile && <Modal open onClose={() => setSelected('')} title={animalLabel(profile)} description={[profile.sex, stages[profile.stage],profile.breed].filter(Boolean).join(' · ')} wide>
      <div className="stack">
        <div><strong>{profile.closedOn ? 'Age at exit' : 'Age today'} · {animalAgeLabel(profile,today)}</strong>
          {profile.born && <p>{cattle ? 'Born' : 'Hatched'} {prettyDate(profile.born)}</p>}
          <p>{sourceNames[profile.source]} · Registered {prettyDate(profile.date)}</p>
          {profile.closedOn && <p>Closed {prettyDate(profile.closedOn)}</p>}
          <p>{profile.description}</p></div>
        <div className="heading-actions">
          <Button onClick={() => analyse(profile.id)}>Production curve</Button>
          {clerk && profile.count > 0 && (['change','health'] as const).map(kind =>
            <Button key={kind} variant="secondary" onClick={() => { setSelected(''); setEdit({ kind, species, animal:profile }); }}>{movements[kind]}</Button>)}
        </div>
        <h2>History</h2>
        {entries.filter(e => e.status === 'approved' && (e.id === profile.id || e.animalId === profile.id))
          .sort((a,b) => b.date.localeCompare(a.date) || b.recordedAt.localeCompare(a.recordedAt))
          .map(e => <div key={e.id}><strong>{prettyDate(e.date)} · {movements[e.kind]}</strong>
            <AnimalDetails entry={e}/>
            {e.kind === 'sale' && <div>{e.buyer} · {money(e.total!)} · {reversalFor(entries,e.id)?.status === 'approved'
              ? <span>{saleReference(e)} · Reversed · {reversalFor(entries,e.id)?.note}</span>
              : <Button variant="secondary" onClick={() => invoice(saleReference(e))}>{saleReference(e)}</Button>}</div>}
            {e.departureId ? <div>{reversalFor(entries,e.departureId)?.status === 'approved' ? 'Exemption voided' : 'Not applicable after departure'}</div> : e.quantity != null && !e.profile && <div>{e.product === 'eggs' ? eggLabel(e.quantity) : number(e.quantity,3) + ' ' + (e.product === 'milk' ? 'L' : e.product)}</div>}
            <p>{e.note}</p></div>)}
      </div>
    </Modal>}
    {edit && <AnimalForm edit={edit} props={props} registerToday={today} close={() => setEdit(null)}/>}
  </>;
}

export function ProductionBook({ props, recordEggs }: { props: Props; recordEggs: (selection: EggSelection) => void }) {
  const today = props.actor.today || todayKampala();
  const [date,setDate] = useState(today);
  const [edit,setEdit] = useState<Edit | null>(null);
  const entries = props.state.livestockEntries || [];
  const lookup = sessionIndex(entries);
  const eggs = eggStockThrough(entries, date);
  const animals = animalRegister(entries,date);
  const clerk = props.actor.roles.includes('clerk');
  return <div className="stack">
    <div className="heading-actions"><Field label="Production date"><Input type="date" max={today} required value={date}
      onChange={e => { if (e.target.value && e.target.value <= today) setDate(e.target.value); }}/></Field>
      {clerk && <Button onClick={() => recordEggs({ date })}><Plus size={16}/>Record eggs</Button>}
      <Help>{clerk ? 'Explain any zero yield. After a cow leaves, mark evening milking as not applicable once the morning reading is approved.' :
        'The clerk records daily egg collections and milk yields. The manager reviews them on Overview.'}</Help>
    </div>
    {(['cattle','birds'] as const).map(species => {
      const milk = species === 'cattle';
      const roster = animals.filter(a => a.species === species && ((productive(a.stage) && a.count > 0) || Object.keys(lookup(date,a.id)).length > 0));
      const sessions: readonly EggInterval[] = milk ? ['morning','evening'] : eggIntervals;
      const display = (value: number) => milk ? number(value,3) + ' L' : eggLabel(value);
      return <Panel key={species}>
        <div className="panel-header"><div><h2>{milk ? 'Milking register' : 'Egg register'}</h2><p>{prettyDate(date)} · {roster.length} {milk ? 'cows' : 'batches'}</p></div></div>
        {!milk && <div className="egg-balance">
          <div><span>Carried into {prettyDate(eggs.start)}</span><strong>{eggLabel(eggs.carried)}</strong></div>
          {eggs.opening > 0 && <div><span>Opening count</span><strong>{eggLabel(eggs.opening)}</strong></div>}
          <div><span>Collected this week</span><strong>{eggLabel(eggs.collected)}</strong></div>
          <div><span>Sold, used or lost</span><strong>{eggLabel(eggs.sold + eggs.used + eggs.lost)}</strong></div>
          <div><span>On hand through {prettyDate(date)}</span><strong>{eggLabel(eggs.stock)}</strong></div>
          <p>Approved records only. {eggs.loose ? eggs.loose + ' loose · ' + (EGGS_PER_TRAY - eggs.loose) + ' more to fill the next tray.' : 'No loose eggs.'}
            {' '}Loose eggs carry forward automatically.</p>
        </div>}
        {!roster.length ? <Empty title={milk ? 'No milking cows' : 'No laying batches'} description="Check approved categories for this date in the register."/> :
          <div className="table-wrap"><table className="data-table"><thead><tr><th>{milk ? 'Cow' : 'Batch'}</th>
            {sessions.map(s => <th key={s}>{sessionNames[s]}</th>)}<th>{milk ? 'Daily total' : 'Approved total'}</th></tr></thead>
            <tbody>{roster.map(a => {
              const row = lookup(date,a.id), total = dayTotal(row,species);
              return <tr key={a.id}><td><strong>{animalLabel(a)}</strong></td>
                {!milk && row.daily ? <td colSpan={3}>Daily record · {display(row.daily.quantity!)}
                  {row.daily.status === 'pending' && <small>Awaiting manager</small>}</td> : sessions.map(s => {
                  const e = row[s];
                  return <td key={s}>{e ? <><strong>{e.departureId ? 'Not applicable' : display(e.quantity!)}</strong>
                    {e.status === 'pending' && <small>Awaiting manager</small>}</> :
                    clerk && (a.count || (milk && s === 'evening' && row.morning?.status === 'approved')) ? <Button variant="secondary" onClick={() => milk
                      ? setEdit({ kind:'production', date, species, session:s, animal:a })
                      : recordEggs({ date, batchId: a.id, interval: s })}>
                      {a.count ? 'Record ' + sessionNames[s].toLowerCase() : 'Mark not applicable'}</Button> : milk ? 'Missing' : '—'}</td>;
                })}
                <td>{total == null ? (milk ? 'Incomplete' : '—') : display(total)}</td></tr>;
            })}</tbody>
            <tfoot><tr><th>Approved</th>{sessions.map(s => <th key={s}>{display(roster.reduce((n,a) => n + (approvedValue(lookup(date,a.id)[s]) ?? 0),0))}</th>)}
              <th>{milk && roster.some(a => dayTotal(lookup(date,a.id),species) === null) ? 'Incomplete' :
                display(roster.reduce((n,a) => n + (dayTotal(lookup(date,a.id),species) ?? 0),0))}</th></tr></tfoot>
          </table></div>}
      </Panel>;
    })}
    {edit && <AnimalForm edit={edit} props={props} close={() => setEdit(null)}/>}
  </div>;
}
