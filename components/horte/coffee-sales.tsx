'use client';

import { useState, type FormEvent } from 'react';
import { HASS_GRADES } from '@/lib/hass';
import { cropPrice } from '@/lib/coffee-sales';
import { cropStock, stockKey } from '@/lib/crop-stock';
import { hasRole, money, number, prettyDate, todayKampala } from '@/lib/format';
import { canReview } from '@/lib/livestock';
import { receivingManagers } from '@/lib/mobile-money';
import { saleReference } from '@/lib/sales-receipt';
import type { EstateState, PageProps } from '@/lib/types';
import { Badge, Button, Field, Help, Input, Panel, Select, Submit } from './ui';

export function CropPrices({state,actor,busy,dispatch,crop}:PageProps & {crop:'coffee'|'hass'}) {
  const hass=crop==='hass';
  const name=hass?'Hass':'Coffee';
  const prices=hass?state.hassPrices:state.coffeePrices;
  const products=hass?HASS_GRADES.filter(grade=>grade!=='Rejected'):['Fresh cherries','Parchment coffee','Dried coffee','Other'];
  const today = actor.today || todayKampala();
  const options = new Map<string,{product:string;unit:string}>();
  for (const row of [
    ...products.map(product=>({product,unit:'kg'})),
    ...cropStock(state,today).filter(s=>s.crop===crop),
    ...(prices || []),
  ]) options.set(stockKey(crop,row.product,row.unit),{product:row.product,unit:row.unit});
  async function save(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form=event.currentTarget, data=new FormData(form);
    const item=options.get(String(data.get('product')));
    if (item && await dispatch(crop+'.price',{...item,effectiveFrom:data.get('effectiveFrom'),price:Number(data.get('price'))}))
      form.reset();
  }
  return <Panel>
    <div className="panel-header"><div><h2>{name} selling prices</h2>
      <p>Prices apply from the selected date. Existing invoices keep their original prices.</p></div></div>
    <div className="sale-stock">{[...options].map(([key,item])=>{
      const rate=cropPrice(state,crop,item.product,item.unit,today);
      return <div key={key}><span>{item.product} / {item.unit}</span><strong>{rate ? money(rate.price) : 'Not set'}</strong></div>;
    })}</div>
    {hasRole(actor,'manager') && <form className="form-grid" onSubmit={save}>
      <Field label={hass?'Hass grade':'Coffee product'}><Select name="product">{[...options].map(([key,item])=>
        <option key={key} value={key}>{item.product} / {item.unit}</option>)}</Select></Field>
      <Field label="Effective from"><Input type="date" name="effectiveFrom" required defaultValue={today}/></Field>
      <Field label={hass?'Price per kg (UGX)':'Price per unit (UGX)'}><Input type="number" name="price" required min="1" step="1"/></Field>
      <div className="form-actions"><Submit busy={busy}>Set {hass?name:crop} price</Submit></div>
    </form>}
    {!!prices?.length && <details><summary>Price history</summary>
      {[...prices].sort((a,b)=>b.sequence-a.sequence).map(p=><p key={p.id}>
        {prettyDate(p.effectiveFrom)} · {p.product} · {money(p.price)} / {p.unit} · {p.recordedName}</p>)}
    </details>}
  </Panel>;
}

export function CropPaymentFields({state,initial=false,total,direct}:{state:EstateState;direct:boolean;initial?:boolean;total?:number|null}) {
  const managers=receivingManagers(state);
  const [amount,setAmount]=useState('');
  return <>
    {direct ? <div className="full"><Help>Hass buyers pay the director directly. The director confirms the amount before a receipt is issued.</Help></div> : <Field label="Receiving manager *"><Select name="managerEmail" required defaultValue={managers.length===1?managers[0].email:''}>
      <option value="">{managers.length ? 'Select manager' : 'No active manager'}</option>
      {managers.map(m=><option key={m.email} value={m.email}>{m.name}</option>)}
    </Select></Field>}
    {initial && <Field label={direct?'Paid to director (UGX) *':'Paid to manager (UGX) *'} hint="Enter 0 for a credit sale.">
      <Input type="number" name="amount" min="0" step="1" max={total??undefined} required value={amount} onChange={e=>setAmount(e.target.value)}/>
    </Field>}
    {(!initial || Number(amount)>0) && <>
      <Field label="Payment method *"><Select name="method" required><option value="cash">Cash</option><option value="mobile">Mobile Money</option></Select></Field>
      {initial && <Field label="Payment reference *" hint="Use a unique cash voucher or Mobile Money transaction ID.">
        <Input name="paymentReference" required maxLength={80}/></Field>}
    </>}
  </>;
}

