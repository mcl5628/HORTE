'use client';

import { useState, type FormEvent } from 'react';
import { Plus } from 'lucide-react';
import { calculateAmount } from '@/lib/domain';
import { duplicateFeedLine, feedBalances, feedGroups, feedHistoryLabels, feedKey, feedProducts, feedingSessions, feedTitle, type FeedGroup, type FeedLine } from '@/lib/feed';
import { addDays, mondayOf, money, number, prettyDate, todayKampala } from '@/lib/format';
import type { PageProps } from '@/lib/types';
import type { FeedSelection } from './store';
import { Button, Field, Help, Input, Modal, Select } from './ui';

function draft(l?: FeedLine) {
  return {
    group: l?.group ?? 'poultry' as FeedGroup, product: l?.product ?? '', custom: false,
    unit: l?.unit ?? 'bag', kgPerBag: String(l?.kgPerBag ?? ''), quantity: String(l?.quantity ?? ''),
    lot: l?.lot ?? '', expiry: l?.expiry ?? '', price: String(l?.price || ''), reorderKg: String(l?.reorderKg ?? ''),
  };
}

function lineData(line: ReturnType<typeof draft>) {
  return {
    group: line.group, product: line.product.trim(), unit: line.unit, quantity: Number(line.quantity),
    kgPerBag: line.unit === 'bag' ? Number(line.kgPerBag) : undefined,
    lot: line.lot.trim() || undefined, price: Number(line.price), expiry: line.expiry || undefined,
    reorderKg: line.reorderKg === '' ? undefined : Number(line.reorderKg),
  };
}

function preview(line: ReturnType<typeof draft>) {
  const data = lineData(line);
  try {
    return { kg: data.quantity * (data.kgPerBag ?? 1), cost: calculateAmount(data.quantity, data.price) };
  } catch {
    return { kg: 0, cost: 0 };
  }
}

