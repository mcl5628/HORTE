'use client';

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import Image from 'next/image';
import { Printer } from 'lucide-react';
import { money, number, prettyDate } from '@/lib/format';
import { salesDocument, wasPrinted, type SoldItem } from '@/lib/sales-receipt';
import { bookVolume, nextReceiptSerial, pageNumber, shillingsInWords } from '@/lib/receipt-numbers';
import type { Dispatch, EstateState } from '@/lib/types';
import { Button, Field, Input, Modal } from './ui';

export function ReceiptNumber({state, sale}: {state:EstateState; sale?:SoldItem | null}) {
  const serial = sale ? sale.receiptSerial : nextReceiptSerial(state);
  if (!serial) return null;
  return <Field label={'Receipt number · Book ' + bookVolume(serial)} hint={sale ? 'Assigned to this sale' : 'Assigned when the sale is saved'}>
    <Input className="input receipt-serial" value={pageNumber(serial)} readOnly/>
  </Field>;
}

export function ReceiptPaper({doc,duplicate=false}: {doc:ReturnType<typeof salesDocument>; duplicate?:boolean}) {
  return <article className="sales-paper">
        <header>
          <Image src="/horte-logo.webp" unoptimized loading="eager" width={128} height={71} alt="HORTE"/>
          <div><h2>{doc.stamp ? 'Sale record' : doc.documentType}</h2><strong className={doc.stamp ? 'receipt-stamp' : ''}>{doc.status}</strong></div>
        </header>
        <p className="sales-estate">Hippos of the River Tea Estate</p>
        {duplicate && <p className="receipt-copy">Duplicate copy</p>}
        {doc.receiptSerial ? <div className="sales-line receipt-number"><span>Book {bookVolume(doc.receiptSerial)} · Receipt no.</span><strong>{pageNumber(doc.receiptSerial)}</strong></div>
          : <div className="sales-line"><span>Sale no.</span><strong>{doc.reference}</strong></div>}
        <div className="sales-line"><span>Sale date</span><strong>{prettyDate(doc.date)}</strong></div>
        <div className="sales-buyer">
          <div className="sales-line"><span>Buyer</span><strong>{doc.buyer}</strong></div>
          {doc.buyerPhone && <div className="sales-line"><span>Phone</span><strong>{doc.buyerPhone}</strong></div>}
          {doc.buyerAddress && <div className="sales-line"><span>Address</span><strong>{doc.buyerAddress}</strong></div>}
        </div>
        {doc.saleReference && <div className="sales-line"><span>Reference</span><strong>{doc.saleReference}</strong></div>}
        <section className="sales-item">
          <h3>{doc.item}</h3>
          <div className="sales-line"><span>{number(doc.quantity, 3)} × UGX {number(doc.price, 3)} per {doc.unit}</span><strong>{money(doc.total)}</strong></div>
        </section>
        {doc.payments.length > 0 && <section>
          <h3>Payments received</h3>
          {doc.payments.map((payment,i) => <div className="sales-line" key={i}>
            <span>{prettyDate(payment.date)}{payment.method && ' · ' + payment.method}
              {payment.reference && <small>{payment.reference}</small>}</span>
            <strong>{money(payment.amount)}</strong>
          </div>)}
        </section>}
        {doc.stamp ? <section className="receipt-blocked"><strong>{doc.stamp} · Not valid for payment</strong>
          <p>{doc.reason || 'Awaiting manager approval.'}</p></section> : <section className="sales-totals">
          <div className="sales-line"><span>Sale total</span><strong>{money(doc.total)}</strong></div>
          <div className="sales-line"><span>Total received</span><strong>{money(doc.received)}</strong></div>
          <div className="sales-line"><span>Balance due</span><strong>{money(doc.balance)}</strong></div>
          {doc.pending > 0 && <p>{money(doc.pending)} awaiting confirmation is included in the balance due.</p>}
          {doc.receiptSerial && <p className="receipt-words"><b>{doc.received ? 'Amount received' : 'Amount due'} in words</b><br/>{shillingsInWords(doc.received || doc.total)}</p>}
        </section>}
        <footer>
          {doc.issuedBy && <p>Issued by {doc.issuedBy}</p>}
          {doc.approvedBy && <p>Approved by {doc.approvedBy}</p>}
          {!doc.stamp && <p>{doc.received ? 'Thank you for your purchase.' : 'Payment has not been confirmed. This invoice is not proof of payment.'}</p>}
        </footer>
      </article>;
}

export function SalesReceipt({state,sale,paid,dispatch,embedded=false}: {
  state:EstateState; sale:SoldItem; paid:number; dispatch:Dispatch; embedded?:boolean;
}) {
  const [open,setOpen] = useState(false);
  const [saving,setSaving] = useState(false);
  const [printing,setPrinting] = useState<boolean|null>(null);
  useEffect(() => {
    if (printing === null) return;
    const frame = requestAnimationFrame(() => {
      try { window.print(); } finally { setPrinting(null); }
    });
    return () => cancelAnimationFrame(frame);
  },[printing]);
  if ('kind' in sale && (sale.kind !== 'sale' || sale.status !== 'approved')) return null;
  const doc = open || embedded ? salesDocument(state,sale) : null;
  const duplicate = !!doc && wasPrinted(state,sale,doc.received);
  async function print() {
    if (!doc || saving || printing !== null) return;
    setSaving(true);
    try {
      if ((sale.receiptSerial || !('kind' in sale)) && !await dispatch('receipt.print', {
        id:sale.id, receiptSerial:sale.receiptSerial, received:doc.received,
      })) return;
      setPrinting(duplicate);
    } finally { setSaving(false); }
  }
  const paper = doc && <ReceiptPaper doc={doc} duplicate={printing ?? duplicate}/>;
  const actions = <div className="form-actions">
    {!embedded && <Button variant="secondary" disabled={saving} onClick={() => setOpen(false)}>Close</Button>}
    <Button disabled={saving || printing !== null} onClick={print}><Printer size={16}/>Print / Save PDF</Button>
  </div>;
  return <>
    {!embedded && <Button variant="secondary" onClick={() => setOpen(true)}>
      <Printer size={16}/>{paid > 0 ? 'Print receipt' : 'Print invoice'}
    </Button>}
    {/* The dialog is translated to center it on screen. Print in normal page flow. */}
    {paper && createPortal(<div className="sales-print" aria-hidden="true">
      {sale.receiptSerial && printing === null && <p className="receipt-copy">Preview · Use Print / Save PDF for a customer copy</p>}
      {paper}</div>, document.body)}
    {embedded ? <>{paper}{actions}</> : doc && <Modal open title={doc.documentType} onClose={() => !saving && setOpen(false)}
      description="Review the customer copy. Choose a printer or Save as PDF in the print dialog.">
      {paper}
      {actions}
    </Modal>}
  </>;
}
