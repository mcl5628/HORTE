'use client';

import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { ArrowDownToLine, ArrowUpFromLine, Bean, Calculator, CalendarRange, Check, ChevronLeft, ChevronRight, CircleCheck, ClipboardList, Download, Eye, FlaskConical, LockKeyhole, PackagePlus, Pencil, Printer, RotateCcw, ShieldCheck, Soup, Wheat, X } from 'lucide-react';
import type { FoodEntry, FoodEntryKind, FoodEntryStatus, FoodItem, PageProps } from '@/lib/types';
import { FOOD_ITEMS, FOOD_LABELS, FOOD_KIND_LABELS, canApproveFood, canRecordFood, canCreateFoodOpening, foodBalances, foodReport } from '@/lib/food';
import { foodStockAlerts } from '@/lib/food-stock';
import { addDays, exportCSV, money, mondayOf, number, prettyDate, todayKampala } from '@/lib/format';
import { inWorkWeek } from '@/lib/work-weeks';
import { closure } from '@/lib/work-calendar';
import { foodComparison, hasOtherIssue } from '@/lib/food-daily-report';
import { calculateDailyFood } from '@/lib/food-calculator';
import { FoodCalculator } from './food-calculator';
import { Badge, Button, Empty, Field, Help, Input, Modal, PageHeading, Panel, SearchInput, Select } from './ui';

const FOOD_ICONS = { beans: Bean, posho: Wheat, salt: FlaskConical };
const STATUS_LABELS: Record<FoodEntryStatus, string> = { pending: 'Awaiting approval', approved: 'Approved', returned: 'Needs correction', cancelled: 'Cancelled' };
const PAGE_SIZE = 20;
const formText = (data: FormData, key: string) => String(data.get(key) ?? '').trim();
const timestamp = (value?: string) => value ? `${new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Kampala', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value))} EAT` : 'Not recorded';

function FoodStatus({ status }: { status: FoodEntryStatus }) {
  return <Badge tone={status === 'approved' ? 'green' : status === 'pending' ? 'amber' : status === 'returned' ? 'red' : 'neutral'}>{STATUS_LABELS[status]}</Badge>;
}
function FoodName({ item }: { item: FoodItem }) {
  const Icon = FOOD_ICONS[item];
  return <span className={`food-name food-${item}`}><span className="food-item-icon"><Icon size={18} aria-hidden="true" /></span><strong>{FOOD_LABELS[item]}</strong></span>;
}