export function FeedDialog({ selection, feedingDay, close, actor, state, dispatch, busy }: PageProps & { selection: FeedSelection; feedingDay: string; close: () => void }) {
  const entry = typeof selection === 'string' ? undefined : selection;
  const kind = typeof selection === 'string' ? selection : selection.kind;
  const purchase = kind === 'purchase', feeding = kind === 'feeding';
  const today = actor.today ?? todayKampala();
  const sourceWeek = entry && entry.date < mondayOf(today) ? mondayOf(entry.date) : undefined;
  const edit = actor.roles.includes('clerk') && (!entry || entry.status === 'pending' || entry.status === 'returned');
  const review = actor.roles.includes('manager') && entry?.status === 'pending';
  const archived = entry?.lines.some(line => line.group === 'ingredient');
  const [date, setDate] = useState(entry?.date ?? (feeding ? feedingDay : today));
  const [session, setSession] = useState<string>(entry?.session ?? '');
  const stock = feeding && date && (edit || review) ? feedBalances(state, date) : [];
  const alreadyFed = new Set(feeding && session ? state.feedEntries?.filter(e => e.kind === 'feeding' && e.id !== entry?.id &&
    e.date === date && e.session === session && e.status !== 'cancelled').flatMap(e => e.lines.map(feedKey)) : []);
  const [supplier, setSupplier] = useState(entry?.supplier ?? '');
  const [reference, setReference] = useState(entry?.reference ?? '');
  const [lines, setLines] = useState(() => entry?.lines.map(draft) ?? [draft()]);
  const [reason, setReason] = useState('');
  const [decline, setDecline] = useState(false);
  const target = entry && { id: entry.id, expectedVersion: entry.version };
  const expense = entry?.expenseId ? state.expenses.find(e => e.id === entry.expenseId) : undefined;
  const update = (index: number, change: Partial<ReturnType<typeof draft>>) =>
    setLines(lines.map((line, i) => i === index ? { ...line, ...change } : line));
  const total = lines.reduce((sum, line) => sum + preview(line).cost, 0);
  const duplicate = duplicateFeedLine(kind, lines.map(lineData));
  const title = feeding ? edit ? 'Record feeding' : 'Feeding record' : purchase ? edit ? 'Receive feed' : 'Feed purchase' : 'Opening stock';
  const description = feeding ? 'Enter the total kilograms fed per product for this session. Manager approval deducts stock, using the earliest expiry first.' :
    purchase ? 'One invoice per delivery. Approval adds the stock and one unpaid supplier expense.' :
    'Record the stock already on hand. Opening stock creates no expense.';

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || (!decline && duplicate)) return;
    const ok = decline ? await dispatch(review ? 'feed.return' : 'feed.cancel', { ...target, reason })
      : await dispatch('feed.save', { ...target, kind, date, supplier, reference, session: feeding ? session : undefined,
        lines: lines.map(line => feeding ? { group: line.group, product: line.product, unit: 'kg', quantity: Number(line.quantity) } : lineData(line)) });
    if (ok) close();
  }

  return <Modal open wide onClose={() => { if (!busy) close(); }} title={title} description={description}>
    <div className="stack feed-dialog">
      {entry && <Help>{entry.status === 'approved' ? 'Approved' : entry.status === 'pending' ? 'Awaiting approval' : entry.status === 'returned' ? 'Returned' : 'Cancelled'}
        {' · Recorded by ' + entry.recordedByName}{entry.reviewedByName && ' · Reviewed by ' + entry.reviewedByName}
        {entry.reviewNote && <div>{entry.reviewNote}</div>}
        {expense && <div>{expense.paid === expense.amount ? 'Supplier paid' : money(expense.amount - expense.paid) + ' outstanding in Expenses'}</div>}
      </Help>}
      {archived && (edit || review) && <Help>Ingredients are recorded in the estate books. {review ? 'Return this record to the clerk.' : 'Cancel this record and enter only finished feed. Check any supplier charges before recording a replacement.'}</Help>}
      {decline ? <form onSubmit={submit}>
        <Field label={review ? 'Reason for returning to the clerk' : 'Reason for cancelling this record'}>
          <Input autoFocus required maxLength={500} value={reason} onChange={e => setReason(e.target.value)}/>
        </Field>
        <div className="form-actions">
          <Button type="button" variant="secondary" disabled={busy} onClick={() => setDecline(false)}>Back</Button>
          <Button variant="danger" type="submit" disabled={busy || !reason.trim()}>{review ? 'Confirm return' : 'Confirm cancellation'}</Button>
        </div>
      </form> : edit && !archived ? <form onSubmit={submit}>
        <div className="form-grid">
          <Field label={feeding ? 'Feeding date' : 'Stock date'}
            hint={sourceWeek ? 'Keep this correction in the week of ' + prettyDate(sourceWeek) + '.' : undefined}>
            <Input required type="date" min={sourceWeek} max={sourceWeek ? addDays(sourceWeek, 6) : today}
              value={date} onChange={e => setDate(e.target.value)}/>
          </Field>
          {feeding && <Field label="Session">
            <Select required value={session} onChange={e => setSession(e.target.value)}>
              <option value="">Choose a session</option>
              {Object.entries(feedingSessions).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </Select>
          </Field>}
          {purchase && <Field label="Supplier"><Input required maxLength={150} value={supplier} onChange={e => setSupplier(e.target.value)}/></Field>}
          <Field label={feeding ? 'Book reference (optional)' : purchase ? 'Invoice or receipt reference' : 'Stock count reference (optional)'} className={purchase || feeding ? 'full' : ''}>
            <Input required={purchase} maxLength={250} value={reference} onChange={e => setReference(e.target.value)}/>
          </Field>
        </div>
        {feeding && !stock.some(s => s.availableKg > 0) && <Help>No approved feed is available on this date. Check the date and any receipts awaiting approval.</Help>}
        {lines.map((line, i) => {
          if (feeding) {
            const selected = stock.find(s => s.key === feedKey(line));
            const available = selected?.availableKg ?? 0;
            return <fieldset className="feed-item" key={i}>
              <legend>Feed {i + 1}</legend>
              <div className="form-grid">
                <Field label="Feed from stock">
                  <Select required value={selected?.key ?? ''} onChange={e => {
                    const item = stock.find(s => s.key === e.target.value);
                    update(i, { group: item?.group ?? 'poultry', product: item?.product ?? '', quantity: '' });
                  }}>
                    <option value="">Select feed</option>
                    {stock.map(s => <option key={s.key} value={s.key} disabled={!s.availableKg || alreadyFed.has(s.key) || lines.some((l, j) => j !== i && feedKey(l) === s.key)}>
                      {feedGroups[s.group]} · {s.product} ({number(s.availableKg, 3)} kg){alreadyFed.has(s.key) && ' · Already recorded'}
                    </option>)}
                  </Select>
                </Field>
                <Field label="Quantity fed (kg)" hint={selected ? number(available, 3) + ' kg available on this date' : undefined}>
                  <Input required type="number" min="0.001" max={available} step="0.001" value={line.quantity} onChange={e => update(i, { quantity: e.target.value })}/>
                </Field>
              </div>
              <div className="feed-subtotal">
                <strong>{selected && (alreadyFed.has(selected.key) ? 'Already recorded for this session. Choose another feed or session.' :
                  Number(line.quantity) > available ? 'Quantity exceeds available feed.' :
                  line.quantity && number(available - Number(line.quantity), 3) + ' kg remaining on this date after approval')}</strong>
                {lines.length > 1 && <Button type="button" variant="ghost" onClick={() => setLines(lines.filter((_, n) => n !== i))}>Remove item</Button>}
              </div>
            </fieldset>;
          }
          const bag = line.unit === 'bag';
          const values = preview(line);
          const known = state.feedEntries?.filter(e => e.status === 'approved' || e.id === entry?.id)
            .flatMap(e => e.lines.filter(l => l.group === line.group).map(l => l.product)) ?? [];
          const choices = [...new Set([...(line.group === 'ingredient' ? [] : feedProducts[line.group]), ...known])];
          return <fieldset className="feed-item" key={i}>
            <legend>Item {i + 1}</legend>
            <div className="form-grid">
              <Field label="Group">
                <Select value={line.group} onChange={e => update(i, { group: e.target.value as FeedGroup, product: '', custom: false })}>
                  {Object.entries(feedGroups).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                </Select>
              </Field>
              <Field label="Feed type">
                <Select required value={line.custom ? '__custom' : line.product} onChange={e => {
                  const custom = e.target.value === '__custom';
                  update(i, { custom, product: custom ? '' : e.target.value });
                }}>
                  <option value="">Choose a type</option>
                  {choices.map(name => <option key={name}>{name}</option>)}
                  <option value="__custom">Other type…</option>
                </Select>
              </Field>
              {line.custom && <Field label="Type name" className="full"><Input required maxLength={100} value={line.product} onChange={e => update(i, { product: e.target.value })}/></Field>}
              <Field label="Received as">
                <Select value={line.unit} onChange={e => update(i, { unit: e.target.value as FeedLine['unit'], quantity: '', price: '', kgPerBag: '' })}>
                  <option value="bag">Bags</option><option value="kg">Loose kilograms</option>
                </Select>
              </Field>
              <Field label={bag ? 'Number of bags' : 'Quantity (kg)'}>
                <Input required type="number" min={bag ? 1 : 0.001} step={bag ? 1 : 0.001} value={line.quantity} onChange={e => update(i, { quantity: e.target.value })}/>
              </Field>
              {bag && <Field label="Kilograms per bag"><Input required type="number" min="0.001" step="0.001" value={line.kgPerBag} onChange={e => update(i, { kgPerBag: e.target.value })}/></Field>}
              {purchase && <Field label={bag ? 'Price per bag (UGX)' : 'Price per kg (UGX)'}><Input required type="number" step="1" min="1" value={line.price} onChange={e => update(i, { price: e.target.value })}/></Field>}
              <Field label="Expiry date (optional)"><Input type="date" min={date} value={line.expiry} onChange={e => update(i, { expiry: e.target.value })}/></Field>
              <Field label="Reorder at (kg, optional)"><Input type="number" min="0" step="0.001" placeholder="Keep current level" value={line.reorderKg} onChange={e => update(i, { reorderKg: e.target.value })}/></Field>
              <Field label="Lot number (optional)"><Input maxLength={100} value={line.lot} onChange={e => update(i, { lot: e.target.value })}/></Field>
            </div>
            <div className="feed-subtotal">
              <strong>{number(values.kg, 3)} kg{purchase && ' · ' + money(values.cost)}</strong>
              {lines.length > 1 && <Button type="button" variant="ghost" onClick={() => setLines(lines.filter((_, n) => n !== i))}>Remove item</Button>}
            </div>
          </fieldset>;
        })}
        <div className="feed-subtotal">
          <Button type="button" variant="secondary" disabled={lines.length >= 100 || (feeding && lines.length >= stock.filter(s => s.availableKg > 0).length)} onClick={() => setLines([...lines, draft()])}><Plus size={16}/>Add item</Button>
          {purchase && <strong>Total {money(total)}</strong>}
        </div>
        {duplicate && <Help tone="warning">{duplicate}</Help>}
        <div className="form-actions">
          {entry && <Button type="button" variant="ghost" disabled={busy} onClick={() => setDecline(true)}>Cancel record</Button>}
          <Button type="submit" disabled={busy || !!duplicate}>{busy ? 'Saving…' : entry ? 'Resubmit for approval' : 'Submit for approval'}</Button>
        </div>
      </form> : entry && <>
        <strong>{[feedTitle(entry), entry.reference, prettyDate(entry.date)].filter(Boolean).join(' · ')}</strong>
        {entry.lines.map((line, i) => <div key={i} className="feed-review">
          <div className="feed-subtotal"><strong>{line.product}</strong><strong>{number(line.kg, 3)} kg</strong></div>
          <div>{feedHistoryLabels[line.group]}{line.unit === 'bag' && ' · ' + line.quantity + ' bags × ' + line.kgPerBag + ' kg'}</div>
          {purchase && <div>{money(line.price)} per {line.unit} · {money(line.amount)}</div>}
          {line.lot && <div>Lot {line.lot}</div>}
          {feeding ? review && <div>{number(stock.find(s => s.key === feedKey(line))?.availableKg ?? 0, 3)} kg available on this date before approval</div>
            : <div>{line.expiry ? 'Expires ' + prettyDate(line.expiry) : 'No expiry entered'}
              {line.reorderKg != null && ' · Reorder at ' + line.reorderKg + ' kg'}</div>}
        </div>)}
        {purchase && <strong>Invoice total {money(entry.total)}</strong>}
        {edit && archived && <Button variant="secondary" disabled={busy} onClick={() => setDecline(true)}>Cancel record</Button>}
        {review && duplicate && <Help tone="warning">Return this record for correction. {duplicate}</Help>}
        {review && <div className="form-actions">
          <Button variant="secondary" disabled={busy} onClick={() => setDecline(true)}>Return for correction</Button>
          {!archived && <Button disabled={busy || !!duplicate} onClick={async () => { if (await dispatch('feed.approve', target)) close(); }}>
            {feeding ? 'Approve & deduct feed' : purchase ? 'Approve stock & expense' : 'Approve stock'}
          </Button>}
        </div>}
      </>}
    </div>
  </Modal>;
}
