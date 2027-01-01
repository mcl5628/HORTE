'use client';

import { auditRows, filterAudit, monthlyAuditCsv, parseChange, personName, textValue } from '@/lib/audit';
export { activityLabel } from '@/lib/audit';
import { monthlyAttendanceCsv } from '@/lib/daily-attendance';
import { livestockFinanceTab } from '@/lib/livestock';
import { analyticsWeek } from '@/lib/analytics';
import type { AttentionTarget } from '@/lib/attention';
import { CropPrices, CropPaymentFields, CropReviews } from './coffee-sales';
import { activeInvoice, cropPrice, pendingCropPayments, repeatedCropSale, coffeeLedger } from '@/lib/coffee-sales';
import { LivestockPage } from './livestock';
import { LivestockPrices } from './livestock-prices';
import { ReportingPeriod, type CustomPeriod } from './reporting-period';
import { SalesOverview } from './sales-overview';
import { livestockCsv } from '@/lib/livestock-report';
import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { Plus, Download, Printer, Banknote, Fuel, ReceiptText, Sprout, ShoppingBasket, FileSpreadsheet, UsersRound, ClipboardList, History, ShieldCheck, Pencil, ExternalLink, FileText, Eye } from 'lucide-react';
import { PageProps, Expense, Sale, Crop, Role, Team, TEAMS, TEAM_LABELS, CROP_LABELS, Member, EstateState } from '@/lib/types';
import { addDays, currency, money, number, prettyDate, todayKampala, hasRole, exportCSV, mondayOf } from '@/lib/format';
import { expenseCsvRows, invoiceKey, paymentHistoryNote, supplierPayments } from '@/lib/expense-ledger';
import { wasPrinted, saleReference } from '@/lib/sales-receipt';
import { cropStock, harvestRegister, stockKey } from '@/lib/crop-stock';
import { inWorkWeek } from '@/lib/work-weeks';
import { calculatePayroll, calculateAmount, getTeaSummary, canRecordExpense, canApproveExpense, expenseDetailsLocked, expenseAwaitingRequisitionApproval, releasedExpenseRequest } from '@/lib/domain';
import { casualClock, currentPerson } from '@/lib/casual-register';
import { attachmentUrl, uploadFile } from '@/lib/client';
import { LocalAccountsPanel } from './local-auth';
import { estateSchedule, type SettingsNavigate } from '@/lib/estate-settings';
import { dayLabels } from '@/lib/work-calendar';
import { AccountAccess } from './account-access';
import { ManagedAccess } from './managed-access';
import { ReceiptNumber, SalesReceipt } from './sales-receipt';
import { pageLabel } from '@/lib/receipt-numbers';
import { StaffRecordsPanel } from './operations';
import { Button, Panel, PageHeading, Field, Input, Select, Badge, Empty, Modal, SearchInput, Stat, Submit, Help } from './ui';

const txt = (form: FormData, key: string) => String(form.get(key) ?? '').trim();
const amount = (form: FormData, key: string) => Number(txt(form, key));
const todayFor = (props: PageProps) => props.actor.today || todayKampala();
const entryDate = (props: PageProps) => props.selectedDate <= todayFor(props) ? props.selectedDate : todayFor(props);
const validMonth = (value: string) => /^\d{4}-(0[1-9]|1[0-2])$/.test(value) && Number(value.slice(0, 4)) >= 1900;
const categories: Record<Expense['category'], string> = { fuel: 'Fuel', transport: 'Tea transport', mowing: 'Grass mowing', inputs: 'Farm inputs', maintenance: 'Maintenance', other: 'Other expense' };
const roleLabel: Record<Role, string> = { director: 'Director', manager: 'Manager', clerk: 'Clerk', supervisor: 'Supervisor' };
const assets = ['Motorcycle', 'Tractor', 'Tricycle', 'Hired truck', 'Grass mower'];
function MonthInput({ value, onChange, label }: { value: string; onChange: (month: string) => void; label: string }) { return <Input type="month" min="1900-01" aria-label={label} value={value} onChange={event => { if (validMonth(event.target.value)) onChange(event.target.value); }} />; }

function useExpenseToday() {
  const [today, setToday] = useState(todayKampala);
  useEffect(() => {
    const update = () => setToday(todayKampala());
    const visible = () => { if (document.visibilityState === 'visible') update(); };
    const timer = window.setInterval(update, 30_000);
    window.addEventListener('focus', update); document.addEventListener('visibilitychange', visible);
    return () => { window.clearInterval(timer); window.removeEventListener('focus', update); document.removeEventListener('visibilitychange', visible); };
  }, []);
  return today;
}

