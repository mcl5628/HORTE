'use client';

import { useState } from 'react';
import { AlertTriangle, Bird, ClipboardCheck, CookingPot, Download, PackagePlus, Plus, Sprout, Warehouse, Wheat } from 'lucide-react';
import { PoultryPlan, RationDialog, type RationTarget } from './poultry-plan';
import { stages } from '@/lib/animals';
import { feedBalances, feedForecast, feedPerformance, feedKg, feedingBatches, feedingTaken, feedRegisterCsv, feedingSessions, feedTitle, rationCoverage, type FeedEntry } from '@/lib/feed';
import { exportCSV, mondayOf, money, number, prettyDate, todayKampala } from '@/lib/format';
import { inputLedger } from '@/lib/tea-inputs';
import { PlanSupplies } from './weekly-plans';
import { Foods } from './foods';
import type { PageProps, StoreSection } from '@/lib/types';
import { TeaInputsPage } from './tea-inputs';
import { FeedDialog } from './feed-dialog';
import { Badge, Button, Empty, Help, Input, PageHeading, Panel, SearchInput, Select, Stat } from './ui';

export type FeedSelection = FeedEntry | FeedEntry['kind'];
const labels = { pending: 'Awaiting approval', returned: 'Needs correction', approved: 'Approved', cancelled: 'Cancelled' };
const tones = { pending: 'blue', returned: 'amber', approved: 'green', cancelled: 'neutral' } as const;
const kg = (n: number) => number(n, 3) + ' kg';
const openEntry = (e: { status: string }) => e.status === 'pending' || e.status === 'returned';

export function StorePage({ section, onSectionChange, ...props }: PageProps & {
  section: StoreSection;
  onSectionChange: (section: StoreSection) => void;
}) {
  const { state, busy } = props;
  const sections = [
    { id: 'crops', label: 'Crop inputs', icon: Sprout, count: inputLedger(state).filter(openEntry).length },
    { id: 'feeds', label: 'Poultry feed', icon: Wheat, count: state.feedEntries?.filter(openEntry).length ?? 0 },
    { id: 'foods', label: 'Foods', icon: CookingPot,
      count: [...(state.foodEntries ?? []), ...(state.foodDailyReports ?? [])].filter(openEntry).length },
  ] as const;
  return <>
    <div className="store-switch" role="group" aria-label="Store section">
      {sections.map(({id, label, icon: Icon, count}) =>
        <button key={id} type="button" aria-pressed={section === id} disabled={busy}
          onClick={() => { if (section !== id) onSectionChange(id); }}>
          <Icon size={17}/>{label}
          {count > 0 && <span aria-label={count + ' open records'}>{count}</span>}
        </button>)}
    </div>
    {section !== 'foods' && <PlanSupplies state={state} week={props.weekStart} today={props.actor.today || todayKampala()} feed={section==='feeds'}/>}
    {section === 'foods' ? <Foods {...props}/> : section === 'feeds' ? <FeedStore {...props}/> : <TeaInputsPage {...props} store/>}
  </>;
}

