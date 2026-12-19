'use client';

import { isActiveManager } from '@/lib/staff';
import { FormEvent, useMemo, useState } from 'react';
import { Banknote, Check, ClipboardCheck, Wallet } from 'lucide-react';
import { PageProps, PayrollRow, Team, TEAM_LABELS } from '@/lib/types';
import { currency, money, number, prettyDate, todayKampala, weekDates } from '@/lib/format';
import { calculateCash, canRecordWorkerPayment, getWeek, payrollEndDate, paymentRegister, type PaymentRegisterWorker } from '@/lib/domain';
import { casualClock, ATTENDANCE_CUTOFF } from '@/lib/casual-register';
import { Badge, Button, Empty, Field, Help, Input, Modal, Panel, SearchInput, Select, Stat } from './ui';

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const SECTOR_ORDER: Team[] = ['tea_casuals', 'coffee', 'hass', 'tea_pluckers'];
type StatusFilter = 'all' | 'outstanding' | 'paid' | 'no_wages' | 'not_final';
type Confirmation = { workerId: string; payrollId: string; amount: number; week: string };

function DayCell({ day, unit, beforeRecruitment, beforeCutoff }: { day: PayrollRow['daily'][number] | undefined; unit: PayrollRow['unit']; beforeRecruitment?: boolean; beforeCutoff?: boolean }) {
  if (day?.status === 'outside_week') return <span className="payment-day pending" title="Non-working day">Off</span>;
  if (!day || day.quantity === null) return <span className="payment-day pending" title="Pending / not recorded">—</span>;
  if (beforeRecruitment && day.quantity === 0) return <span className="payment-day pending" title="Not yet recruited">—</span>;
  if (beforeCutoff && unit === 'day' && day.quantity === 0 && day.status === 'no_work') return <span className="payment-day pending" title="Not yet checked in">—</span>;
  if (['not_recruited', 'other_team'].includes(day.status)) return <span className="payment-day pending" title={day.status === 'not_recruited' ? 'Not yet recruited' : 'Worked in another sector'}>—</span>;
  const positive = day.quantity > 0;
  const rate = day.rate === null ? 'Rate not set' : `UGX ${number(day.rate, 3)} per ${unit === 'kg' ? 'kg' : 'day'}`;
  return <span className={`payment-day ${positive ? 'present' : 'absent'}`} title={`${unit === 'kg' ? positive ? 'Recorded plucking' : 'Zero kg recorded' : positive ? 'Present' : day.status.replaceAll('_', ' ')} · ${rate}`}>
    {unit === 'kg' ? number(day.quantity, 3) : positive ? 'P' : 'A'}
  </span>;
}
function RateCell({ row }: { row: PayrollRow }) {
  const eligible = row.daily.filter(d => !['not_recruited', 'other_team'].includes(d.status));
  const rates = Array.from(new Set(eligible.map(day => day.rate).filter((rate): rate is number => rate !== null)));
  const missing = row.missingRates > 0 || rates.length === 0;
  if (missing) return <span className="muted">Not set</span>;
  if (rates.length === 1) return <>{number(rates[0], 3)}</>;
  return <div className="payment-rate-history">{eligible.map(day => day.rate !== null ? <small key={day.date}>{DAYS[row.daily.indexOf(day)]} {number(day.rate, 3)}</small> : <small key={day.date}>—</small>)}</div>;
}
function PaymentStatus({ worker }: { worker: PaymentRegisterWorker }) {
  switch (worker.status) {
    case 'paid': return <Badge tone="green">Paid</Badge>;
    case 'part_paid': return <><Badge tone="blue">Part paid</Badge><small>{money(worker.paid)} received</small></>;
    case 'unpaid': return <Badge tone="amber">Unpaid</Badge>;
    case 'no_wages': return <Badge>No wages</Badge>;
    default: return <Badge>Not approved</Badge>;
  }
}

