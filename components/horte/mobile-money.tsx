'use client';

import { isActiveManager } from '@/lib/staff';
import { useState, type FormEvent } from 'react';
import { flushSync } from 'react-dom';
import { Printer, Smartphone } from 'lucide-react';
import { attachmentUrl, uploadFile } from '@/lib/client';
import { getWeek, requisitionsForWeek, transferRoom } from '@/lib/domain';
import { casualClock } from '@/lib/casual-register';
import { hasRole, money, prettyDate, weekLabel } from '@/lib/format';
import { mobileWages, requestTransfers, transferStatus } from '@/lib/mobile-money';
import type { MobileTransfer, PageProps, PayRequisition } from '@/lib/types';
import { Badge, Button, Field, Help, Input, Panel, Select } from './ui';

const timestamp = (iso: string) => new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Kampala', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
}).format(new Date(iso)) + ' EAT';
const localMinute = () => {
  const clock = casualClock();
  return clock.today + 'T' + clock.localTime.slice(0, 5);
};
const numberProps = { type: 'number', inputMode: 'numeric', required: true, step: 1 } as const;
const referenceProps = { name: 'reference', required: true, maxLength: 80, autoComplete: 'off' } as const;

function Allocation({ amount, maxWages, maxExpenses }: { amount: number; maxWages: number; maxExpenses: number }) {
  const min = Math.max(0, amount - maxExpenses);
  const max = Math.min(amount, maxWages);
  const [value, setValue] = useState(String(max));
  return <>
    <Field label="For wages (UGX)" hint={min === max ? 'From the requisition' : 'Check the split for this instalment'}>
      <Input {...numberProps} name="wages" min={min} max={max} value={value} readOnly={min === max} onChange={e => setValue(e.target.value)}/>
    </Field>
    <Field label="For expenses"><output className="input">{money(Math.max(0, amount - Number(value)))}</output></Field>
  </>;
}

function SendTransfer({ props, request }: { props: PageProps; request: PayRequisition }) {
  const { state, weekStart, busy, dispatch, notify } = props;
  const room = transferRoom(state, getWeek(state, weekStart), request);
  const [amount, setAmount] = useState(String(room.remaining));
  const [saving, setSaving] = useState(false);
  const [evidence, setEvidence] = useState<string>();
  const [sentAt] = useState(localMinute);
  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const file = data.get('proof');
    if (busy || saving || !window.confirm('Record ' + money(Number(amount)) + ' already sent to ' + request.directorSubmittedByName + ' on ' + data.get('phone') + '?')) return;
    setSaving(true);
    try {
      let attachmentId = evidence;
      if (!attachmentId && file instanceof File && file.size) {
        attachmentId = await uploadFile(file, 'transfer');
        setEvidence(attachmentId);
      }
      await dispatch('transfer.send', { weekStart, requestId: request.id, amount: Number(amount), wages: Number(data.get('wages')),
        network: data.get('network'), phone: data.get('phone'), reference: data.get('reference'), sentAt: data.get('sentAt'),
        note: data.get('note'), ...(attachmentId && { attachmentId }) });
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not record the transfer.', 'error');
    } finally { setSaving(false); }
  }
  return <Panel className="panel-pad">
    <form className="stack" onSubmit={send}>
      <h2>Record money sent</h2>
      <Help>Send the money through Mobile Money first. Record the transfer to {request.directorSubmittedByName}{request.payrollSupplement ? ' for wages only' : ', including supplier funds'}. HORTE only records the transfer.</Help>
      <fieldset className="form-grid" disabled={busy || saving}>
        <Field label="Network"><Select name="network" required defaultValue=""><option value="" disabled>Choose network</option><option>MTN</option><option>Airtel</option></Select></Field>
        <Field label="Manager’s Mobile Money number"><Input type="tel" name="phone" required autoComplete="off" placeholder="07XX XXX XXX"/></Field>
        <Field label="Transaction ID"><Input {...referenceProps} placeholder="From the Mobile Money message"/></Field>
        <Field label="Sent on (Uganda time)"><Input name="sentAt" type="datetime-local" required defaultValue={sentAt}/></Field>
        <Field label="Amount sent (UGX)" hint={'Up to ' + money(room.remaining)}>
          <Input {...numberProps} min={1} max={room.remaining} name="amount" value={amount} onChange={e => setAmount(e.target.value)}/>
        </Field>
        <Field label="Transfer evidence (optional)" hint="JPG, PNG, WebP or PDF up to 10 MB. Hide PINs and personal balances.">
          <Input type="file" name="proof" accept="image/jpeg,image/png,image/webp,application/pdf" onChange={() => setEvidence(undefined)}/>
        </Field>
        <Allocation key={amount} amount={Number(amount)} maxWages={room.wageRoom} maxExpenses={room.expenseRoom}/>
        <Field label={Number(amount) < room.remaining ? 'Reason for partial funding' : 'Note (optional)'}>
          <Input name="note" required={Number(amount) < room.remaining} maxLength={500}/>
        </Field>
      </fieldset>
      <div><Button type="submit" disabled={busy || saving}>{saving ? 'Saving…' : 'Record transfer'}</Button></div>
    </form>
  </Panel>;
}

