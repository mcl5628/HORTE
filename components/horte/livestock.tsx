'use client';

import { useState, type FormEvent } from 'react';
import { Plus, ArrowUpRight } from 'lucide-react';
import type { PageProps } from '@/lib/types';
import { activeHolderIds, availableForSale, canReview, livestockSummary, livestockUnits as units, movements, products, sellingPrice, type LivestockEntry, type Movement, type Product } from '@/lib/livestock';
import { calculateAmount } from '@/lib/domain';
import { LivestockPrices } from './livestock-prices';
import { EGGS_PER_TRAY, eggLabel } from '@/lib/eggs';
import { ReceiptNumber, SalesReceipt } from './sales-receipt';
import { EggCount } from './egg-count';
import { EggCollection, type EggSelection } from './egg-collection';
import { receivingManagers } from '@/lib/mobile-money';
import { reversalFor } from '@/lib/livestock-ledger';
import { saleReference } from '@/lib/sales-receipt';
import { CorrectionForm, CustodyPanel, type Correction } from './livestock-corrections';
import { animalLabel, animalRegister, productive, saleAnimals, unassigned } from '@/lib/animals';
import { AnimalRegister, AnimalDetails, ProductionBook } from './animal-register';
import { AnimalAnalytics } from './animal-analytics';
import { addDays, money, number, prettyDate, todayKampala } from '@/lib/format';
import { Button, Badge, Empty, Field, Help, Input, Modal, PageHeading, Panel, SearchInput, Select, Stat, Submit } from './ui';

type Form = { kind: Movement; sale?: LivestockEntry; balance?: number };
function quantity(product: Product, value: number) {
  if (product === 'eggs') return eggLabel(value);
  return number(value, 3) + (product === 'milk' ? ' L' : '');
}
function description(entry: LivestockEntry) {
  return [movements[entry.kind], entry.product && products[entry.product], entry.buyer].filter(Boolean).join(' · ');
}
function saleUnit(sale: LivestockEntry) {
  return sale.product === 'eggs' && !sale.priceUnit ? 'egg' : units[sale.product!];
}
type Ledger = { entries: LivestockEntry[]; summary: ReturnType<typeof livestockSummary> };
function Details({ entry: e, ledger }: { entry: LivestockEntry; ledger: Ledger }) {
  const sale = e.kind === 'sale' ? e : e.saleId ? ledger.entries.find(s => s.id === e.saleId) : undefined;
  const reversal = sale && reversalFor(ledger.entries,sale.id);
  const invoice = sale && ledger.summary.sales.find(row => row.sale.id === sale.id);
  return <div>
    <strong>{description(e)}</strong>
    {sale && <div><strong>{saleReference(sale)}</strong> · {prettyDate(sale.date)} · {products[sale.product!]} · {quantity(sale.product!,sale.quantity!)} · {money(sale.total!)}
      {sale.buyerPhone && <div>Buyer phone · {sale.buyerPhone}</div>}
      {sale.buyerAddress && <div>Buyer address · {sale.buyerAddress}</div>}
      {invoice && <div>Balance {money(sale.total! - invoice.confirmed)} · {money(invoice.pending)} pending · {money(invoice.balance)} left to collect</div>}
      {reversal && <Badge tone="amber">{reversal.status === 'approved' ? 'Reversed' : 'Reversal requested'}</Badge>}
    </div>}
    {e.kind === 'reversal' && <div>Restore all stock · Reverse {money(e.refundTotal || 0)} confirmed
      {!!e.directorRefund && <div>Director · {money(e.directorRefund)}</div>}
      {e.holderName && <div>{e.holderName} · {money(e.refundTotal! - (e.directorRefund || 0))}</div>}
      {e.reference && <div>Evidence · {e.reference}</div>}</div>}
    {e.kind === 'handover' && e.holderName && <div>Recovered from {e.holderName}</div>}
    {e.resolution && <div>{e.resolution}</div>}
    {e.warning && <Help>{e.warning}</Help>}
    {e.bookLine && <div>Book line · {e.bookLine}</div>}
    <AnimalDetails entry={e}/>
    {e.departureId ? <div>{reversalFor(ledger.entries,e.departureId)?.status === 'approved' ? 'Exemption voided' : 'Not applicable after departure'}</div> : !e.profile && e.quantity != null && <div>{quantity(e.product!, e.quantity)} {e.unitPrice && <>· {money(e.unitPrice)} per {saleUnit(e)} · Total {money(e.total!)}</>}</div>}
    {!!e.amount && <div>{money(e.amount)} · {e.method === 'mobile' ? 'Mobile Money' : 'Cash'} · {e.reference}
      {e.managerName && <> · To {e.managerName}</>}</div>}
    {e.kind === 'sale' && !e.amount && <div>Sold on credit</div>}
    {e.note && <div>{e.note}</div>}
    {e.reason && <div>Rejected · {e.reason}</div>}
  </div>;
}