export function PaymentsPage({ state, actor, dispatch, busy, weekStart, notify }: PageProps) {
  const today = actor.today || todayKampala();
  const endDay = payrollEndDate(state, getWeek(state, weekStart));
  const final = getWeek(state, weekStart).final;
  const cash = calculateCash(state, weekStart);
  const workers = useMemo(() => paymentRegister(state, weekStart), [state, weekStart]);
  const dates = weekDates(weekStart);
  const clock = casualClock();
  const peopleById = new Map(state.people.map(p=>[p.id,p]));
  const canRecord = canRecordWorkerPayment(actor);
  const managers = state.people.filter(isActiveManager);
  const [sector, setSector] = useState<Team | 'all'>('all');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<StatusFilter>('all');
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [managerId, setManagerId] = useState('');
  const [date, setDate] = useState(today);
  const [reference, setReference] = useState('');
  const [received, setReceived] = useState(false);
  const [saving, setSaving] = useState(false);
  const selected = workers.find(w => w.workerId === confirmation?.workerId);
  const working = busy || saving;
  const outdated = !!confirmation && (!selected || confirmation.week !== weekStart || confirmation.payrollId !== final?.id || selected.balance !== confirmation.amount);
  const availableOnDate = state.cash.filter(m => m.weekStart === weekStart && m.date <= date).reduce((sum, m) => sum + (m.type === 'receipt' ? m.amount : -m.amount), 0) - state.payments.filter(p => p.weekStart === weekStart && p.date <= date).reduce((sum, p) => sum + p.amount, 0);
  const shown = workers.filter(w => (sector === 'all' || w.rows.some(row => row.team === sector)) && `${w.workerNo} ${w.name}`.toLowerCase().includes(search.trim().toLowerCase()) && (status === 'all' || (status === 'outstanding' ? w.status === 'unpaid' || w.status === 'part_paid' : w.status === status)));
  const total = workers.reduce((sum, w) => sum + w.gross, 0);
  const paidWorkers = workers.filter(w => w.status === 'paid').length;
  const outstanding = workers.filter(w => w.status === 'unpaid' || w.status === 'part_paid').length;
  const mixed = shown.filter(w => w.rows.length > 1);
  const blockedReason = (w: PaymentRegisterWorker) => !canRecord ? 'Clerk access required' : !final ? 'Final payroll approval required' : today < endDay ? 'Payment day work is not complete' : !managers.length ? 'Register an active manager in Estate settings' : w.balance > cash.expected ? 'Insufficient recorded payroll cash' : '';

  function openPay(worker: PaymentRegisterWorker) {
    if (!final || working || blockedReason(worker) || worker.balance <= 0) return;
    setConfirmation({workerId: worker.workerId, payrollId: final.id, amount: worker.balance, week: weekStart});
    setManagerId(managers.length === 1 ? managers[0].id : ''); setDate(today); setReference(''); setReceived(false);
  }
  async function confirmPayment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (working || outdated || !canRecord || !confirmation || !selected || !received || !reference.trim() || !managers.some(m => m.id === managerId) || !date || date < endDay || date > today || confirmation.amount > Math.min(cash.expected, availableOnDate)) return;
    setSaving(true);
    try {
      if (await dispatch('payment.save', { weekStart, workerId: selected.workerId, payrollId: confirmation.payrollId, amount: confirmation.amount, date, managerId, acknowledgement: reference.trim(), confirmed: true })) setConfirmation(null);
    } catch { notify('The payment could not be confirmed. Refresh the record before trying again.', 'error'); }
    finally { setSaving(false); }
  }
  function ActionCell({ worker }: { worker: PaymentRegisterWorker }) {
    if (worker.status === 'paid') return <span className="payment-done"><Check size={15} aria-hidden="true"/> Paid</span>;
    if (worker.status === 'no_wages') return <span className="muted">—</span>;
    if (!canRecord) return <span className="muted">View only</span>;
    const reason = blockedReason(worker);
    return <Button className="payment-action" type="button" disabled={working || !!reason || worker.balance <= 0} title={reason || 'Confirm actual cash received'} aria-label={`Pay ${worker.workerNo} ${worker.name}`} onClick={() => openPay(worker)}>Pay</Button>;
  }
  function RowDetails({ row }: { row: PayrollRow }) {
    const person = peopleById.get(row.workerId);
    return <>{dates.map(date => <td key={date} className="payment-day-cell"><DayCell day={row.daily.find(d => d.date === date)} unit={row.unit} beforeRecruitment={!!person?.recruitedOn && person.recruitmentWeek === weekStart && date < person.recruitedOn} beforeCutoff={!final && date === clock.today && clock.minutes < ATTENDANCE_CUTOFF}/></td>)}<td className="numeric"><strong>{number(row.quantity, 3)}</strong></td><td className="numeric"><RateCell row={row}/></td><td className="numeric payment-wages"><strong>{currency(row.gross)}</strong>{(row.missingDays > 0 || row.missingRates > 0) && <small>Provisional</small>}</td></>;
  }
  function Headers({ unit, mixedRows = false }: { unit: PayrollRow['unit']; mixedRows?: boolean }) {
    return <thead><tr><th scope="col" className="payment-person">Worker ID / name</th>{mixedRows && <th scope="col">Sector</th>}{dates.map((d, i) => <th key={d} scope="col" className="payment-day-cell">{DAYS[i]}<small>{prettyDate(d, {day:'numeric',month:'short'})}</small></th>)}<th scope="col" className="numeric">{mixedRows ? 'Quantity' : unit === 'kg' ? 'Total kg' : 'Days worked'}</th><th scope="col" className="numeric">Rate (UGX)<small>{mixedRows ? 'per unit' : unit === 'kg' ? 'per kg' : 'per day'}</small></th><th scope="col" className="numeric">{mixedRows ? 'Sector wages' : 'Total pay'}<small>UGX</small></th><th scope="col">Status</th><th scope="col" className="payment-action-col">Payment</th><th scope="col" className="payment-signature">Signature</th></tr></thead>;
  }
  const moneyTotals = <div className="stat-grid payment-stat-grid"><Stat label={final ? 'Total to pay' : 'Provisional wages'} value={money(total)} note={`${workers.length} casual workers · all sectors`} icon={<Banknote size={18}/>}/><Stat label="Paid" value={money(cash.paid)} note={`${paidWorkers} workers fully paid`} icon={<ClipboardCheck size={18}/>}/><Stat label="Still owed" value={money(cash.owed)} note={final ? `${outstanding} workers outstanding` : 'Not final until approved'} tone="amber"/><Stat label="Cash in hand (expected)" value={money(cash.expected)} note="Received minus payouts and returns" icon={<Wallet size={18}/>}/></div>;
  return <div className="payments-page stack">
    {moneyTotals}
    {!final ? <Help tone="warning"><strong>Waiting for the estate manager to approve final payroll.</strong> The register is visible, but Pay becomes available only after actual wages through {prettyDate(endDay)} are approved. Estimates are never used for payments.</Help> : <Help tone={canRecord ? 'success' : ''}><strong>Approved wages are locked.</strong> {canRecord ? 'Click Pay only after the manager physically hands the full outstanding amount to the worker and you have their acknowledgement.' : 'View the approved register and recorded payments. Only a separate clerk account can confirm a payout.'}</Help>}
    {canRecord && final && cash.expected < cash.owed && <Help tone="warning">Recorded cash is less than total outstanding wages. Record the actual funding handover in Cash & checks before paying any worker whose balance exceeds available cash.</Help>}
    {canRecord && !managers.length && <Help tone="warning">Register an active manager in Estate settings → Staff records before confirming payments.</Help>}
    <Panel className="payment-filters"><div className="payment-filter-grid"><SearchInput value={search} onChange={setSearch} placeholder="Find worker ID or name"/><Field label="Sector"><Select value={sector} onChange={e=>setSector(e.target.value as Team|'all')}><option value="all">All four sectors</option>{SECTOR_ORDER.map(t=><option key={t} value={t}>{TEAM_LABELS[t]}</option>)}</Select></Field><Field label="Payment status"><Select value={status} onChange={e=>setStatus(e.target.value as StatusFilter)}><option value="all">All workers</option><option value="outstanding">Still owed</option><option value="paid">Paid</option><option value="no_wages">No wages</option><option value="not_final">Not approved</option></Select></Field><Button type="button" variant="secondary" onClick={()=>{setSearch('');setSector('all');setStatus('all');}}>Clear filters</Button></div><div className="payment-filter-note"><span>{shown.length} of {workers.length} workers · {sector === 'all' ? 'All four sectors' : TEAM_LABELS[sector]}</span><span>Showing {money(shown.reduce((sum,w)=>sum+w.gross,0))} in wages</span></div></Panel>
    <div className="payment-print-filter">{shown.length} of {workers.length} workers · {sector === 'all' ? 'All sectors' : TEAM_LABELS[sector]} · {status === 'all' ? 'All payment statuses' : status.replaceAll('_',' ')}{search.trim() ? ` · Search: ${search.trim()}` : ''}</div>
    <p className="payment-legend muted"><span><b>P</b> Present</span><span><b>A</b> Absent / no work</span><span>— Pending / not eligible</span><span>Pluckers: kg recorded, 0 = no leaf</span><span className="payment-scroll-hint">Scroll tables sideways to see payment actions.</span></p>
    {shown.length === 0 && <Panel><Empty title={workers.length ? 'No workers match these filters' : 'No workers registered for this week'} description={workers.length ? 'Try a different sector, name, ID or payment status.' : 'Recruitment and daily work records appear here automatically.'}/></Panel>}
    {SECTOR_ORDER.map(t=>{
      const list = shown.filter(w=>w.rows.length === 1 && w.rows[0].team === t);
      if (!list.length) return null;
      const unit = t === 'tea_pluckers' ? 'kg' : 'day';
      return <Panel key={t} className="payment-sector"><div className="payment-sector-head"><div><h2>{TEAM_LABELS[t]}</h2><p className="muted">{list.length} workers · {unit === 'kg' ? 'Daily field kilograms' : 'Daily attendance'}</p></div><div className="payment-sector-total"><small>Wages shown</small><strong>{money(list.reduce((sum,w)=>sum+w.gross,0))}</strong></div></div><div className="table-wrap" tabIndex={0} role="region" aria-label={`${TEAM_LABELS[t]} weekly payments`}><table className="data-table payment-table"><Headers unit={unit}/><tbody>{list.map(w=><tr key={w.workerId}><th scope="row" className="payment-person"><small>{w.workerNo}</small><strong>{w.name}</strong></th><RowDetails row={w.rows[0]}/><td><PaymentStatus worker={w}/>{w.status === 'part_paid' && <small>Owed {money(w.balance)}</small>}</td><td className="payment-action-col"><ActionCell worker={w}/></td><td className="payment-signature"/></tr>)}</tbody><tfoot><tr><th scope="row" colSpan={9}>Sector subtotal</th><td className="numeric">{currency(list.reduce((sum,w)=>sum+w.gross,0))}</td><td>{list.filter(w=>w.status==='paid').length} paid</td><td className="payment-action-col"/><td className="payment-signature"/></tr></tfoot></table></div></Panel>;
    })}
    {mixed.length > 0 && <Panel className="payment-sector"><div className="payment-sector-head"><div><h2>Historical multi-sector workers</h2><p className="muted">One combined payout per person. All their sector rows are shown together.</p></div></div><div className="table-wrap" tabIndex={0} role="region" aria-label="Historical multi-sector payments"><table className="data-table payment-table"><Headers unit="day" mixedRows/><tbody>{mixed.map(w=>w.rows.map((row,i)=><tr key={`${w.workerId}-${row.team}`}>{i===0&&<th scope="row" rowSpan={w.rows.length} className="payment-person"><small>{w.workerNo}</small><strong>{w.name}</strong></th>}<td>{TEAM_LABELS[row.team]}<small>{row.unit === 'kg' ? 'kg' : 'days'}</small></td><RowDetails row={row}/>{i===0&&<><td rowSpan={w.rows.length}><PaymentStatus worker={w}/><small>Combined {money(w.gross)}</small><small>Owed {money(w.balance)}</small></td><td className="payment-action-col" rowSpan={w.rows.length}><ActionCell worker={w}/></td><td className="payment-signature" rowSpan={w.rows.length}/></>}</tr>))}</tbody></table></div></Panel>}
    <Modal open={!!confirmation} onClose={()=>{if(!working)setConfirmation(null);}} title="Confirm worker payment" description={selected ? `${selected.workerNo} · ${selected.name}` : 'Review the approved worker balance.'}>
      {confirmation && <form className="stack" onSubmit={confirmPayment}><div className="payment-confirm-amount"><small>Full outstanding amount</small><strong>{money(confirmation.amount)}</strong><span>Calculated from the approved payroll. Cannot be edited.</span></div>{outdated && <Help tone="warning">This balance or approved payroll has changed. Close and reopen the worker before confirming.</Help>}<Field label="Actual payment date"><Input required type="date" min={endDay} max={today} value={date} onChange={e=>setDate(e.target.value)}/></Field><Field label="Manager who physically paid"><Select required value={managerId} onChange={e=>setManagerId(e.target.value)}><option value="">Select manager</option>{managers.map(m=><option key={m.id} value={m.id}>{m.name} · {m.workerNo}</option>)}</Select></Field><Field label="Worker acknowledgement / signed pay-sheet reference"><Input required maxLength={250} value={reference} onChange={e=>setReference(e.target.value)} placeholder="Signed sheet or witnessed acknowledgement"/></Field><label className="payment-confirm-check"><input type="checkbox" required checked={received} onChange={e=>setReceived(e.target.checked)}/><span>I confirm that this worker received the full outstanding amount in cash.</span></label>{confirmation.amount > Math.min(cash.expected,availableOnDate) && <Help tone="warning">Insufficient recorded payroll cash on the selected date.</Help>}<div className="form-actions"><Button type="button" variant="secondary" disabled={working} onClick={()=>setConfirmation(null)}>Cancel</Button><button className="btn btn-primary" type="submit" disabled={working||!canRecord||outdated||!received||!reference.trim()||!managerId||!date||date<endDay||date>today||confirmation.amount>Math.min(cash.expected,availableOnDate)}>{working?'Saving…':'Confirm paid'}</button></div></form>}
    </Modal>
  </div>;
}
