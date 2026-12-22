'use client';

import { useState } from 'react';
import { AlertTriangle, Bird, ClipboardCheck, Download, PackagePlus, Plus, Sprout, Warehouse, Wheat } from 'lucide-react';
import { feedBalances, feedGroups, feedHistoryLabels, feedingSessions, feedTitle, type FeedEntry, type FeedGroup } from '@/lib/feed';
import { exportCSV, money, number, prettyDate, todayKampala } from '@/lib/format';
import type { PageProps } from '@/lib/types';
import { TeaInputsPage } from './tea-inputs';
import { FeedDialog } from './feed-dialog';
import { Badge, Button, Empty, Input, PageHeading, Panel, SearchInput, Select, Stat } from './ui';

export type FeedSelection = FeedEntry | FeedEntry['kind'];
const labels = { pending: 'Awaiting approval', returned: 'Needs correction', approved: 'Approved', cancelled: 'Cancelled' };
const tones = { pending: 'blue', returned: 'amber', approved: 'green', cancelled: 'neutral' } as const;
const kg = (n: number) => number(n, 3) + ' kg';
const openEntry = (e: FeedEntry) => e.status === 'pending' || e.status === 'returned';

function download(entries: FeedEntry[]) {
  exportCSV('animal-feed-register.csv', [
    ['Stock date', 'Status', 'Kind', 'Feeding session', 'Supplier', 'Reference', 'Group', 'Product', 'Unit', 'Quantity', 'Kg per bag', 'Total kg', 'Approved change kg',
      'UGX per unit', 'Line cost UGX', 'Expiry', 'Reorder kg', 'Recorded by', 'Reviewed by', 'Review note', 'Expense ID'],
    ...entries.flatMap(e => e.lines.map(l => [e.date, e.status, e.kind, e.session, e.supplier, e.reference, feedHistoryLabels[l.group], l.product,
      l.unit, l.quantity, l.kgPerBag, l.kg, e.status === 'approved' && l.group !== 'ingredient' ? (e.kind === 'feeding' ? -l.kg : l.kg) : 0,
      l.price, l.amount, l.expiry, l.reorderKg, e.recordedByName, e.reviewedByName, e.reviewNote, e.expenseId])),
  ]);
}

