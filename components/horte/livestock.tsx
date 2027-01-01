'use client';

import { useMemo, useState, type FormEvent } from 'react';
import { Plus, ArrowUpRight } from 'lucide-react';
import type { PageProps } from '@/lib/types';
import { activeHolderIds, livestockFinanceTab, availableForSale, canReview, livestockSummary, livestockUnits as units, movements, products, sellingPrice, type LivestockEntry, type Movement, type Product } from '@/lib/livestock';
import { calculateAmount } from '@/lib/domain';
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
import { money, number, prettyDate, todayKampala } from '@/lib/format';
import { analyticsWeek } from '@/lib/analytics';
import { livestockReport } from '@/lib/livestock-report';
import { ReportingPeriod, type CustomPeriod } from './reporting-period';
import { Button, Badge, DisclosurePanel, Empty, Field, Help, Input, Modal, PageHeading, Panel, SearchInput, Select, Stat, Submit } from './ui';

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

function EntryForm({ form, close, props }: { form: Form; close: () => void; props: WorkspaceProps }) {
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
  return <Modal open onClose={close} title={handover ? (props.finance?.source==='Coffee'?'Record coffee handover to director':'Record handover to director') : payment ? 'Record buyer payment' : sale ? 'Record sale' : 'Record stock movement'}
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
                'No price for this date. Ask the manager to set one under Production & sales → Selling prices.'}</Help></div>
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

export function ManagerCash({date, results, current, active,source='Livestock'}: {
  source?:string; date:string; results:Pick<ReturnType<typeof livestockReport>,'held'|'pendingHandover'>; current?:Ledger['summary']; active:Set<string>;
}) {
  const holders = current ? [...current.holders] : [];
  const reserved = holders.reduce((sum,[,h]) => sum + h.pending, 0);
  const forHandover = holders.reduce((sum,[id,h]) => active.has(id) ? sum + h.held - h.pending : sum, 0);
  const refunds = current ? reserved - current.pendingHandover : 0;
  const single = holders.length === 1 && active.has(holders[0][0]) ? holders[0][1] : undefined;
  return <Panel>
    <div className="panel-header"><div>
      <h2>Manager cash balance · {source}</h2>
      <p>{single && <>{single.name} · </>}As of {prettyDate(date)} · Includes money carried forward</p>
    </div></div>
    <div className="manager-cash">
      <div><span>Cash held by {holders.length > 1 ? 'managers' : 'manager'}</span><strong>{money(results.held)}</strong></div>
      <div><span>Awaiting director confirmation</span><strong>{money(results.pendingHandover)}</strong></div>
      {current && <div><span>Available for handover</span><strong>{money(forHandover)}</strong></div>}
      {refunds > 0 && <div><span>Reserved for refunds</span><strong>{money(refunds)}</strong></div>}
      {results.pendingHandover > 0 && <p>Cash held includes pending handovers until the director confirms receipt.</p>}
      {!single && holders.map(([id,h]) => <p key={id}><strong>{h.name}</strong> · {money(h.held)} held · {money(h.pending)} reserved · {money(h.held - h.pending)} {active.has(id) ? 'available for handover' : 'with inactive manager'}</p>)}
    </div>
  </Panel>;
}

type WorkspaceProps = PageProps & {
  onInvoice?: (id:string, date:string) => void;
  finance?: { source?:string; tab:'Livestock sales' | 'Handovers'; period:CustomPeriod };
};