function EntryForm({ form, close, props }: { form: Form; close: () => void; props: PageProps }) {
  const { actor, busy, dispatch, state } = props;
  const [kind, setKind] = useState(form.kind);
  const [product, setProduct] = useState<Product>('milk');
  const [qty, setQty] = useState('');
  const [date, setDate] = useState(actor.today || todayKampala());
  const [animalId, setAnimalId] = useState('');
  const [paid, setPaid] = useState(String(form.balance ?? ''));
  const sale = kind === 'sale', handover = kind === 'handover', payment = kind === 'payment';
  const traySale = sale && product === 'eggs';
  const animal = product === 'cattle' || product === 'birds';
  const entries = state.livestockEntries ?? [];
  const choices = animal && date ? saleAnimals(entries, product, date) : [];
  const untagged = animal && date ? Math.min(unassigned(entries, product, date), unassigned(entries, product)) : 0;
  const stock = sale && date ? availableForSale(entries, product, date) : 0;
  const selectedCount = animalId === 'unassigned' ? untagged : choices.find(a => a.id === animalId)?.count ?? 0;
  const maximum = traySale ? Math.floor(stock / EGGS_PER_TRAY) : animal ? Math.min(stock, selectedCount) : stock;
  const canSubmitSale = Number(qty) > 0 && Number(qty) <= maximum;
  const price = sale && date && (!animal || animalId) ? sellingPrice(state.livestockPrices, product, date, animalId) : undefined;
  let total = 0;
  if (price?.unitPrice && qty) {
    try { total = calculateAmount(Number(qty), price.unitPrice); }
    catch { total = 0; }
  }
  const managers = receivingManagers(state).filter(m => m.email.toLowerCase() !== actor.email.toLowerCase());
  const reason = ['use', 'loss', 'addition'].includes(kind);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sale && (!price || !total || !canSubmitSale)) return;
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    const payload = { ...fields, kind, saleId: form.sale?.id,
      ...(!handover && !payment && { product, quantity: Number(qty) * (traySale ? EGGS_PER_TRAY : 1) }),
      ...(sale && { priceId: price?.id, unitPrice: price?.unitPrice }),
      ...((sale || handover || payment) && { amount: Number(paid) }) };
    if (await dispatch(handover ? 'livestock.handover' : 'livestock.record', payload)) close();
  }
  return <Modal open onClose={close} title={handover ? 'Record handover to director' : payment ? 'Record buyer payment' : sale ? 'Record sale' : 'Record stock movement'}
    description={handover ? 'Record money already sent. It stays in your balance until the director confirms receipt.' :
      sale ? 'Sending the sale reserves this stock immediately. The manager confirms the sale and any payment.' :
      'The manager reviews the entry before balances change.'}>
    <form className="stack" onSubmit={submit}>
      {form.sale && <Help>{saleReference(form.sale)} · {description(form.sale)} · {prettyDate(form.sale.date)} · {money(form.balance!)} still due</Help>}
      <div className="form-grid">
        <Field label="Date"><Input name="date" type="date" required min={form.sale?.date} max={actor.today || todayKampala()} value={date}
          onChange={e => { setDate(e.target.value); setAnimalId(''); if (sale) setPaid(''); }}/></Field>
        {sale && <ReceiptNumber state={state}/>}
        {!payment && !handover && <>
          {!sale && <Field label="Movement"><Select name="kind" value={kind} onChange={e => {
            const next = e.target.value as Movement;
            setKind(next);
            if (next === 'opening' && (product === 'birds' || product === 'cattle')) {
              setProduct('milk');
              setAnimalId('');
              setQty('');
            }
          }}>
            {(['opening','use','loss'] as const).map(k => <option key={k} value={k}>{movements[k]}</option>)}
          </Select></Field>}
          <Field label="Product"><Select name="product" value={product} onChange={e => {
            setProduct(e.target.value as Product); setAnimalId(''); setQty(''); if (sale) setPaid('');
          }}>
            {(Object.keys(products) as Product[]).filter(p => kind !== 'opening' || ['milk','eggs'].includes(p))
              .map(p => <option key={p} value={p}>{products[p]}</option>)}
          </Select></Field>
          {(product === 'cattle' || product === 'birds') && <Field label={product === 'cattle' ? 'Ear tag' : 'Poultry batch'}>
            <Select key={product} name="animalId" required value={animalId} onChange={e => { setAnimalId(e.target.value); setQty(''); if (sale) setPaid(''); }}>
              <option value="">Choose stock</option>
              {choices
                .map(a => <option key={a.id} value={a.id}>{animalLabel(a)} · {a.count}</option>)}
              {untagged > 0 && <option value="unassigned">Unassigned stock · {untagged}</option>}
            </Select></Field>}
          {product === 'eggs' && !sale ? <EggCount onChange={setQty}/> :
            <Field label={traySale ? 'Full trays' : product === 'cattle' ? 'Number of cattle' : 'Quantity (' + units[product] + 's)'}
              hint={sale && date && (!animal || animalId) ? 'Available to sell · ' +
                (traySale ? maximum + ' full trays (' + stock % EGGS_PER_TRAY + ' loose eggs held)' : quantity(product, maximum)) : undefined}>
            <Input name="quantity" type="number" required min={product === 'milk' ? 0.001 : 1} max={sale ? maximum : undefined} step={product === 'milk' ? 0.001 : 1}
              value={qty} onChange={e => setQty(e.target.value)}/>
          </Field>}
          {sale && date && (!animal || animalId) && (!maximum || Number(qty) > maximum) &&
            <div className="full"><Help>{!maximum ? 'No stock available for this sale.' : 'Quantity exceeds available stock.'} Check approved stock and pending sales, use or losses.</Help></div>}
          {sale && <>
            <Field label="Buyer name"><Input name="buyer" required maxLength={100} autoComplete="off"/></Field>
            <Field label="Buyer phone number"><Input name="buyerPhone" type="tel" required maxLength={32} autoComplete="off" placeholder="07XX XXX XXX"/></Field>
            <Field className="full" label="Buyer address" hint="Enter the village or street, town and district as they should appear on the receipt.">
              <Input name="buyerAddress" required maxLength={200} autoComplete="off"/>
            </Field>
            <div className="full"><Help>{price?.unitPrice
              ? <><strong>{money(price.unitPrice)} per {units[product]}</strong> · Set by {price.recordedName} from {prettyDate(price.effectiveFrom)}</>
              : !date ? 'Choose a sale date.' : animal && !animalId ? 'Select an animal or batch to see the selling price.' :
                'No price for this date. Ask the manager to set one under Livestock → Selling prices.'}</Help></div>
          </>}
        </>}
        {(payment || (sale && price) || handover) && <>
          {sale && <div className="full"><Help>Sale total <strong>{money(total)}</strong> · Buyer balance {money(Math.max(0, total - Number(paid)))}</Help></div>}
          <Field label={handover ? 'Amount sent (UGX)' : 'Paid to manager (UGX)'} hint={sale ? 'Enter zero for a credit sale.' : undefined}>
            <Input name="amount" type="number" required min={sale ? 0 : 1} max={sale ? total : form.balance} value={paid} onChange={e => setPaid(e.target.value)}/>
          </Field>
          {(!sale || Number(paid) > 0) && <>
            {!handover && <Field label="Receiving manager"><Select required name="managerEmail" defaultValue={managers.length === 1 ? managers[0].email : ''}>
              <option value="">Select manager</option>{managers.map(m => <option key={m.email} value={m.email}>{m.name} · {m.email}</option>)}
            </Select></Field>}
            <Field label="Payment method"><Select name="method"><option value="cash">Cash</option><option value="mobile">Mobile Money</option></Select></Field>
            <Field label="Receipt or transaction reference"><Input name="reference" required maxLength={80}/></Field>
          </>}
        </>}
        {(kind === 'use' || kind === 'loss') && <Field label="Book line (optional)" hint="Use a different reference for separate identical entries."><Input name="bookLine" maxLength={80}/></Field>}
        <Field className="full" label={reason ? 'Explanation' : 'Notes (optional)'}><Input name="note" required={reason} maxLength={250}/></Field>
      </div>
      <div className="form-actions"><Button type="button" variant="secondary" onClick={close}>Cancel</Button>
        {sale && (!total || !canSubmitSale) ? <Button type="submit" disabled>Send to manager</Button> :
          <Submit busy={busy}>{handover ? 'Request acknowledgement' : 'Send to manager'}</Submit>}
      </div>
    </form>
  </Modal>;
}