export function Foods({ state, actor, dispatch, busy, notify, recordId, initialRecordWeek }: PageProps) {
  const [today, setToday] = useState(todayKampala);
  useEffect(() => {
    const refreshDate = () => setToday(todayKampala());
    const refreshVisibleDate = () => { if (document.visibilityState === 'visible') refreshDate(); };
    const timer = window.setInterval(refreshDate, 30_000);
    window.addEventListener('focus', refreshDate);
    document.addEventListener('visibilitychange', refreshVisibleDate);
    refreshDate();
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refreshDate);
      document.removeEventListener('visibilitychange', refreshVisibleDate);
    };
  }, []);
  const editable = canRecordFood(actor);
  const manager = actor.roles.includes('manager');
  const entries = state.foodEntries || [];
  const currentWeek = mondayOf(today);
  const currentEntries = entries.filter(entry => inWorkWeek(entry.date, currentWeek));
  const earlierDrafts = entries.filter(entry => entry.date < currentWeek && ['pending', 'returned'].includes(entry.status));
  const earlierWeeks = Array.from(new Set(earlierDrafts.map(entry => mondayOf(entry.date)))).sort().reverse();
  const historyWeeks = Array.from(new Set(entries.filter(entry => ['approved', 'cancelled'].includes(entry.status)).map(entry => mondayOf(entry.date)))).sort().reverse();
  const stockLevels = useMemo(() => foodStockAlerts(state, today), [state, today]);
  const balances = useMemo(() => foodBalances(state, today, currentWeek), [state, today, currentWeek]);
  const outstandingReports = (state.foodDailyReports || []).filter(row => row.date >= currentWeek && row.date <= today && (row.status === 'pending' || row.status === 'returned'));
  const [tab, setTab] = useState<'ledger' | 'calculator' | 'report'>('ledger');
  const [calculatorReportDate, setCalculatorReportDate] = useState<string | undefined>(undefined);
  const [scope, setScope] = useState<'current' | 'drafts' | 'history'>(() => initialRecordWeek && initialRecordWeek < currentWeek ? 'drafts' : 'current');
  const [draftWeek, setDraftWeek] = useState(initialRecordWeek && initialRecordWeek < currentWeek ? initialRecordWeek : 'all');
  const [historyWeek, setHistoryWeek] = useState('all');
  const [status, setStatus] = useState<FoodEntryStatus | 'all'>('all');
  const [itemFilter, setItemFilter] = useState<FoodItem | 'all'>('all');
  const [kindFilter, setKindFilter] = useState<FoodEntryKind | 'all'>('all');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<FoodEntry | null>(null);
  const [editKind, setEditKind] = useState<FoodEntryKind>('restock');
  const [editItem, setEditItem] = useState<FoodItem>('beans');
  const [entryDate, setEntryDate] = useState(today);
  const [reviewing, setReviewing] = useState<FoodEntry | null>(null);
  const openedRecord = useRef<string | undefined>(undefined);
  const [reasonAction, setReasonAction] = useState<'return' | 'cancel' | null>(null);
  const [reason, setReason] = useState('');
  const [confirmApproval, setConfirmApproval] = useState(false);
  const [saving, setSaving] = useState(false);
  const [range, setRange] = useState({ from: `${today.slice(0, 7)}-01`, to: today });
  const [draftFrom, setDraftFrom] = useState(range.from);
  const [draftTo, setDraftTo] = useState(range.to);
  const working = busy || saving;
  const report = useMemo(() => foodReport(state, range.from, range.to), [state, range]);
  const comparison = useMemo(() => foodComparison(state, range.from, range.to), [state, range]);
  const todayReport = state.foodDailyReports?.find(row => row.date === today && row.status !== 'cancelled');
  const previousUsage = !todayReport && hasOtherIssue(state, today);
  const closed = closure(state, today);
  const feeding = todayReport ?? calculateDailyFood(state, today);
  const scopedEntries = scope === 'current' ? currentEntries : scope === 'drafts' ? earlierDrafts.filter(entry => draftWeek === 'all' || inWorkWeek(entry.date, draftWeek)) : entries.filter(entry => ['approved', 'cancelled'].includes(entry.status) && (historyWeek === 'all' || inWorkWeek(entry.date, historyWeek)));
  const pending = scopedEntries.filter(entry => entry.status === 'pending');
  const returned = scopedEntries.filter(entry => entry.status === 'returned');
  const reviewable = pending.filter(entry => canApproveFood(actor, entry));
  const missingOpening = FOOD_ITEMS.filter(item => canCreateFoodOpening(state, item, today));
  const formOpening = FOOD_ITEMS.filter(item => canCreateFoodOpening(state, item, entryDate || today, editing?.id));
  const query = search.trim().toLowerCase();
  const filtered = scopedEntries.filter(entry => (status === 'all' || entry.status === status) && (itemFilter === 'all' || entry.item === itemFilter) && (kindFilter === 'all' || entry.kind === kindFilter) && `${FOOD_LABELS[entry.item]} ${entry.source} ${entry.supplier || ''} ${entry.recipient || ''} ${entry.meal || ''} ${entry.notes || ''}`.toLowerCase().includes(query)).sort((a, b) => b.date.localeCompare(a.date) || b.recordedAt.localeCompare(a.recordedAt) || a.id.localeCompare(b.id));
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const shownPage = Math.min(page, pages - 1);
  const shown = filtered.slice(shownPage * PAGE_SIZE, (shownPage + 1) * PAGE_SIZE);
  const currentReview = reviewing && entries.find(entry => entry.id === reviewing.id);
  const staleReview = !!reviewing && (!currentReview || currentReview.version !== reviewing.version);
  const currentEditing = editing && entries.find(entry => entry.id === editing.id);
  const staleEditing = !!editing && (!currentEditing || currentEditing.version !== editing.version || !['pending', 'returned'].includes(currentEditing.status));
  const selectedBalance = balances.find(balance => balance.item === editItem)!;
  const rangeChanged = draftFrom !== range.from || draftTo !== range.to;
  const oldEditWeek = editing && editing.date < currentWeek ? mondayOf(editing.date) : undefined;
  const scopeTitle = scope === 'current' ? `Current week · ${prettyDate(currentWeek)}` : scope === 'drafts' ? `Earlier drafts${draftWeek === 'all' ? ' · all previous weeks' : ` · week of ${prettyDate(draftWeek)}`}` : `Approved & cancelled history${historyWeek === 'all' ? '' : ` · week of ${prettyDate(historyWeek)}`}`;

  useEffect(() => {
    if (!recordId || openedRecord.current === recordId) return;
    if (recordId === 'daily-food-' + today) {
      openedRecord.current = recordId; setCalculatorReportDate(today); setTab('calculator'); return;
    }
    const foodGroup = (state.foodDailyReports || []).find(report => report.id === recordId);
    if (foodGroup) { openedRecord.current = recordId; setTab('calculator'); setCalculatorReportDate(foodGroup.date); return; }
    const entry = (state.foodEntries || []).find(record => record.id === recordId);
    if (!entry) return;
    openedRecord.current = recordId;
    const week = mondayOf(entry.date);
    setTab('ledger'); setStatus('all'); setSearch(''); setItemFilter('all'); setKindFilter('all'); setPage(0);
    setScope(week === currentWeek ? 'current' : ['pending', 'returned'].includes(entry.status) ? 'drafts' : 'history');
    setDraftWeek(week); setHistoryWeek(week); setReviewing(entry);
    setReasonAction(null); setReason(''); setConfirmApproval(false);
  }, [recordId, state.foodEntries, state.foodDailyReports, currentWeek, today]);

  function chooseScope(next: 'current' | 'drafts' | 'history') { setScope(next); setStatus('all'); setPage(0); }

  function openEntry(kind: FoodEntryKind, item?: FoodItem, entry?: FoodEntry) {
    if (!editable || working || (entry && !['pending', 'returned'].includes(entry.status))) return;
    const openingDay = todayKampala();
    setToday(openingDay);
    // Capture the date on opening; later clock updates never change a clerk's draft.
    setEntryDate(entry?.date || openingDay);
    const preferred = item || (itemFilter === 'all' ? 'beans' : itemFilter);
    setEditing(entry || null);
    setEditKind(entry?.kind || kind);
    setEditItem(entry?.item || (kind === 'opening' && !missingOpening.includes(preferred) ? missingOpening[0] || preferred : preferred));
    setEditorOpen(true);
  }
  function changeKind(kind: FoodEntryKind) {
    setEditKind(kind);
    if (kind === 'opening' && !editing && !formOpening.includes(editItem) && formOpening.length) setEditItem(formOpening[0]);
  }
  function openReview(entry: FoodEntry) {
    setReviewing(entry); setReasonAction(null); setReason(''); setConfirmApproval(false);
  }
  function closeReview() { if (!working) { setReviewing(null); setReasonAction(null); setConfirmApproval(false); } }
  async function saveEntry(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editable || working) return;
    if (staleEditing) { notify('This food entry has changed. Close the form and reopen its current details.', 'error'); return; }
    const data = new FormData(event.currentTarget);
    const payload: Record<string, unknown> = {
      ...(editing ? { id: editing.id, expectedVersion: editing.version } : {}),
      item: editItem, kind: editKind, date: formText(data, 'date'),
      quantityKg: Number(formText(data, 'quantityKg')), source: formText(data, 'source'), notes: formText(data, 'notes'),
    };
    if (editKind === 'restock') {
      payload.supplier = formText(data, 'supplier');
      if (formText(data, 'totalCost')) payload.totalCost = Number(formText(data, 'totalCost'));
    }
    if (editKind === 'usage') {
      payload.recipient = formText(data, 'recipient'); payload.meal = formText(data, 'meal');
      if (formText(data, 'peopleServed')) payload.peopleServed = Number(formText(data, 'peopleServed'));
    }
    setSaving(true);
    try {
      if (await dispatch('food.save', payload)) {
        setEditorOpen(false);
        if (!editing) { const week = mondayOf(entryDate); setScope(week < currentWeek ? 'drafts' : 'current'); setDraftWeek(week); setStatus('all'); setSearch(''); setItemFilter('all'); setKindFilter('all'); setPage(0); }
      }
    }
    catch { notify('The food entry could not be saved. Keep the form open and try again when the server is available.', 'error'); }
    finally { setSaving(false); }
  }
  async function approveEntry() {
    if (!reviewing || staleReview || working || !canApproveFood(actor, reviewing) || !confirmApproval) return;
    setSaving(true);
    try { if (await dispatch('food.approve', { id: reviewing.id, expectedVersion: reviewing.version })) setReviewing(null); }
    catch { notify('Approval could not be confirmed. Refresh the entry before trying again.', 'error'); }
    finally { setSaving(false); }
  }
  async function submitReason(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!reviewing || !reasonAction || staleReview || working || !reason.trim()) return;
    setSaving(true);
    try { if (await dispatch(`food.${reasonAction}`, { id: reviewing.id, expectedVersion: reviewing.version, reason: reason.trim() })) { setReviewing(null); setReasonAction(null); } }
    catch { notify('The review could not be saved. Refresh this entry before trying again.', 'error'); }
    finally { setSaving(false); }
  }
  function generateReport(event?: FormEvent<HTMLFormElement>, preset?: { from: string; to: string }) {
    event?.preventDefault();
    const next = preset || { from: draftFrom, to: draftTo };
    try { foodReport(state, next.from, next.to); }
    catch (error) { notify(error instanceof Error ? error.message : 'Choose a valid report period.', 'error'); return; }
    if (next.to > today) { notify('The food report can end today or earlier.', 'error'); return; }
    setDraftFrom(next.from); setDraftTo(next.to); setRange(next);
  }
  function exportReport() {
    exportCSV(`HORTE-food-usage-${range.from}-to-${range.to}.csv`, [
      ['HORTE Food usage report'], ['From', range.from, 'To (inclusive)', range.to], ['Basis', 'Approved food entries only'],
      ['Awaiting approval (excluded)', report.pendingCount, 'Returned for correction (excluded)', report.returnedCount], [],
      ['Food', 'Starting stock kg', 'Opening counts in period kg', 'Restocked kg', 'Used kg', 'Closing stock kg', 'Recorded restock cost UGX', 'Approved entries'],
      ...report.rows.map(row => [row.label, row.openingKg, row.openingAddedKg, row.restockedKg, row.usedKg, row.closingKg, row.restockCost, row.approvedEntries]), [],
      ['Approved daily reports compared', comparison.days], ['Food', 'Expected kg', 'Actual kg', 'Difference kg'],
      ...comparison.rows.map(row => [FOOD_LABELS[row.item], row.expected, row.actual, row.difference]), [],
      ['Daily approved usage'], ['Date', 'Beans kg', 'Posho kg', 'Salt kg', 'Combined kg'],
      ...report.daily.map(day => [day.date, day.beans, day.posho, day.salt, day.totalKg]), [],
      ['Approved movements in period'], ['Date', 'Food', 'Movement', 'Quantity kg', 'Source reference', 'Supplier', 'Issued to', 'Meal / purpose', 'People served', 'Restock cost UGX', 'Notes', 'Recorded by', 'Recorded at UTC', 'Approved by', 'Approved at UTC'],
      ...report.entries.map(entry => [entry.date, FOOD_LABELS[entry.item], FOOD_KIND_LABELS[entry.kind], entry.quantityKg, entry.source, entry.supplier, entry.recipient, entry.meal, entry.peopleServed, entry.totalCost, entry.notes, entry.recordedByName, entry.recordedAt, entry.approvedByName, entry.approvedAt]),
    ]);
  }
  function exportLedger() {
    exportCSV(`HORTE-food-ledger-${scope}-${today}.csv`, [
      ['HORTE food ledger'], ['View', scopeTitle], [],
      ['Date', 'Original week (Monday)', 'Food', 'Movement', 'Quantity kg', 'Status', 'Source reference', 'Supplier', 'Issued to', 'Meal / purpose', 'People served', 'Restock cost UGX', 'Notes', 'Recorded by', 'Recorded at UTC', 'Last edited by', 'Last edited at UTC', 'Approved by', 'Approved at UTC', 'Review note', 'Reviewed by', 'Reviewed at UTC', 'Cancelled by', 'Cancelled at UTC'],
      ...filtered.map(entry => [entry.date, mondayOf(entry.date), FOOD_LABELS[entry.item], FOOD_KIND_LABELS[entry.kind], entry.quantityKg, STATUS_LABELS[entry.status], entry.source, entry.supplier, entry.recipient, entry.meal, entry.peopleServed, entry.totalCost, entry.notes, entry.recordedByName, entry.recordedAt, entry.updatedByName, entry.updatedAt, entry.approvedByName, entry.approvedAt, entry.reviewNote, entry.reviewedByName, entry.reviewedAt, entry.cancelledByName, entry.cancelledAt]),
    ]);
  }

  return <div className="foods-page stack">
    <PageHeading eyebrow="ESTATE STORES" title="Foods" description="Beans, posho and salt — from the store to each day’s meals.">
      {tab === 'ledger' ? <Button variant="secondary" onClick={exportLedger} disabled={!filtered.length}><Download />Export ledger</Button> : tab === 'report' ? <><Button variant="secondary" disabled={rangeChanged} onClick={exportReport}><Download />Export report</Button><Button variant="secondary" disabled={rangeChanged} onClick={() => window.print()}><Printer />Print / PDF</Button></> : null}
      {editable && <><Button variant="secondary" disabled={working} onClick={() => openEntry('restock')}><PackagePlus />Restock</Button></>}
    </PageHeading>
    {stockLevels.some(level => level.level === 'low' || level.level === 'critical') && <div className="food-replenishment-alert" role="status"><span><PackagePlus size={20}/><strong>Restock attention</strong></span><p>Approved stores stock is running low. The warning level is three feeding days; one day or less is critical. Pending restocks are excluded until approved.</p><div>{stockLevels.filter(level => ['low','critical'].includes(level.level)).map(level => <span key={level.item}><strong>{level.label}: {number(level.balanceKg,3)} kg</strong>{level.daysCover === null ? 'Empty' : ` · about ${number(level.daysCover,1)} days left`}</span>)}</div></div>}
    <div className="foods-tabbar food-screen-only" aria-label="Food views">
      <button className={`tab ${tab === 'ledger' ? 'active' : ''}`} aria-pressed={tab === 'ledger'} onClick={() => setTab('ledger')}><ClipboardList size={17} />Stock ledger {pending.length > 0 && <span className="food-tab-count">{pending.length}</span>}</button>
      <button className={`tab ${tab === 'calculator' ? 'active' : ''}`} aria-pressed={tab === 'calculator'} onClick={() => setTab('calculator')}><Calculator size={17} />Food calculator</button>
      <button className={`tab ${tab === 'report' ? 'active' : ''}`} aria-pressed={tab === 'report'} onClick={() => setTab('report')}><CalendarRange size={17} />Usage report</button>
    </div>

    {tab === 'ledger' ? <>
      <Panel className="food-daily-main">
        <div className="panel-header food-daily-title">
          <div><div className="eyebrow"><Soup size={16}/> TODAY’S FEEDING</div><h2>{prettyDate(today)}</h2>
            <p>{closed || 'One daily issue for permanent staff and tea pluckers only.'}</p></div>
          {todayReport ? <FoodStatus status={todayReport.status}/> : !closed && <Badge tone={previousUsage ? 'neutral' : 'amber'}>{previousUsage ? 'See individual issues below' : 'Not recorded'}</Badge>}
        </div>
        {!closed && !previousUsage && <>
          <div className="food-daily-report-people"><span>Staff present <strong>{feeding.staffPresent}</strong></span><span>Tea pluckers <strong>{feeding.pluckersPresent}</strong></span><span>People to feed <strong>{feeding.totalPeople}</strong></span></div>
          <Button disabled={working} onClick={() => {setCalculatorReportDate(today); setTab('calculator');}}>
            <Soup/>{editable && todayReport?.status === 'returned' ? 'Correct today’s report' : todayReport ? 'View today’s report' : editable ? 'Record daily usage' : 'View food calculator'}
          </Button>
        </>}
      </Panel>
      {outstandingReports.length > 0 && <Help tone="warning">
        Daily reports this week · {outstandingReports.filter(row => row.status === 'pending').length} awaiting approval · {outstandingReports.filter(row => row.status === 'returned').length} returned for correction.
        <Button variant="ghost" onClick={() => { setCalculatorReportDate(outstandingReports[0].date); setTab('calculator'); }}>View daily reports</Button>
      </Help>}
      <div className="food-stock-grid">
        {balances.map(balance => {
          const started = entries.some(entry => entry.item === balance.item && entry.status === 'approved');
          const usedToday = entries.filter(entry => entry.item === balance.item && entry.kind === 'usage' && entry.date === today && entry.status === 'approved').reduce((sum, entry) => sum + entry.quantityKg, 0);
          return <article className={`food-stock-card food-${balance.item}`} key={balance.item}>
            <div className="food-card-top"><FoodName item={balance.item} /><Badge tone={!started ? 'neutral' : stockLevels.find(level => level.item === balance.item)?.level === 'critical' ? 'red' : stockLevels.find(level => level.item === balance.item)?.level === 'low' ? 'amber' : 'green'}>{!started ? 'Not started' : stockLevels.find(level => level.item === balance.item)?.level === 'critical' ? 'Critical stock' : stockLevels.find(level => level.item === balance.item)?.level === 'low' ? 'Restock soon' : 'In stock'}</Badge></div>
            <div className="food-stock-value">{number(balance.balanceKg, 3)}<small>kg</small></div>
            <p className="food-card-caption">Approved stock on hand</p>{(() => { const alert = stockLevels.find(level => level.item === balance.item); return alert && alert.dailyNeedKg > 0 ? <div className="food-stock-warning-rule"><span>Estimated daily need</span><strong>{number(alert.dailyNeedKg,3)} kg</strong><small>Restock warning ≤ {number(alert.reorderAtKg,3)} kg · {alert.source}</small></div> : null; })()}
            <div className="food-card-line"><span>Used today</span><strong>{number(usedToday, 3)} kg</strong></div>
            <div className="food-card-pending">{balance.pendingCount ? <><span>{balance.pendingCount} awaiting approval this week</span><small>{number(balance.pendingInKg, 3)} kg in · {number(balance.pendingUsageKg, 3)} kg usage</small></> : <span><CircleCheck size={14} />No pending entries this week</span>}{balance.returnedCount > 0 && <small>{balance.returnedCount} current-week corrections</small>}</div>
          </article>;
        })}
      </div>
      <div className="weekly-ledger-scopes food-screen-only" aria-label="Food ledger period">
        <div className="weekly-ledger-tabs">
          <button type="button" className={scope === 'current' ? 'active' : ''} aria-pressed={scope === 'current'} onClick={() => chooseScope('current')}>Current week</button>
          <button type="button" className={scope === 'drafts' ? 'active' : ''} aria-pressed={scope === 'drafts'} onClick={() => chooseScope('drafts')}>Earlier drafts <span>{earlierDrafts.length}</span></button>
          <button type="button" className={scope === 'history' ? 'active' : ''} aria-pressed={scope === 'history'} onClick={() => chooseScope('history')}>Approved history</button>
        </div>
        {scope === 'current' ? <small>Week of {prettyDate(currentWeek)} · earlier drafts are kept separately.</small> : scope === 'drafts' ? <Select aria-label="Earlier food draft week" value={draftWeek} onChange={event => { setDraftWeek(event.target.value); setPage(0); }}><option value="all">All earlier weeks</option>{earlierWeeks.map(week => <option key={week} value={week}>Week of {prettyDate(week)}</option>)}</Select> : <Select aria-label="Food history week" value={historyWeek} onChange={event => { setHistoryWeek(event.target.value); setPage(0); }}><option value="all">All recorded weeks</option>{historyWeeks.map(week => <option key={week} value={week}>Week of {prettyDate(week)}</option>)}</Select>}
      </div>
      {scope === 'drafts' && <Help tone="warning"><strong>Earlier-week drafts.</strong> Complete these entries in their original week. They are excluded from current-week approval counts and from available stock until approved.</Help>}
      {scope === 'history' && <Help>Approved entries remain in the cumulative stock balance on their recorded date. Cancelled entries are retained for audit.</Help>}
      <div className="food-workflow-row food-screen-only">
        <div><ShieldCheck size={19} /><p>{editable ? 'Record supplies and daily usage. The manager checks each entry before it changes stock.' : manager ? 'Review the clerk’s entries. Approval updates stock and permanently locks the recorded details.' : 'Stock records and approval history are available for review.'}</p></div>
        {editable && missingOpening.length > 0 && <Button variant="secondary" disabled={working} onClick={() => openEntry('opening')}><ClipboardList />Opening count</Button>}
      </div>
      {pending.length > 0 || returned.length > 0 ? <div className="food-queue-bar food-screen-only"><div><strong>{manager ? `${reviewable.length} ready for your review` : `${pending.length} awaiting manager approval`}</strong><span>{returned.length ? `${returned.length} ${returned.length === 1 ? 'entry needs' : 'entries need'} correction` : 'Pending entries are excluded from stock balances.'}</span></div><div className="toolbar-group">{pending.length > 0 && <Button variant="ghost" onClick={() => { setStatus('pending'); setPage(0); }}>View pending <ChevronRight size={16} /></Button>}{returned.length > 0 && <Button variant="ghost" onClick={() => { setStatus('returned'); setPage(0); }}>View corrections <ChevronRight size={16} /></Button>}</div></div> : null}
      <Panel className="food-ledger-panel">
        <div className="panel-header"><div><h2>{scopeTitle}</h2><p>Every restock, issue and approval, with its original date and source reference.</p></div><Badge>{scopedEntries.length} records</Badge></div>
        <div className="toolbar food-filters food-screen-only"><SearchInput value={search} onChange={value => { setSearch(value); setPage(0); }} placeholder="Search references, supplier or recipient" /><div className="toolbar-group"><Select aria-label="Food item" value={itemFilter} onChange={event => { setItemFilter(event.target.value as FoodItem | 'all'); setPage(0); }}><option value="all">All foods</option>{FOOD_ITEMS.map(item => <option key={item} value={item}>{FOOD_LABELS[item]}</option>)}</Select><Select aria-label="Food movement type" value={kindFilter} onChange={event => { setKindFilter(event.target.value as FoodEntryKind | 'all'); setPage(0); }}><option value="all">All movements</option>{Object.entries(FOOD_KIND_LABELS).map(([kind, label]) => <option key={kind} value={kind}>{label}</option>)}</Select><Select aria-label="Food approval status" value={status} onChange={event => { setStatus(event.target.value as FoodEntryStatus | 'all'); setPage(0); }}><option value="all">All statuses</option>{Object.entries(STATUS_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</Select></div></div>
        {shown.length ? <><div className="table-wrap"><table className="data-table food-ledger-table"><thead><tr><th>Date / food</th><th>Movement</th><th className="numeric">Quantity</th><th>Source & details</th><th>Approval</th><th className="food-action-col">Actions</th></tr></thead><tbody>{shown.map(entry => <tr key={entry.id}>
          <td><FoodName item={entry.item} /><small>{prettyDate(entry.date)}</small>{scope === 'drafts' && <small className="weekly-draft-label">Draft · week of {prettyDate(mondayOf(entry.date))}</small>}</td>
          <td><span className={`food-direction ${entry.kind === 'usage' ? 'out' : 'in'}`}>{entry.kind === 'usage' ? <ArrowUpFromLine size={15} /> : <ArrowDownToLine size={15} />}{FOOD_KIND_LABELS[entry.kind]}</span>{entry.totalCost !== undefined && <small>{money(entry.totalCost)} recorded cost</small>}</td>
          <td className="numeric"><strong>{number(entry.quantityKg, 3)} kg</strong></td>
          <td className="food-source-cell"><strong>{entry.source}</strong><small>{entry.supplier || entry.recipient || entry.meal || 'Estate stores'}</small></td>
          <td><FoodStatus status={entry.status} /><small>{entry.status === 'approved' ? entry.approvedByName : entry.status === 'returned' ? entry.reviewedByName : entry.status === 'cancelled' ? entry.cancelledByName : entry.updatedByName || entry.recordedByName}</small></td>
          <td className="food-action-col"><div className="food-row-actions"><Button variant="ghost" disabled={working} onClick={() => openReview(entry)} aria-label={`${canApproveFood(actor, entry) ? 'Review' : 'View'} ${FOOD_LABELS[entry.item]} ${FOOD_KIND_LABELS[entry.kind]} for ${entry.date}`}><Eye size={16} />{canApproveFood(actor, entry) ? 'Review' : 'View'}</Button>{editable && ['pending', 'returned'].includes(entry.status) && <Button variant="ghost" disabled={working} onClick={() => openEntry(entry.kind, entry.item, entry)} aria-label={`Edit ${FOOD_LABELS[entry.item]} entry for ${entry.date}`}><Pencil size={15} />Edit</Button>}</div></td>
        </tr>)}</tbody></table></div><div className="food-pagination food-screen-only"><span>{shownPage * PAGE_SIZE + 1}–{Math.min((shownPage + 1) * PAGE_SIZE, filtered.length)} of {filtered.length} matching entries</span><div><Button variant="ghost" disabled={shownPage === 0} onClick={() => setPage(shownPage - 1)} aria-label="Previous food ledger page"><ChevronLeft size={17} />Previous</Button><Button variant="ghost" disabled={shownPage >= pages - 1} onClick={() => setPage(shownPage + 1)} aria-label="Next food ledger page">Next<ChevronRight size={17} /></Button></div></div></> : <Empty title={scope === 'drafts' ? 'No earlier food drafts in this view' : entries.length ? 'No entries in this view' : 'Start with the food in your store'} description={scope === 'drafts' ? 'Completed entries move to approved history. Choose another earlier week or clear the filters.' : entries.length ? 'Use Earlier drafts for unfinished previous weeks, or Approved history for completed records.' : 'Record the measured opening quantity for each food, then record new supplies and the amounts used each day. Stock starts changing after manager approval.'}>{scope === 'current' && !entries.length && editable && <Button variant="secondary" disabled={working} onClick={() => openEntry('opening')}>Record opening stock</Button>}</Empty>}
      </Panel>
      <p className="food-footer-note food-screen-only"><LockKeyhole size={15} />Approved records stay locked. Restock costs are for stock records; supplier expenses and payments are recorded separately on Expenses.</p>
    </> : tab === 'calculator' ? <FoodCalculator state={state} today={today} actor={actor} dispatch={dispatch} notify={notify} initialDate={calculatorReportDate || (recordId && (state.foodDailyReports || []).find(report => report.id === recordId)?.date)} canRecord={editable} busy={working} /> : <>
      <Panel className="food-report-controls food-screen-only"><div className="panel-header"><div><h2>Choose your reporting period</h2><p>Totals include both the starting and ending dates.</p></div><CalendarRange size={21} /></div><form className="food-range-form" onSubmit={generateReport}><Field label="From date"><Input type="date" min="1900-01-01" max={today} value={draftFrom} onChange={event => setDraftFrom(event.target.value)} required /></Field><Field label="To date"><Input type="date" min={draftFrom || '1900-01-01'} max={today} value={draftTo} onChange={event => setDraftTo(event.target.value)} required /></Field><Button type="submit"><CalendarRange size={17} />Generate report</Button></form><div className="food-range-presets"><span>Quick periods</span><Button variant="ghost" onClick={() => generateReport(undefined, { from: today, to: today })}>Today</Button><Button variant="ghost" onClick={() => generateReport(undefined, { from: mondayOf(today), to: today })}>This week</Button><Button variant="ghost" onClick={() => generateReport(undefined, { from: `${today.slice(0, 7)}-01`, to: today })}>This month</Button></div>{rangeChanged && <p className="food-range-unsaved">Choose Generate report to apply the dates before viewing, exporting or printing.</p>}</Panel>
      {!rangeChanged && <>
      <div className="food-report-heading"><div><div className="eyebrow">APPROVED FOOD USAGE</div><h2>{prettyDate(range.from)} – {prettyDate(range.to)}</h2><p>All quantities in kilograms · Uganda dates · Approved records only</p></div><Badge tone="green"><ShieldCheck size={13} />&nbsp;Approved entries</Badge></div>
      {(report.pendingCount > 0 || report.returnedCount > 0) && <Help tone="warning">This period has <strong>{report.pendingCount} pending</strong> and <strong>{report.returnedCount} returned</strong> records, including daily reports. Totals update after approval.</Help>}
      <div className="food-report-totals">{report.rows.map(row => <div className={`food-report-total food-${row.item}`} key={row.item}><FoodName item={row.item} /><strong>{number(row.usedKg, 3)} <small>kg used</small></strong></div>)}</div>
      <Panel className="food-report-panel"><div className="panel-header"><div><h2>Stock movement summary</h2><p>Starting stock + opening counts + restocks − usage = closing stock.</p></div></div><div className="table-wrap"><table className="data-table food-summary-table"><thead><tr><th>Food</th><th className="numeric">Starting kg</th><th className="numeric">Opening counts kg</th><th className="numeric">Restocked kg</th><th className="numeric">Used kg</th><th className="numeric">Closing kg</th><th className="numeric">Restock cost UGX</th></tr></thead><tbody>{report.rows.map(row => <tr key={row.item}><td><FoodName item={row.item} /></td><td className="numeric">{number(row.openingKg, 3)}</td><td className="numeric">{number(row.openingAddedKg, 3)}</td><td className="numeric">{number(row.restockedKg, 3)}</td><td className="numeric"><strong>{number(row.usedKg, 3)}</strong></td><td className="numeric"><strong>{number(row.closingKg, 3)}</strong></td><td className="numeric">{number(row.restockCost, 0)}</td></tr>)}</tbody></table></div><p className="food-table-note">Starting stock is the balance before {prettyDate(range.from)}. “Opening counts” are first stock counts entered within this period. Restock cost includes only costs entered on approved restocks; it is not a payment total.</p></Panel>
      <Panel className="food-report-panel">
        <div className="panel-header"><div><h2>Expected and actual usage</h2>
          <p>{comparison.days} approved daily {comparison.days === 1 ? 'report' : 'reports'} in this period. Earlier individual issues have no saved estimate and are excluded here.</p>
        </div></div>
        {comparison.days > 0 && <div className="table-wrap"><table className="data-table"><thead><tr><th>Food</th><th className="numeric">Expected kg</th><th className="numeric">Actual kg</th><th className="numeric">Difference kg</th></tr></thead>
          <tbody>{comparison.rows.map(row => <tr key={row.item}><td><FoodName item={row.item}/></td><td className="numeric">{number(row.expected,3)}</td><td className="numeric">{number(row.actual,3)}</td>
            <td className="numeric"><Badge tone={row.difference > 0 ? 'red' : 'neutral'}>{row.difference > 0 ? '+' : ''}{number(row.difference,3)}</Badge></td></tr>)}</tbody></table></div>}
      </Panel>
      <Panel className="food-report-panel"><div className="panel-header"><div><h2>Daily food used</h2><p>{report.daily.length} {report.daily.length === 1 ? 'day with' : 'days with'} approved usage in this period.</p></div><Soup size={20} /></div>{report.daily.length ? <div className="table-wrap"><table className="data-table food-daily-table"><thead><tr><th>Date</th><th className="numeric">Beans kg</th><th className="numeric">Posho kg</th><th className="numeric">Salt kg</th></tr></thead><tbody>{report.daily.map(day => <tr key={day.date}><td>{prettyDate(day.date)}</td><td className="numeric">{number(day.beans, 3)}</td><td className="numeric">{number(day.posho, 3)}</td><td className="numeric">{number(day.salt, 3)}</td></tr>)}</tbody><tfoot><tr><td>Period total</td>{report.rows.map(row => <td key={row.item} className="numeric">{number(row.usedKg, 3)}</td>)}</tr></tfoot></table></div> : <Empty title="No approved usage in this period" description="Usage will appear here after its manager approval. Days without an approved entry are not treated as confirmed zero usage." />}<p className="food-table-note">Only days with approved usage are listed. A missing day means no approved usage was recorded for that day.</p></Panel>
      <p className="food-footer-note">Report prepared from {report.entries.length} approved movements. Export includes the summary, daily usage and the supporting movement details.</p>
      </>}
    </>}

    <Modal open={editorOpen} onClose={() => { if (!working) setEditorOpen(false); }} title={editing ? editing.status === 'returned' ? 'Correct food entry' : 'Edit food entry' : editKind === 'usage' ? 'Record daily food usage' : editKind === 'opening' ? 'Record opening stock' : 'Record food restock'} description="The clerk records the source details. The manager approves them before stock changes.">
      <form onSubmit={saveEntry} key={editing?.id || 'new-food-entry'}>
        {oldEditWeek && <div className="food-form-notice"><Help tone="warning"><strong>Completing an earlier draft · week of {prettyDate(oldEditWeek)}.</strong> Keep its activity date within the original week. Current-week work continues separately.</Help></div>}
        {editing?.reviewNote && <div className="food-form-notice"><Help tone="warning"><strong>Manager’s review:</strong> {editing.reviewNote}</Help></div>}
        {staleEditing && <div className="food-form-notice"><Help tone="warning">This entry has changed. Close this form and reopen its latest details before editing.</Help></div>}
        <fieldset disabled={working || staleEditing} className="food-form-fieldset"><div className="form-grid">
          <Field label="Food *"><Select value={editItem} disabled={editing?.kind === 'usage'} onChange={event => setEditItem(event.target.value as FoodItem)}>{FOOD_ITEMS.map(item => <option key={item} value={item} disabled={!editing && editKind === 'opening' && !formOpening.includes(item)}>{FOOD_LABELS[item]}</option>)}</Select></Field>
          <Field label="Movement *"><Select value={editKind} disabled={editing?.kind === 'usage'} onChange={event => changeKind(event.target.value as FoodEntryKind)}>{Object.entries(FOOD_KIND_LABELS).filter(([kind]) => kind !== 'usage' || editing?.kind === 'usage').map(([kind, label]) => <option key={kind} value={kind} disabled={!editing && kind === 'opening' && formOpening.length === 0}>{label}</option>)}</Select></Field>
          <Field label={`${editKind === 'usage' ? 'Usage' : editKind === 'opening' ? 'Count' : 'Received'} date *`}><Input type="date" name="date" min={oldEditWeek || "1900-01-01"} max={oldEditWeek ? addDays(oldEditWeek, 6) : today} value={entryDate} readOnly={editing?.kind === 'usage'} onChange={event => setEntryDate(event.target.value)} required /></Field>
          <Field label="Quantity (kg) *" hint="Use kilograms, including decimals: 0.5 kg = 500 g."><Input type="number" name="quantityKg" min={editKind === 'opening' ? '0' : '0.001'} max="1000000000" step="0.001" inputMode="decimal" defaultValue={editing?.quantityKg ?? ''} required /></Field>
          <div className="food-form-balance full"><span>Approved {FOOD_LABELS[editItem].toLowerCase()} stock now</span><strong>{number(selectedBalance.balanceKg, 3)} kg</strong><small>{editKind === 'usage' ? 'Usage approval checks that enough approved stock existed on every affected date.' : editKind === 'opening' ? 'Enter the first measured balance once. A verified empty store may be recorded as 0 kg.' : 'New supplies enter the stock balance after manager approval.'}</small></div>
          {editKind === 'restock' && <><Field label="Supplier"><Input name="supplier" maxLength={150} defaultValue={editing?.supplier || ''} placeholder="Supplier or market" /></Field><Field label="Total purchase cost (UGX)" hint="Optional total for this entry; this does not record a cash payment."><Input name="totalCost" type="number" min="0" max="1000000000" step="1" inputMode="numeric" defaultValue={editing?.totalCost ?? ''} placeholder="Amount for this food" /></Field></>}
          {editKind === 'usage' && <><Field label="Issued to"><Input name="recipient" maxLength={150} defaultValue={editing?.recipient || ''} placeholder="Cook, kitchen or recipient" /></Field><Field label="Meal / purpose"><Input name="meal" maxLength={150} defaultValue={editing?.meal || ''} placeholder="For example: workers’ lunch" /></Field><Field label="People served" hint="Optional headcount for this issue."><Input name="peopleServed" type="number" min="0" max="1000000000" step="1" inputMode="numeric" defaultValue={editing?.peopleServed ?? ''} /></Field></>}
          <Field label="Source book / voucher reference *" className="full" hint="Keep a traceable reference to the original record."><Input name="source" maxLength={250} defaultValue={editing?.source || ''} placeholder="For example: Stores book, page 12" required /></Field>
          <Field label="Notes" className="full"><textarea name="notes" className="input" maxLength={2000} defaultValue={editing?.notes || ''} placeholder="Any supporting details about this food entry" /></Field>
        </div></fieldset><div className="form-actions"><Button type="button" variant="secondary" disabled={working} onClick={() => setEditorOpen(false)}>Cancel</Button><Button type="submit" disabled={working || staleEditing}>{working ? 'Saving…' : editing?.status === 'returned' ? 'Resubmit for approval' : editing ? 'Save for approval' : 'Submit for approval'}</Button></div>
      </form>
    </Modal>

    <Modal open={!!reviewing} onClose={closeReview} title={reviewing ? `${FOOD_LABELS[reviewing.item]} · ${FOOD_KIND_LABELS[reviewing.kind]}` : 'Food entry'} description={reviewing ? `${prettyDate(reviewing.date)} · ${reviewing.source}` : undefined}>
      {reviewing && <div className="stack food-review">
        {reviewing.date < currentWeek && <Help tone={['pending', 'returned'].includes(reviewing.status) ? 'warning' : ''}><strong>Original week: {prettyDate(mondayOf(reviewing.date))}.</strong> {['pending', 'returned'].includes(reviewing.status) ? 'This earlier draft remains outside current-week work. Approval applies to its original activity date.' : 'This is a historical record; its original activity date is retained.'}</Help>}
        <div className="food-review-summary"><div><span>Recorded quantity</span><strong>{number(reviewing.quantityKg, 3)} <small>kg</small></strong></div><FoodStatus status={reviewing.status} /></div>
        <dl className="food-detail-grid"><div><dt>Source reference</dt><dd>{reviewing.source}</dd></div><div><dt>Movement date</dt><dd>{prettyDate(reviewing.date)}</dd></div>{reviewing.supplier && <div><dt>Supplier</dt><dd>{reviewing.supplier}</dd></div>}{reviewing.totalCost !== undefined && <div><dt>Recorded purchase cost</dt><dd>{money(reviewing.totalCost)}</dd></div>}{reviewing.recipient && <div><dt>Issued to</dt><dd>{reviewing.recipient}</dd></div>}{reviewing.meal && <div><dt>Meal / purpose</dt><dd>{reviewing.meal}</dd></div>}{reviewing.peopleServed !== undefined && <div><dt>People served</dt><dd>{number(reviewing.peopleServed, 0)}</dd></div>}{reviewing.notes && <div className="full"><dt>Notes</dt><dd className="food-detail-notes">{reviewing.notes}</dd></div>}</dl>
        <div className="food-history"><h3>Record history</h3><div><span>Recorded by {reviewing.recordedByName}</span><small>{timestamp(reviewing.recordedAt)}</small></div>{reviewing.updatedAt && <div><span>Last edited by {reviewing.updatedByName}</span><small>{timestamp(reviewing.updatedAt)}</small></div>}{reviewing.reviewedAt && <div><span>Returned by {reviewing.reviewedByName}</span><small>{timestamp(reviewing.reviewedAt)}</small></div>}{reviewing.approvedAt && <div><span>Approved by {reviewing.approvedByName}</span><small>{timestamp(reviewing.approvedAt)}</small></div>}{reviewing.cancelledAt && <div><span>Cancelled by {reviewing.cancelledByName}</span><small>{timestamp(reviewing.cancelledAt)}</small></div>}</div>
        {reviewing.reviewNote && <Help tone={reviewing.status === 'returned' ? 'warning' : ''}><strong>{reviewing.status === 'cancelled' ? 'Cancellation reason' : 'Manager’s review'}:</strong> {reviewing.reviewNote}</Help>}
        {staleReview ? <Help tone="warning">This entry changed while it was open. Close this window and review its latest details.</Help> : reviewing.status === 'approved' ? <Help><LockKeyhole size={15} /> This approved entry is locked and included in the stock balance.</Help> : reviewing.status === 'cancelled' ? <Help>This entry was cancelled before approval. It is retained in the ledger and does not affect stock.</Help> : manager && !canApproveFood(actor, reviewing) && reviewing.status === 'pending' ? <Help tone="warning">Another manager account must review an entry you recorded or edited.</Help> : null}
        {!staleReview && canApproveFood(actor, reviewing) && !reasonAction && <div className="food-approval-area"><Help>Approval confirms these exact details and changes the stock balance. If anything is incorrect, return the entry to the clerk with a note.</Help><label className="food-confirm"><input type="checkbox" checked={confirmApproval} onChange={event => setConfirmApproval(event.target.checked)} disabled={working} /><span>I checked the quantity, date and source record.</span></label><div className="food-review-actions"><Button variant="secondary" disabled={working} onClick={() => { setReasonAction('return'); setReason(''); }}><RotateCcw size={16} />Return to clerk</Button><Button disabled={working || !confirmApproval} onClick={() => void approveEntry()}><Check size={17} />{working ? 'Approving…' : 'Approve entry'}</Button></div></div>}
        {!staleReview && editable && ['pending', 'returned'].includes(reviewing.status) && !reasonAction && <div className="food-review-actions"><Button variant="danger" disabled={working} onClick={() => { setReasonAction('cancel'); setReason(''); }}><X size={16} />Cancel entry</Button><Button disabled={working} onClick={() => { const entry = reviewing; setReviewing(null); openEntry(entry.kind, entry.item, entry); }}><Pencil size={16} />{reviewing.status === 'returned' ? 'Correct & resubmit' : 'Edit entry'}</Button></div>}
        {reasonAction && <form onSubmit={submitReason}><Field label={`${reasonAction === 'return' ? 'Correction needed' : 'Cancellation reason'} *`}><textarea className="input" maxLength={1000} value={reason} onChange={event => setReason(event.target.value)} placeholder={reasonAction === 'return' ? 'Explain what the clerk needs to check or correct.' : 'Explain why this unapproved entry is being cancelled.'} required disabled={working || staleReview} /></Field><div className="form-actions"><Button type="button" variant="secondary" disabled={working} onClick={() => setReasonAction(null)}>Back</Button><Button type="submit" variant={reasonAction === 'cancel' ? 'danger' : 'primary'} disabled={working || staleReview || !reason.trim()}>{working ? 'Saving…' : reasonAction === 'return' ? 'Return for correction' : 'Confirm cancellation'}</Button></div></form>}
      </div>}
    </Modal>
  </div>;
}