function Receipt({ transfer: t, request, props }: { transfer: MobileTransfer; request: PayRequisition; props: PageProps }) {
  const { actor, state, weekStart, dispatch, busy } = props;
  const week = getWeek(state, weekStart);
  const [received, setReceived] = useState('');
  const [printing, setPrinting] = useState(false);
  const confirmed = t.confirmation;
  const pending = !confirmed && !t.report;
  const canAcknowledge = hasRole(actor, 'manager') && actor.id === t.managerId && !confirmed;
  const canResolve = hasRole(actor, 'director') && t.report && !confirmed;
  const available = mobileWages(state, week).available(t);
  const canWithdraw = hasRole(actor, 'clerk') && available > 0;
  const managers = state.people.filter(isActiveManager);
  const room = requestTransfers(week, request);
  const differs = received !== '' && Number(received) !== t.amount;
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const amount = Number(data.get('amount'));
    const payload = { transferId: t.id, weekStart, note: data.get('note') };
    if (busy) return;
    if (canAcknowledge) {
      if (!window.confirm((differs ? 'Report actual receipt of ' : 'Acknowledge receipt of ') + money(amount) + ' for ' + t.reference + '?')) return;
      await dispatch('transfer.acknowledge', { ...payload, amount });
    } else if (canResolve && t.report) {
      if (!window.confirm('Accept the manager’s reported ' + money(t.report.amount) + ' as the final amount received?')) return;
      await dispatch('transfer.resolve', { ...payload, wages: Number(data.get('wages')) });
    } else if (canWithdraw) {
      if (!window.confirm('Add ' + money(amount) + ' to physical payroll cash from this withdrawal?')) return;
      if (await dispatch('transfer.withdraw', { ...payload, amount, managerId: data.get('managerId'), date: data.get('date'), reference: data.get('reference') })) form.reset();
    }
  }
  function printReceipt() {
    flushSync(() => setPrinting(true));
    try { window.print(); } finally { setPrinting(false); }
  }
  return <Panel className={'panel-pad mobile-receipt' + (printing ? ' printing' : '')}>
    <div className="director-head">
      <h2>{confirmed?.amount ? 'Mobile Money acknowledgement' : 'Mobile Money transfer'}</h2>
      <Badge tone={confirmed?.amount ? 'green' : pending ? 'amber' : 'red'}>{transferStatus(t)}</Badge>
    </div>
    <p className="muted">HORTE · {weekLabel(weekStart)} · {request.kind === 'supplementary' ? 'Supplementary' : 'Pay'} requisition · {request.id}</p>
    <dl className="mobile-values">
      <div><dt>Transaction ID</dt><dd>{t.reference}</dd></div>
      <div><dt>Director</dt><dd>{t.sentByName}</dd></div>
      <div><dt>Sent</dt><dd>{money(t.amount)}</dd><small>{timestamp(t.sentAt)}</small></div>
      <div><dt>Manager</dt><dd>{t.managerName}</dd><small>{t.network} · {t.phone}</small></div>
      <div><dt>Wage portion</dt><dd>{money(confirmed?.wages ?? t.wages)}</dd></div>
      <div><dt>Expense portion</dt><dd>{money(confirmed ? confirmed.amount - confirmed.wages : t.amount - t.wages)}</dd></div>
      {confirmed && <><div><dt>Amount received</dt><dd>{money(confirmed.amount)}</dd></div>
        <div><dt>Confirmed by</dt><dd>{confirmed.name}</dd><small>{timestamp(confirmed.at)}</small></div></>}
    </dl>
    {t.note && <p>Director’s note · {t.note}</p>}
    {t.attachmentId && <a className="btn btn-secondary" href={attachmentUrl(t.attachmentId)} target="_blank" rel="noopener noreferrer">View transfer evidence</a>}
    {t.report && <Help tone={confirmed ? '' : 'warning'}>{t.report.name} reported {money(t.report.amount)} received on {timestamp(t.report.at)}. {t.report.note}</Help>}
    {t.resolution && <p>Resolved by {t.resolution.name} · {timestamp(t.resolution.at)} · {t.resolution.note}</p>}
    {confirmed && <div className="toolbar"><Button variant="secondary" onClick={printReceipt}><Printer/>Print acknowledgement</Button></div>}
    {canAcknowledge && <form className="mobile-form" onSubmit={submit}>
      <Help>{t.report ? 'Your discrepancy is with the director. Confirm below only if the full amount has now arrived.' :
        'Check your Mobile Money message and balance. Enter the amount you received before any withdrawals. Enter 0 if nothing arrived.'}</Help>
      <div className="form-grid">
        <Field label="Amount actually received (UGX)">
          <Input {...numberProps} min={0} name="amount" value={received} onChange={e => setReceived(e.target.value)}/>
        </Field>
        {(differs || t.report) && <Field label={t.report ? 'How the discrepancy was resolved' : 'Explain the difference'}><Input name="note" required maxLength={500}/></Field>}
      </div>
      <Button type="submit" disabled={busy || !received || (!!t.report && differs)}>{differs ? 'Report discrepancy' : 'Acknowledge receipt'}</Button>
    </form>}
    {canResolve && t.report && t.report.amount > room.remaining + t.amount && <Help tone="warning">The reported amount exceeds this requisition. Check the original transfer with the manager before confirming receipt.</Help>}
    {canResolve && t.report && t.report.amount <= room.remaining + t.amount && <form onSubmit={submit} className="mobile-form">
      <Help>Check the transfer with the manager. Accept the reported amount only after verification. Any shortfall reopens for a further transfer.</Help>
      <div className="form-grid">
        <Allocation amount={t.report.amount} maxWages={room.wageRoom + t.wages} maxExpenses={room.expenseRoom + t.amount - t.wages}/>
        <Field label="Resolution explanation"><Input name="note" required maxLength={500}/></Field>
      </div>
      <Button type="submit" disabled={busy}>Accept reported amount</Button>
    </form>}
    {confirmed && confirmed.wages > 0 && <div className="mobile-withdrawals">
      <strong>Wage funds still in Mobile Money · {money(available)}</strong>
      {state.cash.filter(c => c.transferId === t.id).map(c => <p className="muted" key={c.id}>Withdrawn {prettyDate(c.date)} · {money(c.amount)} · {c.reference}</p>)}
      {canWithdraw && <form onSubmit={submit} className="mobile-form">
        <Help>Record only wage cash physically withdrawn by the manager. Supplier payments remain in Expenses.</Help>
        <div className="form-grid">
          <Field label="Withdrawal date"><Input type="date" name="date" required defaultValue={casualClock().today} max={casualClock().today}/></Field>
          <Field label="Wage cash withdrawn (UGX)"><Input {...numberProps} name="amount" min={1} max={available}/></Field>
          <Field label="Withdrawal transaction ID"><Input {...referenceProps}/></Field>
          <Field label="Manager holding the cash"><Select required name="managerId" defaultValue={managers.length === 1 ? managers[0].id : ''}>
            <option value="">Choose a manager</option>{managers.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </Select></Field>
        </div>
        {!managers.length && <Help tone="warning">Ask the director to use People & attendance → Manage staff → Add manager before recording a withdrawal.</Help>}
        <Button type="submit" disabled={busy || !managers.length}>Record wage withdrawal</Button>
      </form>}
    </div>}
  </Panel>;
}

