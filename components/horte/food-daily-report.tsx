'use client';

import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { AlertTriangle, CheckCircle2, ClipboardCheck, FileText, LockKeyhole, Printer, Send, ShieldCheck, XCircle } from 'lucide-react';
import type { Actor, Dispatch, EstateState, FoodDailyReport, FoodItem } from '@/lib/types';
import type { DailyFoodEstimate } from '@/lib/food-calculator';
import { FOOD_ITEMS, FOOD_LABELS, foodBalances } from '@/lib/food';
import { canApproveFoodDailyReport, hasOtherIssue } from '@/lib/food-daily-report';
import { number, prettyDate } from '@/lib/format';
import { Badge, Button, Field, Help, Input, Panel } from './ui';

const statusText: Record<FoodDailyReport['status'], string> = {
  pending: 'Awaiting manager approval', returned: 'Returned for correction', approved: 'Approved', cancelled: 'Cancelled',
};
const label = (status: FoodDailyReport['status']) => <Badge tone={status === 'approved' ? 'green' : status === 'returned' ? 'red' : status === 'pending' ? 'amber' : 'neutral'}>{statusText[status]}</Badge>;
const emptyQuantity = (): Record<FoodItem, string> => ({ beans: '0', posho: '0', salt: '0' });
const stampDate = (iso?: string) => iso ? new Intl.DateTimeFormat('en-GB', {timeZone:'Africa/Kampala', dateStyle:'medium', timeStyle:'short'}).format(new Date(iso)) + ' EAT' : '—';

interface Props {
  state: EstateState;
  actor: Actor;
  dispatch: Dispatch;
  notify: (message: string, kind?: 'success' | 'error') => void;
  busy: boolean;
  today: string;
  date: string;
  estimate: DailyFoodEstimate;
  current?: FoodDailyReport;
  onChooseDate: (date: string, id?: string) => void;
}

/** Reports freeze the clerk's actual daily issue for independent manager approval.
 * Stock is posted in the same server transaction as all three approvals. */
