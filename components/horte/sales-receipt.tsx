'use client';

import { useState } from 'react';
import { createPortal } from 'react-dom';
import Image from 'next/image';
import { Printer } from 'lucide-react';
import { money, number, prettyDate } from '@/lib/format';
import { salesDocument, type SoldItem } from '@/lib/sales-receipt';
import type { EstateState } from '@/lib/types';
import { Button, Modal } from './ui';

export function SalesReceipt({ state, sale, paid }: { state: EstateState; sale: SoldItem; paid: number }) {
  const [open, setOpen] = useState(false);
  if ('kind' in sale && (sale.kind !== 'sale' || sale.status !== 'approved')) return null;
  const doc = open ? salesDocument(state, sale) : null;
  const paper = doc && (
      <article className="sales-paper">
        <header>
          <Image src="/horte-logo.webp" unoptimized loading="eager" width={128} height={71} alt="HORTE"/>
          <div><h2>{doc.documentType}</h2><strong>{doc.status}</strong></div>
        </header>
        <p className="sales-estate">Hippos of the River Tea Estate</p>
        <div className="sales-line"><span>Sale no.</span><strong>{doc.reference}</strong></div>
        <div className="sales-line"><span>Sale date</span><strong>{prettyDate(doc.date)}</strong></div>
        <div className="sales-line"><span>Buyer</span><strong>{doc.buyer}</strong></div>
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
        <section className="sales-totals">
          <div className="sales-line"><span>Sale total</span><strong>{money(doc.total)}</strong></div>
          <div className="sales-line"><span>Total received</span><strong>{money(doc.received)}</strong></div>
          <div className="sales-line"><span>Balance due</span><strong>{money(doc.balance)}</strong></div>
          {doc.pending > 0 && <p>{money(doc.pending)} awaiting confirmation is included in the balance due.</p>}
        </section>
        <footer>
          {doc.approvedBy && <p>Approved by {doc.approvedBy}</p>}
          <p>{doc.received ? 'Thank you for your purchase.' : 'Payment has not been confirmed. This invoice is not proof of payment.'}</p>
        </footer>
      </article>
  );
  return <>
    <Button variant="secondary" onClick={() => setOpen(true)}>
      <Printer size={16}/>{paid > 0 ? 'Print receipt' : 'Print invoice'}
    </Button>
    {/* The dialog is translated to center it on screen. Print in normal page flow. */}
    {paper && createPortal(<div className="sales-print" aria-hidden="true">{paper}</div>, document.body)}
    {doc && <Modal open title={doc.documentType} onClose={() => setOpen(false)}
      description="Review the customer copy. Choose a printer or Save as PDF in the print dialog.">
      {paper}
      <div className="form-actions">
        <Button variant="secondary" onClick={() => setOpen(false)}>Close</Button>
        <Button onClick={() => window.print()}><Printer size={16}/>Print / Save PDF</Button>
      </div>
    </Modal>}
  </>;
}
