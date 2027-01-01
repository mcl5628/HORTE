'use client';

import { useState, type FormEvent } from 'react';
import type { PageProps } from '@/lib/types';
import { activeHolderIds, custodyIssues, livestockSummary, products, type LivestockEntry } from '@/lib/livestock';
import { receivingManagers } from '@/lib/mobile-money';
import { saleReference } from '@/lib/sales-receipt';
import { money, prettyDate } from '@/lib/format';
import { Badge, Button, DisclosurePanel, Field, Help, Input, Modal, Select, Submit } from './ui';

type Summary = ReturnType<typeof livestockSummary>;
export type Correction = { kind: 'reversal' | 'resolve'; id: string } | { kind: 'recover'; id: string };

function coffeeInvoiceLabel(props:PageProps, entry:LivestockEntry) {
  const invoice=props.state.sales.find(s=>s.crop==='coffee' && s.id===entry.saleId);
  return invoice && [saleReference(invoice),invoice.buyer,prettyDate(invoice.date),invoice.product,money(invoice.total)].join(' · ');
}

function invoiceLabel(sale: LivestockEntry) {
  return [saleReference(sale), sale.buyer, prettyDate(sale.date), products[sale.product!], sale.animalLabel, money(sale.total!)].filter(Boolean).join(' · ');
}

export function CustodyPanel({ props, summary, open }: { props: PageProps; summary: Summary; open: (request: Correction) => void }) {
  const { funds, pending } = custodyIssues(props.state,summary);
  if (!funds.length && !pending.length) return null;
  return <DisclosurePanel title="Inactive manager · Unresolved proceeds" badge={<Badge tone="amber">{funds.length + pending.length} unresolved</Badge>}>
    <div className="panel-pad stack">
    {funds.map(([id,h]) => <div key={id} className="heading-actions">
      <strong>{h.name} · {money(h.held - h.pending)} outstanding</strong>
      <Button variant="secondary" onClick={() => open({kind:'recover',id})}>Record recovery</Button>
    </div>)}
    {pending.map(e => {
      const sale = e.kind === 'sale' ? e : summary.sales.find(row => row.sale.id === e.saleId)?.sale;
      return <div key={e.id} className="stack">
        <div>{sale ? invoiceLabel(sale) : coffeeInvoiceLabel(props,e)}<p>{e.managerName} · {money(e.amount!)} unconfirmed · {e.reference}</p></div>
        <div><Button variant="secondary" onClick={() => open({kind:'resolve',id:e.id})}>Resolve receipt</Button></div>
      </div>;
    })}
    </div>
  </DisclosurePanel>;
}

export function CorrectionForm({ props, summary, request, close }: {
  props: PageProps; summary: Summary; request: Correction; close: () => void;
}) {
  const { state, dispatch, busy } = props;
  const managers = receivingManagers(state);
  const active = activeHolderIds(state);
  const { kind, id } = request;
  const holder = summary.holders.get(id);
  const entry = state.livestockEntries?.find(e => e.id === id);
  const invoice = summary.sales.find(row => row.sale.id === (entry?.saleId || id));
  const confirmed = invoice?.confirmed || 0;
  const [director, setDirector] = useState('0');
  const [decision, setDecision] = useState('');
  const remainder = confirmed - Number(director);
  const title = kind === 'reversal' ? 'Request sale reversal' : kind === 'recover' ? 'Record recovered proceeds' : 'Resolve unconfirmed receipt';
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    const success = kind === 'reversal'
      ? await dispatch('livestock.record', { ...fields, kind, saleId: id, directorRefund: Number(director), stockVerified: fields.stockVerified === 'on' })
      : kind === 'recover'
        ? await dispatch('livestock.recover', { ...fields, holderId: id, amount: Number(fields.amount) })
        : await dispatch('livestock.resolve', { ...fields, id });
    if (success) close();
  }
  return <Modal open title={title} onClose={close}>
    <form className="stack" onSubmit={submit}>
      {entry && <strong>{coffeeInvoiceLabel(props,entry) || invoiceLabel(invoice?.sale || entry)}</strong>}
      {kind === 'reversal' && invoice && <>
        <Help>Director approval voids this invoice, clears the buyer balance and restores the entire quantity. Record the correct sale separately after approval.</Help>
        <label><input type="checkbox" name="stockVerified" required/> I verified that the full quantity is back in estate stock.</label>
        {confirmed > 0 && <>
          <Help>Account for all {money(confirmed)} already confirmed. Verify the refund or mistaken collection against supporting records. Only uncommitted funds can be used.</Help>
          <Field label="Amount reversed from director receipts (UGX)" hint={money(summary.handedOver - summary.pendingRefund) + ' available'}>
            <Input type="number" min={0} max={Math.min(confirmed,summary.handedOver - summary.pendingRefund)} value={director} required onChange={e => setDirector(e.target.value)}/>
          </Field>
          {remainder > 0 && <Field label={'Manager returning ' + money(remainder)}>
            <Select name="holderId" required defaultValue="">
              <option value="">Choose manager</option>
              {[...summary.holders].filter(([key]) => active.has(key)).map(([key,h]) => {
                const free = h.held - h.pending;
                return <option key={key} value={key} disabled={free < remainder}>{h.name} · {money(free)} available</option>;
              })}
            </Select>
          </Field>}
          <Field label="Refund or correction evidence reference"><Input name="reference" required maxLength={80}/></Field>
        </>}
      </>}
      {kind === 'recover' && holder && <>
        <Help>Confirm only money you personally recovered from {holder.name}. This records a director receipt against the former manager’s balance.</Help>
        <Field label="Amount recovered (UGX)"><Input type="number" name="amount" min={1} max={holder.held-holder.pending} required/></Field>
        <Field label="Method"><Select name="method"><option value="cash">Cash</option><option value="mobile">Mobile Money</option></Select></Field>
        <Field label="Receipt or transaction reference"><Input name="reference" maxLength={80} required/></Field>
      </>}
      {kind === 'resolve' && entry && <>
        <Help>{entry.managerName} · {money(entry.amount!)} · {entry.reference}. Reassign only after verifying custody. The new manager must confirm receipt. Rejection cancels this pending {entry.kind}.</Help>
        <Field label="Resolution"><Select name="decision" value={decision} onChange={e => setDecision(e.target.value)} required>
          <option value="">Choose action</option><option value="reassign">Reassign for confirmation</option>
          <option value="reject">Reject incorrect entry</option>
        </Select></Field>
        {decision === 'reassign' && <Field label="New receiving manager"><Select required name="managerEmail" defaultValue="">
          <option value="">Choose manager</option>
          {managers.map(m => <option key={m.email} value={m.email.toLowerCase()}>{m.name} · {m.email}</option>)}
        </Select></Field>}
      </>}
      <Field label="Reason and supporting evidence"><Input name="note" maxLength={250} required/></Field>
      <div className="form-actions"><Button type="button" variant="secondary" onClick={close}>Cancel</Button>
        <Submit busy={busy}>{kind === 'reversal' ? 'Send to director' : kind === 'resolve' ? 'Save resolution' : 'Confirm recovery'}</Submit>
      </div>
    </form>
  </Modal>;
}