export function CropReviews({props,inPeriod,search,crop}:{props:PageProps;crop:'coffee'|'hass';inPeriod:(day:string)=>boolean;search:string}) {
  const {state,actor,busy,dispatch}=props;
  const [reject,setReject]=useState('');
  const direct=crop==='hass';
  const entries=direct?state.hassTransactions:state.coffeeTransactions;
  const rows=(entries || []).flatMap(e=>{
    if (e.kind!=='payment' || e.status==='approved' || (e.status==='rejected' && !inPeriod(e.date))) return [];
    const sale=state.sales.find(s=>s.id===e.saleId);
    if (!sale || ![sale.buyer,sale.product,sale.reference,saleReference(sale),e.reference].join(' ').toLowerCase().includes(search.trim().toLowerCase())) return [];
    return [{e,sale}];
  }).sort((a,b)=>Number(b.e.status==='pending')-Number(a.e.status==='pending') || b.e.date.localeCompare(a.e.date));
  if (!rows.length) return null;
  return <Panel>
    <div className="panel-header"><div><h2>{direct?'Hass':'Coffee'} sales and payment review</h2>
      <p>All pending entries and rejections in the selected period. Confirm only money received.</p></div></div>
    {rows.map(({e,sale})=><div className="stack" key={e.id}>
      <div><Badge tone={e.status==='pending'?'amber':'red'}>{e.status==='pending'?'Pending':'Rejected'}</Badge>{' '}
        <strong>{(direct?e.hassInvoice:e.coffeeInvoice)?'Sale':'Collection'} · {saleReference(sale)} · {prettyDate(e.date)}</strong>
        <p>{sale.buyer} · {sale.buyerPhone} · {sale.buyerAddress}</p>
        <p>{sale.product} · {number(sale.quantity,3)} {sale.unit} × {money(sale.price)} = {money(sale.total)}
          {sale.reference!==saleReference(sale) && ' · '+sale.reference}</p>
        <p>{direct?'Director':e.managerName} · {e.amount ? money(e.amount)+' · '+(e.method==='mobile'?'Mobile Money':'Cash')+' · '+e.reference : 'Credit sale · No money received'}</p>
      </div>
      {e.reason && <Help tone="warning">{e.reason}</Help>}
      {(direct ? e.status==='pending' && actor.roles.includes('director') && actor.id!==e.recordedBy : canReview(e,actor)) && (reject===e.id ? <form className="toolbar-group" onSubmit={async event=>{
        event.preventDefault();
        if(await dispatch('sale.review',{id:e.id,decision:'reject',reason:new FormData(event.currentTarget).get('reason')})) setReject('');
      }}>
        <Input name="reason" placeholder="Reason for rejection" aria-label="Reason for rejection" maxLength={500} required/>
        <Submit busy={busy}>Confirm rejection</Submit><Button type="button" variant="ghost" onClick={()=>setReject('')}>Cancel</Button>
      </form> : <div className="toolbar-group">
        <Button disabled={busy} onClick={()=>dispatch('sale.review',{id:e.id,decision:'approve'})}>
          {e.amount ? ((direct?e.hassInvoice:e.coffeeInvoice)?'Approve sale and confirm ':'Confirm receipt of ')+money(e.amount) : 'Approve credit sale'}</Button>
        <Button disabled={busy} variant="secondary" onClick={()=>setReject(e.id)}>Reject</Button>
      </div>)}
    </div>)}
  </Panel>;
}
