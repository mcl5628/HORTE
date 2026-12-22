'use client';

import { closure } from '@/lib/work-calendar';
import { FormEvent, useEffect, useRef, useState } from 'react';
import { Plus, Download, Printer, Banknote, Fuel, ReceiptText, Sprout, ShoppingBasket, FileSpreadsheet, UsersRound, ClipboardList, History, ShieldCheck, Pencil, ExternalLink, FileText, Eye } from 'lucide-react';
import { PageProps, Expense, Sale, Production, Crop, Role, Team, TEAMS, TEAM_LABELS, CROP_LABELS, Member, EstateState, AuditEvent } from '@/lib/types';
import { addDays, currency, money, number, prettyDate, todayKampala, hasRole, exportCSV, mondayOf, weekDates } from '@/lib/format';
import { inWorkWeek } from '@/lib/work-weeks';
import { calculatePayroll, calculateAmount, getTeaSummary, canRecordExpense, canApproveExpense, expenseDetailsLocked, expenseAwaitingRequisitionApproval, releasedExpenseRequest } from '@/lib/domain';
import { casualClock, currentPerson } from '@/lib/casual-register';
import { attachmentUrl, uploadFile } from '@/lib/client';
import { LocalAccountsPanel } from './local-auth';
import { AccountAccess } from './account-access';
import { SalesReceipt } from './sales-receipt';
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
const units = ['kg', 'crates', 'cartons', 'fruit', 'bags'];
function MonthInput({ value, onChange, label }: { value: string; onChange: (month: string) => void; label: string }) { return <Input type="month" min="1900-01" aria-label={label} value={value} onChange={event => { if (validMonth(event.target.value)) onChange(event.target.value); }} />; }
function UnitOptions({ existing, tea = false }: { existing?: string; tea?: boolean }) { const choices = tea ? ['kg'] : units; return <>{existing && !choices.includes(existing) && <option value={existing}>{existing}</option>}{choices.map(unit => <option key={unit} value={unit}>{unit}</option>)}</>; }
export function activityLabel(action: string) { const labels: Record<string, string> = { 'person.save': 'Worker record updated', 'casual.recruit': 'Weekly workers recruited', 'casual.rename': 'Recruit name corrected', 'calendar.save': 'Work calendar saved', 'casual.mark': 'Weekly attendance changed', 'plucker.recruit': 'Weekly pluckers recruited', 'plucker.correctWeek': 'Plucker recruitment week corrected', 'plucker.rename': 'Plucker name corrected', 'plucker.saveDay': 'Daily field kilograms saved', 'plucker.createReport': 'Final daily leaf report submitted', 'attendance.save': 'Attendance recorded', 'weighing.save': 'Field weighing recorded', 'weighing.delete': 'Weighing corrected', 'delivery.save': 'Tea dispatched', 'receipt.save': 'Factory receipt recorded', 'rate.save': 'Wage rate changed', 'requisition.supplement': 'Supplementary payroll request sent to director', 'requisition.submit': 'Pay requisition submitted for review', 'requisition.sendDirector': 'Pay requisition sent to director', 'requisition.return': 'Pay requisition returned for correction', 'requisition.approve': 'Pay requisition approved', 'requisition.cancel': 'Earlier pay requisition draft closed', 'forecast.save': 'Saturday estimate prepared', 'forecast.approve': 'Friday funding approved', 'payroll.approve': 'Actual payroll approved', 'payroll.reopen': 'Payroll reopened', 'transfer.send': 'Mobile Money sent', 'transfer.acknowledge': 'Mobile Money receipt reviewed', 'transfer.resolve': 'Mobile Money discrepancy resolved', 'livestock.price': 'Livestock selling price set', 'livestock.record': 'Livestock entry submitted', 'livestock.review': 'Livestock entry reviewed', 'livestock.handover': 'Livestock handover submitted', 'livestock.receive': 'Livestock handover reviewed', 'transfer.withdraw': 'Wage cash withdrawn', 'cash.save': 'Payroll cash recorded', 'payment.save': 'Worker payment recorded', 'count.save': 'Cash count confirmed', 'food.save': 'Food entry recorded or corrected', 'food.approve': 'Food entry approved', 'food.return': 'Food entry returned for correction', 'food.cancel': 'Unapproved food entry cancelled', 'expense.save': 'Expense recorded or corrected', 'expense.approve': 'Expense approved by manager', 'expense.pay': 'Expense payment recorded', 'sale.save': 'Crop sale recorded', 'sale.collect': 'Buyer payment recorded', 'production.save': 'Harvest recorded', 'member.save': 'Account access updated' }; return labels[action] || 'Estate record updated'; }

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
  const records = scopedRecords.filter(record => (category === 'all' || record.category === category) && (approvalFilter === 'all' || (approvalFilter === 'approved' ? !!record.approvedAt : !record.approvedAt)) && `${record.description} ${record.supplier} ${record.asset} ${record.reference}`.toLowerCase().includes(search.toLowerCase())).sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
  const pending = records.filter(record => !record.approvedAt);
  const approved = records.filter(record => !!record.approvedAt);
  const pendingTotal = pending.reduce((sum, record) => sum + record.amount, 0);
  const approvedTotal = approved.reduce((sum, record) => sum + record.amount, 0);
  const paid = records.reduce((sum, record) => sum + record.paid, 0);
  const payable = approved.reduce((sum, record) => sum + record.amount - record.paid, 0);
  const reviewCurrent = reviewing && state.expenses.find(e => e.id === reviewing.id);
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
    if (file && file.size > 10 * 1024 * 1024) return props.notify('Choose a receipt file smaller than 10 MB.', 'error');
    setUploading(true);
    try {
      let attachmentId = fileId;
      if (file) { attachmentId = await uploadFile(file); setFileId(attachmentId); setFile(null); }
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
  function csv() { exportCSV(`HORTE-expenses-${scope}-${scope === 'history' ? month : scope === 'drafts' ? draftWeek : scope === 'selected' ? dashboardWeek : currentWeek}.csv`, [['View', scopeTitle], [], ['Date', 'Original week (Monday)', 'Category', 'Crop', 'Asset', 'Supplier', 'Description', 'Incurred UGX', 'Approval status', 'Recorded by', 'Approved by', 'Approved at (UTC)', 'Paid against invoice UGX', 'Outstanding UGX', 'Reference'], ...records.map(record => [record.date, mondayOf(record.date), categories[record.category], record.crop, record.asset, record.supplier, record.description, record.amount, record.approvedAt?'Approved':'Awaiting approval',record.recordedByName||'',record.approvedByName||'',record.approvedAt||'',record.paid, record.amount - record.paid, record.reference])]); }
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
    <Panel><div className="toolbar"><SearchInput value={search} onChange={setSearch} placeholder="Search expenses, suppliers or references" /><div className="toolbar-group"><Select aria-label="Approval status" value={approvalFilter} onChange={event=>setApprovalFilter(event.target.value)}><option value="all">All approval statuses</option><option value="pending">Awaiting approval</option><option value="approved">Approved</option></Select><Select aria-label="Expense category" value={category} onChange={event => setCategory(event.target.value)}><option value="all">All categories</option>{Object.entries(categories).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</Select></div></div>
    {records.length ? <div className="table-wrap"><table className="data-table"><thead><tr><th>Date</th><th>Expense</th><th>Asset / crop</th><th className="numeric">Amount</th><th>Approval</th><th>Payment</th><th className="numeric">Balance</th><th>Evidence</th><th>Actions</th></tr></thead><tbody>{records.map(record => <tr key={record.id}><td>{prettyDate(record.date, { day: 'numeric', month: 'short' })}{scope === 'drafts' && <small className="weekly-draft-label">Draft · week of {prettyDate(mondayOf(record.date))}</small>}</td><td><strong>{record.description}</strong><small>{record.supplier} · {record.reference}</small></td><td>{record.asset || categories[record.category]}<small>{record.crop === 'shared' ? 'Estate-wide' : CROP_LABELS[record.crop]}</small></td><td className="numeric">{currency(record.amount)}</td><td><Badge tone={record.approvedAt?'green':'amber'}>{record.approvedAt?'Approved':'Awaiting approval'}</Badge>{record.approvedAt&&<small>{record.approvedByName} · {timestamp(record.approvedAt)}</small>}</td><td><Badge tone={record.paid >= record.amount ? 'green' : record.paid > 0 ? 'blue' : 'neutral'}>{record.paid >= record.amount ? 'Paid' : record.paid > 0 ? 'Partially paid' : 'Unpaid'}</Badge></td><td className="numeric">{currency(record.amount - record.paid)}</td><td>{record.attachmentId ? <a className="btn btn-ghost" href={attachmentUrl(record.attachmentId)} target="_blank" rel="noopener noreferrer"><ExternalLink size={16} />Receipt</a> : <span className="muted">Not attached</span>}</td><td><div className="toolbar-group"><Button variant="ghost" disabled={busy} onClick={()=>setReviewing(record)} aria-label={`View ${record.description}`}><Eye size={16}/>{manager&&!record.approvedAt?'Review':'View'}</Button>{editable && !expenseDetailsLocked(state,record) && <Button variant="ghost" disabled={busy} onClick={() => edit(record)} aria-label={`Edit ${record.description}`}><Pencil size={16} />Edit</Button>}{editable && !!record.approvedAt && record.paid < record.amount && !expenseAwaitingRequisitionApproval(state,record.id) && <Button variant="ghost" disabled={busy} onClick={() => setPaying(record)}>Mark supplier paid</Button>}</div></td></tr>)}</tbody></table></div> : <Empty title={scope === 'drafts' ? 'No earlier expense drafts in this view' : 'No expenses in this view'} description={scope === 'drafts' ? 'Completed approvals move into approved history. Choose another earlier week or clear the filters.' : 'Record this week’s costs, or open Earlier drafts and Approved history to review previous records.'} />}</Panel>
    <Help>Previously paid or requisition-linked expenses without approval details are kept intact. The manager may review and approve them, but they cannot be edited. Payments retain their own actual date and reference.</Help>
    <Modal open={!!reviewing} onClose={()=>{if(!busy)setReviewing(null);}} title="Expense details" description="Read-only review of the recorded expense and approval history." wide>
      {reviewing&&<div className="stack">{reviewing.date < currentWeek && <Help tone={!reviewing.approvedAt ? 'warning' : ''}><strong>Original week: {prettyDate(mondayOf(reviewing.date))}.</strong> {!reviewing.approvedAt ? 'This earlier draft is separate from current-week work. Approval retains its original expense date.' : 'This approved historical expense keeps its original date and supplier balance.'}</Help>}<div className="section-heading"><div><h2>{reviewing.description}</h2><p className="muted">{reviewing.supplier}</p></div><Badge tone={reviewing.approvedAt?'green':'amber'}>{reviewing.approvedAt?'Approved':'Awaiting approval'}</Badge></div><div className="table-wrap"><table className="data-table"><tbody>{[['Expense date',prettyDate(reviewing.date)],['Category',categories[reviewing.category]],['Crop / allocation',reviewing.crop==='shared'?'Estate-wide':CROP_LABELS[reviewing.crop]],['Asset / vehicle',reviewing.asset||'Not applicable'],['Supplier',reviewing.supplier],['Description',reviewing.description],['Amount incurred',money(reviewing.amount)],['Paid',money(reviewing.paid)],['Outstanding',money(reviewing.amount-reviewing.paid)],['Receipt / voucher reference',reviewing.reference||'Not recorded'],['Related delivery',state.deliveries.find(d=>d.id===reviewing.deliveryId)?.code||reviewing.deliveryId||'Not linked'],['Recorded by',reviewing.recordedByName||'Not recorded (earlier record)'],['Recorded at',timestamp(reviewing.recordedAt)],['Last saved by',reviewing.updatedByName||'Not recorded'],['Last saved at',timestamp(reviewing.updatedAt)],['Approved by',reviewing.approvedByName||'Not yet approved'],['Approved at',timestamp(reviewing.approvedAt)]].map(([label,value])=><tr key={label}><th>{label}</th><td style={{overflowWrap:'anywhere'}}>{value}</td></tr>)}</tbody></table></div>{reviewing.attachmentId?<a className="btn btn-secondary" href={attachmentUrl(reviewing.attachmentId)} target="_blank" rel="noopener noreferrer"><FileText size={16}/>View original receipt</a>:<p className="muted">No receipt file attached.</p>}{reviewStale&&<Help tone="warning">This record has changed. Close and reopen the latest expense before approving.</Help>}{!reviewing.approvedAt&&manager&&!canApproveExpense(actor,reviewing)&&<Help tone="warning">A different manager account must approve this expense.</Help>}{!reviewing.approvedAt&&manager&&<Help>Approval confirms the exact details above and locks them. It does not record a supplier payment.</Help>}<div className="form-actions"><Button variant="secondary" disabled={busy} onClick={()=>setReviewing(null)}>Close</Button>{editable&&!expenseDetailsLocked(state,reviewing)&&<Button disabled={busy||reviewStale} onClick={()=>{const record=reviewing;setReviewing(null);edit(record);}}><Pencil size={16}/>Edit pending entry</Button>}{editable && reviewing.approvedAt && reviewing.paid < reviewing.amount && !expenseAwaitingRequisitionApproval(state,reviewing.id) &&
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

export function ProductionPage(props: PageProps) {
  const { state, actor, dispatch, busy } = props;
  const today = todayFor(props);
  const editable = hasRole(actor, 'clerk');
  const [dashboardWeek, setDashboardWeek] = useState(hasRole(actor, 'director') ? props.initialRecordWeek : undefined);
  const [tab, setTab] = useState<'production' | 'sales'>(dashboardWeek ? 'sales' : 'production');
  const [crop, setCrop] = useState<Crop | 'all'>('all');
  const [search, setSearch] = useState('');
  const [month, setMonth] = useState(props.selectedDate.slice(0, 7));
  const [formKind, setFormKind] = useState<'production' | 'sales' | null>(null);
  const [editingProduction, setEditingProduction] = useState<Production | null>(null);
  const [editingSale, setEditingSale] = useState<Sale | null>(null);
  const [collecting, setCollecting] = useState<Sale | null>(null);
  const [saleCrop, setSaleCrop] = useState<Crop>('coffee');
  const [receiptId, setReceiptId] = useState('');
  const [saleQuantity, setSaleQuantity] = useState('');
  const [salePrice, setSalePrice] = useState('');
  const inPeriod = (date: string) => dashboardWeek ? inWorkWeek(date, dashboardWeek) : date.startsWith(month);
  const production = state.production.filter(record => inPeriod(record.date) && (crop === 'all' || record.crop === crop) && `${record.block} ${record.grade} ${record.notes}`.toLowerCase().includes(search.toLowerCase())).sort((a, b) => b.date.localeCompare(a.date));
  const sales = state.sales.filter(record => inPeriod(record.date) && (crop === 'all' || record.crop === crop) && `${record.buyer} ${record.reference} ${record.product}`.toLowerCase().includes(search.toLowerCase())).sort((a, b) => b.date.localeCompare(a.date));
  const total = sales.reduce((sum, record) => sum + record.total, 0);
  const received = sales.reduce((sum, record) => sum + record.received, 0);
  let previewTotal: number | null = null;
  if (saleQuantity && salePrice) { try { previewTotal = calculateAmount(Number(saleQuantity), Number(salePrice)); } catch { /* A partial numeric input is validated before saving. */ } }
  function openProduction(record?: Production) { setEditingProduction(record || null); setEditingSale(null); setFormKind('production'); }
  function openSale(record?: Sale) { setEditingSale(record || null); setEditingProduction(null); setSaleCrop(record?.crop || (crop === 'all' ? 'coffee' : crop)); setSaleQuantity(record ? String(record.quantity) : ''); setSalePrice(record ? String(record.price) : ''); setReceiptId(record?.receiptId || ''); setFormKind('sales'); }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const ok = formKind === 'production'
      ? await dispatch('production.save', { ...(editingProduction ? { id: editingProduction.id } : {}), date: txt(form, 'date'), crop: txt(form, 'crop'), block: txt(form, 'block'), quantity: amount(form, 'quantity'), unit: txt(form, 'unit'), grade: txt(form, 'grade'), notes: txt(form, 'notes') })
      : await dispatch('sale.save', { ...(editingSale ? { id: editingSale.id } : {}), date: txt(form, 'date'), crop: saleCrop, buyer: txt(form, 'buyer'), product: txt(form, 'product'), quantity: Number(saleQuantity), unit: txt(form, 'unit'), price: Number(salePrice), received: editingSale?.received || 0, reference: txt(form, 'reference'), ...(receiptId ? { receiptId } : {}) });
    if (ok) setFormKind(null);
  }
  async function collect(event: FormEvent<HTMLFormElement>) { event.preventDefault(); const form = new FormData(event.currentTarget); if (collecting && await dispatch('sale.collect', { id: collecting.id, amount: amount(form, 'amount'), reference: txt(form, 'reference'), date: txt(form, 'date') })) setCollecting(null); }
  function csv() { if (tab === 'production') exportCSV(`HORTE-harvests-${dashboardWeek || month}.csv`, [['Date', 'Crop', 'Block', 'Quantity', 'Unit', 'Grade', 'Notes'], ...production.map(record => [record.date, record.crop, record.block, record.quantity, record.unit, record.grade, record.notes])]); else exportCSV(`HORTE-sales-${dashboardWeek || month}.csv`, [['Date', 'Crop', 'Buyer', 'Product', 'Quantity', 'Unit', 'Price UGX', 'Sale UGX', 'Received against sale UGX', 'Balance UGX', 'Reference'], ...sales.map(record => [record.date, record.crop, record.buyer, record.product, record.quantity, record.unit, record.price, record.total, record.received, record.total - record.received, record.reference])]); }
  return <div className="stack">
    <PageHeading eyebrow="ESTATE" title="Production & sales" description="Follow coffee and Hass harvests, crop sales and buyer balances."><Button variant="secondary" onClick={csv} disabled={tab === 'production' ? !production.length : !sales.length}><Download />Export</Button>{editable && <Button onClick={() => tab === 'production' ? openProduction() : openSale()}><Plus />{tab === 'production' ? 'Record harvest' : 'Record sale'}</Button>}</PageHeading>
    <div className="stat-grid"><Stat label="Sales recorded" value={currency(total)} note="UGX · selected sale invoices" icon={<ShoppingBasket />} /><Stat label="Received against sales" value={currency(received)} note="UGX · settlement totals" icon={<Banknote />} /><Stat label="Buyer balances" value={currency(total - received)} note="UGX · still receivable" tone="emphasis" /><Stat label="Harvest records" value={production.length} note="Harvest totals are not available stock" icon={<Sprout />} /></div>
    <div className="tabs" role="tablist" aria-label="Production or sales"><button type="button" role="tab" aria-selected={tab === 'production'} className={`tab ${tab === 'production' ? 'active' : ''}`} onClick={() => setTab('production')}>Harvest register</button><button type="button" role="tab" aria-selected={tab === 'sales'} className={`tab ${tab === 'sales' ? 'active' : ''}`} onClick={() => setTab('sales')}>Sales & collections</button></div>
    <Panel><div className="toolbar"><SearchInput value={search} onChange={setSearch} placeholder={tab === 'production' ? 'Search blocks, grades or notes' : 'Search buyers or sale references'} /><div className="toolbar-group">{dashboardWeek ? <Button variant="secondary" onClick={() => setDashboardWeek(undefined)}>Week of {prettyDate(dashboardWeek)} · Switch to month</Button> : <MonthInput label="Production and sales month" value={month} onChange={setMonth} />}<Select aria-label="Crop filter" value={crop} onChange={event => setCrop(event.target.value as Crop | 'all')}><option value="all">All crops</option>{Object.entries(CROP_LABELS).map(([key, label]) => <option value={key} key={key}>{label}</option>)}</Select></div></div>
      {tab === 'production' ? production.length ? <div className="table-wrap"><table className="data-table"><thead><tr><th>Date</th><th>Crop</th><th>Block</th><th className="numeric">Harvest</th><th>Grade / product</th><th>Notes</th><th><span className="sr-only">Actions</span></th></tr></thead><tbody>{production.map(record => <tr key={record.id}><td>{prettyDate(record.date)}</td><td><Badge tone={record.crop === 'coffee' ? 'amber' : 'green'}>{CROP_LABELS[record.crop]}</Badge></td><td>{record.block}</td><td className="numeric">{number(record.quantity, 3)} {record.unit}</td><td>{record.grade || '—'}</td><td>{record.notes || '—'}</td><td>{editable && <Button variant="ghost" onClick={() => openProduction(record)} aria-label={`Edit harvest in ${record.block}`}><Pencil size={16} />Edit</Button>}</td></tr>)}</tbody></table></div> : <Empty title="Your harvest register starts here" description="Record coffee and Hass quantities in the units used at the estate. Tea production comes from the plucking register." /> : sales.length ? <div className="table-wrap"><table className="data-table"><thead><tr><th>Date</th><th>Buyer / product</th><th>Crop</th><th className="numeric">Quantity</th><th className="numeric">Sale (UGX)</th><th className="numeric">Balance</th><th>Status</th><th><span className="sr-only">Actions</span></th></tr></thead><tbody>{sales.map(record => <tr key={record.id}><td>{prettyDate(record.date, { day: 'numeric', month: 'short' })}</td><td><strong>{record.buyer}</strong><small>{record.product} · {record.reference}</small></td><td>{CROP_LABELS[record.crop]}</td><td className="numeric">{number(record.quantity, 3)} {record.unit}</td><td className="numeric">{currency(record.total)}</td><td className="numeric">{currency(record.total - record.received)}</td><td><Badge tone={record.received >= record.total ? 'green' : record.received > 0 ? 'blue' : 'amber'}>{record.received >= record.total ? 'Collected' : record.received > 0 ? 'Part collected' : 'Awaiting payment'}</Badge></td><td>{editable && <div className="toolbar-group">{record.received === 0 && <Button variant="ghost" onClick={() => openSale(record)} aria-label={`Edit sale ${record.reference}`}><Pencil size={16} />Edit</Button>}{record.received < record.total && <Button variant="ghost" onClick={() => setCollecting(record)}>Record collection</Button>}</div>}<SalesReceipt state={state} sale={record} paid={record.received}/></td></tr>)}</tbody></table></div> : <Empty title="No sales in this view" description="Keep each crop sale and the money received against it together, with any balance clearly visible." />}
    </Panel>
    <Help>Tea plucker wages always use their field kilograms. Tea sales use the agreed billable quantity. Corrections retain their audit history; receipts of money are recorded separately using the actual collection date.</Help>
    <Modal open={formKind !== null} onClose={() => { if (!busy) setFormKind(null); }} title={formKind === 'production' ? editingProduction ? 'Edit harvest' : 'Record harvest' : editingSale ? 'Edit crop sale' : 'Record crop sale'}>
      <form key={`${formKind ?? 'closed'}:${editingProduction?.id ?? editingSale?.id ?? 'new'}`} onSubmit={save}><div className="form-grid"><Field label="Date *"><Input name="date" type="date" defaultValue={editingProduction?.date || editingSale?.date || entryDate(props)} max={today} min="1900-01-01" required /></Field><Field label="Crop *">{formKind === 'production' ? <Select name="crop" defaultValue={editingProduction?.crop || (crop === 'hass' ? 'hass' : 'coffee')}>{editingProduction?.crop === 'tea' && <option value="tea">Tea</option>}<option value="coffee">Coffee</option><option value="hass">Hass avocado</option></Select> : <Select value={saleCrop} onChange={event => { setSaleCrop(event.target.value as Crop); setReceiptId(''); setSaleQuantity(''); }}>{Object.entries(CROP_LABELS).map(([key, label]) => <option value={key} key={key}>{label}</option>)}</Select>}</Field>
        {formKind === 'production' ? <><Field label="Block / orchard *"><Input name="block" defaultValue={editingProduction?.block} required /></Field><Field label="Harvest quantity *"><Input type="number" name="quantity" min="0" step="0.001" defaultValue={editingProduction?.quantity} required /></Field><Field label="Unit *"><Select name="unit" defaultValue={editingProduction?.unit || 'kg'}><UnitOptions existing={editingProduction?.unit} /></Select></Field><Field label="Grade / product"><Input name="grade" defaultValue={editingProduction?.grade} placeholder="For example: fresh cherry or Grade 1" /></Field><Field label="Notes" className="full"><textarea className="input" name="notes" rows={3} defaultValue={editingProduction?.notes} /></Field></> : <><Field label="Buyer *"><Input name="buyer" defaultValue={editingSale?.buyer} required /></Field><Field label="Product / grade *"><Input name="product" defaultValue={editingSale?.product} placeholder="Green leaf, fresh cherry, Hass Grade 1…" required /></Field>{saleCrop === 'tea' && <Field label="Factory receipt" className="full" hint="A recorded billable quantity is filled in when available. Confirm the agreed sale quantity."><Select value={receiptId} onChange={event => { setReceiptId(event.target.value); const receipt = state.receipts.find(record => record.id === event.target.value); setSaleQuantity(receipt?.billableKg != null ? String(receipt.billableKg) : ''); }}><option value="">Choose receipt or record a separate settlement</option>{state.receipts.filter(receipt => receipt.id === receiptId || !state.sales.some(sale => sale.receiptId === receipt.id && sale.id !== editingSale?.id)).map(receipt => <option key={receipt.id} value={receipt.id}>{receipt.number} · {prettyDate(receipt.date)}</option>)}</Select></Field>}<Field label="Sale quantity *"><Input type="number" min="0.001" step="0.001" value={saleQuantity} onChange={event => setSaleQuantity(event.target.value)} required /></Field><Field label="Unit *"><Select name="unit" defaultValue={editingSale?.unit || 'kg'}><UnitOptions existing={editingSale?.unit} tea={saleCrop === 'tea'} /></Select></Field><Field label="Price per unit (UGX) *"><Input type="number" min="0" step="0.001" value={salePrice} onChange={event => setSalePrice(event.target.value)} required /></Field><Field label="Invoice / sale reference *"><Input name="reference" defaultValue={editingSale?.reference} required /></Field><div className="help-note full">Sale value: <strong>{previewTotal === null ? 'Enter quantity and price' : money(previewTotal)}</strong>. The preview uses the same rounding as the saved sale. Collections are recorded separately.</div></>}
      </div><div className="form-actions"><Button type="button" variant="secondary" disabled={busy} onClick={() => setFormKind(null)}>Cancel</Button><Submit busy={busy}>{editingProduction || editingSale ? 'Save changes' : formKind === 'production' ? 'Record harvest' : 'Record sale'}</Submit></div></form>
    </Modal>
    <Modal open={!!collecting} onClose={() => { if (!busy) setCollecting(null); }} title="Record buyer payment" description={collecting ? `${collecting.buyer} · ${money(collecting.total - collecting.received)} outstanding` : undefined}>
      <form onSubmit={collect}><div className="form-grid"><Field label="Actual collection date *"><Input name="date" type="date" defaultValue={today} min={collecting?.date || '1900-01-01'} max={today} required /></Field><Field label="Amount received (UGX) *"><Input name="amount" type="number" min="1" step="1" max={collecting ? collecting.total - collecting.received : undefined} defaultValue={collecting ? collecting.total - collecting.received : ''} required /></Field><Field label="Payment reference *" className="full"><Input name="reference" required /></Field></div><div className="form-actions"><Button type="button" variant="secondary" disabled={busy} onClick={() => setCollecting(null)}>Cancel</Button><Submit busy={busy}>Record collection</Submit></div></form>
    </Modal>
  </div>;
}

function auditMonth(at: string) { const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Kampala', year: 'numeric', month: '2-digit' }).formatToParts(new Date(at)); return `${parts.find(part => part.type === 'year')?.value}-${parts.find(part => part.type === 'month')?.value}`; }
function parseChange(event: AuditEvent): { before?: Record<string, unknown>; after?: Record<string, unknown>; context?: Record<string, unknown> } { try { const value = JSON.parse(event.detail); return value && typeof value === 'object' ? value : {}; } catch { return {}; } }
const textValue = (value: unknown) => typeof value === 'string' || typeof value === 'number' ? String(value) : '';
function personName(state: EstateState, id: unknown) { return state.people.find(person => person.id === id)?.name || 'Estate worker'; }
function auditBrief(event: AuditEvent, state: EstateState) {
  const change = parseChange(event);
  const row = change.after || change.before || {};
  const context = change.context || {};
  const value = Number(context.amount ?? row.amount ?? row.total ?? 0);
  const labelTeam = TEAM_LABELS[row.team as Team] || '';
  const reference = textValue(context.reference || row.reference);
  switch (event.action) {
    case 'person.save': return `${textValue(row.name)} · ${textValue(row.workerNo)} · ${row.active ? 'active' : 'inactive'}`;
    case 'casual.recruit':
    case 'plucker.recruit': {
      const recruits = Array.isArray(change.after) ? change.after : [];
      const names = recruits.map((p: { workerNo?: string; name?: string }) => `${textValue(p.workerNo)} · ${textValue(p.name)}`).join('; ');
      return `${names || `${recruits.length} worker(s)`} · ${event.action === 'plucker.recruit' ? TEAM_LABELS.tea_pluckers : TEAM_LABELS[context.team as Team] || ''} · week of ${textValue(context.weekStart)}`;
    }
    case 'plucker.correctWeek': return `${textValue(row.name)} · ${textValue(change.before?.workerNo)} (${textValue(change.before?.recruitmentWeek)}) → ${textValue(row.workerNo)} (${textValue(row.recruitmentWeek)}) · ${textValue(context.reason)}`;
    case 'casual.rename': return `${textValue(row.workerNo)} · ${textValue(change.before?.name)} → ${textValue(row.name)}`;
    case 'transfer.send':
    case 'transfer.acknowledge':
    case 'transfer.resolve':
    case 'transfer.withdraw': return `${textValue(row.reference)} · ${money(Number(row.amount))} · week of ${textValue(context.weekStart)}`;
    case 'calendar.save': return `Week of ${textValue(context.weekStart)} · ${Array.isArray(row.days) ? row.days.filter(d => d === 'work').length : 0} working days`;
    case 'casual.mark':
    case 'attendance.save': return `${personName(state, row.personId)} · ${textValue(row.date)} · ${textValue(row.status).replaceAll('_', ' ')}`;
    case 'weighing.save': return `${personName(state, row.workerId)} · ${number(Number(row.kg || 0), 3)} kg · ${textValue(row.round)} · ${textValue(row.date)}`;
    case 'weighing.delete': return `${personName(state, row.workerId)} · ${number(Number(row.kg || 0), 3)} kg removed${context.reason ? ` · ${textValue(context.reason)}` : ''}`;
    case 'plucker.createReport': { const report = row.report as { date?: string; totalKg?: number; rows?: unknown[] } | undefined; return `${textValue(report?.date || context.date)} · ${number(report?.totalKg ?? 0, 3)} kg · ${report?.rows?.length ?? 0} pluckers · field figure locked`; }
    case 'delivery.save': return `${textValue(row.code)} · ${textValue(row.factory)} · ${textValue(row.date)}`;
    case 'receipt.save': return `${textValue(row.number)} · ${number(Number(row.factoryKg || 0), 3)} measured factory kg`;
    case 'rate.save': return `${labelTeam} · ${money(Number(row.amount || 0))}/${row.team === 'tea_pluckers' ? 'kg' : 'day'} from ${textValue(row.effectiveFrom)}`;
    case 'requisition.supplement': return `${money(Number(row.total))} requested for approved wages`;
    case 'requisition.submit': return 'Pay requisition submitted for manager review';
    case 'requisition.approve': return 'Pay requisition approved by manager';
    case 'forecast.save': return `Saturday forecast quantities updated${context.weekStart ? ` · week of ${textValue(context.weekStart)}` : ''}`;
    case 'forecast.approve': return `${money(value)} funding estimate approved`;
    case 'payroll.approve': return `${money(value)} actual wages approved`;
    case 'payroll.reopen': return `Unpaid payroll reopened${context.reason ? ` · ${textValue(context.reason)}` : ''}`;
    case 'cash.save': return `${row.type === 'return' ? 'Cash returned' : 'Cash received'} · ${money(value)} · ${personName(state, row.managerId)}`;
    case 'payment.save': return `${personName(state, row.workerId)} · ${money(value)} paid by ${personName(state, row.managerId)}`;
    case 'count.save': return `${money(Number(row.amount || 0))} counted · ${money(Number(row.difference || 0))} difference`;
    case 'food.save':
    case 'food.approve':
    case 'food.return':
    case 'food.cancel': return `${textValue(row.item)} · ${textValue(row.kind)} · ${number(Number(row.quantityKg || 0), 3)} kg · ${textValue(row.date)} · ${textValue(row.status)}${context.reason ? ` · ${textValue(context.reason)}` : ''}`;
    case 'expense.approve': return `${textValue(row.description)} · ${money(Number(row.amount || 0))} · Approved by ${textValue(row.approvedByName)}`;
    case 'expense.save': return `${textValue(row.description)} · ${money(Number(row.amount || 0))} · ${textValue(row.supplier)}`;
    case 'expense.pay': return `${textValue(row.supplier)} · ${money(value)} paid on ${textValue(context.date)}${reference ? ` · ${reference}` : ''}`;
    case 'sale.save': return `${textValue(row.buyer)} · ${textValue(row.product)} · ${money(Number(row.total || 0))}`;
    case 'sale.collect': return `${textValue(row.buyer)} · ${money(value)} received on ${textValue(context.date)}${reference ? ` · ${reference}` : ''}`;
    case 'production.save': return `${CROP_LABELS[row.crop as Crop] || 'Crop'} · ${number(Number(row.quantity || 0), 3)} ${textValue(row.unit)} · ${textValue(row.block)}`;
    case 'member.save': return `${textValue(row.name)} · ${Array.isArray(row.roles) ? row.roles.map(role => roleLabel[role as Role] || role).join(', ') : ''} · ${row.active ? 'active' : 'inactive'}`;
    default: return 'Estate record saved. Open details to review the recorded change.';
  }
}

export function MonthlyExports({state,selectedDate,today}: {state:EstateState; selectedDate:string; today:string}) {
  const [month, setMonth] = useState(selectedDate.slice(0, 7));
  const tea = getTeaSummary(state, month);
  const weeks = Array.from(new Set([...state.attendance.map(entry => mondayOf(entry.date)), ...state.weighings.map(entry => mondayOf(entry.date)), ...state.weeks.map(week => week.weekStart), ...state.people.flatMap(p => p.recruitmentWeek ? [p.recruitmentWeek] : [])]));
  const wages = weeks.flatMap(week => calculatePayroll(state, week)).flatMap(row => row.daily.filter(day => day.date.startsWith(month)).map(day => ({ ...day, workerId: row.workerId, name: row.name, workerNo: row.workerNo, unit: row.unit })));
  const missing = wages.filter(day => (day.quantity || 0) > 0 && day.rate === null).length;
  const pending = wages.filter(day => day.quantity === null && day.date <= today).length;
  const expenses = state.expenses.filter(expense => expense.date.startsWith(month) && !!expense.approvedAt);
  const sales = state.sales.filter(sale => sale.date.startsWith(month));
  function teaCSV() { exportCSV(`HORTE-tea-reconciliation-${month}.csv`, [['HORTE monthly tea reconciliation', month], ['Dispatched field kg', tea.fieldKg], ['Matched field kg', tea.matchedFieldKg], ['Matched factory kg', tea.matchedFieldKg ? tea.factoryKg : 'Pending'], ['Pending field kg', tea.pendingKg], ['Weight gain kg', tea.gainKg], ['Weight loss kg', tea.lossKg], ['Net variance kg', tea.matchedFieldKg ? tea.varianceKg : 'Not available'], ['Variance percent', tea.variancePct ?? 'Not available'], ['Basis', 'Dispatch dates; shared factory receipts allocated proportionally to covered field kg. Pending receipts are excluded from variance.']]); }
  function wagesCSV() { exportCSV(`HORTE-labour-${month}.csv`, [['Work date', 'Worker ID', 'Name', 'Team', 'Unit', 'Quantity', 'Effective rate UGX', 'Earnings UGX', 'Status'], ...wages.map(day => [day.date, day.workerNo, day.name, TEAM_LABELS[day.team], day.unit, day.quantity ?? 'Pending', day.rate ?? 'Rate needed', day.amount ?? 'Pending', day.status])]); }
  function attendanceCSV() {
    const clock = casualClock();
    const recorded = state.attendance.filter(entry => entry.date.startsWith(month)).map(entry => { const person = state.people.find(person => person.id === entry.personId); return [entry.date, person?.workerNo, person?.name, person?.kind, TEAM_LABELS[entry.team], entry.status, entry.source, entry.notes, person?.recruitmentWeek]; });
    const keys = new Set(state.attendance.map(a => `${a.personId}|${a.date}`));
    const unchecked = state.people.flatMap(p => p.recruitmentWeek ? weekDates(p.recruitmentWeek).filter(d => d.startsWith(month) && !closure(state, d) && (d < clock.today || (d === clock.today && clock.minutes >= 480)) && !keys.has(`${p.id}|${d}`)).map(d => [d,p.workerNo,p.name,p.kind,TEAM_LABELS[p.team],'no_work','Weekly casual register','Unchecked at daily cutoff',p.recruitmentWeek]) : []);
    exportCSV(`HORTE-attendance-${month}.csv`, [['Date','Worker ID','Name','Category','Team','Status','Source','Notes','Recruitment week'], ...[...recorded,...unchecked].sort((a,b)=>String(a[0]).localeCompare(String(b[0])) || String(a[1]).localeCompare(String(b[1])))]);
  }
  function moneyCSV() { exportCSV(`HORTE-crop-financials-${month}.csv`, [['HORTE crop summary', month], ['Crop', 'Recorded sales UGX', 'Approved direct expenses UGX', 'Recorded labour UGX', 'Contribution before shared/other costs UGX'], ...(['tea', 'coffee', 'hass'] as Crop[]).map(crop => { const sale = sales.filter(sale => sale.crop === crop).reduce((sum, sale) => sum + sale.total, 0), expense = expenses.filter(expense => expense.crop === crop).reduce((sum, expense) => sum + expense.amount, 0), wage = wages.filter(day => crop === 'tea' ? day.team.startsWith('tea') : day.team === crop).reduce((sum, day) => sum + (day.amount || 0), 0); return [CROP_LABELS[crop], sale, expense, wage, sale - expense - wage]; }), ['Shared expenses not allocated', expenses.filter(expense => expense.crop === 'shared').reduce((sum, expense) => sum + expense.amount, 0)], ['Missing wage rates', missing], ['Past workdays awaiting quantities', pending], ['Note', 'Contribution is based on entered sales and costs, not a complete profit statement. Missing records and unallocated shared costs affect the result.']]); }
  const reportCards = [
    { title: 'Tea reconciliation', icon: ReceiptText, text: 'Matched field and factory weights, gains, losses and pending deliveries.', action: teaCSV },
    { title: 'Daily labour & earnings', icon: FileSpreadsheet, text: 'Worker IDs, daily quantities, applicable rates and dated earnings.', action: wagesCSV },
    { title: 'Attendance entries', icon: UsersRound, text: 'Recorded staff and casual attendance, with statuses and source-book references.', action: attendanceCSV },
    { title: 'Crop contribution', icon: Sprout, text: 'Recorded sales, labour and approved direct expenses for tea, coffee and Hass.', action: moneyCSV },
    { title: 'Worker register', icon: ClipboardList, text: 'Worker numbers, names, assignments, staff roles and active status.', action: () => exportCSV('HORTE-worker-register.csv', [['Worker ID', 'Name', 'Category', 'Team', 'Staff role', 'Active in current register', 'Recruitment week'], ...state.people.map(person => [person.workerNo, person.name, person.kind, TEAM_LABELS[person.team], person.staffRole, person.active && currentPerson(person,casualClock().registerWeek,state) ? 'Yes' : 'No', person.recruitmentWeek])]) },
    { title: 'Changes & approvals', icon: History, text: 'Who recorded a change, what happened and when it was saved.', action: () => exportCSV(`HORTE-audit-${month}.csv`, [['Recorded time (UTC)', 'Actor', 'Action', 'Summary', 'Full change details'], ...state.audit.filter(event => auditMonth(event.at) === month).map(event => [event.at, event.actor, activityLabel(event.action), auditBrief(event, state), event.detail])]) },
  ];
  return <div className="stack"><Field label="CSV month"><MonthInput label="CSV month" value={month} onChange={setMonth}/></Field>
    <div className="report-grid">{reportCards.map(report => <Panel key={report.title} className="report-card"><report.icon /><h3>{report.title}</h3><p>{report.text}</p><Button variant="secondary" onClick={report.action}><Download />Download CSV</Button></Panel>)}</div></div>;
}

const auditFieldLabels: Record<string, string> = { workerNo: 'Worker ID', personId: 'Person', workerId: 'Worker', managerId: 'Manager', staffRole: 'Staff role', effectiveFrom: 'Effective from', createdAt: 'Created', createdBy: 'Recorded by', approvedAt: 'Approved', approvedBy: 'Approved by', weekStart: 'Week beginning', receivedDate: 'Receipt received', factoryKg: 'Measured factory kg', billableKg: 'Billable kg', attachmentId: 'Attachment reference', deliveryId: 'Dispatch reference', receiptId: 'Factory receipt reference', monFri: 'Monday–Friday wages', saturday: 'Saturday estimate', recordedBy: 'Recorded by', fieldKg: 'Field kg' };
function ChangeValues({ value, state }: { value: Record<string, unknown> | undefined; state: EstateState }) {
  if (!value) return <p className="muted">No previous record.</p>;
  const fields = Object.entries(value).filter(([key, field]) => key !== 'id' && field !== undefined && field !== '' && !Array.isArray(field) && (field === null || typeof field !== 'object'));
  return <dl style={{ display: 'grid', gridTemplateColumns: 'minmax(110px, 1fr) minmax(0, 2fr)', gap: '9px 16px', fontSize: 14 }}>{fields.map(([key, field]) => <div key={key} style={{ display: 'contents' }}><dt className="muted">{auditFieldLabels[key] || `${key.charAt(0).toUpperCase()}${key.slice(1)}`}</dt><dd style={{ overflowWrap: 'anywhere' }}>{['personId', 'workerId', 'managerId'].includes(key) ? personName(state, field) : key === 'team' ? TEAM_LABELS[field as Team] || textValue(field) : key === 'crop' ? CROP_LABELS[field as Crop] || textValue(field) : typeof field === 'boolean' ? field ? 'Yes' : 'No' : field === null ? 'Not recorded' : textValue(field)}</dd></div>)}</dl>;
}
export function AuditPage({ state }: PageProps) {
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<AuditEvent | null>(null);
  const records = [...state.audit].sort((a, b) => b.at.localeCompare(a.at)).filter(event => `${event.actor} ${activityLabel(event.action)} ${auditBrief(event, state)} ${event.detail}`.toLowerCase().includes(search.toLowerCase()));
  const change = selected ? parseChange(selected) : null;
  return <div className="stack"><PageHeading eyebrow="MANAGEMENT" title="Activity & audit" description="A permanent trail of entries, approvals and changes." /><Panel><div className="toolbar"><SearchInput value={search} onChange={setSearch} placeholder="Search activity, people or references" /><Badge>{records.length} events</Badge></div>{records.length ? <div className="table-wrap"><table className="data-table"><thead><tr><th>When · Kampala</th><th>Activity</th><th>Recorded by</th><th>Summary</th><th><span className="sr-only">Details</span></th></tr></thead><tbody>{records.map(event => { const brief = auditBrief(event, state); return <tr key={event.id}><td>{new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Kampala' }).format(new Date(event.at))}</td><td><strong>{activityLabel(event.action)}</strong></td><td>{event.actor}</td><td style={{ minWidth: 230, maxWidth: 440, whiteSpace: 'normal', overflowWrap: 'anywhere' }}>{brief.length > 190 ? `${brief.slice(0, 187)}…` : brief}</td><td><Button variant="ghost" onClick={() => setSelected(event)} aria-label={`View ${activityLabel(event.action)} details`}><Eye size={16} />Details</Button></td></tr>; })}</tbody></table></div> : <Empty title={search ? 'No matching activity' : 'Your audit trail begins with the first entry'} description={search ? 'Try a name, reference or type of activity.' : 'Changes are recorded with the user and time. Approved financial records retain their history.'} />}</Panel><Modal open={!!selected} onClose={() => setSelected(null)} title={selected ? activityLabel(selected.action) : 'Activity details'} description={selected ? `${selected.actor} · ${new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Kampala' }).format(new Date(selected.at))} Kampala` : undefined} wide>{selected && change && <div className="stack"><Help>{auditBrief(selected, state)}</Help>{change.context && <div><h3 className="section-heading">Transaction / correction details</h3><ChangeValues value={change.context} state={state} /></div>}<div className="form-grid"><div><h3 className="section-heading">Before this change</h3><ChangeValues value={change.before} state={state} /></div><div><h3 className="section-heading">After this change</h3>{change.after ? <ChangeValues value={change.after} state={state} /> : <p className="muted">The record was removed; its history is retained.</p>}</div></div><details><summary style={{ cursor: 'pointer', minHeight: 36 }}>Complete recorded values</summary><pre style={{ marginTop: 10, background: 'var(--background)', borderRadius: 8, padding: 14, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontSize: 14, maxHeight: 350, overflowY: 'auto' }}>{JSON.stringify(change, null, 2)}</pre></details><div className="form-actions"><Button variant="secondary" onClick={() => setSelected(null)}>Close details</Button></div></div>}</Modal></div>;
}

export function SettingsPage(props: PageProps & { onCredentialsChanged?: () => Promise<void> }) {
  const { state, actor, busy } = props;
  const editable = !!actor.isOwner;
  return <div className="stack"><PageHeading eyebrow="MANAGEMENT" title="Estate settings" description="Your estate details, working rules and account responsibilities."></PageHeading><div className="two-column"><Panel className="settings-card"><div className="section-heading"><h2>Hippos of the River Tea Estate</h2><Sprout size={20} /></div><div className="summary-row"><span>Trading name</span><strong>HORTE</strong></div><div className="summary-row"><span>Work week</span><strong>Monday – Saturday</strong></div><div className="summary-row"><span>Weekly rest day</span><strong>Sunday</strong></div><div className="summary-row"><span>Currency</span><strong>Ugandan shilling · UGX</strong></div><div className="summary-row"><span>Business time</span><strong>Africa / Kampala</strong></div><div className="summary-row"><span>Tea buyer</span><strong>Muzizi Tea Factory</strong></div></Panel><Panel className="settings-card"><div className="section-heading"><h2>How the estate works</h2><ShieldCheck size={20} /></div><p>Supervisors submit their books. The clerk records the work. The manager sets wage rates, approves payroll, receives cash from the director and physically pays workers.</p><div className="help-note" style={{ marginTop: 18 }}>Pluckers earn from their field kilograms. Other casuals earn by approved days worked. Saturday’s actual work is included in Saturday pay. Staff attendance creates no automatic salary calculation.</div><p style={{ marginTop: 16 }}>Your current account: <strong>{actor.name}</strong><br />{actor.roles.map(role => roleLabel[role]).join(' · ')}</p></Panel></div>
    {editable && <AccountAccess {...props}/>}
    {editable && !actor.online && <LocalAccountsPanel members={state.members} currentEmail={actor.email} notify={props.notify} disabled={busy} onSaved={props.onCredentialsChanged} />}
    {hasRole(actor, 'director', 'manager', 'clerk') && <StaffRecordsPanel {...props} />}
  </div>;
}