export function FoodDailyReportDesk({ state, actor, dispatch, notify, busy, today, date, estimate, current, onChooseDate }: Props) {
  const reports = state.foodDailyReports || [];
  const issues = current ? FOOD_ITEMS.filter(item => current.issuedKg[item] > 0).length : 0;
  const posting = issues === 0 ? 'No food issued. Stock unchanged.' : `${issues} food ${issues === 1 ? 'issue' : 'issues'} posted to stock.`;
  const canRecord = actor.roles.includes('clerk') && !actor.roles.includes('director') && !actor.roles.includes('manager');
  const canApprove = !!current && canApproveFoodDailyReport(actor, current);
  const late = date < today && !current;
  const [lateReason, setLateReason] = useState('');
  const balances = useMemo(() => foodBalances(state, date), [state, date]);
  const [source, setSource] = useState('');
  const [notes, setNotes] = useState('');
  const [reason, setReason] = useState('');
  const [adjustmentReason, setAdjustmentReason] = useState('');
  const [issued, setIssued] = useState<Record<FoodItem, string>>(emptyQuantity);
  const [action, setAction] = useState<'return'|'cancel'|null>(null);
  const [confirmApprove, setConfirmApprove] = useState(false);
  const [working, setWorking] = useState(false);
  const issueAmounts = useMemo(() => Object.fromEntries(FOOD_ITEMS.map(item => [item, Number(issued[item])])) as Record<FoodItem, number>, [issued]);
  const changed = FOOD_ITEMS.some(item => Number.isFinite(issueAmounts[item]) && Math.round(issueAmounts[item] * 1000) !== Math.round(estimate.quantities[item] * 1000));
  const hasExistingUsage = !current && hasOtherIssue(state, date);
  const nobodyPresent = estimate.totalPeople === 0 && FOOD_ITEMS.some(item => issueAmounts[item] > 0);
  const canSubmit = canRecord && estimate.morningStatus !== 'off-duty' && !busy && !working && (!current || current.status === 'returned') && estimate.canPrefill && (date < today || estimate.staffNotMarked === 0) && !hasExistingUsage && !nobodyPresent;

  const lastPlan = useRef({date, version: current?.version, posho: estimate.roundPosho, beans: estimate.roundBeans});
  useEffect(() => {
    const previous = lastPlan.current;
    lastPlan.current = {date, version: current?.version, posho: estimate.roundPosho, beans: estimate.roundBeans};
    const poshoChanged = previous.posho !== estimate.roundPosho;
    const beansChanged = previous.beans !== estimate.roundBeans;
    if (previous.date === date && previous.version === current?.version && (poshoChanged || beansChanged)) {
      setIssued(old => ({
        ...old,
        posho: poshoChanged ? String(estimate.quantities.posho) : old.posho,
        beans: beansChanged ? String(estimate.quantities.beans) : old.beans,
      }));
      return;
    }
    setLateReason('');
    setSource(current?.source || '');
    setNotes(current?.notes || '');
    setAdjustmentReason(current?.adjustmentReason || '');
    setIssued(Object.fromEntries(FOOD_ITEMS.map(item => [item, String(current?.issuedKg[item] ?? estimate.quantities[item])])) as Record<FoodItem, string>);
    setReason(''); setAction(null); setConfirmApprove(false);
    // Refresh form only when changing the chosen report, not on every attention poll.
  }, [date, current?.version, estimate.totalPeople, estimate.noPluckingOverride, estimate.roundPosho, estimate.roundBeans]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSubmit) return;
    if (FOOD_ITEMS.some(item => !Number.isFinite(issueAmounts[item]) || issueAmounts[item] < 0)) { notify('Enter a valid quantity for each food.', 'error'); return; }
    setWorking(true);
    try {
      const ok = await dispatch('foodReport.submit', { date, source: source.trim(), notes: notes.trim(), issuedKg: issueAmounts, roundPosho: estimate.roundPosho, roundBeans: estimate.roundBeans,
        lateReason: late ? lateReason.trim() : undefined,
        adjustmentReason: changed ? adjustmentReason.trim() : undefined,
        ...(current?.status === 'returned' ? { id: current.id, expectedVersion: current.version } : {}) });
      if (ok) notify('One food report has been sent to the manager for approval. Stock is not deducted until approval.');
    } catch { notify('The food report could not be submitted. Reopen it and try again.', 'error'); }
    finally { setWorking(false); }
  }
  async function approve() {
    if (!canApprove || !current || busy || working || !confirmApprove) return;
    setWorking(true);
    try { if (await dispatch('foodReport.approve', { id: current.id, expectedVersion: current.version })) notify('Report approved. ' + posting); }
    catch { notify('This food report could not be approved. Check the store balance and source records.', 'error'); }
    finally { setWorking(false); setConfirmApprove(false); }
  }
  async function sendReason(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!current || !action || !reason.trim() || busy || working) return;
    setWorking(true);
    try { if (await dispatch(`foodReport.${action}`, { id: current.id, expectedVersion: current.version, reason: reason.trim() })) {
      setAction(null); setReason('');
    } } catch { notify('Could not save the review reason. Refresh this report and retry.', 'error'); }
    finally { setWorking(false); }
  }
  const sorted = [...reports].sort((a,b) => b.date.localeCompare(a.date) || b.submittedAt.localeCompare(a.submittedAt));
  const history = sorted.filter((row, index) => index < 12 || row.date === date);
  return <section className="food-daily-desk stack" aria-label="Consolidated daily food report">
    <Panel className="food-daily-main">
      <div className="panel-header food-daily-title">
        <div><div className="eyebrow"><ClipboardCheck size={15}/> SINGLE DAILY SUBMISSION</div><h2>Daily food issue report</h2><p>One report covers posho, beans and salt. The manager reviews the complete issue before any stock is deducted.</p></div>
        {current ? label(current.status) : <Badge>{hasExistingUsage ? 'See stock ledger' : estimate.morningStatus === 'off-duty' ? 'Closed' : 'Not submitted'}</Badge>}
      </div>
      {current?.status === 'returned' && <Help tone="warning"><strong>Returned by manager:</strong> {current.reviewNote}. Correct the report below and resubmit its original date.</Help>}
      {hasExistingUsage && !current && <Help tone="warning">Individual food usage entries have already been recorded for this date. Complete those entries in the Stock ledger rather than sending a second issue report.</Help>}
      {current?.lateReason && <Help tone="warning"><strong>Late submission</strong> · {current.lateReason}</Help>}
      {current?.unmarkedStaff && <Help tone="warning">{current.unmarkedStaff} unmarked staff excluded from this report.</Help>}
      {date === today && estimate.staffNotMarked > 0 && !current && <Help tone="warning">{estimate.staffNotMarked} staff members still need an attendance mark. Complete staff attendance before submitting the consolidated report.</Help>}
      {!estimate.canPrefill && !current && <Help tone="warning">Complete the pluckers’ morning report before generating the food issue report. The afternoon weighing report is not a substitute.</Help>}

      {current && (current.status !== 'returned' || !canRecord) ? <div className={`food-daily-final food-daily-print-area ${current.status === 'approved' ? 'food-daily-report-approved' : ''}`}>
        <div className="food-daily-report-head"><div><strong>HIPPOS OF THE RIVER TEA ESTATE</strong><small>Daily consolidated food issue · {prettyDate(current.date)}</small></div><Badge tone={current.status === 'approved' ? 'green' : 'amber'}>{current.status.toUpperCase()}</Badge></div>
        <div className="food-daily-report-people"><span>Staff present <strong>{current.staffPresent}</strong></span><span>Morning pluckers <strong>{current.pluckersPresent}</strong></span><span>People served <strong>{current.totalPeople}</strong></span></div>
        <div className="table-wrap"><table className="data-table food-daily-table"><thead><tr><th>Food</th><th className="numeric">Calculated kg</th><th className="numeric">Issued kg</th></tr></thead><tbody>{FOOD_ITEMS.map(item => <tr key={item}><td>{FOOD_LABELS[item]}</td><td className="numeric">{number(current.recommendedKg[item], 3)}</td><td className="numeric"><strong>{number(current.issuedKg[item], 3)}</strong></td></tr>)}</tbody></table></div>
        <div className="food-daily-metadata"><p><strong>Source:</strong> {current.source}</p>{current.roundPosho && <p>Posho rounded to the nearest whole kilogram.</p>}{current.roundBeans && <p>Beans rounded to the nearest whole kilogram.</p>}{current.notes && <p><strong>Notes:</strong> {current.notes}</p>}{current.adjustmentReason && <p><strong>Quantity explanation:</strong> {current.adjustmentReason}</p>}<p><strong>Prepared:</strong> {current.recordedByName} · {stampDate(current.submittedAt)}</p>{current.approvedAt && <p><strong>Approved:</strong> {current.approvedByName} · {stampDate(current.approvedAt)}</p>}</div>
        <p className="food-daily-print-note"><LockKeyhole size={14}/> {current.status === 'approved' ? posting : current.status === 'returned' ? 'Returned for correction. No stock deducted.' : current.status === 'cancelled' ? 'Cancelled. No stock deducted.' : 'Awaiting approval — no stock deducted.'}</p>
        {current.status === 'cancelled' && <>
          <p>Cancelled {stampDate(current.cancelledAt)} · {current.reviewNote}</p>
          <Button type="button" variant="secondary" onClick={() => onChooseDate(date)}>Back to daily report</Button>
        </>}
        {current.status === 'approved' && <Button variant="secondary" className="food-screen-only" type="button" onClick={() => window.print()}><Printer size={15}/>Print approved report / Save PDF</Button>}
      </div> : estimate.morningStatus === 'off-duty' ? <Help>No daily food report is required on a non-working day.</Help> : hasExistingUsage ? null : !canRecord ? <Help>Waiting for the clerk to submit the daily food report.</Help> : <form onSubmit={submit} className="food-daily-form food-screen-only">
        <div className="food-daily-report-people"><span>Staff present <strong>{estimate.staffPresent}</strong></span><span>Morning pluckers <strong>{estimate.pluckersPresent}</strong></span><span>People to feed <strong>{estimate.totalPeople}</strong></span></div>
        <div className="food-daily-input-grid">{balances.map(({item,balanceKg}) => {
          const projected = Math.round((balanceKg - (issueAmounts[item] || 0)) * 1000) / 1000;
          return <Field label={FOOD_LABELS[item] + ' issued (kg)'} key={item}
            hint={'Expected ' + number(estimate.quantities[item],3) + ' kg · Available ' + number(balanceKg,3) + ' kg · After approval ' + number(projected,3) + ' kg'}>
            <Input type="number" step="0.001" min="0" max="1000000000" required value={issued[item]} onChange={event => setIssued(old => ({...old,[item]:event.target.value}))}/>
          </Field>;
        })}</div>
        {nobodyPresent && <Help tone="warning">Only a zero issue can be recorded when no staff or tea pluckers were marked present.</Help>}
        {late && <Field label="Late submission · explain why the report was missed *" hint="Attendance is locked. Only confirmed marks count.">
          <textarea className="input" required minLength={12} maxLength={800} rows={2} value={lateReason} onChange={event => setLateReason(event.target.value)}/>
        </Field>}
        <div className="food-daily-input-grid"><Field label="Store-book / issue reference *"><Input required maxLength={250} minLength={3} value={source} onChange={event => setSource(event.target.value)} placeholder="e.g. FOOD-BOOK-014"/></Field><Field label="Notes (optional)"><Input value={notes} onChange={event => setNotes(event.target.value)} maxLength={1500} placeholder="Food issued to kitchen"/></Field></div>
        {changed && <Field label="Explain quantities different from the calculator *" hint="Manager must understand why actual issue differs from the calculated quantities."><textarea className="input" required minLength={12} maxLength={800} rows={2} value={adjustmentReason} onChange={event => setAdjustmentReason(event.target.value)} placeholder="Actual stock issued differs because..."/></Field>}
        <Help><ShieldCheck size={14}/> Confirm the quantities actually issued from the store. The manager reviews the report and approves only the quantities issued.</Help>
        <Button type="submit" disabled={!canSubmit}><Send size={16}/>{current?.status === 'returned' ? 'Resubmit corrected report' : 'Generate and submit one report'}</Button>
      </form>}
      {current && current.status === 'pending' && <div className="food-daily-approval food-screen-only">
        {canApprove ? <>
          <Help tone="warning">Review the clerk’s signed-off issue quantities and store-book reference. Approval posts {issues} stock {issues === 1 ? 'issue' : 'issues'}. If any stock is insufficient, nothing is deducted.</Help>
          <label className="food-approval-check"><input type="checkbox" checked={confirmApprove} onChange={event => setConfirmApprove(event.target.checked)}/> I have checked the quantities against the stores book.</label>
          <div className="food-daily-actions"><Button disabled={busy || working || !confirmApprove} onClick={approve}><CheckCircle2 size={16}/>Approve complete report</Button><Button variant="secondary" disabled={busy || working} onClick={() => {setAction('return');setReason('');}}><XCircle size={16}/>Return for correction</Button></div>
        </> : <Help>Submitted to manager. These figures are locked; only the manager can approve or return the report.</Help>}
        {canRecord && <Button variant="ghost" disabled={busy || working} onClick={() => {setAction('cancel');setReason('');}}>Cancel unapproved report</Button>}
      </div>}
      {current && current.status === 'returned' && canRecord && <div className="food-daily-actions food-screen-only"><Button variant="ghost" disabled={busy || working} onClick={() => {setAction('cancel');setReason('');}}>Cancel instead of resubmitting</Button></div>}
      {action && current && <form onSubmit={sendReason} className="food-daily-reason food-screen-only"><Field label={action === 'return' ? 'Correction instructions for clerk *' : 'Reason for cancellation *'}><textarea className="input" rows={2} minLength={5} maxLength={800} required value={reason} onChange={event => setReason(event.target.value)}/></Field><div className="food-daily-actions"><Button type="submit" disabled={busy || working || reason.trim().length < 5}>Confirm {action}</Button><Button type="button" variant="ghost" onClick={() => setAction(null)}>Back</Button></div></form>}
    </Panel>
    {history.length > 0 && <Panel className="food-screen-only"><div className="panel-header"><div><h2>Previous daily food reports</h2><p>Open a dated report for review. Earlier weeks remain attached to their original dates.</p></div><FileText size={19}/></div><div className="food-daily-history">{history.map(report => <button type="button" key={report.id} className={report.id === current?.id ? 'selected' : ''} onClick={() => onChooseDate(report.date, report.id)}><span>{prettyDate(report.date)}<small>{report.totalPeople} people · {report.source}{report.lateReason && ' · Late submission'}</small></span>{label(report.status)}</button>)}</div></Panel>}
  </section>;
}
