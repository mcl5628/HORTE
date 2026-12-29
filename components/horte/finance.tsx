'use client';

import { isActiveManager } from '@/lib/staff';
import { FormEvent, useEffect, useMemo, useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, Banknote, CalendarDays, Check, ChevronLeft, ChevronRight, ClipboardCheck, Download, FileCheck2, History, Plus, Printer, Scale, SlidersHorizontal, Wallet } from 'lucide-react';
import { PageProps, PayrollRow, PayrollWeek, Team, TEAMS, TEAM_LABELS, WageRate } from '@/lib/types';
import { addDays, currency, exportCSV, hasRole, money, mondayOf, number, prettyDate, todayKampala, weekDates, weekLabel } from '@/lib/format';
import { calculateCash, calculatePayroll, getWeek, MIN_WAGE_RATE, payrollEndDate, rateFor } from '@/lib/domain';
import { Badge, Button, Empty, Field, Help, Input, Modal, PageHeading, Panel, SearchInput, Select, Stat, Submit } from './ui';
import { reconcilePayroll } from '@/lib/payroll-reconciliation';
import { PayrollReconciliation } from './payroll-reconciliation';
import { MobileMoneyPage } from './mobile-money';
import { mobileWages } from '@/lib/mobile-money';
import { PayRequisition } from './pay-requisition';
import { PaymentsPage } from './payments';

type PayrollTab = 'transfers' | 'reconciliation' | 'weekly' | 'forecast' | 'payments' | 'cash';
type CashDialog = 'receipt' | 'return' | 'count' | 'approve' | 'reopen' | null;
const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const rateUnit = (team: Team) => team === 'tea_pluckers' ? '/ kg' : '/ day';
const rateMoney = (amount: number) => `UGX ${number(amount, 3)}`;
const signMoney = (amount: number) => `${amount > 0 ? '+' : amount < 0 ? '−' : ''}${money(Math.abs(amount))}`;
function dateTime(value: string) {
  if (!value) return '—';
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Kampala' }).format(new Date(value));
}

function DayValue({ day, unit }: { day: PayrollRow['daily'][number] | undefined; unit: 'kg' | 'day' }) {
  if (day?.status === 'outside_week') return <span className="muted" title="Non-working day">Off</span>;
  if (!day || day.quantity === null) return <span className="muted" title="Not yet entered or confirmed">—</span>;
  if (day.status === 'rate_needed') return <span title={day.rate === null ? 'Missing or invalid rate' : 'Wages round to zero. Check the quantity and rate.'}>
    {number(day.quantity,3)} <strong>*</strong>
  </span>;
  return <span title={`${day.status.replaceAll('_', ' ')}${day.rate === null && day.quantity > 0 ? ' · Rate missing' : ''}`}>{unit === 'kg' ? number(day.quantity, 3) : number(day.quantity, 1)}{day.rate === null && day.quantity > 0 ? <span aria-label="Rate missing"> *</span> : null}</span>;
}