export function MobileMoneyPage(props: PageProps) {
  const { state, weekStart, actor } = props;
  const week = getWeek(state, weekStart);
  const requests = requisitionsForWeek(week).filter(r => r.directorSubmittedAt && !r.returnedAt && !r.cancelledAt).reverse();
  const [selected, setSelected] = useState(props.recordId);
  const request = requests.find(r => r.id === selected) ?? requests[0];
  if (!request) return <Panel className="panel-pad"><h2>Mobile Money</h2><p>The manager must send a requisition to the director before a transfer can be recorded for this week.</p></Panel>;
  const room = transferRoom(state, week, request);
  return <>
    <Panel className="panel-pad mobile-overview">
      <div className="director-head"><h2><Smartphone/>Mobile Money</h2><Badge tone={room.disputed ? 'red' : room.pending ? 'amber' : room.remaining ? 'neutral' : 'green'}>
        {room.disputed ? 'Discrepancy' : room.pending ? 'Awaiting manager' : room.remaining ? room.confirmed ? 'Partly funded' : 'Awaiting transfer' : room.covered ? 'Covered' : 'Fully funded'}
      </Badge></div>
      <Field label="Requisition"><Select value={request.id} onChange={e => setSelected(e.target.value)}>
        {requests.map(r => <option key={r.id} value={r.id}>{r.payrollSupplement ? 'Supplementary payroll' : r.kind === 'supplementary' ? 'Supplementary' : 'Regular'} · {timestamp(r.directorSubmittedAt!)} · {money(r.total)}</option>)}
      </Select></Field>
      <dl className="mobile-values">
        <div><dt>Requested</dt><dd>{money(request.total)}</dd></div>
        <div><dt>Awaiting confirmation</dt><dd>{money(room.pending + room.disputed)}</dd></div>
        <div><dt>Received by manager</dt><dd>{money(room.confirmed)}</dd></div>
        <div><dt>Still to send</dt><dd>{money(room.remaining)}</dd></div>
      </dl>
      {!!room.covered && <Help>{money(room.covered)} of this request is already covered by other wage funds.</Help>}
      {request.payrollSupplement && <p className="muted">Wages only · Original requisition {request.payrollSupplement.originalId}</p>}
      {!request.directorSubmittedBy && <Help tone="warning">This historical requisition has no receiving manager account. Its transfer history is read-only.</Help>}
      <p className="muted">All funds go to {request.directorSubmittedByName || 'the manager'}. Only confirmed wage withdrawals enter payroll cash.</p>
    </Panel>
    {hasRole(actor, 'director') && room.remaining > 0 && !!request.directorSubmittedBy &&
      <SendTransfer key={request.id + ':' + room.entries.length + ':' + room.remaining} request={request} props={props}/>}
    {room.entries.slice().reverse().map(t => <Receipt key={t.id + transferStatus(t)} transfer={t} request={request} props={props}/>)}
  </>;
}