export function StorePage(props: PageProps) {
  const [feeds, setFeeds] = useState(!!props.recordId?.startsWith('feed_'));
  const waiting = props.state.feedEntries?.filter(openEntry).length;
  return <>
    <div className="store-switch tea-screen-only" role="group" aria-label="Store section">
      <button aria-pressed={!feeds} onClick={() => setFeeds(false)}><Sprout size={17}/>Crop inputs</button>
      <button aria-pressed={feeds} onClick={() => setFeeds(true)}><Wheat size={17}/>Animal feeds
        {!!waiting && <span aria-label={waiting + ' open records'}>{waiting}</span>}
      </button>
    </div>
    {feeds ? <FeedStore {...props}/> : <TeaInputsPage {...props} store/>}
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
  const [group, setGroup] = useState('');
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [kind, setKind] = useState('');
  const [day, setDay] = useState(today);
  const daily = entries.filter(e => e.kind === 'feeding' && e.date === day && e.status !== 'cancelled');
  const stock = feedBalances(state, today);
  const visible = stock.filter(s => (!group || s.group === group) && s.product.toLowerCase().includes(query.toLowerCase().trim()));
  const history = entries.filter(e => (!status || e.status === status) && (!kind || e.kind === kind));
  const total = (key: FeedGroup) => kg(stock.filter(s => s.group === key).reduce((sum, s) => sum + s.availableKg, 0));

  return <div className="stack feed-store">
    <PageHeading eyebrow="ESTATE STORE" title="Animal feeds" description="Available stock includes approved receipts and deductions for feeding. Expired feed is excluded.">
      {clerk && <div className="tea-inline-actions">
        <Button disabled={busy} variant="secondary" onClick={() => select('opening')}><Plus size={16}/>Opening stock</Button>
        <Button disabled={busy} onClick={() => select('purchase')}><PackagePlus size={16}/>Receive feed</Button>
      </div>}
    </PageHeading>
    <div className="stat-grid tea-inputs-stats">
      <Stat label="Poultry feed" value={total('poultry')} note="Available" icon={<Bird size={18}/>}/>
      <Stat label="Cattle feed" value={total('cattle')} note="Available" icon={<Warehouse size={18}/>}/>
      <Stat label="Low stock" value={stock.filter(s => s.low).length} note="Feed types at or below reorder level" icon={<AlertTriangle size={18}/>}/>
      <Stat label="Awaiting approval" value={entries.filter(e => e.status === 'pending').length}
        note={entries.filter(e => e.status === 'returned').length + ' returned for correction'} icon={<ClipboardCheck size={18}/>}/>
    </div>
    <Panel>
      <div className="toolbar">
        <h2>Daily feeding</h2>
        <Input type="date" aria-label="Daily feeding date" value={day} max={today} onChange={e => setDay(e.target.value)}/>
        {clerk && <Button disabled={busy || !day || day > today} onClick={() => select('feeding')}><Plus size={16}/>Record feeding</Button>}
      </div>
      <div className="feeding-sessions">
        {Object.entries(feedingSessions).map(([key, label]) => {
          const records = daily.filter(e => e.session === key);
          const lines = records.filter(e => e.status === 'approved').flatMap(e => e.lines);
          const used = (group: FeedGroup) => kg(lines.filter(l => l.group === group).reduce((sum, l) => sum + l.kg, 0));
          const open = records.filter(openEntry);
          return <div key={key}>
            <strong>{label}</strong>
            {lines.length ? <small>Poultry {used('poultry')} · Cattle {used('cattle')}</small>
              : <small>{records.length ? 'No approved feeding' : 'No record'}</small>}
            {open.map(e => <button key={e.id} disabled={busy} onClick={() => select(e)}>
              <Badge tone={tones[e.status]}>{labels[e.status]} · {kg(e.lines.reduce((s, l) => s + l.kg, 0))}</Badge>
            </button>)}
          </div>;
        })}
      </div>
    </Panel>
    <Panel>
      <div className="toolbar">
        <h2>Feed stock</h2>
        <SearchInput value={query} onChange={setQuery} placeholder="Find a feed type"/>
        <Select aria-label="Filter feed group" value={group} onChange={e => setGroup(e.target.value)}>
          <option value="">All groups</option>
          {Object.entries(feedGroups).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
        </Select>
      </div>
      {!visible.length ? <Empty title={stock.length ? 'No matches' : 'No approved feed stock'}
        description={stock.length ? 'Try a different name or group.' : clerk ? 'Enter what is already in the store as opening stock. Use Receive feed for new purchases.' : 'Feed appears here after manager approval.'}/>
        : <div className="table-wrap"><table className="data-table"><thead><tr>
          <th>Feed type</th><th>In store</th><th>Available</th><th>Reorder at</th><th>Next expiry</th>
        </tr></thead><tbody>
          {visible.map(s => <tr key={s.key}>
            <td><strong>{s.product}</strong><small>{feedGroups[s.group]}</small></td>
            <td>{kg(s.physicalKg)}{s.expiredKg > 0 && <small><Badge tone="red">{kg(s.expiredKg)} expired</Badge></small>}</td>
            <td><strong>{kg(s.availableKg)}</strong>{s.low && <small><Badge tone="amber">Low stock</Badge></small>}</td>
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
          <option value="opening">Opening stock</option><option value="purchase">Purchases</option>
        </Select>
        <Select aria-label="Filter stock records" value={status} onChange={e => setStatus(e.target.value)}>
          <option value="">All records</option>
          {Object.entries(labels).map(([key, value]) => <option key={key} value={key}>{value}</option>)}
        </Select>
        <Button variant="secondary" disabled={!history.length} onClick={() => download(history)}><Download size={16}/>Export CSV</Button>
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