export function PayrollPage(props: PageProps & { initialTab?: PayrollTab }) {
  const { state, actor, dispatch, busy, weekStart, setWeekStart, notify } = props;
  const today = actor.today || todayKampala();
  const isManager = hasRole(actor, 'manager');
  const isClerk = hasRole(actor, 'clerk');
  const week = useMemo<PayrollWeek>(() => getWeek(state, weekStart), [state, weekStart]);
  const rows = useMemo<PayrollRow[]>(() => calculatePayroll(state, weekStart), [state, weekStart]);
  const cash = useMemo(() => calculateCash(state, weekStart), [state, weekStart]);
  const reconciliation = useMemo(() => reconcilePayroll(state, weekStart, rows, cash), [state, weekStart, rows, cash]);
  const supplement = reconciliation?.supplement;
  const wallet = mobileWages(state, week).balance;
  const endDay = payrollEndDate(state, week);
  const dates = weekDates(weekStart);
  const [transferRequest, setTransferRequest] = useState(props.recordId);
  const [tab, setTab] = useState<PayrollTab>(props.initialTab || 'forecast');
  const [team, setTeam] = useState<Team | 'all'>('all');
  const [search, setSearch] = useState('');
  const [detailWorker, setDetailWorker] = useState<string | null>(null);
  const [dialog, setDialog] = useState<CashDialog>(null);
  const [pending, setPending] = useState(false);
  const [formError, setFormError] = useState('');
  const [date, setDate] = useState(today);
  const [amount, setAmount] = useState('');
  const [managerId, setManagerId] = useState('');
  const [reference, setReference] = useState('');
  const [notes, setNotes] = useState('');
  const managers = state.people.filter(isActiveManager);
  const peopleById = new Map(state.people.map(person => [person.id, person]));
  const weekPayments = state.payments.filter(payment => payment.weekStart === weekStart);
  const weekMovements = state.cash.filter(movement => movement.weekStart === weekStart);
  const weekCounts = state.counts.filter(count => count.weekStart === weekStart);
  const cashAtDate = weekMovements.filter(item => item.date <= date).reduce((total, item) => total + (item.type === 'receipt' ? item.amount : -item.amount), 0) - weekPayments.filter(item => item.date <= date).reduce((total, item) => total + item.amount, 0);
  const paidByDate = weekPayments.filter(p => p.date <= date).reduce((sum,p) => sum + p.amount,0);
  const freeToReturn = Math.min(cash.free,Math.max(0,cashAtDate - (cash.owed + cash.paid - paidByDate)));
  const reservedReturn = dialog === 'return' && Number(amount) > freeToReturn;
  const advance = dialog === 'receipt' && !!date && date < weekStart;
  const workerRows = Array.from(new Set(rows.map(row => row.workerId))).map(id => { const entries = rows.filter(row => row.workerId === id); return { ...entries[0], gross: entries.reduce((sum, row) => sum + row.gross, 0), quantity: entries.reduce((sum, row) => sum + row.quantity, 0) }; });
  const workerTeams = (id: string) => Array.from(new Set(rows.filter(row => row.workerId === id).map(row => TEAM_LABELS[row.team]))).join(' / ');
  const paidFor = (id: string) => weekPayments.filter(payment => payment.workerId === id).reduce((total, payment) => total + payment.amount, 0);
  const balanceFor = (row: PayrollRow) => Math.max(0, (workerRows.find(worker => worker.workerId === row.workerId)?.gross || 0) - paidFor(row.workerId));
  const totalWages = rows.reduce((total, row) => total + row.gross, 0);
  const missingRates = rows.reduce((total, row) => total + row.missingRates, 0);
  const missingDays = rows.reduce((total, row) => total + row.missingDays, 0);
  const visibleRows = rows.filter(row => (team === 'all' || row.team === team) && `${row.workerNo} ${row.name}`.toLowerCase().includes(search.toLowerCase()));
  const details = workerRows.find(row => row.workerId === detailWorker);
  const detailRows = rows.filter(row => row.workerId === detailWorker);
  const working = busy || pending;
  const canFinalise = isManager && !week.final && rows.length > 0 && missingRates === 0 && missingDays === 0 && today >= endDay;

  useEffect(() => { setDialog(null); setDetailWorker(null); setFormError(''); }, [weekStart]);

  async function act(type: string, payload: Record<string, unknown>) {
    if (working) return false;
    setPending(true);
    try { return await dispatch(type, payload); }
    catch { notify('The record could not be saved. Please try again.', 'error'); return false; }
    finally { setPending(false); }
  }

  async function sendSupplement() {
    if (!supplement?.amount || !window.confirm('Send a supplementary wage request for ' + money(supplement.amount) +
      ' to the director? This locks the approved payroll and preserves the original requisition.')) return;
    const sent = await act('requisition.supplement', { weekStart, payrollId: supplement.payrollId, amount: supplement.amount });
    if (sent) setTransferRequest(undefined);
  }

  function openDialog(next: CashDialog) {
    setFormError(''); setDate(today); setReference(''); setNotes('');
    setManagerId(managers.length === 1 ? managers[0].id : '');
    setAmount('');
    setDialog(next);
  }

  function payrollCSV() {
    exportCSV(`HORTE-payroll-${weekStart}.csv`, [
      ['HORTE weekly payroll', weekLabel(weekStart), week.final ? 'Final approved' : 'Draft — incomplete amounts are provisional'],
      ['Worker ID', 'Name', 'Team', 'Unit', ...DAY_NAMES, 'Total quantity', 'Team wages UGX', 'Worker paid UGX (all teams)', 'Worker balance UGX (all teams)', 'Missing days', 'Missing rates'],
      ...rows.map((row, index) => [row.workerNo, row.name, TEAM_LABELS[row.team], row.unit, ...row.daily.map(day => day.status === 'outside_week' ? 'Off' : day.quantity === null ? 'Pending' : day.quantity), row.quantity, row.gross, rows.findIndex(value => value.workerId === row.workerId) === index ? paidFor(row.workerId) : '', rows.findIndex(value => value.workerId === row.workerId) === index ? balanceFor(row) : '', row.missingDays, row.missingRates]),
      ['TOTAL', '', '', '', '', '', '', '', '', '', '', totalWages, cash.paid, cash.owed],
    ]);
  }

  function cashCSV() {
    exportCSV(`HORTE-cash-${weekStart}.csv`, [
      ['HORTE payroll cash', weekLabel(weekStart)],
      ['Date', 'Type', 'Worker ID', 'Worker or manager', 'Amount UGX', 'Reference or acknowledgement', 'Recorded by'],
      ...weekMovements.map(item => [item.date, item.type, '', peopleById.get(item.managerId)?.name || item.managerId, item.amount, [item.reference,item.reason].filter(Boolean).join(' · '), item.recordedBy]),
      ...weekPayments.map(item => [item.date, 'Worker payment', peopleById.get(item.workerId)?.workerNo, peopleById.get(item.workerId)?.name || item.workerId, item.amount, item.acknowledgement, item.recordedBy]),
      ['SUMMARY', 'Received', '', '', cash.received], ['SUMMARY', 'Returned', '', '', cash.returned], ['SUMMARY', 'Paid', '', '', cash.paid], ['SUMMARY', 'Expected cash', '', '', cash.expected], ['SUMMARY', 'Unpaid wages', '', '', cash.owed], ['SUMMARY', 'Reserved cash', '', '', cash.reserved], ['SUMMARY', 'Uncommitted cash', '', '', cash.free],
    ]);
  }

  async function submitDialog(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setFormError('');
    let action = ''; let payload: Record<string, unknown> = { weekStart };
    if (dialog === 'approve') { if (!isManager) return; action = 'payroll.approve'; }
    else if (dialog === 'reopen') { if (!isManager) return; if (!notes.trim()) { setFormError('Record the reason for reopening this payroll.'); return; } action = 'payroll.reopen'; payload.reason = notes.trim(); }
    else {
      if (!managerId || !managers.some(manager => manager.id === managerId)) { setFormError('Select the active manager responsible for this cash.'); return; }
      const value = Number(amount);
      if (amount === '' || !Number.isFinite(value) || value < 0 || (dialog !== 'count' && value === 0)) { setFormError(dialog === 'count' ? 'Enter the cash physically counted, including zero if none remains.' : 'Enter an amount greater than zero.'); return; }
      if (!date) { setFormError('Choose the actual transaction date.'); return; }
      payload = { ...payload, date, amount: value, managerId };
      if (dialog === 'count') {
        if (!isManager) return;
        if (value !== cashAtDate && !notes.trim()) { setFormError('Explain the difference between counted and expected cash.'); return; }
        action = 'count.save'; payload.notes = notes.trim();
      } else {
        if (!isClerk) return;
        if (!reference.trim()) { setFormError('Add the cash handover or return reference.'); return; }
        if (dialog === 'return' && value > Math.min(cash.expected, cashAtDate)) { setFormError('The return exceeds the cash currently held for this week.'); return; }
        if (dialog === 'receipt' && week.transfers?.length) payload.separateReceipt = new FormData(event.currentTarget).get('separateReceipt') === 'on';
        if (advance || reservedReturn) {
          if (!notes.trim()) { setFormError('Explain this cash movement.'); return; }
          payload.reason = notes.trim();
          if (reservedReturn) payload.requestReview = true;
        }
        action = 'cash.save'; payload.type = dialog; payload.reference = reference.trim();
      }
    }
    if (await act(action, payload)) setDialog(null);
  }

  const dialogTitles: Record<Exclude<CashDialog, null>, string> = { receipt: 'Record cash received', return: 'Record cash returned', count: 'Count payroll cash', approve: 'Approve final payroll', reopen: 'Reopen unpaid payroll' };

  return <div className="stack payroll-root">
    <PageHeading eyebrow="PEOPLE & PAY" title="Payroll & cash" description="One complete week. Clear wages, funding and cash accountability.">
      {tab!=='forecast'&&tab!=='transfers'&&tab!=='reconciliation'&&tab!=='payments'&&<Button variant="secondary" onClick={payrollCSV} disabled={!rows.length}><Download size={16} /> Export payroll</Button>}
      {tab!=='forecast'&&tab!=='transfers'&&<Button variant="secondary" onClick={() => window.print()}><Printer size={16} /> {tab==='payments'?'Print pay sheet':'Print'}</Button>}
    </PageHeading>
    <div className="horte-print-context">
      <strong>{tab === 'weekly' ? 'Weekly payroll' : tab === 'forecast' ? 'Pay requisition' : tab === 'payments' ? 'Weekly payment sheet' : tab === 'reconciliation' ? 'Payroll reconciliation' : 'Cash & checks'} · {weekLabel(weekStart)}</strong>
      {tab === 'forecast' ? <span className="horte-print-draft">Use the manager-only approved PDF download.</span> : week.final ? <span>Final payroll approved by {week.final.approvedBy} · {dateTime(week.final.approvedAt)}. Cash payment status is recorded separately.</span> : <span className="horte-print-draft">DRAFT — FINAL PAYROLL NOT APPROVED</span>}
      {tab === 'weekly' && <span>Team: {team === 'all' ? 'All four teams' : TEAM_LABELS[team]}{search.trim() ? ` · Search: ${search.trim()}` : ''} · {visibleRows.length} of {rows.length} register rows shown</span>}
    </div>

    <div className="toolbar">
      <div className="toolbar">
        <Button variant="secondary" aria-label="Previous payroll week" onClick={() => setWeekStart(addDays(weekStart, -7))}><ChevronLeft size={17} /></Button>
        <Field label="Week beginning"><Input type="date" value={weekStart} onChange={event => { if (event.target.value) setWeekStart(mondayOf(event.target.value)); }} aria-label="Payroll week beginning Monday" /></Field>
        <Button variant="secondary" aria-label="Next payroll week" onClick={() => setWeekStart(addDays(weekStart, 7))}><ChevronRight size={17} /></Button>
        <Button variant="ghost" onClick={() => setWeekStart(mondayOf(today))}><CalendarDays size={16} /> This week</Button>
      </div>
      <div><strong>{weekLabel(weekStart)}</strong><div className="muted">{week.calendar && !week.calendar.days.includes('work') ? 'Estate closed all week' : 'Last work day · ' + prettyDate(endDay)}</div></div>
      <Badge tone={week.final ? 'green' : 'amber'}>{week.final ? 'Final approved' : 'In preparation'}</Badge>
    </div>

    {tab!=='forecast'&&tab!=='transfers'&&tab!=='reconciliation'&&tab!=='payments'&&<>
    <div className="stat-grid">
      <Stat label={week.final ? 'Approved wages' : 'Wages recorded'} value={money(totalWages)} note={`${workerRows.length} workers${week.final ? ' · final snapshot' : ' · provisional until complete'}`} icon={<Banknote size={19} />} />
      <Stat label="Cash received" value={money(cash.received)} note="Director to manager · this week" icon={<ArrowDownLeft size={19} />} />
      <Stat label="Paid to workers" value={money(cash.paid)} note={`${weekPayments.length} recorded cash payouts`} icon={<Wallet size={19} />} />
      <Stat label="Outstanding wages" value={money(cash.owed)} note={week.final ? 'Still owed to workers' : 'Current wages; payroll not final'} icon={<ClipboardCheck size={19} />} tone={cash.owed > 0 ? 'amber' : ''} />
    </div>

    </>}

    <div className="tabs" role="tablist" aria-label="Payroll sections">
      {([['forecast', 'Pay requisition'], ['transfers', 'Mobile Money'], ['weekly', 'Weekly payroll'], ['reconciliation', 'Reconciliation'], ['payments', 'Payments'], ['cash', 'Cash & checks']] as const).map(([value, label]) => <button key={value} className={`tab ${tab === value ? 'active' : ''}`} role="tab" aria-selected={tab === value} aria-controls={`payroll-${value}`} id={`payroll-tab-${value}`} onClick={() => setTab(value)}>{label}</button>)}
    </div>

    {tab === 'transfers' && <div id="payroll-transfers" role="tabpanel" aria-labelledby="payroll-tab-transfers" className="stack">
      <MobileMoneyPage key={weekStart} {...props} recordId={transferRequest}/>
    </div>}

    {tab === 'reconciliation' && <div id="payroll-reconciliation" role="tabpanel" aria-labelledby="payroll-tab-reconciliation" className="stack">
      <PayrollReconciliation report={reconciliation} weekStart={weekStart} busy={working}
        send={isManager && !hasRole(actor, 'director') ? sendSupplement : undefined}
        open={target => { if (target === 'transfers') setTransferRequest(undefined); setTab(target); }}/>
    </div>}

    {tab === 'weekly' && <div id="payroll-weekly" role="tabpanel" aria-labelledby="payroll-tab-weekly" className="stack">
      {!!supplement?.amount && <Panel className="panel-pad section-heading">
        <div><h2>Additional wage funding needed</h2><p>{money(supplement.amount)} above existing wage funding.</p></div>
        <Button variant="secondary" onClick={() => setTab('reconciliation')}>Review shortfall</Button>
      </Panel>}
      {week.final ? <Help tone="success"><strong>Approved by {week.final.approvedBy}</strong> on {dateTime(week.final.approvedAt)}. These wages are preserved as an approved snapshot. Later rate changes cannot rewrite them.</Help> : (missingDays > 0 || missingRates > 0) ? <Help tone="warning"><strong>Complete the week before final approval.</strong> {missingDays > 0 ? `${missingDays} daily entries still need confirmation. ` : ''}{missingRates > 0 ? `${missingRates} entries marked * need a valid rate or a quantity check because the pay is missing or rounds to zero. ` : ''}A blank day is pending; confirmed no work is zero. Record actual work through {prettyDate(endDay)}.</Help> : <Help>Ready for the manager’s final review{today < endDay ? ` after work on ${prettyDate(endDay)}` : ''}. Tea pluckers are paid by field kilograms; other casuals are paid by days worked.</Help>}
      <Panel>
        <div className="section-heading"><div><h2>Weekly worker register</h2><p className="muted">Actual work through {prettyDate(endDay)}. Amounts shown in UGX.</p></div><div className="toolbar">
          {isManager && !week.final && <Button disabled={!canFinalise || working} onClick={() => openDialog('approve')}><FileCheck2 size={16} /> Approve final payroll</Button>}
          {isManager && week.final && !supplement?.previouslyRequested && weekPayments.length === 0 && <Button variant="secondary" disabled={working} onClick={() => openDialog('reopen')}>Reopen with reason</Button>}
        </div></div>
        <div className="toolbar"><SearchInput value={search} onChange={setSearch} /><Select aria-label="Filter payroll by team" value={team} onChange={event => setTeam(event.target.value as Team | 'all')}><option value="all">All four teams</option>{TEAMS.map(value => <option key={value} value={value}>{TEAM_LABELS[value]}</option>)}</Select><span className="muted">{visibleRows.length} of {rows.length} workers</span></div>
        {rows.length === 0 ? <Empty title="This week starts with the books" description="Enter workers’ attendance and tea weighings in Daily work. Their Monday–Saturday records will appear here automatically." /> : visibleRows.length === 0 ? <Empty title="No matching workers" description="Try another worker name, number or team." /> : <div className="table-wrap"><table className="data-table payroll-table"><caption className="muted" style={{ textAlign: 'left', padding: '12px 0' }}>Scroll across for all six days. Cash balances are per worker across all teams. Open a worker for their daily wage details.</caption><thead><tr><th scope="col">Worker</th><th scope="col">Basis</th>{dates.map((day, index) => <th scope="col" key={day} className="numeric">{DAY_NAMES[index]}<small style={{ display: 'block', fontWeight: 400 }}>{prettyDate(day, { day: 'numeric', month: 'short' })}</small></th>)}<th scope="col" className="numeric">Total</th><th scope="col" className="numeric">Wages</th><th scope="col" className="numeric">Worker paid</th><th scope="col" className="numeric">Worker balance</th><th scope="col">Status</th></tr></thead><tbody>{visibleRows.map((row, rowIndex) => <tr key={`${row.workerId}-${row.team}`}><th scope="row"><button type="button" className="btn btn-ghost horte-print-worker-name" style={{ padding: 0, textAlign: 'left', display: 'block' }} onClick={() => setDetailWorker(row.workerId)}><strong>{row.name}</strong></button><small className="muted">{row.workerNo} · {TEAM_LABELS[row.team]}</small></th><td><Badge>{row.unit === 'kg' ? 'Kilograms' : 'Days'}</Badge></td>{row.daily.map((day, index) => <td key={`${row.workerId}-${index}`} className="numeric"><DayValue day={day} unit={row.unit} /></td>)}<td className="numeric"><strong>{number(row.quantity, 3)} {row.unit === 'kg' ? 'kg' : 'days'}</strong></td><td className="numeric">{currency(row.gross)}{row.missingRates > 0 && <small className="muted" style={{ display: 'block' }}>Incomplete</small>}</td><td className="numeric">{visibleRows.findIndex(value => value.workerId === row.workerId) === rowIndex ? currency(paidFor(row.workerId)) : <span className="muted">See worker total</span>}</td><td className="numeric"><strong>{visibleRows.findIndex(value => value.workerId === row.workerId) === rowIndex ? currency(balanceFor(row)) : '—'}</strong></td><td>{row.missingDays || row.missingRates ? <Badge tone="amber">Needs review</Badge> : week.final ? <Badge tone={balanceFor(row) === 0 ? 'green' : paidFor(row.workerId) > 0 ? 'blue' : 'amber'}>{balanceFor(row) === 0 ? 'Settled' : paidFor(row.workerId) > 0 ? 'Part paid' : 'Unpaid'}</Badge> : <Badge tone="blue">Ready</Badge>}</td></tr>)}</tbody></table></div>}
        <Help>Field kilograms determine plucker pay. Factory gains or losses never change wages. Day-paid workers earn once for each confirmed day, regardless of crop production quantities.</Help>
      </Panel>
    </div>}

    {tab === 'forecast' && <PayRequisition key={weekStart} {...props} onTransfers={id => { setTransferRequest(id); setTab('transfers'); }}/> }

    {tab === 'payments' && <div id="payroll-payments" role="tabpanel" aria-labelledby="payroll-tab-payments"><PaymentsPage key={weekStart} {...props}/></div>}

    {tab === 'cash' && <div id="payroll-cash" role="tabpanel" aria-labelledby="payroll-tab-cash" className="stack">
      <Help>Physical payroll cash only. Record withdrawals against a confirmed transfer in Mobile Money. Use a separate cash receipt only for additional physical funds.</Help>
      <div className="toolbar"><Button variant="secondary" onClick={() => setTab('transfers')}>Mobile Money</Button><strong>{money(wallet)} of confirmed wages awaiting withdrawal</strong></div>
      <div className="stat-grid"><Stat label="Expected cash held" value={money(cash.expected)} note="Received − returned − worker payouts" icon={<Wallet size={19} />} /><Stat label="Reserved for wages" value={money(cash.reserved)} note="Held cash against unpaid wages" icon={<Banknote size={19} />} /><Stat label="Uncommitted cash" value={money(cash.free)} note="Unclaimed wages are not free surplus" /><Stat label="Physical cash shortfall" value={money(Math.max(0, cash.owed - Math.max(0, cash.expected)))} note={week.final ? 'Against the approved outstanding wages' : 'Provisional until payroll is final'} /></div>
      {!!week.returnRequests?.length && <Panel className="panel-pad stack">
        <h2>Reserved wage returns</h2>
        {week.returnRequests.slice().reverse().map(({movement:m,requestedByName,review}) =>
          <div className="stack" key={m.id}>
            <strong>{money(m.amount)} · {prettyDate(m.date)} · {m.reference}</strong>
            <p>{requestedByName} · {peopleById.get(m.managerId)?.name} · {m.reason}</p>
            {review ? <p>{review.decision === 'approve' ? 'Approved' : 'Rejected'} by {review.name} · {dateTime(review.at)} · {review.note}</p> : <>
              <Help tone="warning">Awaiting manager approval. No cash has been deducted. Unpaid wages remain owed.</Help>
              {isManager && actor.id !== m.recordedBy && <form className="stack" onSubmit={async event => {
                event.preventDefault();
                const decision = ((event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null)?.value;
                if (!decision || working) return;
                if (decision === 'approve' && !window.confirm('Confirm the return of ' + money(m.amount) + '? Outstanding wages will still be payable.')) return;
                await act('cash.reviewReturn',{weekStart,id:m.id,decision,note:new FormData(event.currentTarget).get('note')});
              }}>
                <Field label="Handover evidence and plan for unpaid wages, or reason for rejection"><Input required name="note" maxLength={500}/></Field>
                <div className="toolbar">
                  <Button type="submit" value="reject" variant="secondary" disabled={working}>Reject return</Button>
                  <Button type="submit" value="approve" disabled={working}>Approve cash return</Button>
                </div>
              </form>}
            </>}
          </div>)}
      </Panel>}
      <Panel><div className="section-heading"><div><h2>Cash desk</h2><p className="muted">Separate funding, physical payouts and the manager’s cash count.</p></div><div className="toolbar">{isClerk && <><Button disabled={working || !managers.length} onClick={() => openDialog('receipt')}><Plus size={16} /> Other cash received</Button><Button variant="secondary" disabled={working || !managers.length || cash.expected <= 0} onClick={() => openDialog('return')}><ArrowUpRight size={16} /> Return cash</Button></>}{isManager && <Button variant="secondary" disabled={working || !managers.length} onClick={() => openDialog('count')}><Scale size={16} /> Count cash</Button>}</div></div>
        {!managers.length && <Help tone="warning">Ask the director to use People & attendance → Manage staff → Add manager before recording cash. The manager’s identity is required on every handover and payout.</Help>}
        {!week.final && <Help>Worker payments become available after the manager approves the final payroll through {prettyDate(endDay)}.</Help>}
        {cash.latestCount ? <div className="toolbar"><div><strong>Last physical count: {money(cash.latestCount.amount)}</strong><div className="muted">{prettyDate(cash.latestCount.date)} · {peopleById.get(cash.latestCount.managerId)?.name || 'Manager'} · expected at that count {money(cash.latestCount.expected)}</div></div><Badge tone={cash.latestCount.difference === 0 ? 'green' : 'red'}>{cash.latestCount.difference === 0 ? 'Balanced at count' : `${signMoney(cash.latestCount.difference)} difference`}</Badge></div> : <p className="muted">No physical cash count has been recorded for this week.</p>}
      </Panel>
      <Panel><div className="section-heading"><div><h2>Worker payments</h2><p className="muted">Use the dedicated Payments page to confirm a full worker payout. Cash totals and movement history update automatically.</p></div><div className="toolbar-group"><Button variant="secondary" onClick={()=>setTab('payments')}>Open payments</Button><Button variant="secondary" onClick={cashCSV} disabled={!weekPayments.length && !weekMovements.length}><Download size={16} /> Export cash records</Button></div></div></Panel>
      <Panel><div className="section-heading"><div><h2>Cash movement history</h2><p className="muted">Actual handovers and signed worker payouts for this week.</p></div></div>{weekMovements.length || weekPayments.length ? <div className="table-wrap"><table className="data-table"><thead><tr><th>Date</th><th>Movement</th><th>Manager / worker</th><th className="numeric">Amount, UGX</th><th>Evidence</th><th>Recorded by</th></tr></thead><tbody>{[...weekMovements.map(item => ({ ...item, kind: item.type, workerId: '', evidence: [item.reference,item.reason].filter(Boolean).join(' · ') })), ...weekPayments.map(item => ({ ...item, kind: 'payment', evidence: item.acknowledgement }))].sort((a, b) => b.date.localeCompare(a.date)).map(item => <tr key={item.id}><td>{prettyDate(item.date)}</td><td><Badge tone={item.kind === 'receipt' ? 'green' : item.kind === 'return' ? 'neutral' : 'blue'}>{item.kind === 'receipt' ? 'Cash received' : item.kind === 'return' ? 'Cash returned' : 'Worker payout'}</Badge></td><td>{item.workerId ? <><strong>{peopleById.get(item.workerId)?.name || item.workerId}</strong><small className="muted" style={{ display: 'block' }}>Paid by {peopleById.get(item.managerId)?.name || item.managerId}</small></> : peopleById.get(item.managerId)?.name || item.managerId}</td><td className="numeric">{currency(item.amount)}</td><td>{item.evidence}</td><td className="muted">{item.recordedBy}</td></tr>)}</tbody></table></div> : <Empty title="A clear cash trail starts here" description="The clerk records cash received from the director, returns and the manager’s actual worker payouts." />}</Panel>
      {weekCounts.length > 0 && <Panel><div className="section-heading"><div><h2>Cash count history</h2><p className="muted">Each count retains the expected balance at that moment.</p></div></div><div className="table-wrap"><table className="data-table"><thead><tr><th>Date / manager</th><th className="numeric">Expected</th><th className="numeric">Counted</th><th className="numeric">Difference</th><th>Notes</th></tr></thead><tbody>{[...weekCounts].reverse().map(count => <tr key={count.id}><th scope="row">{prettyDate(count.date)}<small className="muted" style={{ display: 'block' }}>{peopleById.get(count.managerId)?.name || count.managerId}</small></th><td className="numeric">{money(count.expected)}</td><td className="numeric">{money(count.amount)}</td><td className="numeric"><Badge tone={count.difference === 0 ? 'green' : 'red'}>{signMoney(count.difference)}</Badge></td><td>{count.notes || '—'}</td></tr>)}</tbody></table></div></Panel>}
    </div>}

    <Modal open={!!detailWorker} onClose={() => setDetailWorker(null)} title={details ? `${details.workerNo} · ${details.name}` : 'Worker payroll'} description={details ? `${workerTeams(details.workerId)} · ${weekLabel(weekStart)}` : undefined} wide>
      {details && <div className="stack"><div className="stat-grid"><Stat label={detailRows.length > 1 ? "Teams worked" : "Quantity"} value={detailRows.length > 1 ? String(detailRows.length) : `${number(details.quantity, 3)} ${details.unit === 'kg' ? 'kg' : 'days'}`} /><Stat label="Wages" value={money(details.gross)} /><Stat label="Outstanding" value={money(balanceFor(details))} /></div><div className="stack">{detailRows.map(entry => <div key={`${entry.workerId}-${entry.team}`}><h3>{TEAM_LABELS[entry.team]} · {money(entry.gross)}</h3><div className="table-wrap"><table className="data-table"><thead><tr><th>Day</th><th>Work status</th><th className="numeric">{entry.unit === 'kg' ? 'Kilograms' : 'Days'}</th><th className="numeric">Rate, UGX</th><th className="numeric">Wages, UGX</th></tr></thead><tbody>{entry.daily.map((day, index) => <tr key={day.date}><th scope="row">{DAY_NAMES[index]}<small className="muted" style={{ display: 'block' }}>{prettyDate(day.date)}</small></th><td>{day.status.replaceAll('_', ' ')}</td><td className="numeric"><DayValue day={day} unit={entry.unit} /></td><td className="numeric">{day.rate === null ? 'Not set' : number(day.rate, 3)}</td><td className="numeric">{day.amount === null ? 'Pending' : currency(day.amount)}</td></tr>)}</tbody></table></div></div>)}</div><Help>Zero means confirmed no payable work. A blank or pending entry must be resolved before the week is approved.</Help>{isClerk && week.final && balanceFor(details) > 0 && <Button variant="secondary" onClick={() => { setDetailWorker(null); setTab('payments'); }}>Open payments</Button>}</div>}
    </Modal>

    <Modal open={!!dialog} onClose={() => !working && setDialog(null)} title={dialog ? dialogTitles[dialog] : ''} description={weekLabel(weekStart)}>
      <form onSubmit={submitDialog} className="stack">
        {dialog === 'approve' ? <><Help><strong>{workerRows.length} workers · {money(totalWages)}</strong><p>Approval freezes actual attendance, field weights and rates through {prettyDate(endDay)}. It authorises the final wages; no cash is paid by the application.</p></Help><p>Confirm this is the last working day of the week. Estimates do not count toward wages.</p></> : dialog === 'reopen' ? <><Help>This unpaid payroll will return to preparation. The previous approved version remains in history. The manager must approve the revised totals again before payout.</Help><Field label="Reason for reopening *"><textarea className="input" rows={3} required maxLength={500} value={notes} onChange={event => setNotes(event.target.value)} /></Field></> : <>
          {dialog === 'receipt' && <Help>Use this form for a separate physical handover only. Record Mobile Money withdrawals from the manager’s acknowledgement.</Help>}
          {dialog === 'receipt' && !!week.transfers?.length && <label><input type="checkbox" required name="separateReceipt"/> I confirm this is separate physical cash, outside the recorded Mobile Money transfers.</label>}
          {dialog === 'return' && <Help>Up to {money(freeToReturn)} can be returned without using reserved wages. Larger returns require manager approval.</Help>}
          {dialog === 'count' && <Help>Count the physical payroll cash and enter the result. Expected cash on the selected date is {money(cashAtDate)}. Explain any difference.</Help>}
          <div className="form-grid"><Field label="Actual date *"><Input required type="date" min={dialog === 'receipt' ? undefined : weekStart} max={today} value={date} onChange={event => setDate(event.target.value)} /></Field><Field label={dialog === 'count' ? 'Cash physically counted, UGX *' : 'Amount, UGX *'}><Input required type="number" min={dialog === 'count' ? 0 : 1} step="1" inputMode="numeric" value={amount} onChange={event => setAmount(event.target.value)} /></Field></div>
          <Field label={dialog === 'count' ? 'Manager who counted *' : dialog === 'receipt' ? 'Manager who received cash *' : 'Manager who returned cash *'}><Select required value={managerId} onChange={event => setManagerId(event.target.value)}><option value="">Select the manager</option>{managers.map(manager => <option key={manager.id} value={manager.id}>{manager.name} · {manager.workerNo}</option>)}</Select></Field>
          {dialog === 'receipt' || dialog === 'return' ? <Field label="Handover reference / acknowledgement *" hint={`Use a unique reference for each cash ${dialog} this week.`}><Input required maxLength={250} value={reference} onChange={event => setReference(event.target.value)} placeholder="Cash receipt or signed handover reference" /></Field> : <Field label="Count notes" hint="Required when counted cash differs from the expected balance."><textarea className="input" rows={3} maxLength={500} value={notes} onChange={event => setNotes(event.target.value)} /></Field>}
          {date > addDays(weekStart,6) && <Help tone="warning">This date is after the selected week. Check that the record belongs to {weekLabel(weekStart)}.</Help>}
          {reservedReturn && <Help tone="warning">This would use {money(Number(amount) - freeToReturn)} reserved for workers. The manager must verify the return before the balance changes.</Help>}
          {(advance || reservedReturn) && <Field label={advance ? 'Explain the advance received before this payroll week' : 'Why are reserved wages being returned?'}>
            <Input required maxLength={500} value={notes} onChange={event => setNotes(event.target.value)}/>
          </Field>}
          {dialog === 'count' && amount !== '' && <Badge tone={Number(amount) === cashAtDate ? 'green' : 'red'}>Difference: {signMoney(Number(amount) - cashAtDate)}</Badge>}
        </>}
        {formError && <div role="alert"><Help tone="error">{formError}</Help></div>}
        <div className="form-actions"><Button type="button" variant="secondary" disabled={working} onClick={() => setDialog(null)}>Cancel</Button><Submit busy={working}>{dialog === 'approve' ? 'Approve final wages' : dialog === 'reopen' ? 'Reopen payroll' : dialog === 'count' ? 'Save cash count' : reservedReturn ? 'Request manager approval' : 'Save record'}</Submit></div>
      </form>
    </Modal>
  </div>;
}

export function RatesPage({ state, actor, dispatch, busy, notify }: PageProps) {
  const today = actor.today || todayKampala();
  const isManager = hasRole(actor, 'manager');
  const [open, setOpen] = useState(false);
  const [team, setTeam] = useState<Team>('tea_pluckers');
  const [filter, setFilter] = useState<Team | 'all'>('all');
  const [amount, setAmount] = useState('');
  const [effectiveFrom, setEffectiveFrom] = useState(today);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const working = pending || busy;
  const currentRates = new Map<Team, WageRate | null>(TEAMS.map(value => [value, rateFor(state, value, today)]));
  const history = [...state.rates].reverse().filter(rate => filter === 'all' || rate.team === filter)
    .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom) || b.createdAt.localeCompare(a.createdAt));
  const recordedNames = useMemo(() => {
    const names = new Map<string,string>();
    for (const event of state.audit) {
      if (event.action !== 'rate.save') continue;
      try {
        const entry = JSON.parse(event.detail)?.after;
        if (entry?.id && entry.createdBy === event.actorId) names.set(entry.id,event.actor);
      } catch { /* Older audit entries may contain plain text. */ }
    }
    return names;
  }, [state.audit]);
  const accounts = new Map(state.members.map(m => [m.authUserId || m.email.toLowerCase(),m.name]));
  const applicable = effectiveFrom ? rateFor(state, team, effectiveFrom) : null;
  const affectedFinals = effectiveFrom ? state.weeks.filter(week => week.final && week.final.rows.some(row => row.daily.some(day => day.team === team && day.date >= effectiveFrom && (day.quantity || 0) > 0))).length : 0;

  function startRate(value: Team = 'tea_pluckers') {
    setTeam(value); setEffectiveFrom(today); setAmount(''); setReason(''); setError(''); setOpen(true);
  }

  async function saveRate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError('');
    if (!isManager || working) return;
    const value = Number(amount);
    if (!Number.isFinite(value) || value < MIN_WAGE_RATE) { setError('Enter at least UGX ' + MIN_WAGE_RATE + '.'); return; }
    if (applicable?.effectiveFrom === effectiveFrom && applicable.amount === value) {
      setError('This rate is already set for this team and effective date.'); return;
    }
    if (!effectiveFrom || !reason.trim()) { setError('Choose an effective date and explain the rate change.'); return; }
    setPending(true);
    try { if (await dispatch('rate.save', { team, amount: value, effectiveFrom, reason: reason.trim() })) setOpen(false); }
    catch { notify('The rate could not be saved. Please try again.', 'error'); }
    finally { setPending(false); }
  }

  return <div className="stack">
    <PageHeading eyebrow="PAYROLL SETTINGS" title="Wage rates" description="Manager-controlled rates, applied to the date the work was done.">{isManager && <Button disabled={working} onClick={() => startRate()}><Plus size={17} /> Set wage rate</Button>}</PageHeading>
    <div className="toolbar"><span className="muted">Applicable on {prettyDate(today)}</span><Badge tone={isManager ? 'green' : 'neutral'}>{isManager ? 'Manager access' : 'View only'}</Badge></div>
    <div className="stat-grid">{TEAMS.map(value => { const rate = currentRates.get(value); return <div key={value} className="stack" style={{ gap: '8px' }}><Stat label={TEAM_LABELS[value]} value={!rate ? 'Not set' : rate.amount < MIN_WAGE_RATE ? 'Check rate' : rateMoney(rate.amount)} note={rate ? `${rateUnit(value)} · from ${prettyDate(rate.effectiveFrom)}` : `${rateUnit(value)} · required before payroll`} icon={<SlidersHorizontal size={18} />} />{isManager && <Button variant="ghost" disabled={working} onClick={() => startRate(value)}>{rate ? 'Change rate' : 'Set initial rate'}</Button>}</div>; })}</div>
    <Help>Tea pluckers earn from their individual field kilograms. Tea shamba, coffee and Hass casuals earn per day. A dated rate change applies to eligible work from its effective date; approved wage snapshots and prepared requisitions retain their original rates.</Help>
    <Panel><div className="section-heading"><div><h2>Rate history</h2><p className="muted">Who set each rate, when it applies, and why it changed.</p></div><Select aria-label="Filter rate history by team" value={filter} onChange={event => setFilter(event.target.value as Team | 'all')}><option value="all">All teams</option>{TEAMS.map(value => <option key={value} value={value}>{TEAM_LABELS[value]}</option>)}</Select></div>{history.length ? <div className="table-wrap"><table className="data-table"><thead><tr><th>Team</th><th className="numeric">Rate, UGX</th><th>Effective from</th><th>Status</th><th>Reason</th><th>Set by</th></tr></thead><tbody>{history.map(rate => {
      const winner = rateFor(state,rate.team,rate.effectiveFrom)?.id === rate.id;
      const current = currentRates.get(rate.team)?.id === rate.id;
      const scheduled = winner && rate.effectiveFrom > today;
      const invalid = (current || scheduled) && rate.amount < MIN_WAGE_RATE;
      const name = rate.createdByName || recordedNames.get(rate.id) || accounts.get(rate.createdBy);
      return <tr key={rate.id}>
        <th scope="row">{TEAM_LABELS[rate.team]}</th>
        <td className="numeric"><strong>{number(rate.amount, 3)}</strong> <small className="muted">{rateUnit(rate.team)}</small></td>
        <td>{prettyDate(rate.effectiveFrom)}</td>
        <td><Badge tone={invalid ? 'red' : current ? 'green' : scheduled ? 'blue' : 'neutral'}>
          {invalid ? 'Check rate' : current ? 'Current' : scheduled ? 'Scheduled' : winner ? 'Earlier version' : 'Superseded'}
        </Badge></td>
        <td>{rate.reason}</td>
        <td>{name || 'Name unavailable'}<small className="muted" style={{ display:'block' }}>{rate.createdBy} · {dateTime(rate.createdAt)}</small></td>
      </tr>;
    })}</tbody></table></div> : <Empty title="Rates start with the manager" description="Set the applicable rate for each team before approving payroll. No default wage amount is assumed.">{isManager && <Button onClick={() => startRate(filter === 'all' ? 'tea_pluckers' : filter)}>Set a rate</Button>}</Empty>}</Panel>
    <Panel><div className="section-heading"><div><h2>How dated rates protect payroll</h2><p className="muted">A clear rule for work entered late and rates changed midweek.</p></div><History size={20} /></div><div className="split-grid"><div><h3>Work date determines the rate</h3><p>A Monday entry recorded on Friday still uses Monday’s applicable rate. If a rate changes midweek, each day uses its own rate.</p></div><div><h3>Approved records stay traceable</h3><p>Paid and approved wages are preserved. An unpaid final payroll must be reopened by the manager, with a reason, before its wages can be reviewed again.</p></div></div></Panel>
    <Modal open={open} onClose={() => !working && setOpen(false)} title="Set a dated wage rate" description="Only the manager can set and adjust wage rates."><form onSubmit={saveRate} className="stack"><Field label="Team *"><Select required value={team} onChange={event => setTeam(event.target.value as Team)}>{TEAMS.map(value => <option key={value} value={value}>{TEAM_LABELS[value]}</option>)}</Select></Field><div className="form-grid"><Field label={`Rate in UGX ${rateUnit(team)} *`}><Input required type="number" min={MIN_WAGE_RATE} step="0.001" inputMode="decimal" value={amount} onChange={event => setAmount(event.target.value)} placeholder={team === 'tea_pluckers' ? 'Amount per kilogram' : 'Amount per day'} /></Field><Field label="Effective from *"><Input required type="date" value={effectiveFrom} onChange={event => setEffectiveFrom(event.target.value)} /></Field></div><Field label="Reason *"><textarea className="input" required rows={3} maxLength={500} value={reason} onChange={event => setReason(event.target.value)} placeholder="Explain the initial rate or the reason for changing it" /></Field><Help><strong>{applicable ? `Currently ${rateMoney(applicable.amount)} ${rateUnit(team)} on that date.` : 'No existing rate applies on that date.'}</strong><p>Enter at least UGX {MIN_WAGE_RATE} per unit. A correction replaces the earlier rate for that date on open payrolls. Approved wages stay locked.</p>{affectedFinals > 0 && <p>{affectedFinals} approved payroll {affectedFinals === 1 ? 'week contains' : 'weeks contain'} work on or after this date. Those approved wages will not be silently recalculated.</p>}</Help>{error && <div role="alert"><Help tone="error">{error}</Help></div>}<div className="form-actions"><Button type="button" variant="secondary" disabled={working} onClick={() => setOpen(false)}>Cancel</Button><Submit busy={working}>Save dated rate</Submit></div></form></Modal>
  </div>;
}