export function LivestockPage(props: WorkspaceProps) {
  const { actor, state, busy, dispatch, weekStart } = props;
  const [register, setTab] = useState('Overview');
  const finance = props.finance;
  const tab = finance?.tab ?? register;
  const selling = tab === 'Livestock sales';
  const handovers = tab === 'Handovers';
  const [focus, setFocus] = useState('');
  const [form, setForm] = useState<Form | null>(null);
  const [eggSelection, setEggSelection] = useState<EggSelection>();
  const [review, setReview] = useState<{ id: string; reject: boolean } | null>(null);
  const [linkedId, setLinkedId] = useState(props.recordId);
  const [correction,setCorrection] = useState<Correction>();
  const [filter, setFilter] = useState(selling ? 'pending' : 'all');
  const [buyerSearch, setBuyerSearch] = useState(() => {
    const target = state.livestockEntries?.find(e => e.id === props.recordId);
    return selling && target?.kind === 'sale' && target.status === 'approved' ? saleReference(target) : '';
  });
  const today = actor.today || todayKampala();
  const week = analyticsWeek(today, props.initialRecordWeek ?? weekStart);
  const [range, setRange] = useState<CustomPeriod | null>(null);
  const {from, to} = finance?.period ?? range ?? week;
  const inPeriod = (date: string) => date >= from && date <= to;
  const results = useMemo(() => livestockReport(state, from, to), [state, from, to]);
  // Transaction forms and outstanding balances must always use the live ledger.
  const entries = [...(state.livestockEntries || [])].sort((a,b) => b.date.localeCompare(a.date) || b.recordedAt.localeCompare(a.recordedAt));
  const summary = livestockSummary(entries);
  const ledger = { entries, summary };
  const animals = range ? animalRegister(entries.filter(e=>e.date<=to),to) : [];
  const active = activeHolderIds(state);
  const sales = summary.sales.filter(({ sale }) => inPeriod(sale.date) && [sale.buyer, sale.buyerPhone, sale.buyerPhone?.replace(/\D/g,''), products[sale.product!], sale.animalLabel, sale.date, sale.reference, saleReference(sale)]
    .join(' ').toLowerCase().includes(buyerSearch.trim().toLowerCase()));
  const clerk = actor.roles.includes('clerk'), manager = actor.roles.includes('manager');
  const holder = summary.holders.get(actor.id);
  const available = holder ? holder.held - holder.pending : 0;
  const current = entries.find(e => e.id === review?.id && canReview(e, actor));
  const linked = linkedId && entries.find(e => e.id === linkedId && livestockFinanceTab(e.kind) === finance?.tab);
  const activity = entries.filter(e => inPeriod(e.date) && livestockFinanceTab(e.kind) === finance?.tab);
  const pending = activity.filter(e => e.status === 'pending').length;
  const visible = activity.filter(e => filter === 'all' || filter === e.status)
    .sort((a,b) => Number(b.status === 'pending') - Number(a.status === 'pending'));
  async function decide(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!current || !review) return;
    const reason = new FormData(event.currentTarget).get('reason');
    if (await dispatch(current.kind === 'handover' || current.kind === 'reversal' ? 'livestock.receive' : 'livestock.review',
      { id: current.id, decision: review.reject ? 'reject' : 'approve', reason })) setReview(null);
  }
  return <>
    {!finance && <>
      <PageHeading eyebrow="ESTATE OPERATIONS" title="Livestock" description="Cattle, poultry, daily production and stock">
        {clerk && (tab === 'Overview' || tab === 'Poultry') &&
          <Button variant="secondary" onClick={() => setEggSelection({ date: today })}><Plus size={16}/>Record eggs</Button>}
        {clerk && tab === 'Overview' && <Button variant="secondary" onClick={() => setForm({ kind: 'opening' })}><Plus size={16}/>Stock movement</Button>}
      </PageHeading>
      <div className="tabs" aria-label="Livestock sections">
        {['Overview','Cattle','Poultry','Production','Analytics'].map(t => <button key={t}
          className={'tab' + (t === tab ? ' active' : '')} aria-pressed={tab === t}
          onClick={() => { setTab(t); setFocus(''); }}>{t}</button>)}
      </div>
      {['Overview','Analytics'].includes(tab) && <ReportingPeriod today={today} week={week} range={range} setRange={setRange}/>}
    </>}
    {(tab === 'Cattle' || tab === 'Poultry') && <AnimalRegister key={tab} props={props} species={tab === 'Cattle' ? 'cattle' : 'birds'}
      invoice={props.onInvoice} analyse={id => { setFocus(id); setTab('Analytics'); }}/>}
    {tab === 'Production' && <ProductionBook props={props} recordEggs={setEggSelection}/>}
    {tab === 'Analytics' && <AnimalAnalytics entries={state.livestockEntries || []} today={today} start={from} end={to} initial={focus}/>}
    {(tab === 'Overview' || finance) && <>
    {tab === 'Overview' && <div className="stat-grid">
      <Stat label="Milk produced" value={quantity('milk',results.milk)} note={'Morning ' + quantity('milk',results.morning) + ' · Evening ' + quantity('milk',results.evening)}/>
      <Stat label="Eggs collected" value={eggLabel(results.eggs)} note="Approved collections"/>
      {results.rows.filter(r => r.product === 'cattle' || r.product === 'birds').map(r =>
        <Stat key={r.product} label={products[r.product] + ' added'} value={number(r.added)} note="Approved entries in this period"/>)}
    </div>}
    <div className="stack livestock-overview">
      {selling && <>
        <Panel>
          <div className="panel-header"><div><h2>Available for sale today</h2>
            <p>Live stock after reservations · {prettyDate(today)}</p></div>
            {clerk && <Button onClick={() => setForm({ kind: 'sale' })}><Plus size={16}/>Record sale</Button>}
          </div>
          <div className="sale-stock">{results.rows.map(({product}) =>
            <div key={product}><span>{products[product]}</span><strong>{quantity(product,summary.available[product])}</strong></div>)}</div>
        </Panel>
        <div className="stat-grid">
          <Stat label="Approved sales" value={money(results.sales)} note="Selected period"/>
          <Stat label="Net collections" value={money(results.collected)} note="By payment date"/>
          <Stat label="Still to collect" value={money(results.due)} note={'Through ' + prettyDate(to)}/>
          <Stat label="Awaiting manager receipt" value={money(results.awaiting)} note={'Through ' + prettyDate(to)}/>
        </div>
      </>}
      {handovers && <>
        <ManagerCash source={finance?.source} date={to} results={results} current={to===today ? summary : undefined} active={active}/>
        {manager && available > 0 && <div className="heading-actions">
          <Button onClick={() => setForm({ kind: 'handover', balance: available })}>Record handover <ArrowUpRight size={16}/></Button>
          <span>Your available balance today · {money(available)}</span>
        </div>}
        {actor.roles.includes('director') && <CustodyPanel props={props} summary={summary} open={setCorrection}/>}
      </>}
      {range && tab === 'Overview' && <DisclosurePanel title={`Production categories at ${prettyDate(to)}`}>
        <div className="panel-pad stack">
        {(['cattle','birds'] as const).map(species => {
          const group = animals.filter(a => a.species === species);
          const registered = group.reduce((sum,a) => sum + a.count,0);
          const producing = group.reduce((sum,a) => sum + (productive(a.stage) ? a.count : 0),0);
          const closing = results.rows.find(row=>row.product===species)!.closing;
          return <div key={species}><strong>{products[species]} · {number(closing)}</strong>
            <p>{number(producing)} {species === 'birds' ? 'laying' : 'milking'} · {number(registered - producing)} non-producing · {number(closing - registered)} unassigned</p></div>;
        })}
        </div>
      </DisclosurePanel>}
      <DisclosurePanel title={handovers ? 'Handover history & approvals' : selling ? 'Sales, payments & approvals' : 'Activity & approvals'}
        collapsible={!finance} badge={pending > 0 && <Badge tone="amber">{pending} pending</Badge>}
        controls={
          <Select aria-label="Activity status" value={filter} onChange={e => setFilter(e.target.value)}>
            <option value="pending">Pending review</option><option value="approved">Approved</option>
            <option value="rejected">Rejected</option><option value="all">All statuses</option>
          </Select>
        }>
        {!visible.length ? <Help>{filter === 'pending' ? 'No pending entries in this period.' : 'No matching entries. Choose another status or a custom period.'}</Help> :
          <div className="table-wrap"><table className="data-table"><thead><tr><th>Date & recorder</th><th>Details</th><th>Status</th><th>Review</th></tr></thead>
            <tbody>{visible.map(e => <tr key={e.id}>
              <td>{prettyDate(e.date)}<small>{e.recordedName}</small></td><td><Details entry={e} ledger={ledger}/></td>
              <td><Badge tone={e.status === 'approved' ? 'green' : e.status === 'pending' ? 'amber' : 'red'}>{e.status}</Badge></td>
              <td>{canReview(e, actor) ? <div className="heading-actions">
                <Button onClick={() => setReview({ id: e.id, reject: false })}>{e.amount ? 'Confirm receipt' : 'Approve'}</Button>
                <Button variant="secondary" onClick={() => setReview({ id: e.id, reject: true })}>Reject</Button>
              </div> : e.reviewedName || (e.kind === 'handover' || e.kind === 'reversal' ? 'Director' : e.managerName || 'Manager')}</td>
            </tr>)}</tbody></table></div>}
      </DisclosurePanel>
      {!finance && <DisclosurePanel title="Production & stock movements">
        <Help>{prettyDate(from)} – {prettyDate(to)} · {range?'Closing stock includes carry-over.':'Choose Custom period for closing stock.'}</Help>
        <div className="table-wrap"><table className="data-table"><thead><tr>
          <th>Product</th><th>Added</th><th>Produced</th><th>Sold</th><th>Estate use</th><th>Lost</th>
          {range && <><th>Closing stock</th><th>Reserved</th><th>Available at period end</th></>}
        </tr></thead>
          <tbody>{results.rows.map(({product:p,added,produced,sold,used,lost,closing,reserved,available}) => <tr key={p}>
            <td>{products[p]}</td><td>{quantity(p,added)}</td>
            <td>{p === 'milk' || p === 'eggs' ? quantity(p,produced) : '—'}</td>
            <td>{quantity(p,sold)}</td><td>{quantity(p,used)}</td><td>{quantity(p,lost)}</td>
            {range && <><td>{quantity(p,closing)}</td><td>{quantity(p,reserved)}</td><td>{quantity(p,available)}</td></>}
          </tr>)}</tbody></table></div>
      </DisclosurePanel>}
      {selling && <DisclosurePanel title="Sales & buyer payments" collapsible={false}
        controls={<SearchInput value={buyerSearch} onChange={setBuyerSearch} placeholder="Find invoice, buyer, phone, product or tag"/>}>
        <Help>Sales are listed by sale date with live payment balances. Choose Custom period for an older invoice.</Help>
        {!sales.length ? <Empty title={buyerSearch ? 'No matching sales' : 'No approved sales in this period'} description="Try another period or buyer."/> :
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
      </DisclosurePanel>}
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
      description={(finance?.source==='Coffee'?'Coffee · ':'') + prettyDate(current.date) + ' · Recorded by ' + current.recordedName}>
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
