'use client';

import Image from 'next/image';
import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, RotateCcw } from 'lucide-react';
import { money, number, prettyDate } from '@/lib/format';
import { products } from '@/lib/livestock';
import { filterReceiptBook, receiptBook, type BookFilter } from '@/lib/sales-receipt';
import { bookVolume, nextReceiptSerial, pageLabel, pageNumber, pagesPerBook } from '@/lib/receipt-numbers';
import { CROP_LABELS, type Dispatch, type EstateState } from '@/lib/types';
import { ReceiptPaper, SalesReceipt } from './sales-receipt';
import { Badge, Button, Empty, Field, Input, Panel, SearchInput, Select } from './ui';

const initial: BookFilter = { query: '', product: 'all', status: 'all', from: '', to: '' };
const pageSize = 20;

export function ReceiptBook({ state, dispatch }: { state: EstateState; dispatch: Dispatch }) {
  const [view,setView] = useState<'Book'|'Register'|'Archive'>('Book');
  const [serial,setSerial] = useState<number>();
  const [jump,setJump] = useState('');
  const [volume,setVolume] = useState(0);
  const [missing,setMissing] = useState(false);
  const [filter, setFilter] = useState(initial);
  const [page, setPage] = useState(1);
  const archive = view === 'Archive';
  const entries = useMemo(() => receiptBook(state, archive ? 'archive' : 'numbered'), [state,archive]);
  const next = nextReceiptSerial(state);
  const index = Math.max(0,entries.findIndex(row => row.receiptSerial === serial));
  const selected = entries[index];
  const lastVolume = bookVolume(Math.max(1,next-1));
  const rows = useMemo(() => filterReceiptBook(entries, filter), [entries, filter]);
  const pages = Math.max(1, Math.ceil(rows.length / pageSize));
  const current = Math.min(page, pages);
  const start = (current - 1) * pageSize;
  const invalidRange = filter.from && filter.to && filter.from > filter.to;
  const totals = rows.reduce((t,row) => row.stamp ? t : ({
    total: t.total + row.total, received: t.received + row.received, pending: t.pending + row.pending,
  }), { total: 0, received: 0, pending: 0 });

  function update(changes: Partial<BookFilter>) {
    setFilter(previous => ({ ...previous, ...changes }));
    setPage(1);
  }
  function showPage(number: number) {
    setSerial(number);
    setVolume(bookVolume(number));
    setMissing(false);
    setJump('');
    setView('Book');
  }

  return <div className="receipt-book">
    <Panel className="book-cover">
      <header>
        <Image src="/horte-logo.webp" unoptimized width={138} height={76} alt="HORTE"/>
        <div><div className="eyebrow">Hippos of the River Tea Estate</div>
          <h1>Receipt book</h1>
          <p>{archive ? 'Earlier sales retain their original references.' : 'Each new crop or livestock sale takes one numbered page.'}</p>
        </div>
        <div className="book-next"><span>Next receipt · Book {bookVolume(next)}</span><strong>{pageNumber(next)}</strong></div>
      </header>
      <div className="book-tabs" aria-label="Receipt book views">
        {(['Book','Register','Archive'] as const).map(tab => <button key={tab} type="button" aria-pressed={view===tab}
          onClick={() => { if (tab!==view) {setView(tab);update(initial);setMissing(false);} }}>{tab}</button>)}
      </div>
      {view !== 'Book' && <dl>
        <div><dt>Sales value</dt><dd>{money(totals.total)}</dd></div>
        <div><dt>Confirmed payments</dt><dd>{money(totals.received)}</dd></div>
        <div><dt>Balance due</dt><dd>{money(totals.total - totals.received)}</dd></div>
      </dl>}
    </Panel>
    {view === 'Book' ? <Panel className="book-reader">
      {!selected ? <div className="book-opening">
        <p className="eyebrow">Book 1 · First available receipt</p>
        <strong>00001</strong><h2>Ready for the first sale</h2>
        <p>Record a sale in Production &amp; sales. HORTE will fill in the receipt number and add the page when you save.</p>
        <Button variant="secondary" onClick={() => {setView('Archive');update(initial);}}>View earlier sales</Button>
      </div> : <>
        <div className="book-turn">
          <Button variant="secondary" disabled={index===entries.length-1} onClick={() => showPage(entries[index+1].receiptSerial!)}><ChevronLeft/>Previous</Button>
          <strong>{pageLabel(selected.receiptSerial!)}</strong>
          <Button variant="secondary" disabled={!index} onClick={() => showPage(entries[index-1].receiptSerial!)}>Next<ChevronRight/></Button>
        </div>
        <form className="book-jump" onSubmit={e => {
          e.preventDefault();
          const target = ((volume || lastVolume)-1) * pagesPerBook + Number(jump);
          if (!Number(jump) || !entries.some(row => row.receiptSerial===target)) {setMissing(true);return;}
          showPage(target);
        }}>
          {lastVolume > 1 && <Select aria-label="Book volume" value={volume || lastVolume} onChange={e=>setVolume(Number(e.target.value))}>
            {Array.from({length:lastVolume},(_,i)=><option key={i} value={i+1}>Book {i+1}</option>)}
          </Select>}
          <Input aria-label="Receipt number" inputMode="numeric" maxLength={5} pattern="[0-9]{1,5}" placeholder="Receipt no." value={jump}
            onChange={e=>{setJump(e.target.value);setMissing(false);}} required/>
          <Button type="submit" variant="secondary">Go</Button>
          <Button type="button" variant="ghost" onClick={() => showPage(entries[0].receiptSerial!)}>Latest</Button>
        </form>
        {missing && <p role="alert">No saved page has that number in this book.</p>}
        <div className="book-leaf" key={selected.receiptSerial}>
          {selected.stamp ? <ReceiptPaper doc={{...selected,payments:[]}}/> :
            <SalesReceipt embedded state={state} sale={selected.sale} paid={selected.received} dispatch={dispatch}/>}
        </div>
      </>}
    </Panel> : <Panel>
      <div className="book-filters">
        <SearchInput value={filter.query} onChange={query => update({query})} placeholder="Buyer, phone or sale no."/>
        <Field label="Product"><Select value={filter.product} onChange={e => update({product:e.target.value as BookFilter['product']})}>
          <option value="all">All products</option>
          <optgroup label="Crops">{Object.entries(CROP_LABELS).map(([id,label]) => <option key={id} value={id}>{label}</option>)}</optgroup>
          <optgroup label="Livestock">{Object.entries(products).map(([id,label]) => <option key={id} value={id}>{label}</option>)}</optgroup>
        </Select></Field>
        <Field label="Payment status"><Select value={filter.status} onChange={e => update({status:e.target.value as BookFilter['status']})}>
          <option value="all">All statuses</option><option>Paid in full</option><option>Part paid</option><option>Unpaid</option>
          {!archive && <><option>Pending</option><option>Void</option><option>Cancelled</option></>}
        </Select></Field>
        <Field label="Sold from"><Input type="date" value={filter.from} max={filter.to} onChange={e => update({from:e.target.value})}/></Field>
        <Field label="Sold through"><Input type="date" value={filter.to} min={filter.from} onChange={e => update({to:e.target.value})}/></Field>
      </div>
      <div className="book-results">
        <p aria-live="polite">{invalidRange ? 'Choose an end date on or after the start date.' :
          <><strong>{rows.length} {rows.length === 1 ? 'entry' : 'entries'}</strong> · Totals exclude pending, void and cancelled sales.
            {totals.pending > 0 && <> Balance includes {money(totals.pending)} awaiting confirmation.</>}</>}</p>
        <Button variant="ghost" onClick={() => update(initial)}><RotateCcw/>Reset</Button>
      </div>
      {!invalidRange && (!rows.length ? <Empty title={entries.length ? 'No matching sales' : 'No sales yet'}
        description={entries.length ? 'Change the filters or reset the book.' : archive ? 'No earlier sales are available.' : 'Record sales in Production & sales.'}/> :
        <ul className="book-list">
          {rows.slice(start, start + pageSize).map(row => <li key={row.product + '-' + row.sale.id}>
            <div className="book-sale"><strong>{row.buyer}</strong><span>{prettyDate(row.date)} · {row.item}</span>
              <small>{row.reference}</small></div>
            <div className="book-status"><Badge tone={row.stamp ? 'amber' : !row.received ? 'neutral' : row.balance ? 'amber' : 'green'}>{row.status}</Badge>
              <span>{number(row.quantity,3)} × UGX {number(row.price,3)} per {row.unit}</span></div>
            <div className="book-amount"><strong>{money(row.total)}</strong>
              {!row.stamp && row.balance > 0 && <span>{money(row.balance)} due</span>}
              {row.pending > 0 && <small>{money(row.pending)} pending</small>}</div>
            {row.receiptSerial ? <Button variant="secondary" onClick={() => showPage(row.receiptSerial!)}>Open page</Button> : row.stamp ? <span>{row.stamp} · {row.reason}</span> :
              <SalesReceipt state={state} sale={row.sale} paid={row.received} dispatch={dispatch}/>}
          </li>)}
        </ul>)}
      {pages > 1 && <div className="book-pages">
        <Button variant="secondary" disabled={current===1} onClick={() => setPage(current-1)}><ChevronLeft/>Previous</Button>
        <span>{current} / {pages}</span>
        <Button variant="secondary" disabled={current===pages} onClick={() => setPage(current+1)}>Next<ChevronRight/></Button>
      </div>}
    </Panel>}
  </div>;
}