function FeedStore(props: PageProps) {
  const { actor, state, recordId, busy } = props;
  const today = actor.today ?? todayKampala();
  const clerk = actor.roles.includes('clerk');
  const manager = actor.roles.includes('manager');
  const entries = [...(state.feedEntries ?? [])].sort((a, b) => Number(openEntry(b)) - Number(openEntry(a))
    || b.date.localeCompare(a.date) || b.updatedAt.localeCompare(a.updatedAt));
  const [selection, select] = useState<FeedSelection | undefined>(() => entries.find(e => e.id === recordId));
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [kind, setKind] = useState('');
  const [day, setDay] = useState(recordId?.startsWith('feed_day_') ? recordId.slice(9) : today);
  const [ration, setRation] = useState<RationTarget>();
  const valid = !!day && day <= today;
  const current = feedingBatches(state, today);
  const coverage = rationCoverage(current);
  const uncovered = current.filter(b => !b.plan);
  const batches = day === today ? current : valid ? feedingBatches(state, day) : [];
  const missing = batches.filter(b => !b.plan);
  const stock = feedForecast(state, today);
  const week = mondayOf(today);
  const count = entries.find(e => e.kind === 'count' && e.status !== 'cancelled' && e.date >= week);
  const performance = feedPerformance(state, week, today);
  const canCount = entries.some(e => e.status === 'approved' && (e.kind === 'opening' || e.kind === 'purchase') &&
    e.lines.some(l => l.group === 'poultry'));
  const hasStock = valid && (day === today ? stock : feedBalances(state, day)).some(s => s.availableKg > 0);
  const slots = batches.flatMap(b => b.sessions.map(s => ({...s, batch: b, entry: feedingTaken(state, day, b.id, s.session)})));
  const visible = stock.filter(s => s.product.toLowerCase().includes(query.toLowerCase().trim()));
  const history = entries.filter(e => (!status || e.status === status) && (!kind || e.kind === kind));
  const due = slots.filter(s => !s.entry).length;

  return <div className="stack feed-store">
    <PageHeading eyebrow="ESTATE STORE" title="Poultry feed" description="Plan rations by growth stage and record each batch separately. Cattle feed stays in the estate books.">
      {clerk && <div className="tea-inline-actions">
        <Button disabled={busy} variant="secondary" onClick={() => select('opening')}><Plus size={16}/>Opening stock</Button>
        <Button disabled={busy} onClick={() => select('purchase')}><PackagePlus size={16}/>Receive feed</Button>
      </div>}
    </PageHeading>
    <div className="stat-grid tea-inputs-stats">
      <Stat label="Poultry feed" value={kg(stock.reduce((n,s) => n + s.availableKg,0))} note="Available" icon={<Bird size={18}/>}/>
      <Stat label={uncovered.length ? 'Planned today (partial)' : 'Planned today'} value={kg(current.reduce((n,b) => n + b.dailyKg,0))}
        note={current.length - uncovered.length + ' of ' + current.length + ' batches covered' +
          (uncovered.length ? ' · ' + number(uncovered.reduce((sum,b) => sum + b.count,0)) + ' birds need a ration' : '')} icon={<Warehouse size={18}/>}/>
      <Stat label="Low stock" value={stock.filter(s => s.low).length} note="Reorder level or ≤ 3 days left" icon={<AlertTriangle size={18}/>}/>
      <Stat label="Awaiting approval" value={entries.filter(e => e.status === 'pending').length}
        note={entries.filter(e => e.status === 'returned').length + ' returned for correction'} icon={<ClipboardCheck size={18}/>}/>
    </div>
    {manager && <PoultryPlan {...props} coverage={coverage} onSet={setRation}/>}
    {manager && ration && <RationDialog {...props} target={ration} close={() => setRation(undefined)}/>}
    <Panel>
      <div className="toolbar">
        <h2>Daily feeding</h2>
        <Input type="date" aria-label="Daily feeding date" value={day} max={today} onChange={e => setDay(e.target.value)}/>
        {clerk && <Button disabled={busy || !due || !hasStock} onClick={() => select('feeding')}><Plus size={16}/>Record feeding</Button>}
      </div>
      {!valid ? <Help>Choose a date up to today.</Help> : !batches.length ?
        <Empty title="No active poultry batches" description="Register birds in Livestock and approve the batch before recording feeding."/> : <>
        {!!missing.length && <Help tone="warning">The daily total excludes batches without a ration. The manager can set one for each missing growth stage.</Help>}
        {!hasStock && !!due && <Help tone="warning">No approved, unexpired feed is available on this date.</Help>}
        <div className="table-wrap"><table className="data-table">
          <thead><tr><th>Batch</th><th>Session</th><th>Planned feed</th><th>Expected</th><th>Recorded</th><th>Difference</th><th>Status</th></tr></thead>
          <tbody>{missing.map(batch => <tr key={batch.id}>
            <td><strong>{batch.label}</strong><small>{batch.count} · {stages[batch.stage]}</small></td>
            <td colSpan={6}><Badge tone="amber">No ration</Badge>{manager && <> <Button variant="secondary" disabled={busy}
              onClick={() => setRation({ stage: batch.stage, date: day })}>Set ration for {stages[batch.stage]}</Button></>}</td>
          </tr>)}
          {slots.map(({batch,session,entry,expectedKg}) => {
            const actual = entry?.batchId ? feedKg(entry.lines) : undefined;
            const expected = entry?.expectedKg ?? expectedKg;
            return <tr key={batch.id + session}>
              <td><strong>{batch.label}</strong><small>{entry?.birds ?? batch.count} · {stages[entry?.stage ?? batch.stage]}</small></td>
              <td>{feedingSessions[session]}</td><td>{batch.plan?.product}</td><td>{kg(expected)}</td>
              <td>{actual == null ? '—' : kg(actual)}</td>
              <td>{actual == null ? '—' : <Badge tone={actual > expected ? 'amber' : 'neutral'}>{kg(Math.round((actual-expected)*1000)/1000)}</Badge>}</td>
              <td>{entry ? <Button variant="secondary" onClick={() => select(entry)}>{entry.batchId ? labels[entry.status] : 'Earlier group record'}</Button>
                : <Badge tone={day < today ? 'amber' : 'neutral'}>{day < today ? 'Missing' : 'Not recorded'}</Badge>}</td>
            </tr>;
          })}</tbody>
        </table></div>
      </>}
    </Panel>
    {!manager && <PoultryPlan {...props} coverage={coverage} onSet={setRation}/>}
    <Panel>
      <div className="toolbar"><h2>Week from {prettyDate(week)}</h2>
        {count ? <Button variant="secondary" onClick={() => select(count)}>Stock count · {labels[count.status]}</Button>
          : clerk ? <Button disabled={busy || !canCount} onClick={() => select('count')}>Count stock</Button>
          : <Badge tone="neutral">No count yet</Badge>}
      </div>
      <div className="feeding-sessions">
        <div><strong>{kg(performance.actual)} fed</strong><small>Approved sessions · {kg(performance.expected)} planned · {kg(performance.variance)} difference</small></div>
        <div><strong>{performance.cost == null ? 'Unpriced stock used' : money(performance.cost)}</strong><small>Poultry feed consumed</small></div>
        <div><strong>{performance.perTray == null ? 'Cost per tray unavailable' : money(performance.perTray) + ' per tray'}</strong>
          <small>{kg(performance.layerKg)} layer feed · {performance.eggs} eggs · 30 eggs per tray</small></div>
      </div>
    </Panel>
    <Panel>
      <div className="toolbar">
        <h2>Feed stock</h2>
        <SearchInput value={query} onChange={setQuery} placeholder="Find a feed type"/>
      </div>
      {!visible.length ? <Empty title={stock.length ? 'No matches' : 'No approved feed stock'}
        description={stock.length ? 'Try a different feed name.' : clerk ? 'Enter what is already in the store as opening stock. Use Receive feed for new purchases.' : 'Feed appears here after manager approval.'}/>
        : <div className="table-wrap"><table className="data-table"><thead><tr>
          <th>Feed type</th><th>In store</th><th>Available</th><th>Daily plan</th><th>Days left</th><th>Reorder at</th><th>Next expiry</th>
        </tr></thead><tbody>
          {visible.map(s => <tr key={s.key}>
            <td><strong>{s.product}</strong></td>
            <td>{kg(s.physicalKg)}{s.expiredKg > 0 && <small><Badge tone="red">{kg(s.expiredKg)} expired</Badge></small>}</td>
            <td><strong>{kg(s.availableKg)}</strong>{s.low && <small><Badge tone="amber">Low stock</Badge></small>}</td>
            <td>{s.dailyKg ? kg(s.dailyKg) : '—'}</td><td>{s.days == null ? '—' : number(s.days,1)}</td>
            <td>{s.reorderKg == null ? '—' : kg(s.reorderKg)}</td>
            <td>{s.nextExpiry ? prettyDate(s.nextExpiry) : '—'}{s.expiringKg > 0 && <small><Badge tone="amber">{kg(s.expiringKg)} within 30 days</Badge></small>}</td>
          </tr>)}
        </tbody></table></div>}
    </Panel>
    <Panel>
      <div className="toolbar">
        <h2>Stock records</h2>
        <Select aria-label="Filter record type" value={kind} onChange={e => setKind(e.target.value)}>
          <option value="">All types</option><option value="feeding">Feeding</option>
          <option value="opening">Opening stock</option><option value="purchase">Purchases</option><option value="count">Weekly counts</option>
        </Select>
        <Select aria-label="Filter stock records" value={status} onChange={e => setStatus(e.target.value)}>
          <option value="">All records</option>
          {Object.entries(labels).map(([key, value]) => <option key={key} value={key}>{value}</option>)}
        </Select>
        <Button variant="secondary" disabled={!history.length} onClick={() => exportCSV('animal-feed-register.csv', feedRegisterCsv(history, state.expenses))}><Download size={16}/>Export CSV</Button>
      </div>
      {!history.length ? <Empty title="No records to show" description="Opening stock, deliveries and their approval status appear here."/> :
        <div className="feed-history">{history.map(e => <div key={e.id}>
          <div><strong>{feedTitle(e)}</strong><small>{[prettyDate(e.date), e.reference].filter(Boolean).join(' · ')}</small></div>
          <div>{e.lines.map(l => l.product).join(', ')}<small>{kg(e.lines.reduce((s, l) => s + l.kg, 0))}{e.total ? ' · ' + money(e.total) : ''}</small></div>
          <Badge tone={tones[e.status]}>{labels[e.status]}</Badge>
          <Button variant="secondary" onClick={() => select(e)}>{manager && e.status === 'pending' ? 'Review' : clerk && openEntry(e) ? 'Edit' : 'View'}</Button>
        </div>)}</div>}
    </Panel>
    {selection && <FeedDialog {...props} feedingDay={day} selection={selection} close={() => select(undefined)}/>}
  </div>;
}