export function LivestockPage(props: PageProps) {
  const { actor, state, busy, dispatch, weekStart } = props;
  const [tab, setTab] = useState('Overview');
  const [focus, setFocus] = useState('');
  const [form, setForm] = useState<Form | null>(null);
  const [eggSelection, setEggSelection] = useState<EggSelection>();
  const [review, setReview] = useState<{ id: string; reject: boolean } | null>(null);
  const [linkedId, setLinkedId] = useState(props.recordId);
  const [correction,setCorrection] = useState<Correction>();
  const [filter, setFilter] = useState('all');
  const [buyerSearch, setBuyerSearch] = useState('');
  const entries = [...(state.livestockEntries || [])].sort((a,b) => b.date.localeCompare(a.date) || b.recordedAt.localeCompare(a.recordedAt));
  const summary = livestockSummary(entries);
  const ledger = { entries, summary };
  const animals = animalRegister(entries);
  const active = activeHolderIds(state);
  const sales = summary.sales.filter(({ sale }) => [sale.buyer, sale.buyerPhone, sale.buyerPhone?.replace(/\D/g,''), products[sale.product!], sale.animalLabel, sale.date, sale.reference, saleReference(sale)]
    .join(' ').toLowerCase().includes(buyerSearch.trim().toLowerCase()));
  const clerk = actor.roles.includes('clerk'), manager = actor.roles.includes('manager');
  const holder = summary.holders.get(actor.id);
  const available = holder ? holder.held - holder.pending : 0;
  const current = entries.find(e => e.id === review?.id && canReview(e, actor));
  const linked = linkedId && entries.find(e => e.id === linkedId);
  const visible = entries.filter(e => filter === 'all' || filter === e.status)
    .sort((a,b) => Number(b.status === 'pending') - Number(a.status === 'pending'));
  const end = addDays(weekStart, 6);
  const production = (p: Product) => entries.reduce((total, e) => total + (e.status === 'approved' && e.product === p &&
    e.kind === 'production' && e.date >= weekStart && e.date <= end ? e.quantity! : 0), 0);
  async function decide(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!current || !review) return;
    const reason = new FormData(event.currentTarget).get('reason');
    if (await dispatch(current.kind === 'handover' || current.kind === 'reversal' ? 'livestock.receive' : 'livestock.review',
      { id: current.id, decision: review.reject ? 'reject' : 'approve', reason })) setReview(null);
  }
  return <>
    <PageHeading eyebrow="ESTATE OPERATIONS" title="Livestock" description="Cattle and poultry · Stock and proceeds across all dates">
      {clerk && (tab === 'Overview' || tab === 'Poultry') &&
        <Button variant="secondary" onClick={() => setEggSelection({ date: actor.today || todayKampala() })}><Plus size={16}/>Record eggs</Button>}
      {clerk && (tab === 'Overview' || tab === 'Sales') && <><Button variant="secondary" onClick={() => setForm({ kind: 'opening' })}><Plus size={16}/>Stock movement</Button>
        <Button onClick={() => setForm({ kind: 'sale' })}><Plus size={16}/>Record sale</Button></>}
      {manager && available > 0 && <Button onClick={() => setForm({ kind: 'handover', balance: available })}>Record handover <ArrowUpRight size={16}/></Button>}
    </PageHeading>
    <div className="tabs" aria-label="Livestock sections">
      {['Overview','Sales','Cattle','Poultry','Production','Selling prices','Analytics'].map(t => <button key={t}
        className={'tab' + (t === tab ? ' active' : '')} aria-pressed={tab === t}
        onClick={() => { setTab(t); setFocus(''); }}>{t}</button>)}
    </div>
    {(tab === 'Cattle' || tab === 'Poultry') && <AnimalRegister key={tab} props={props} species={tab === 'Cattle' ? 'cattle' : 'birds'}
      invoice={ref => { setBuyerSearch(ref); setTab('Sales'); }}
      analyse={id => { setFocus(id); setTab('Analytics'); }}/>}
    {tab === 'Production' && <ProductionBook props={props} recordEggs={setEggSelection}/>}
    {tab === 'Selling prices' && <LivestockPrices props={props}/>}
    {tab === 'Analytics' && <AnimalAnalytics entries={state.livestockEntries || []} today={actor.today || todayKampala()} initial={focus}/>}
    {(tab === 'Overview' || tab === 'Sales') && <>
    <div className="stat-grid">
      <Stat label="Approved sales" value={money(summary.sold)} note={money(summary.collected) + ' collected'}/>
      <Stat label="Still to collect" value={money(summary.due)} note="Excludes pending payments"/>
      <Stat label="Awaiting manager receipt" value={money(summary.awaiting)} note="Reported payments"/>
      <Stat label="Held by managers" value={money(summary.held)} note={money(summary.handedOver) + ' received by director'}/>
    </div>
    <div className="stack">
      {tab === 'Overview' && actor.roles.includes('director') && <CustodyPanel props={props} summary={summary} open={setCorrection}/>}
      {tab === 'Overview' && <Panel className="panel-pad stack">
        <h2>Production categories</h2>
        {(['cattle','birds'] as const).map(species => {
          const group = animals.filter(a => a.species === species);
          const registered = group.reduce((sum,a) => sum + a.count,0);
          const producing = group.reduce((sum,a) => sum + (productive(a.stage) ? a.count : 0),0);
          return <div key={species}><strong>{products[species]} · {number(summary.stock[species])}</strong>
            <p>{number(producing)} {species === 'birds' ? 'laying' : 'milking'} · {number(registered - producing)} non-producing · {number(summary.stock[species] - registered)} unassigned</p></div>;
        })}
      </Panel>}
      {tab === 'Overview' && summary.holders.size > 0 && <Panel className="panel-pad stack">
        <h2>Manager balances</h2>
        {[...summary.holders].map(([id,h]) => <div key={id}><strong>{h.name} · {money(h.held)}</strong>
          <p>{money(h.pending)} reserved · {money(h.held - h.pending)} {active.has(id) ? 'available for handover' : 'with inactive manager'}</p></div>)}
      </Panel>}
      {tab === 'Overview' && <Panel>
        <div className="toolbar"><h2>Activity & approvals</h2>
          <Select aria-label="Activity status" value={filter} onChange={e => setFilter(e.target.value)}>
            <option value="pending">Pending review</option><option value="approved">Approved</option>
            <option value="rejected">Rejected</option><option value="all">All activity</option>
          </Select>
        </div>
        {!visible.length ? <Empty title="No matching entries" description="Choose another status to see more activity."/> :
          <div className="table-wrap"><table className="data-table"><thead><tr><th>Date & recorder</th><th>Details</th><th>Status</th><th>Review</th></tr></thead>
            <tbody>{visible.map(e => <tr key={e.id}>
              <td>{prettyDate(e.date)}<small>{e.recordedName}</small></td><td><Details entry={e} ledger={ledger}/></td>
              <td><Badge tone={e.status === 'approved' ? 'green' : e.status === 'pending' ? 'amber' : 'red'}>{e.status}</Badge></td>
              <td>{canReview(e, actor) ? <div className="heading-actions">
                <Button onClick={() => setReview({ id: e.id, reject: false })}>{e.amount ? 'Confirm receipt' : 'Approve'}</Button>
                <Button variant="secondary" onClick={() => setReview({ id: e.id, reject: true })}>Reject</Button>
              </div> : e.reviewedName || (e.kind === 'handover' || e.kind === 'reversal' ? 'Director' : e.managerName || 'Manager')}</td>
            </tr>)}</tbody></table></div>}
      </Panel>}
      <Panel>
        <div className="panel-header"><div><h2>Stock available for sale</h2>
          <p>Production from {prettyDate(weekStart)} to {prettyDate(end)}. Approved stock already excludes sales, estate use and losses. Pending outgoings reserve stock until review.</p></div></div>
        <div className="table-wrap"><table className="data-table"><thead><tr><th>Product</th><th>Available to sell</th><th>Reserved</th><th>Approved stock</th><th>Sold to date</th><th>Produced this week</th></tr></thead>
          <tbody>{(Object.keys(products) as Product[]).map(p => <tr key={p}><td>{products[p]}</td>
            <td><strong>{p === 'eggs' ? Math.floor(summary.available.eggs / EGGS_PER_TRAY) + ' full trays' : quantity(p, summary.available[p])}</strong>
              {p === 'eggs' && <small>{summary.available.eggs % EGGS_PER_TRAY} loose eggs held</small>}</td>
            <td>{quantity(p, summary.reserved[p])}</td>
            <td>{quantity(p, summary.stock[p])}</td>
            <td>{quantity(p, summary.soldQuantity[p])}</td>
            <td>{p === 'milk' || p === 'eggs' ? quantity(p, production(p)) : '—'}</td></tr>)}</tbody></table></div>
      </Panel>
      <Panel>
        <div className="toolbar"><h2>Sales & buyer payments</h2>
          <SearchInput value={buyerSearch} onChange={setBuyerSearch} placeholder="Find invoice, buyer, phone, product or tag"/>
        </div>
        {!sales.length ? <Empty title={buyerSearch ? 'No matching sales' : 'No approved sales yet'} description={buyerSearch ? 'Try a different buyer or product.' : 'Approved sales appear here for printing and later payments.'}/> :
          <div className="table-wrap"><table className="data-table"><thead><tr><th>Buyer & date</th><th>Product</th><th>Sale total</th>
            <th>Customer copy</th><th>Confirmed</th><th>Pending</th><th>Balance due</th>{clerk && <th>Payment</th>}</tr></thead>
            <tbody>{sales.map(({ sale, confirmed, pending, balance }) => <tr key={sale.id}>
              <td>{sale.buyer}{sale.buyerPhone && <small>{sale.buyerPhone}</small>}<small>{saleReference(sale)}</small><small>{prettyDate(sale.date)}</small></td>
              <td>{products[sale.product!]} · {quantity(sale.product!, sale.quantity!)}
                {sale.unitPrice && <small>{money(sale.unitPrice)} per {saleUnit(sale)}</small>}</td>
              <td>{money(sale.total!)}</td><td><SalesReceipt state={state} sale={sale} paid={confirmed} dispatch={props.dispatch}/></td>
              <td>{money(confirmed)}</td><td>{money(pending)}</td><td><strong>{money(sale.total! - confirmed)}</strong>
                {pending > 0 && <small>{money(balance)} still to collect</small>}</td>
              {clerk && <td>{reversalFor(entries,sale.id) ? 'Reversal requested' : <div className="stack">{balance > 0 ? <Button variant="secondary" onClick={() => setForm({ kind: 'payment', sale, balance })}>Record payment</Button>
                : pending ? 'Awaiting receipt' : <Badge tone="green">Paid</Badge>}
                {!pending && <Button variant="secondary" onClick={() => setCorrection({kind:'reversal',id:sale.id})}>Reverse sale</Button>}
              </div>}</td>}
            </tr>)}</tbody></table></div>}
      </Panel>
    </div>
    </>}
    {correction && <CorrectionForm props={props} summary={summary} request={correction} close={() => setCorrection(undefined)}/>}
    {form && <EntryForm form={form} close={() => setForm(null)} props={props}/>}
    {clerk && eggSelection && <EggCollection props={props} initial={eggSelection} close={() => setEggSelection(undefined)}
      openPoultry={() => { setEggSelection(undefined); setTab('Poultry'); }}/>}
    {linked && <Modal open onClose={() => setLinkedId(undefined)} title={description(linked)}
      description={prettyDate(linked.date) + ' · Recorded by ' + linked.recordedName}>
      <div className="stack">
        <div><Badge tone={linked.status === 'pending' ? 'amber' : linked.status === 'approved' ? 'green' : 'red'}>{linked.status}</Badge></div>
        <Details entry={linked} ledger={ledger}/>
        <div className="form-actions">
          <Button variant="secondary" onClick={() => setLinkedId(undefined)}>Close</Button>
          {canReview(linked, actor) && <>
            <Button variant="secondary" onClick={() => { setLinkedId(undefined); setReview({ id: linked.id, reject: true }); }}>Reject</Button>
            <Button onClick={() => { setLinkedId(undefined); setReview({ id: linked.id, reject: false }); }}>
              {linked.amount ? 'Review receipt' : 'Review for approval'}
            </Button>
          </>}
        </div>
      </div>
    </Modal>}
    {current && review && <Modal open onClose={() => setReview(null)} title={review.reject ? 'Reject entry' : current.amount ? 'Confirm money received' : 'Approve entry'}
      description={prettyDate(current.date) + ' · Recorded by ' + current.recordedName}>
      <form className="stack" onSubmit={decide}>
        <Details entry={current} ledger={ledger}/>
        {!review.reject && current.kind === 'reversal' && <Help>Verify the returned stock and refund evidence. Approval voids the invoice and adjusts proceeds.</Help>}
        {review.reject ? <Field label="Reason for rejection"><Input required name="reason" maxLength={250}/></Field> :
          !!current.amount && <Help>Confirm only if you personally received {money(current.amount)}. This records the receipt in HORTE.</Help>}
        <div className="form-actions"><Button type="button" variant="secondary" onClick={() => setReview(null)}>Cancel</Button>
          <Submit busy={busy}>{review.reject ? 'Reject entry' : current.amount ? 'I received ' + money(current.amount) : 'Approve entry'}</Submit>
        </div>
      </form>
    </Modal>}
  </>;
}