export function ExpensesPage(props: PageProps) {
  const { state, actor, dispatch, busy } = props;
  const today = useExpenseToday();
  const currentWeek = mondayOf(today);
  const editable = canRecordExpense(actor);
  const manager = hasRole(actor, 'manager');
  const dashboardWeek = hasRole(actor, 'director') && !props.recordId ? props.initialRecordWeek : undefined;
  const [scope, setScope] = useState<'current' | 'drafts' | 'history' | 'selected'>(() => dashboardWeek && dashboardWeek !== currentWeek ? 'selected' : props.initialRecordWeek && props.initialRecordWeek < currentWeek ? 'drafts' : 'current');
  const [draftWeek, setDraftWeek] = useState(props.initialRecordWeek && props.initialRecordWeek < currentWeek ? props.initialRecordWeek : 'all');
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('all');
  const [approvalFilter, setApprovalFilter] = useState('all');
  const [month, setMonth] = useState((props.initialRecordWeek || today).slice(0, 7));
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Expense | null>(null);
  const [expenseDate, setExpenseDate] = useState(today);
  const [paying, setPaying] = useState<Expense | null>(null);
  const fixedRequest = paying && releasedExpenseRequest(state, paying.id);
  const [reviewing, setReviewing] = useState<Expense | null>(null);
  const openedRecord = useRef<string | undefined>(undefined);
  const [file, setFile] = useState<File | null>(null);
  const [fileId, setFileId] = useState('');
  const [uploading, setUploading] = useState(false);
  const earlierDrafts = state.expenses.filter(record => !record.approvedAt && record.date < currentWeek);
  const earlierWeeks = Array.from(new Set(earlierDrafts.map(record => mondayOf(record.date)))).sort().reverse();
  const scopedRecords = scope === 'selected' && dashboardWeek ? state.expenses.filter(record => inWorkWeek(record.date, dashboardWeek)) : scope === 'current' ? state.expenses.filter(record => inWorkWeek(record.date, currentWeek)) : scope === 'drafts' ? earlierDrafts.filter(record => draftWeek === 'all' || inWorkWeek(record.date, draftWeek)) : state.expenses.filter(record => !!record.approvedAt && record.date.startsWith(month));
  const payments = useMemo(() => supplierPayments(state.audit), [state.audit]);
  const query = search.trim().toLowerCase();
  const records = scopedRecords.filter(record => (category === 'all' || record.category === category) && (approvalFilter === 'all' || (approvalFilter === 'approved' ? !!record.approvedAt : !record.approvedAt)) && (`${record.description} ${record.supplier} ${record.asset} ${record.reference}`.toLowerCase().includes(query) ||
    payments.get(record.id)?.some(p => p.reference.toLowerCase().includes(query)))).sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
  const pending = records.filter(record => !record.approvedAt);
  const approved = records.filter(record => !!record.approvedAt);
  const pendingTotal = pending.reduce((sum, record) => sum + record.amount, 0);
  const approvedTotal = approved.reduce((sum, record) => sum + record.amount, 0);
  const paid = records.reduce((sum, record) => sum + record.paid, 0);
  const payable = approved.reduce((sum, record) => sum + record.amount - record.paid, 0);
  const reviewCurrent = reviewing && state.expenses.find(e => e.id === reviewing.id);
  const history = reviewing ? payments.get(reviewing.id) ?? [] : [];
  const historyNote = reviewing ? paymentHistoryNote(reviewing, history) : '';
  const reviewStale = !!reviewing && (!reviewCurrent || JSON.stringify(reviewCurrent) !== JSON.stringify(reviewing));
  const oldEditWeek = editing && editing.date < currentWeek ? mondayOf(editing.date) : undefined;
  const scopeTitle = scope === 'selected' && dashboardWeek ? 'Dashboard week · ' + prettyDate(dashboardWeek) : scope === 'current' ? `Current week · ${prettyDate(currentWeek)}` : scope === 'drafts' ? `Earlier drafts${draftWeek === 'all' ? ' · all previous weeks' : ` · week of ${prettyDate(draftWeek)}`}` : `Approved history · ${month}`;
  useEffect(() => {
    if (!props.recordId || openedRecord.current === props.recordId) return;
    const record = state.expenses.find(entry => entry.id === props.recordId);
    if (!record) return;
    openedRecord.current = props.recordId;
    const week = mondayOf(record.date);
    setScope(week === currentWeek ? 'current' : !record.approvedAt ? 'drafts' : 'history');
    setDraftWeek(week); setMonth(record.date.slice(0, 7)); setApprovalFilter('all'); setSearch(''); setCategory('all'); setReviewing(record);
  }, [props.recordId, state.expenses, currentWeek]);
  function chooseScope(next: 'current' | 'drafts' | 'history') { setScope(next); setApprovalFilter('all'); }
  const timestamp = (value?: string) => value ? new Intl.DateTimeFormat('en-GB', {timeZone:'Africa/Kampala',dateStyle:'medium',timeStyle:'short'}).format(new Date(value)) + ' EAT' : 'Not recorded';
  function edit(record?: Expense) { if(!editable || (record && expenseDetailsLocked(state,record))) return; setEditing(record || null); setExpenseDate(record?.date || todayKampala()); setFile(null); setFileId(record?.attachmentId || ''); setOpen(true); }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editable || busy || uploading) return;
    const form = new FormData(event.currentTarget);
    if (editing) { const current = state.expenses.find(e=>e.id===editing.id); if(!current || expenseDetailsLocked(state,current) || (current.version??null)!==(editing.version??null)) return props.notify('This expense has changed or been locked. Reopen it before saving.', 'error'); }
    const key = invoiceKey(txt(form, 'supplier'), txt(form, 'reference'));
    if (!key) return props.notify('Enter a receipt or voucher reference for this expense.', 'error');
    if (state.expenses.some(e => e.id !== editing?.id && invoiceKey(e.supplier, e.reference) === key))
      return props.notify('An invoice with this supplier and reference already exists. Check the expense register before entering it again.', 'error');
    if (file && file.size > 10 * 1024 * 1024) return props.notify('Choose a receipt file smaller than 10 MB.', 'error');
    setUploading(true);
    try {
      let attachmentId = fileId;
      if (file) { attachmentId = await uploadFile(file, undefined, props.actor.online); setFileId(attachmentId); setFile(null); }
      const ok = await dispatch('expense.save', { ...(editing ? { id: editing.id, expectedVersion: editing.version ?? null } : {}), date: txt(form, 'date'), crop: txt(form, 'crop'), category: txt(form, 'category'), asset: txt(form, 'asset'), supplier: txt(form, 'supplier'), description: txt(form, 'description'), amount: amount(form, 'amount'), paid: editing?.paid || 0, reference: txt(form, 'reference'), ...(txt(form, 'deliveryId') ? { deliveryId: txt(form, 'deliveryId') } : {}), ...(attachmentId ? { attachmentId } : {}) });
      if (ok) {
        setOpen(false);
        if (!editing) { const week = mondayOf(txt(form, 'date')); setScope(week < currentWeek ? 'drafts' : 'current'); setDraftWeek(week); setSearch(''); setCategory('all'); setApprovalFilter('all'); }
      }
    } catch (error) { props.notify(error instanceof Error ? error.message : 'The receipt could not be uploaded. Try again.', 'error'); }
    finally { setUploading(false); }
  }
  async function approve() {
    if(!reviewing || reviewStale || busy || !canApproveExpense(actor,reviewing)) return;
    if(await dispatch('expense.approve',{id:reviewing.id,expectedVersion:reviewing.version??null})) setReviewing(null);
  }
  async function pay(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    if (paying && await dispatch('expense.pay', { id: paying.id, amount: amount(form, 'amount'),
      reference: txt(form, 'reference'), date: txt(form, 'date') })) setPaying(null);
  }
  function csv() { exportCSV(`HORTE-expenses-${scope}-${scope === 'history' ? month : scope === 'drafts' ? draftWeek : scope === 'selected' ? dashboardWeek : currentWeek}.csv`, [
      ['View', scopeTitle], [],
      ['Date', 'Original week (Monday)', 'Category', 'Crop', 'Asset', 'Supplier', 'Description', 'Incurred UGX',
        'Approval status', 'Recorded by', 'Approved by', 'Approved at (UTC)', 'Paid against invoice UGX', 'Outstanding UGX',
        'Invoice reference', 'Actual payment date', 'Payment reference', 'Payment UGX', 'Payment recorded by',
        'Payment recorded at (UTC)', 'Payment history note'],
      ...records.flatMap(e => expenseCsvRows(e, categories[e.category], e.crop, payments.get(e.id) ?? [])),
    ]);
  }
  return <div className="stack">
    <PageHeading eyebrow="FINANCE" title="Estate expenses" description="Clerk-recorded costs, manager approval and separate supplier settlements."><Button variant="secondary" onClick={csv} disabled={!records.length}><Download />Export</Button>{editable && <Button disabled={busy} onClick={() => edit()}><Plus />Record expense</Button>}</PageHeading>
    <div className="weekly-ledger-scopes" aria-label="Expense ledger period">
      <div className="weekly-ledger-tabs">
        {dashboardWeek && dashboardWeek !== currentWeek && <button type="button" className={scope === 'selected' ? 'active' : ''} aria-pressed={scope === 'selected'} onClick={() => setScope('selected')}>Dashboard week</button>}
        <button type="button" className={scope === 'current' ? 'active' : ''} aria-pressed={scope === 'current'} onClick={() => chooseScope('current')}>Current week</button>
        <button type="button" className={scope === 'drafts' ? 'active' : ''} aria-pressed={scope === 'drafts'} onClick={() => chooseScope('drafts')}>Earlier drafts <span>{earlierDrafts.length}</span></button>
        <button type="button" className={scope === 'history' ? 'active' : ''} aria-pressed={scope === 'history'} onClick={() => chooseScope('history')}>Approved history</button>
      </div>
      {scope === 'selected' ? <small>{scopeTitle}</small> : scope === 'current' ? <small>Week of {prettyDate(currentWeek)} · earlier unapproved work is kept separately.</small> : scope === 'drafts' ? <Select aria-label="Earlier expense draft week" value={draftWeek} onChange={event => setDraftWeek(event.target.value)}><option value="all">All earlier weeks</option>{earlierWeeks.map(week => <option key={week} value={week}>Week of {prettyDate(week)}</option>)}</Select> : <MonthInput label="Approved expense month" value={month} onChange={setMonth} />}
    </div>
    {scope === 'drafts' && <Help tone="warning"><strong>Earlier-week expense drafts.</strong> Review or correct these records under their original week. Their unapproved amounts are excluded from this week's work and funding request.</Help>}
    {scope === 'history' && <Help>Approved supplier balances remain owed until payment is recorded. Their original expense dates are retained.</Help>}
    <div className="weekly-ledger-heading"><strong>{scopeTitle}</strong><span>{records.length} matching records</span></div>
    <div className="stat-grid"><Stat label="Awaiting approval" value={currency(pendingTotal)} note={`${pending.length} in this view · UGX`} icon={<ReceiptText />} /><Stat label="Approved expenses" value={currency(approvedTotal)} note={`${approved.length} approved expenses · UGX`} icon={<ShieldCheck />} /><Stat label="Payments recorded" value={currency(paid)} note="UGX · all selected invoices" icon={<Banknote />} /><Stat label="Approved outstanding" value={currency(payable)} note="UGX · approved supplier balances" tone="emphasis" icon={<Banknote />} /></div>
    <Help>{editable?'You can record and correct pending expenses. Once the manager approves, the details are permanently locked.':manager?'Review the expense and original receipt before approving. You cannot change expense details; approval makes the recorded details read-only.':'Expense details and approval status are read-only.'} Approval is not a payment. Only approved unpaid expenses can enter a new pay requisition.</Help>
    <Panel><div className="toolbar"><SearchInput value={search} onChange={setSearch} placeholder="Search suppliers, expenses, invoice or payment references" /><div className="toolbar-group"><Select aria-label="Approval status" value={approvalFilter} onChange={event=>setApprovalFilter(event.target.value)}><option value="all">All approval statuses</option><option value="pending">Awaiting approval</option><option value="approved">Approved</option></Select><Select aria-label="Expense category" value={category} onChange={event => setCategory(event.target.value)}><option value="all">All categories</option>{Object.entries(categories).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</Select></div></div>
    {records.length ? <div className="table-wrap"><table className="data-table"><thead><tr><th>Date</th><th>Expense</th><th>Asset / crop</th><th className="numeric">Amount</th><th>Approval</th><th>Payment</th><th className="numeric">Balance</th><th>Evidence</th><th>Actions</th></tr></thead><tbody>{records.map(record => <tr key={record.id}><td>{prettyDate(record.date, { day: 'numeric', month: 'short' })}{scope === 'drafts' && <small className="weekly-draft-label">Draft · week of {prettyDate(mondayOf(record.date))}</small>}</td><td><strong>{record.description}</strong><small>{record.supplier} · {record.reference}</small></td><td>{record.asset || categories[record.category]}<small>{record.crop === 'shared' ? 'Estate-wide' : CROP_LABELS[record.crop]}</small></td><td className="numeric">{currency(record.amount)}</td><td><Badge tone={record.approvedAt?'green':'amber'}>{record.approvedAt?'Approved':'Awaiting approval'}</Badge>{record.approvedAt&&<small>{record.approvedByName} · {timestamp(record.approvedAt)}</small>}</td><td><Badge tone={record.paid >= record.amount ? 'green' : record.paid > 0 ? 'blue' : 'neutral'}>{record.paid >= record.amount ? 'Paid' : record.paid > 0 ? 'Partially paid' : 'Unpaid'}</Badge></td><td className="numeric">{currency(record.amount - record.paid)}</td><td>{record.attachmentId ? <a className="btn btn-ghost" href={attachmentUrl(record.attachmentId)} target="_blank" rel="noopener noreferrer"><ExternalLink size={16} />Receipt</a> : <span className="muted">Not attached</span>}</td><td><div className="toolbar-group"><Button variant="ghost" disabled={busy} onClick={()=>setReviewing(record)} aria-label={`View ${record.description}`}><Eye size={16}/>{manager&&!record.approvedAt?'Review':'View'}</Button>{editable && !expenseDetailsLocked(state,record) && <Button variant="ghost" disabled={busy} onClick={() => edit(record)} aria-label={`Edit ${record.description}`}><Pencil size={16} />Edit</Button>}{editable && !!record.approvedAt && record.paid < record.amount && !expenseAwaitingRequisitionApproval(state,record.id) && <Button variant="ghost" disabled={busy} onClick={() => setPaying(record)}>Mark supplier paid</Button>}</div></td></tr>)}</tbody></table></div> : <Empty title={scope === 'drafts' ? 'No earlier expense drafts in this view' : 'No expenses in this view'} description={scope === 'drafts' ? 'Completed approvals move into approved history. Choose another earlier week or clear the filters.' : 'Record this week’s costs, or open Earlier drafts and Approved history to review previous records.'} />}</Panel>
    <Help>Previously paid or requisition-linked expenses without approval details are kept intact. The manager may review and approve them, but they cannot be edited. Payments retain their own actual date and reference.</Help>
    <Modal open={!!reviewing} onClose={()=>{if(!busy)setReviewing(null);}} title="Expense details" description="Read-only review of the recorded expense and approval history." wide>
      {reviewing&&<div className="stack">{reviewing.date < currentWeek && <Help tone={!reviewing.approvedAt ? 'warning' : ''}><strong>Original week: {prettyDate(mondayOf(reviewing.date))}.</strong> {!reviewing.approvedAt ? 'This earlier draft is separate from current-week work. Approval retains its original expense date.' : 'This approved historical expense keeps its original date and supplier balance.'}</Help>}<div className="section-heading"><div><h2>{reviewing.description}</h2><p className="muted">{reviewing.supplier}</p></div><Badge tone={reviewing.approvedAt?'green':'amber'}>{reviewing.approvedAt?'Approved':'Awaiting approval'}</Badge></div><div className="table-wrap"><table className="data-table"><tbody>{[['Expense date',prettyDate(reviewing.date)],['Category',categories[reviewing.category]],['Crop / allocation',reviewing.crop==='shared'?'Estate-wide':CROP_LABELS[reviewing.crop]],['Asset / vehicle',reviewing.asset||'Not applicable'],['Supplier',reviewing.supplier],['Description',reviewing.description],['Amount incurred',money(reviewing.amount)],['Paid',money(reviewing.paid)],['Outstanding',money(reviewing.amount-reviewing.paid)],['Receipt / voucher reference',reviewing.reference||'Not recorded'],['Related delivery',state.deliveries.find(d=>d.id===reviewing.deliveryId)?.code||reviewing.deliveryId||'Not linked'],['Recorded by',reviewing.recordedByName||'Not recorded (earlier record)'],['Recorded at',timestamp(reviewing.recordedAt)],['Last saved by',reviewing.updatedByName||'Not recorded'],['Last saved at',timestamp(reviewing.updatedAt)],['Approved by',reviewing.approvedByName||'Not yet approved'],['Approved at',timestamp(reviewing.approvedAt)]].map(([label,value])=><tr key={label}><th>{label}</th><td style={{overflowWrap:'anywhere'}}>{value}</td></tr>)}</tbody></table></div>
      {!reviewStale && (history.length > 0 || reviewing.paid > 0) && <section className="stack">
        <strong>Supplier payment history</strong>
        {historyNote && <Help tone="warning">{historyNote}</Help>}
        {history.length > 0 && <div className="table-wrap"><table className="data-table">
          <thead><tr><th>Actual payment date</th><th>Payment reference</th><th className="numeric">Amount</th><th>Recorded by</th></tr></thead>
          <tbody>{history.map(p => <tr key={p.id}>
            <td>{p.date ? prettyDate(p.date) : 'Unknown'}</td>
            <td style={{overflowWrap:'anywhere'}}>{p.reference || 'Unknown'}</td>
            <td className="numeric">{p.amount ? money(p.amount) : 'Unknown'}</td>
            <td>{p.recordedBy}<small>{timestamp(p.recordedAt)}</small></td>
          </tr>)}</tbody>
        </table></div>}
      </section>}
      {reviewing.attachmentId?<a className="btn btn-secondary" href={attachmentUrl(reviewing.attachmentId)} target="_blank" rel="noopener noreferrer"><FileText size={16}/>View original receipt</a>:<p className="muted">No receipt file attached.</p>}{reviewStale&&<Help tone="warning">This record has changed. Close and reopen the latest expense before approving.</Help>}{!reviewing.approvedAt&&manager&&!canApproveExpense(actor,reviewing)&&<Help tone="warning">A different manager account must approve this expense.</Help>}{!reviewing.approvedAt&&manager&&<Help>Approval confirms the exact details above and locks them. It does not record a supplier payment.</Help>}<div className="form-actions"><Button variant="secondary" disabled={busy} onClick={()=>setReviewing(null)}>Close</Button>{editable&&!expenseDetailsLocked(state,reviewing)&&<Button disabled={busy||reviewStale} onClick={()=>{const record=reviewing;setReviewing(null);edit(record);}}><Pencil size={16}/>Edit pending entry</Button>}{editable && reviewing.approvedAt && reviewing.paid < reviewing.amount && !expenseAwaitingRequisitionApproval(state,reviewing.id) &&
      <Button disabled={busy || reviewStale} onClick={() => {setPaying(reviewing); setReviewing(null);}}>Mark supplier paid</Button>}
      {canApproveExpense(actor,reviewing)&&<Button disabled={busy||reviewStale} onClick={()=>{if(window.confirm(`Approve ${reviewing.description} for ${money(reviewing.amount)}? The expense details will be locked.`))void approve();}}><ShieldCheck size={16}/>Approve expense</Button>}</div></div>}
    </Modal>
    <Modal open={open} onClose={() => { if (!busy && !uploading) setOpen(false); }} title={editing ? 'Edit pending expense' : 'Record an expense'} description="The manager will review these details. You can correct them until approval.">
      <form onSubmit={save}>{oldEditWeek && <div className="food-form-notice"><Help tone="warning"><strong>Completing an earlier draft · week of {prettyDate(oldEditWeek)}.</strong> Date corrections stay within this original week.</Help></div>}<div className="form-grid"><Field label="Expense date *"><Input name="date" type="date" value={expenseDate} onChange={event => setExpenseDate(event.target.value)} max={oldEditWeek ? addDays(oldEditWeek, 6) : today} min={oldEditWeek || "1900-01-01"} required /></Field><Field label="Category *"><Select name="category" defaultValue={editing?.category || 'fuel'}>{Object.entries(categories).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</Select></Field><Field label="Crop / allocation *"><Select name="crop" defaultValue={editing?.crop || 'shared'}><option value="shared">Shared estate cost</option>{Object.entries(CROP_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</Select></Field><Field label="Asset / vehicle"><Select name="asset" defaultValue={editing?.asset || ''}><option value="">Not applicable</option>{editing?.asset && !assets.includes(editing.asset) && <option value={editing.asset}>{editing.asset}</option>}{assets.map(asset => <option key={asset}>{asset}</option>)}</Select></Field><Field label="Supplier / service provider *"><Input name="supplier" defaultValue={editing?.supplier} required /></Field><Field label="Amount incurred (UGX) *"><Input name="amount" type="number" min="1" step="1" defaultValue={editing?.amount} required /></Field><Field label="Description *" className="full"><Input name="description" defaultValue={editing?.description} placeholder="For example: 30 litres of tractor diesel" required /></Field><Field label="Receipt / voucher reference *"><Input name="reference" defaultValue={editing?.reference} required /></Field><Field label="Related tea delivery"><Select name="deliveryId" defaultValue={editing?.deliveryId || ''}><option value="">No linked delivery</option>{state.deliveries.map(delivery => <option value={delivery.id} key={delivery.id}>{delivery.code}</option>)}</Select></Field><Field label="Original receipt file" className="full" hint="JPG, PNG, WebP or PDF · maximum 10 MB"><Input type="file" accept=".jpg,.jpeg,.png,.webp,.pdf" disabled={busy || uploading} onChange={event => setFile(event.target.files?.[0] || null)} /></Field></div>{fileId && <a className="btn btn-ghost" href={attachmentUrl(fileId)} target="_blank" rel="noopener noreferrer"><FileText size={16} />View attached receipt</a>}<div className="form-actions"><Button type="button" variant="secondary" disabled={busy || uploading} onClick={() => setOpen(false)}>Cancel</Button><Submit busy={busy || uploading}>{editing ? 'Save expense changes' : 'Record expense'}</Submit></div></form>
    </Modal>
    <Modal open={!!paying} onClose={() => { if (!busy) setPaying(null); }} title="Record supplier payment" description={paying ? `${paying.supplier} · ${money(paying.amount - paying.paid)} outstanding` : undefined}>
      <form onSubmit={pay}>
        <div className="form-grid">
          <Field label="Actual payment date *"><Input type="date" name="date" defaultValue={today} min={paying?.date || '1900-01-01'} max={today} required /></Field>
          <Field label="Amount paid (UGX) *"><Input type="number" name="amount" readOnly={!!fixedRequest} min="1" step="1" max={paying ? paying.amount - paying.paid : undefined} defaultValue={paying ? paying.amount - paying.paid : ''} required /></Field>
          <Field label="Payment reference / acknowledgement *" hint="Use a different reference for each instalment on this invoice." className="full"><Input name="reference" required maxLength={250}/></Field>
          <div className="full"><Help>{fixedRequest && 'This requisition covers the full amount. '}If the supplier was already paid, enter the actual date and reference from the payment record. Saving here records the payment and does not send money.</Help></div>
        </div>
        <div className="form-actions"><Button type="button" variant="secondary" disabled={busy} onClick={() => setPaying(null)}>Cancel</Button><Submit busy={busy}>Record payment</Submit></div>
      </form>
    </Modal>
  </div>;
}

const productionTabs = ['Overview','Crop production','Crop sales','Livestock sales','Selling prices','Handovers'] as const;

export function ProductionPage(props: PageProps & {initialTab?:AttentionTarget['productionTab']; openCoffee?:()=>void;openHass?:()=>void}) {
  const today = todayFor(props);
  const week = analyticsWeek(today, props.initialRecordWeek ?? props.weekStart);
  const [range, setRange] = useState<CustomPeriod | null>(null);
  const period = range ?? week;
  const [section, setSection] = useState<typeof productionTabs[number]>(() => {
    if (props.state.hassTransactions?.some(e=>e.id===props.recordId)) return 'Crop sales';
    const payment = props.state.coffeeTransactions?.find(e=>e.id===props.recordId);
    if (payment) return payment.kind==='handover'?'Handovers':'Crop sales';
    const linked = props.state.livestockEntries?.find(e => e.id === props.recordId);
    return props.initialTab ?? (linked && livestockFinanceTab(linked.kind)) ?? 'Overview';
  });
  const [target, setTarget] = useState(props.recordId);
  const [coffeeFund,setCoffeeFund]=useState(()=>props.recordId==='coffee-custody' ||
    !!props.state.coffeeTransactions?.some(e=>e.id===props.recordId) ||
    (!props.recordId && coffeeLedger(props.state).held>0 && !props.state.livestockEntries?.some(e=>e.amount)));
  const coffee=section==='Handovers' && coffeeFund;
  return <>
    <PageHeading eyebrow="ESTATE" title="Production & sales" description="Crop harvests, sales, buyer payments and manager handovers"/>
    <div className="tabs production-tabs" aria-label="Production and sales sections">
      {productionTabs.map(name => <button key={name} type="button" aria-pressed={section === name}
        className={'tab' + (section === name ? ' active' : '')}
        onClick={() => { setSection(name); setTarget(undefined); }}>{name}</button>)}
    </div>
    {(section === 'Overview' || section === 'Livestock sales' || section === 'Handovers') &&
      <ReportingPeriod today={today} week={week} range={range} setRange={setRange}/>}
    {section === 'Overview' && <SalesOverview state={props.state} from={period.from} to={period.to} today={today}/>}
    {(section === 'Crop production' || section === 'Crop sales') &&
      <CropRegister {...props} tab={section === 'Crop production' ? 'production' : 'sales'}/>}
    {section==='Handovers' && <div className="tabs" aria-label="Handover source">
      {['Livestock','Coffee'].map(name=><button key={name} type="button" aria-pressed={coffee===(name==='Coffee')}
        className={'tab'+(coffee===(name==='Coffee')?' active':'')} onClick={()=>{setCoffeeFund(name==='Coffee');setTarget(undefined);}}>{name}</button>)}
    </div>}
    {(section === 'Livestock sales' || section === 'Handovers') &&
      <LivestockPage key={section+coffee} {...props} recordId={target}
        state={coffee ? {...props.state,livestockEntries:props.state.coffeeTransactions || []} : props.state}
        dispatch={coffee ? (type,payload)=>props.dispatch(type,{...payload,fund:'coffee'}) : props.dispatch}
        finance={{tab:section,period,source:coffee?'Coffee':'Livestock'}}/>}
    {section === 'Selling prices' && <div className="stack"><CropPrices {...props} crop="coffee"/><CropPrices {...props} crop="hass"/><LivestockPrices props={props}/></div>}
  </>;
}

function CropRegister(props: PageProps & {tab:'production' | 'sales'; openCoffee?:()=>void;openHass?:()=>void}) {
  const { state, actor, dispatch, busy } = props;
  const today = todayFor(props);
  const editable = hasRole(actor, 'clerk');
  const [dashboardWeek, setDashboardWeek] = useState(hasRole(actor, 'director') ? props.initialRecordWeek : undefined);
  const tab = props.tab;
  const [crop, setCrop] = useState<Crop | 'all'>('all');
  const [search, setSearch] = useState('');
  const [month, setMonth] = useState(props.selectedDate.slice(0, 7));
  const [saleOpen,setSaleOpen]=useState(false);
  const [editingSale, setEditingSale] = useState<Sale | null>(null);
  const [collecting, setCollecting] = useState<Sale | null>(null);
  const [voiding, setVoiding] = useState<Sale | null>(null);
  async function voidInvoice(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!voiding || busy) return;
    const fields = new FormData(event.currentTarget);
    if (await dispatch('sale.void',{id:voiding.id,reason:txt(fields,'reason'),stockVerified:fields.has('stockVerified')}))
      setVoiding(null);
  }
  const [saleCrop, setSaleCrop] = useState<Crop>('coffee');
  const [receiptId, setReceiptId] = useState('');
  const [saleQuantity, setSaleQuantity] = useState('');
  const [salePrice, setSalePrice] = useState('');
  const [saleDate, setSaleDate] = useState(today);
  const [selection, setSelection] = useState('');
  const stock = useMemo(() => cropStock(state, today), [state, today]);
  const visibleStock = stock.filter(row => crop === 'all' || row.crop === crop);
  const options = useMemo(() => saleOpen && saleCrop !== 'tea'
    ? cropStock(state, saleDate, editingSale?.id).filter(row => row.crop === saleCrop && row.available > 0)
    : [], [state, saleOpen, saleCrop, saleDate, editingSale]);
  const selected = options.find(row => row.key === selection);
  const [buyer,setBuyer]=useState('');
  const pricedCrop=saleCrop!=='tea';
  const rate=pricedCrop && selected ? cropPrice(state,saleCrop,selected.product,selected.unit,saleDate) : undefined;
  const price=pricedCrop ? rate?.price : Number(salePrice);
  const repeat=pricedCrop && selected && repeatedCropSale(state,{...selected,date:saleDate,buyer,quantity:Number(saleQuantity)});
  const awaiting=useMemo(()=>pendingCropPayments(state),[state]);
  const pendingFor=(sale:Sale)=>awaiting.get(sale.id) || 0;
  const remaining=(sale:Sale)=>sale.total-sale.received-pendingFor(sale);
  const receipt = state.receipts.find(r => r.id === receiptId);
  const receipts = state.receipts.filter(r => r.billableKg != null && r.billableKg > 0 && r.billableKg <= r.factoryKg &&
    r.date <= saleDate && !state.sales.some(s => !s.voided && s.receiptId === r.id && s.id !== editingSale?.id));
  const inPeriod = (date: string) => dashboardWeek ? inWorkWeek(date, dashboardWeek) : date.startsWith(month);
  const register = useMemo(() => harvestRegister(state), [state]);
  const production = register.filter(record => inPeriod(record.date) && (crop === 'all' || record.crop === crop) && `${record.block} ${record.grade} ${record.origin} ${record.notes}`.toLowerCase().includes(search.toLowerCase())).sort((a, b) => b.date.localeCompare(a.date));
  const sales = state.sales.filter(record => activeInvoice(record) && inPeriod(record.date) && (crop === 'all' || record.crop === crop) && `${record.buyer} ${record.reference} ${record.product}`.toLowerCase().includes(search.toLowerCase())).sort((a, b) => b.date.localeCompare(a.date));
  const total = sales.reduce((sum, record) => sum + record.total, 0);
  const received = sales.reduce((sum, record) => sum + record.received, 0);
  const pendingReceipts = sales.reduce((sum,record)=>sum+pendingFor(record),0);
  let previewTotal: number | null = null;
  if (saleQuantity && price) { try { previewTotal = calculateAmount(Number(saleQuantity), price); } catch { /* A partial numeric input is validated before saving. */ } }
  function openSale(record?: Sale) {
    setBuyer(record?.buyer || '');
    setEditingSale(record || null);
    setSaleCrop(record?.crop || (crop === 'all' ? 'coffee' : crop));
    setSaleDate(record?.date || entryDate(props));
    setSelection(record ? stockKey(record.crop, record.product, record.unit) : '');
    setSaleQuantity(record ? String(record.quantity) : '');
    setSalePrice(record ? String(record.price) : '');
    setReceiptId(record?.receiptId || '');
    setSaleOpen(true);
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const ok = await dispatch('sale.save', { ...(editingSale ? { id: editingSale.id } : {}), date: saleDate,
          crop: saleCrop, buyer: txt(form, 'buyer'), product: selected?.product ?? txt(form, 'product'),
          buyerPhone: txt(form, 'buyerPhone'), buyerAddress: txt(form, 'buyerAddress'),
          quantity: Number(saleQuantity), unit: selected?.unit ?? 'kg', price,
          ...(pricedCrop && {priceId:rate?.id, distinctSale:form.has('distinctSale'),amount:amount(form,'amount'),
            managerEmail:txt(form,'managerEmail'),method:txt(form,'method'),paymentReference:txt(form,'paymentReference')}),
          received: editingSale?.received || 0, reference: txt(form, 'reference') || undefined, ...(receiptId ? { receiptId } : {}) });
    if (ok) setSaleOpen(false);
  }
  async function collect(event: FormEvent<HTMLFormElement>) { event.preventDefault(); const form = new FormData(event.currentTarget); if (collecting && await dispatch('sale.collect', { id: collecting.id, ...(collecting.crop!=='tea' && {managerEmail:txt(form,'managerEmail'),method:txt(form,'method')}), amount: amount(form, 'amount'), reference: txt(form, 'reference'), date: txt(form, 'date') })) setCollecting(null); }
  function csv() { if (tab === 'production') exportCSV(`HORTE-harvests-${dashboardWeek || month}.csv`, [['Date', 'Crop', 'Block', 'Quantity', 'Unit', 'Grade', 'Source', 'Notes'], ...production.map(record => [record.date, record.crop, record.block, record.quantity, record.unit, record.grade, record.origin, record.notes])]); else exportCSV(`HORTE-sales-${dashboardWeek || month}.csv`, [['Date', 'Crop', 'Buyer', 'Product', 'Quantity', 'Unit', 'Price UGX', 'Sale UGX', 'Received against sale UGX', 'Balance UGX', 'Reference'], ...sales.map(record => [record.date, record.crop, record.buyer, record.product, record.quantity, record.unit, record.price, record.total, record.received, record.total - record.received, record.reference])]); }
  return <div className="stack">
    <div className="heading-actions">
      <Button variant="secondary" onClick={csv} disabled={tab === 'production' ? !production.length : !sales.length}><Download />Export</Button>
      {editable && tab === 'production' && <>
        {props.openCoffee && (crop==='all' || crop==='coffee') && <Button onClick={props.openCoffee}>Open Coffee</Button>}
        {props.openHass && (crop==='all' || crop==='hass') && <Button onClick={props.openHass}>Open Hass</Button>}
      </>}
      {editable && tab === 'sales' && <Button onClick={() => openSale()}><Plus />Record sale</Button>}
    </div>
    <div className="stat-grid"><Stat label="Sales recorded" value={currency(total)} note="UGX · selected sale invoices" icon={<ShoppingBasket />} /><Stat label="Received against sales" value={currency(received)} note="UGX · settlement totals" icon={<Banknote />} /><Stat label="Buyer balances" value={currency(total - received - pendingReceipts)} note={pendingReceipts ? money(pendingReceipts)+' awaiting confirmation' : 'UGX · still receivable'} tone="emphasis" /><Stat label="Harvest records" value={production.length} note="Entries in this register" icon={<Sprout />} /></div>
    {!dashboardWeek && crop !== 'tea' && <Panel>
      <div className="panel-header"><div><h2>Crop stock today</h2>
        <p>Balances through {prettyDate(today)} include earlier harvests and unpaid sales. Units are tracked separately.</p>
      </div></div>
      {visibleStock.length ? <div className="table-wrap"><table className="data-table">
        <thead><tr><th>Crop</th><th>Product / grade</th><th className="numeric">Available</th></tr></thead>
        <tbody>{visibleStock.map(row => <tr key={row.key}>
          <td>{CROP_LABELS[row.crop]}</td><td>{row.product}</td>
          <td className="numeric">{row.available < 0 ? <Badge tone="amber">Check shortage of {number(-row.available, 3)} {row.unit}</Badge>
            : row.available ? <strong>{number(row.available, 3)} {row.unit}</strong> : <Badge tone="neutral">Sold or used up</Badge>}</td>
        </tr>)}</tbody>
      </table></div> : <p className="muted">No crop stock recorded yet.</p>}
      <p className="muted">Approved Coffee and Hass harvests appear here automatically. Enter each harvest in one register only.</p>
    </Panel>}
    {tab==='sales' && (crop==='all' || crop==='coffee') && <CropReviews crop="coffee" props={props} inPeriod={inPeriod} search={search}/>}
    {tab==='sales' && (crop==='all' || crop==='hass') && <CropReviews crop="hass" props={props} inPeriod={inPeriod} search={search}/>}
    <Panel><div className="toolbar"><SearchInput value={search} onChange={setSearch} placeholder={tab === 'production' ? 'Search block, grade, reference or notes' : 'Search buyers or sale references'} /><div className="toolbar-group">{dashboardWeek ? <Button variant="secondary" onClick={() => setDashboardWeek(undefined)}>Week of {prettyDate(dashboardWeek)} · Switch to month</Button> : <MonthInput label="Production and sales month" value={month} onChange={setMonth} />}<Select aria-label="Crop filter" value={crop} onChange={event => setCrop(event.target.value as Crop | 'all')}><option value="all">All crops</option>{Object.entries(CROP_LABELS).map(([key, label]) => <option value={key} key={key}>{label}</option>)}</Select></div></div>
      {tab === 'production' ? production.length ? <div className="table-wrap"><table className="data-table"><thead><tr><th>Date</th><th>Crop</th><th>Block</th><th className="numeric">Harvest</th><th>Grade / product</th><th>Source</th><th>Notes</th><th><span className="sr-only">Actions</span></th></tr></thead><tbody>{production.map(record => <tr key={record.id}><td>{prettyDate(record.date)}</td><td><Badge tone={record.crop === 'coffee' ? 'amber' : 'green'}>{CROP_LABELS[record.crop]}</Badge></td><td>{record.block}</td><td className="numeric">{number(record.quantity, 3)} {record.unit}</td><td>{record.grade || '—'}</td><td>{record.origin}</td><td>{record.notes || '—'}</td><td>{record.batch?'Approved':'Read-only'}</td></tr>)}</tbody></table></div> : <Empty title="Your harvest register starts here" description="Record harvests in Coffee or Hass operations. Approved batches appear here automatically. Check the month and filters." /> : sales.length ? <div className="table-wrap"><table className="data-table"><thead><tr><th>Date</th><th>Buyer / product</th><th>Crop</th><th className="numeric">Quantity</th><th className="numeric">Sale (UGX)</th><th className="numeric">Balance</th><th>Status</th><th><span className="sr-only">Actions</span></th></tr></thead><tbody>{sales.map(record => <tr key={record.id}><td>{prettyDate(record.date, { day: 'numeric', month: 'short' })}</td><td><strong>{record.buyer}</strong><small>{record.product} · {record.reference}</small></td><td>{CROP_LABELS[record.crop]}</td><td className="numeric">{number(record.quantity, 3)} {record.unit}</td><td className="numeric">{currency(record.total)}</td><td className="numeric">{currency(record.total - record.received)}</td><td><Badge tone={record.received >= record.total ? 'green' : record.received > 0 ? 'blue' : 'amber'}>{record.received >= record.total ? 'Collected' : record.received > 0 ? 'Part collected' : 'Awaiting payment'}</Badge></td><td>{editable && <div className="toolbar-group">{record.crop==='tea' && record.received === 0 && !wasPrinted(state,record,0) && <Button variant="ghost" onClick={() => openSale(record)} aria-label={`Edit sale ${record.reference}`}><Pencil size={16} />Edit</Button>}{remaining(record)>0 && <Button variant="ghost" onClick={() => setCollecting(record)}>Record collection</Button>}</div>}
      {pendingFor(record)>0 && <Badge tone="amber">{money(pendingFor(record))} pending</Badge>}
      {record.received === 0 && !pendingFor(record) && (record.coffeeStatus || record.hassStatus || wasPrinted(state,record,0)) && (hasRole(actor,'manager')
        ? <Button variant="secondary" onClick={() => setVoiding(record)}>Void invoice</Button>
        : <Badge>{(record.coffeeStatus || record.hassStatus)?'Approved':'Printed'} · Locked</Badge>)}
      <SalesReceipt state={state} sale={record} paid={record.received} dispatch={props.dispatch}/></td></tr>)}</tbody></table></div> : <Empty title="No sales in this view" description="Keep each crop sale and the money received against it together, with any balance clearly visible." />}
    </Panel>
    <Help>Sales and balances follow the invoice date. See Analytics for cash collected by payment date. Linked tea sales use confirmed billable kilograms. Plucker wages use field kilograms.</Help>
    <Modal open={saleOpen} onClose={() => { if (!busy) setSaleOpen(false); }} title={editingSale ? 'Edit crop sale' : 'Record crop sale'}>
      <form key={editingSale?.id || 'new'} onSubmit={save}>
        <div className="form-grid">
          <Field label="Date *"><Input name="date" type="date" max={today} min="1900-01-01" required value={saleDate} onChange={event=>setSaleDate(event.target.value)}/></Field>
            <ReceiptNumber state={state} sale={editingSale}/>
            <Field label="Crop *"><Select name="crop" value={saleCrop} disabled={!!editingSale?.receiptId}
              onChange={event => { setSaleCrop(event.target.value as Crop); setReceiptId(''); setSelection(''); setSaleQuantity(''); }}>
              {Object.entries(CROP_LABELS).filter(([key])=>!editingSale || key==='tea').map(([key, label]) => <option value={key} key={key}>{label}</option>)}
            </Select></Field>
            <Field label="Buyer *"><Input name="buyer" value={buyer} onChange={e=>setBuyer(e.target.value)} required /></Field>
            <Field label={pricedCrop?'Buyer phone *':'Buyer phone (optional)'}><Input required={pricedCrop} name="buyerPhone" type="tel" maxLength={32} autoComplete="off" defaultValue={editingSale?.buyerPhone}/></Field>
            <Field label={pricedCrop?'Buyer address *':'Buyer address (optional)'}><Input required={pricedCrop} name="buyerAddress" maxLength={200} autoComplete="off" defaultValue={editingSale?.buyerAddress}/></Field>
            {saleCrop === 'tea' ? <>
              <Field label="Product *"><Input name="product" defaultValue={editingSale?.crop === 'tea' ? editingSale.product : 'Green leaf'} required /></Field>
              <Field label="Factory receipt" className="full" hint="Choose a confirmed receipt dated on or before this sale. A separate settlement needs its own reference.">
                <Select name="receiptId" value={receiptId} required={!!editingSale?.receiptId} onChange={event => {
                  const id = event.target.value;
                  setReceiptId(id);
                  setSaleQuantity(String(receipts.find(r => r.id === id)?.billableKg ?? ''));
                }}>
                  <option value="" disabled={!!editingSale?.receiptId}>{editingSale?.receiptId ? 'Choose a confirmed receipt' : 'Separate documented settlement'}</option>
                  {receiptId && !receipts.some(r => r.id === receiptId) && <option value={receiptId} disabled>Check receipt weight and date</option>}
                  {receipts.map(r => <option key={r.id} value={r.id}>{r.number} ? {prettyDate(r.date)} ? {number(r.billableKg!, 3)} kg</option>)}
                </Select>
              </Field>
              {receipt && receipt.date > saleDate && <div className="full"><Help tone="warning">Choose a sale date on or after {prettyDate(receipt.date)}.</Help></div>}
            </> : <Field label="Stock to sell *" hint={options.length ? 'Available after other sales and drying, including later records.' : 'No stock available on this date. Check the crop, date and harvest records.'}>
              <Select name="stock" required value={selected?.key || ''} onChange={event => { setSelection(event.target.value); setSaleQuantity(''); }}>
                <option value="">Choose product and unit</option>
                {options.map(row => <option key={row.key} value={row.key}>{row.product} ? {number(row.available, 3)} {row.unit} available</option>)}
              </Select>
            </Field>}
            <Field label={'Sale quantity (' + (saleCrop === 'tea' ? 'kg' : selected?.unit || 'units') + ') *'}>
              <Input name="quantity" type="number" min="0.001" step="0.001" max={selected?.available} readOnly={!!receiptId}
                value={saleQuantity} onChange={event => setSaleQuantity(event.target.value)} required />
            </Field>
            {pricedCrop ? <Field label={'Manager price per '+(selected?.unit || 'kg')+' (UGX)'} hint={selected && !rate?'Ask the manager to set a price in Selling prices for this date.':undefined}>
              <Input name="price" readOnly value={rate?.price || ''} placeholder={selected?'Price required':'Choose stock first'}/>
            </Field> : <Field label="Price per unit (UGX) *"><Input name="price" type="number" min="0.001" step="0.001" value={salePrice} onChange={event => setSalePrice(event.target.value)} required /></Field>}
            {pricedCrop && <CropPaymentFields key={saleCrop} direct={saleCrop==='hass'} state={state} initial total={previewTotal}/>}
            {repeat && <label className="full"><input name="distinctSale" type="checkbox" required/> A matching sale exists. I confirm this is a separate sale with its own external reference.</label>}
            <Field label={repeat ? 'External invoice reference *' : editingSale && !editingSale.receiptSerial ? 'Invoice / sale reference *' : 'External invoice reference (optional)'} className="full">
              <Input name="reference" defaultValue={editingSale?.receiptSerial && editingSale.reference === pageLabel(editingSale.receiptSerial) ? '' : editingSale?.reference}
                required={!!repeat || (!!editingSale && !editingSale.receiptSerial)}/>
            </Field>
            <div className="help-note full">Sale value <strong>{previewTotal === null ? 'Enter quantity and price' : money(previewTotal)}</strong>. {previewTotal === 0 ? 'The total must be at least UGX 1.' : pricedCrop ? (saleCrop==='hass'?'Stock stays reserved until director confirmation.':'Submitting reserves stock until manager review.') : 'Record collections separately.'}</div>
      </div><div className="form-actions"><Button type="button" variant="secondary" disabled={busy} onClick={() => setSaleOpen(false)}>Cancel</Button>{pricedCrop ? <Button type="submit" disabled={busy || !rate || !previewTotal}>Submit for approval</Button> : <Submit busy={busy}>{editingSale ? 'Save changes' : 'Record sale'}</Submit>}</div></form>
    </Modal>
    {voiding && <Modal open onClose={() => { if (!busy) setVoiding(null); }} title="Void unpaid invoice"
      description={saleReference(voiding) + ' · ' + voiding.buyer + ' · ' + money(voiding.total)}>
      <form className="stack" onSubmit={voidInvoice}>
        <Help>This permanently voids the original page and releases {number(voiding.quantity,3)} {voiding.unit} of {voiding.product}. If needed, the clerk can issue a new invoice with a new number.</Help>
        <Field label="Reason for voiding"><Input name="reason" required maxLength={500}/></Field>
        <label><input type="checkbox" required name="stockVerified"/> I verified the goods are still in stock and no payment was received.</label>
        <div className="form-actions"><Button type="button" variant="secondary" disabled={busy} onClick={()=>setVoiding(null)}>Cancel</Button>
          <Submit busy={busy}>Confirm void</Submit></div>
      </form>
    </Modal>}
    <Modal open={!!collecting} onClose={() => { if (!busy) setCollecting(null); }} title="Record buyer payment" description={collecting ? `${collecting.buyer} · ${money(remaining(collecting))} outstanding` : undefined}>
      <form onSubmit={collect}><div className="form-grid"><Field label="Actual collection date *"><Input name="date" type="date" defaultValue={today} min={collecting?.date || '1900-01-01'} max={today} required /></Field><Field label="Amount received (UGX) *"><Input name="amount" type="number" min="1" step="1" max={collecting ? remaining(collecting) : undefined} defaultValue={collecting ? remaining(collecting) : ''} required /></Field>{collecting && collecting.crop!=='tea' && <CropPaymentFields direct={collecting.crop==='hass'} state={state}/>}<Field label="Payment reference *" className="full" hint="Use a unique payment reference across all buyer invoices."><Input name="reference" maxLength={collecting?.crop!=='tea'?80:250} required /></Field></div><div className="form-actions"><Button type="button" variant="secondary" disabled={busy} onClick={() => setCollecting(null)}>Cancel</Button><Submit busy={busy}>{collecting?.crop!=='tea'?'Submit for confirmation':'Record collection'}</Submit></div></form>
    </Modal>
  </div>;
}

export function MonthlyExports({state,selectedDate,today}: {state:EstateState; selectedDate:string; today:string}) {
  const [month, setMonth] = useState(selectedDate.slice(0, 7));
  const tea = getTeaSummary(state, month);
  const weeks = Array.from(new Set([...state.attendance.map(entry => mondayOf(entry.date)), ...state.weighings.map(entry => mondayOf(entry.date)), ...state.weeks.map(week => week.weekStart), ...state.people.flatMap(p => p.recruitmentWeek ? [p.recruitmentWeek] : [])]));
  const wages = weeks.flatMap(week => calculatePayroll(state, week)).flatMap(row => row.daily.filter(day => day.date.startsWith(month)).map(day => ({ ...day, workerId: row.workerId, name: row.name, workerNo: row.workerNo, unit: row.unit })));
  const missing = wages.filter(day => (day.quantity || 0) > 0 && day.rate === null).length;
  const pending = wages.filter(day => day.quantity === null && day.date <= today).length;
  const expenses = state.expenses.filter(expense => expense.date.startsWith(month) && !!expense.approvedAt);
  const sales = state.sales.filter(sale => activeInvoice(sale) && sale.date.startsWith(month));
  function teaCSV() { exportCSV(`HORTE-tea-reconciliation-${month}.csv`, [['HORTE monthly tea reconciliation', month], ['Dispatched field kg', tea.fieldKg], ['Matched field kg', tea.matchedFieldKg], ['Matched factory kg', tea.matchedFieldKg ? tea.factoryKg : 'Pending'], ['Pending field kg', tea.pendingKg], ['Weight gain kg', tea.gainKg], ['Weight loss kg', tea.lossKg], ['Net variance kg', tea.matchedFieldKg ? tea.varianceKg : 'Not available'], ['Variance percent', tea.variancePct ?? 'Not available'], ['Basis', 'Dispatch dates; shared factory receipts allocated proportionally to covered field kg. Pending receipts are excluded from variance.']]); }
  function wagesCSV() { exportCSV(`HORTE-labour-${month}.csv`, [['Work date', 'Worker ID', 'Name', 'Team', 'Unit', 'Quantity', 'Effective rate UGX', 'Earnings UGX', 'Status'], ...wages.map(day => [day.date, day.workerNo, day.name, TEAM_LABELS[day.team], day.unit, day.quantity ?? 'Pending', day.rate ?? 'Rate needed', day.amount ?? 'Pending', day.status])]); }
  function attendanceCSV() {
    exportCSV(`HORTE-attendance-${month}.csv`, monthlyAttendanceCsv(state, month));
  }
  function moneyCSV() { exportCSV(`HORTE-crop-financials-${month}.csv`, [['HORTE crop summary', month], ['Crop', 'Recorded sales UGX', 'Approved direct expenses UGX', 'Recorded labour UGX', 'Contribution before shared/other costs UGX'], ...(['tea', 'coffee', 'hass'] as Crop[]).map(crop => { const sale = sales.filter(sale => sale.crop === crop).reduce((sum, sale) => sum + sale.total, 0), expense = expenses.filter(expense => expense.crop === crop).reduce((sum, expense) => sum + expense.amount, 0), wage = wages.filter(day => crop === 'tea' ? day.team.startsWith('tea') : day.team === crop).reduce((sum, day) => sum + (day.amount || 0), 0); return [CROP_LABELS[crop], sale, expense, wage, sale - expense - wage]; }), ['Shared expenses not allocated', expenses.filter(expense => expense.crop === 'shared').reduce((sum, expense) => sum + expense.amount, 0)], ['Missing wage rates', missing], ['Past workdays awaiting quantities', pending], ['Note', 'Contribution is based on entered sales and costs, not a complete profit statement. Missing records and unallocated shared costs affect the result.']]); }
  function livestockDownload() {
    const end = new Date(Date.UTC(Number(month.slice(0,4)), Number(month.slice(5)), 0)).toISOString().slice(0,10);
    exportCSV(`HORTE-livestock-${month}.csv`, livestockCsv(state, month + '-01', end > today ? today : end));
  }
  const reportCards = [
    { title: 'Livestock', icon: FileSpreadsheet, text: 'Milk, eggs, cattle, poultry, feed, sales and proceeds.', action: livestockDownload },
    { title: 'Tea reconciliation', icon: ReceiptText, text: 'Matched field and factory weights, gains, losses and pending deliveries.', action: teaCSV },
    { title: 'Daily labour & earnings', icon: FileSpreadsheet, text: 'Worker IDs, daily quantities, applicable rates and dated earnings.', action: wagesCSV },
    { title: 'Attendance entries', icon: UsersRound, text: 'Staff and casual attendance, plucker morning check-ins, final leaf weights and book references.', action: attendanceCSV },
    { title: 'Crop contribution', icon: Sprout, text: 'Recorded sales, labour and approved direct expenses for tea, coffee and Hass.', action: moneyCSV },
    { title: 'Worker register', icon: ClipboardList, text: 'Worker numbers, names, assignments, staff roles and active status.', action: () => exportCSV('HORTE-worker-register.csv', [['Worker ID', 'Name', 'Category', 'Team', 'Staff role', 'Active in current register', 'Recruitment week'], ...state.people.map(person => [person.workerNo, person.name, person.kind, TEAM_LABELS[person.team], person.staffRole, person.active && currentPerson(person,casualClock().registerWeek,state) ? 'Yes' : 'No', person.recruitmentWeek])]) },
    { title: 'Changes & approvals', icon: History, text: 'Who recorded a change, what happened and when it was saved.', action: () => exportCSV(`HORTE-audit-${month}.csv`, monthlyAuditCsv(state, month)) },
  ];
  return <div className="stack"><Field label="CSV month"><MonthInput label="CSV month" value={month} onChange={setMonth}/></Field>
    <div className="report-grid">{reportCards.map(report => <Panel key={report.title} className="report-card"><report.icon /><h3>{report.title}</h3><p>{report.text}</p><Button variant="secondary" onClick={report.action}><Download />Download CSV</Button></Panel>)}</div></div>;
}

const auditFieldLabels: Record<string, string> = { workerNo: 'Worker ID', personId: 'Person', workerId: 'Worker', managerId: 'Manager', staffRole: 'Staff role', effectiveFrom: 'Effective from', createdAt: 'Created', createdBy: 'Recorded by', approvedAt: 'Approved', approvedBy: 'Approved by', weekStart: 'Week beginning', receivedDate: 'Receipt received', factoryKg: 'Measured factory kg', billableKg: 'Billable kg', attachmentId: 'Attachment reference', deliveryId: 'Dispatch reference', receiptId: 'Factory receipt reference', monFri: 'Monday–Friday wages', saturday: 'Saturday estimate', recordedBy: 'Recorded by', fieldKg: 'Field kg' };
function ChangeValues({ value, state }: { value: Record<string, unknown> | undefined; state: EstateState }) {
  if (!value) return <p className="muted">No previous record.</p>;
  if (value.movement && typeof value.movement === 'object' && 'requestedAt' in value) {
    const movement = value.movement as Record<string, unknown>;
    const review = value.review as Record<string, unknown> | undefined;
    return <ChangeValues state={state} value={{
      status: review?.decision === 'approve' ? 'Approved' : review?.decision === 'reject' ? 'Rejected' : 'Awaiting approval',
      amount: typeof movement.amount === 'number' ? money(movement.amount) : undefined,
      managerId: movement.managerId, reference: movement.reference, date: movement.date, reason: movement.reason,
      'Requested by': value.requestedByName, 'Reviewed by': review?.name, 'Review note': review?.note,
    }} />;
  }
  const fields = Object.entries(value).filter(([key, field]) => key !== 'id' && field !== undefined && field !== '' && !Array.isArray(field) && (field === null || typeof field !== 'object'));
  return <dl style={{ display: 'grid', gridTemplateColumns: 'minmax(110px, 1fr) minmax(0, 2fr)', gap: '9px 16px', fontSize: 14 }}>{fields.map(([key, field]) => <div key={key} style={{ display: 'contents' }}><dt className="muted">{auditFieldLabels[key] || `${key.charAt(0).toUpperCase()}${key.slice(1)}`}</dt><dd style={{ overflowWrap: 'anywhere' }}>{['personId', 'workerId', 'managerId'].includes(key) ? personName(state, field) : key === 'team' ? TEAM_LABELS[field as Team] || textValue(field) : key === 'crop' ? CROP_LABELS[field as Crop] || textValue(field) : typeof field === 'boolean' ? field ? 'Yes' : 'No' : field === null ? 'Not recorded' : textValue(field)}</dd></div>)}</dl>;
}
export function AuditPage({ state }: PageProps) {
  const [search, setSearch] = useState('');
  const [actorId, setActorId] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [selectedId, setSelectedId] = useState('');
  const rows = useMemo(() => auditRows(state), [state]);
  const users = useMemo(() => {
    const names = new Map<string,string>();
    for (const {event} of rows) {
      if (!names.has(event.actorId)) names.set(event.actorId, event.actor);
    }
    return Array.from(names).sort((a,b) => a[1].localeCompare(b[1]));
  }, [rows]);
  const invalidRange = !!(from && to && from > to);
  const filtered = !!(search || actorId || from || to);
  const records = filterAudit(rows, { search, actorId, from, to });
  const selected = rows.find(row => row.event.id === selectedId);
  const change = selected && parseChange(selected.event);
  const close = () => setSelectedId('');
  function clearFilters() {
    setSearch('');
    setActorId('');
    setFrom('');
    setTo('');
  }

  return <div className="stack">
    <PageHeading eyebrow="MANAGEMENT" title="Activity & audit" description="A permanent trail of entries, approvals and changes." />
    <Panel>
      <div className="toolbar">
        <SearchInput value={search} onChange={setSearch} placeholder="Search activity, dates, people or references" />
        <Badge>{records.length} {records.length === 1 ? 'event' : 'events'}</Badge>
      </div>
      <div className="toolbar" style={{alignItems:'end', justifyContent:'flex-start'}}>
        <Field label="Recorded by">
          <Select value={actorId} onChange={e => setActorId(e.target.value)}>
            <option value="">All users</option>
            {users.map(([id, name]) => <option key={id} value={id}>
              {users.some(([other, label]) => other !== id && label === name) ? name + ' · ' + id.slice(-6) : name}
            </option>)}
          </Select>
        </Field>
        <Field label="From (Kampala)"><Input type="date" value={from} max={to || undefined} onChange={e => setFrom(e.target.value)} /></Field>
        <Field label="To (Kampala)"><Input type="date" value={to} min={from || undefined} onChange={e => setTo(e.target.value)} /></Field>
        <Button variant="secondary" disabled={!filtered} onClick={clearFilters}>Clear filters</Button>
      </div>
      {invalidRange ? <Help tone="warning">Choose an end date on or after the start date.</Help> :
        records.length ? <div className="table-wrap"><table className="data-table">
          <thead><tr><th>When · Kampala</th><th>Activity</th><th>Recorded by</th><th>Summary</th><th><span className="sr-only">Details</span></th></tr></thead>
          <tbody>{records.map(({event, when, label, summary}) => <tr key={event.id}>
            <td>{when}</td><td><strong>{label}</strong></td><td>{event.actor}</td>
            <td style={{ minWidth: 230, maxWidth: 440, whiteSpace: 'normal', overflowWrap: 'anywhere' }}>
              {summary.length > 190 ? summary.slice(0, 187) + '…' : summary}
            </td>
            <td><Button variant="ghost" onClick={() => setSelectedId(event.id)} aria-label={'View ' + label + ' details'}><Eye size={16} />Details</Button></td>
          </tr>)}</tbody>
        </table></div> :
        <Empty title={filtered ? 'No matching activity' : 'Your audit trail begins with the first entry'}
          description={filtered ? 'Try another search or clear the filters.' : 'Changes are recorded with the user and time. Approved financial records retain their history.'} />}
    </Panel>
    <Modal open={!!selected} onClose={close} title={selected?.label || 'Activity details'}
      description={selected && selected.event.actor + ' · ' + selected.when + ' Kampala'} wide>
      {selected && change && <div className="stack">
        <Help>{selected.summary}</Help>
        {change.context && <div><h3 className="section-heading">Transaction / correction details</h3><ChangeValues value={change.context} state={state} /></div>}
        <div className="form-grid">
          <div><h3 className="section-heading">Before this change</h3><ChangeValues value={change.before} state={state} /></div>
          <div><h3 className="section-heading">After this change</h3>{change.after ? <ChangeValues value={change.after} state={state} /> :
            <p className="muted">The record was removed and its history is retained.</p>}</div>
        </div>
        <details><summary style={{ cursor: 'pointer', minHeight: 36 }}>Complete recorded values</summary>
          <pre style={{ marginTop: 10, background: 'var(--background)', borderRadius: 8, padding: 14, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontSize: 14, maxHeight: 350, overflowY: 'auto' }}>{JSON.stringify(change, null, 2)}</pre>
        </details>
        <div className="form-actions"><Button variant="secondary" onClick={close}>Close details</Button></div>
      </div>}
    </Modal>
  </div>;
}

export function SettingsPage(props: PageProps & { onCredentialsChanged?: () => Promise<void>; onNavigate?: SettingsNavigate }) {
  const { state, actor, busy } = props;
  const editable = !!actor.isOwner;
  const week = estateSchedule(state, todayFor(props));
  const usual = !week.calendar && !week.released && !week.final;
  const dateLabel = (date: string) => prettyDate(date, {weekday:'short',day:'numeric',month:'short'});
  return <div className="stack">
    <PageHeading eyebrow="MANAGEMENT" title="Estate settings" description="Your estate details, working rules and account responsibilities." />
    <div className="two-column">
      <Panel className="settings-card">
        <div className="section-heading"><h2>Hippos of the River Tea Estate</h2><Sprout size={20} /></div>
        <div className="summary-row"><span>Trading name</span><strong>HORTE</strong></div>
        <div className="summary-row"><span>Normal work week</span><strong>Monday – Saturday</strong></div>
        <div className="summary-row"><span>Weekly rest day</span><strong>Sunday</strong></div>
        <div className="summary-row"><span>Currency</span><strong>Ugandan shilling · UGX</strong></div>
        <div className="summary-row"><span>Business time</span><strong>Africa / Kampala</strong></div>
        <div className="summary-row"><span>Tea buyer</span><strong>Muzizi Tea Factory</strong></div>
        <div className="summary-row"><span>Signed in as</span><strong>{actor.name} · {actor.roles.map(role => roleLabel[role]).join(' · ')}</strong></div>
      </Panel>
      <Panel className="settings-card">
        <div className="section-heading"><h2>Week of {prettyDate(week.start)}</h2><ShieldCheck size={20} /></div>
        <div className="summary-row"><span>Working days</span><strong>{week.working.map(d => prettyDate(d,{weekday:'short'})).join(', ') || 'None'}</strong></div>
        {week.calendar && week.dates.map((date,i) => {
          const day = week.calendar!.days[i];
          return day !== 'work' && <div className="summary-row" key={date}><span>{dateLabel(date)}</span><strong>{dayLabels[day]}</strong></div>;
        })}
        <div className="summary-row"><span>{week.released ? 'Requisition sent' : usual ? 'Usual request day' : 'Request day'}</span>
          <strong>{week.requestDate ? dateLabel(week.requestDate) : 'Not scheduled'}</strong></div>
        <div className="summary-row"><span>{usual ? 'Usual payday' : 'Payday'}</span><strong>{week.paymentDate ? dateLabel(week.paymentDate) : 'Not scheduled'}</strong></div>
        {usual && <Help>No calendar saved. The manager can send a request before noon on the day before payment.</Help>}
        {!week.paymentDate && <Help>The estate is closed all week. No payday or requisition is scheduled.</Help>}
        {week.paymentDate && !week.requestDate && !week.released && <Help>Only one working day is scheduled. There is no earlier working morning for a requisition.</Help>}
      </Panel>
    </div>
    <Panel className="settings-card">
      <h3>How the estate works</h3>
      <p>Supervisors keep their books. The clerk records work and prepares the requisition. The manager reviews it and sends it to the director before noon Kampala time on the request day.</p>
      <p style={{marginTop:10}}>The director sends Mobile Money. The manager confirms receipt, sets wage rates, approves actual payroll and pays workers. The clerk records payments and marks suppliers paid individually.</p>
      <Help>Pluckers earn from field kilograms. Other casuals earn for days worked, including work on payday. Staff attendance creates no automatic salary calculation.</Help>
    </Panel>
    {editable && (actor.online ? <ManagedAccess {...props}/> : <AccountAccess {...props}/>)}
    {editable && !actor.online && <LocalAccountsPanel members={state.members} currentEmail={actor.email} notify={props.notify} disabled={busy} onSaved={props.onCredentialsChanged} />}
    {hasRole(actor, 'director', 'manager', 'clerk') && <StaffRecordsPanel {...props} />}
  </div>;
}
