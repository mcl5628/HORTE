'use client';

import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  Sprout,
  FlaskConical,
  PackagePlus,
  ClipboardCheck,
  Download,
  Printer,
  Pencil,
  CheckCircle2,
  ArrowUpRight,
  AlertTriangle,
  Warehouse,
  Layers3,
} from 'lucide-react';
import { InputPicker } from './input-picker';
import { CROP_LABELS, type Crop, type PageProps, type TeaInputEntry } from '@/lib/types';
import {
  TEA_INPUT_CATEGORIES,
  TEA_INPUT_UNITS,
  teaCanApprove,
  teaCanRecord,
  teaInputSummary,
  duplicateRestock,
  matchingTeaApplications,
  needsRepeatReason,
  inputLedger,
  inputAttendanceIssue,
  staffedInputFields,
  INPUT_FIELDS,
  lowStock,
  teaStockBalances,
  teaStockKey,
  type TeaStockBalance,
} from '@/lib/tea-inputs';
import { addDays, exportCSV, mondayOf, prettyDate, todayKampala } from '@/lib/format';
import { Badge, Button, Empty, Field, Help, Input, Modal, PageHeading, Panel, Select, Stat } from './ui';

type Tab = 'stock' | 'applications' | 'reports';
const kindLabel: Record<TeaInputEntry['kind'], string> = {
  assignment: 'Field assignment',
  opening: 'Opening stock',
  restock: 'Stock received',
  application: 'Field application',
};
const statusLabel: Record<TeaInputEntry['status'], string> = {
  pending: 'Pending approval',
  approved: 'Approved',
  returned: 'Returned',
  cancelled: 'Cancelled',
};
const qty = (value: number) => value.toLocaleString('en-UG', { maximumFractionDigits: 3 });

const fieldNames = (fields: Crop[]) => fields.map((f) => CROP_LABELS[f]).join(', ');
const source = (field?: Crop) => (field === 'coffee' || field === 'hass' ? field : 'teaInput');
function newForm(kind: TeaInputEntry['kind'], date: string) {
  return {
    kind,
    date,
    fields: [] as Crop[],
    field: 'tea' as Crop,
    category: 'Chemical' as TeaInputEntry['category'],
    product: '',
    unit: 'litres' as TeaInputEntry['unit'],
    quantity: '',
    block: '',
    reference: '',
    repeatReason: '',
    supplier: '',
    productBatch: '',
    applicationMethod: '',
    purpose: '',
    areaAcres: '',
    reorderAt: '',
    notes: '',
  };
}
type FormData = ReturnType<typeof newForm>;
function fromEntry(entry: TeaInputEntry): FormData {
  return {
    fields: entry.fields || ['tea'],
    field: entry.field || 'tea',
    kind: entry.kind,
    date: entry.date,
    category: entry.category,
    product: entry.product,
    unit: entry.unit,
    quantity: String(entry.quantity),
    block: entry.block,
    reference: entry.reference,
    repeatReason: entry.repeatReason || '',
    supplier: entry.supplier || '',
    productBatch: entry.productBatch || '',
    applicationMethod: entry.applicationMethod || '',
    purpose: entry.purpose || '',
    areaAcres: entry.areaAcres === undefined ? '' : String(entry.areaAcres),
    reorderAt: entry.reorderAt === undefined ? '' : String(entry.reorderAt),
    notes: entry.notes || '',
  };
}

export function TeaInputsPage({
  state,
  actor,
  dispatch,
  busy,
  notify,
  recordId,
  store = false,
}: PageProps & { store?: boolean }) {
  const today = todayKampala();
  const ledger = useMemo(() => inputLedger(state), [state]);
  const entries = useMemo(() => (store ? ledger : ledger.filter((e) => e.field === 'tea')), [store, ledger]);
  const [crop, setCrop] = useState<Crop | 'all'>('all');
  const [useDate, setUseDate] = useState(today);
  const staffed = useMemo(() => staffedInputFields(state, useDate), [state, useDate]);
  const eligible = staffed.filter(field => store ? crop === 'all' || crop === field : field === 'tea');
  const canUse = !!useDate && useDate <= today && eligible.length > 0;
  const [stockSearch, setStockSearch] = useState('');
  const canRecord = teaCanRecord(actor);
  const manager = actor.roles.includes('manager') && !actor.roles.includes('director');
  const [tab, setTab] = useState<Tab>(store ? 'stock' : 'applications');
  const [editor, setEditor] = useState<TeaInputEntry | 'new' | null>(null);
  const [form, setForm] = useState<FormData>(() => newForm('opening', today));
  const [review, setReview] = useState<TeaInputEntry | null>(null);
  const [reason, setReason] = useState('');
  const [confirmedMatch, setConfirmedMatch] = useState('');
  const [search, setSearch] = useState('');
  const [filterStatus, setFilterStatus] = useState<'all' | TeaInputEntry['status']>('all');
  const [range, setRange] = useState({ from: `${today.slice(0, 7)}-01`, to: today });
  const validRange = !!range.from && !!range.to && range.from <= range.to && range.to <= today;
  const openedRecord = useRef<string | null>(null);
  const currentStock = useMemo(
    () => teaStockBalances(ledger, today).filter((s) => store || s.fields.includes('tea')),
    [ledger, store, today],
  );
  const report = useMemo(
    () => validRange ? teaInputSummary(state, range.from, range.to, store ? undefined : 'tea') : null,
    [state, range, store, validRange],
  );
  const awaiting = entries.filter((e) => e.status === 'pending').length;
  const pendingUse = entries.filter((e) => e.status === 'pending' && e.kind === 'application').length;
  const pagePending = tab === 'applications' ? pendingUse : awaiting - pendingUse;
  const shownStock = currentStock.filter(
    (s) =>
      (crop === 'all' || s.fields.includes(crop)) &&
      (s.product + ' ' + s.category + ' ' + (s.purpose || ''))
        .toLowerCase()
        .includes(stockSearch.toLowerCase().trim()),
  );
  const filtered = entries
    .filter(
      (e) =>
        (tab === 'applications' ? e.kind === 'application' : e.kind !== 'application') &&
        (crop === 'all' ||
          (e.field
            ? e.field === crop
            : (e.fields || currentStock.find((s) => s.key === teaStockKey(e))?.fields || ['tea']).includes(
                crop,
              ))) &&
        (filterStatus === 'all' || e.status === filterStatus) &&
        `${e.date} ${e.category} ${e.product} ${e.block} ${e.reference} ${e.notes || ''}`
          .toLowerCase()
          .includes(search.toLowerCase().trim()),
    )
    .sort((a, b) => b.date.localeCompare(a.date) || b.recordedAt.localeCompare(a.recordedAt));
  const editing = editor !== null && editor !== 'new' ? editor : null;
  const originalWeek = editing && source(editing.field) === 'teaInput' &&
    mondayOf(editing.date) < mondayOf(today) ? mondayOf(editing.date) : undefined;
  const teaEntries = state.teaInputEntries ?? [];
  const candidate = { ...form, quantity: Number(form.quantity) };
  const duplicate = editor ? duplicateRestock(teaEntries, form, editing?.id) : undefined;
  const reviewDuplicate = review?.status === 'pending' ? duplicateRestock(teaEntries, review, review.id) : undefined;
  const matches = editor ? matchingTeaApplications(teaEntries, candidate, editing?.id) : [];
  const explainRepeat = needsRepeatReason(matches, editing ?? undefined, candidate);
  const related = review ? matchingTeaApplications(teaEntries, review, review.id) : [];
  const matchKey = related.length ? JSON.stringify([review?.version, ...related.map(e => e.version)]) : '';
  const missingReason = !!review && !review.repeatReason && needsRepeatReason(related, review);

  useEffect(() => {
    if (!recordId || openedRecord.current === recordId) return;
    const entry = entries.find((e) => e.id === recordId);
    if (entry) {
      setReview(entry);
      setTab(entry.kind === 'application' ? 'applications' : 'stock');
      openedRecord.current = recordId;
    }
  }, [recordId, entries]);

  function start(kind: TeaInputEntry['kind'], entry?: TeaInputEntry, stock?: TeaStockBalance) {
    const blank = newForm(kind, kind === 'application' ? useDate : today);
    if (kind === 'application' && !entry) {
      const field = stock
        ? stock.fields.find(f => eligible.includes(f))
        : eligible.find(f => currentStock.some(s => s.balance > 0 && s.fields.includes(f))) || eligible[0];
      if (!canUse || !field) return;
      blank.field = field;
    }
    setForm(
      entry
        ? fromEntry(entry)
        : stock
          ? { ...blank, product: stock.product, category: stock.category, unit: stock.unit, fields: stock.fields }
          : blank,
    );
    setEditor(entry || 'new');
  }
  function update<K extends keyof FormData>(key: K, value: FormData[K]) {
    setForm((old) => ({ ...old, [key]: value }));
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canRecord || busy || !editor || useIssue) return;
    const existing = editor === 'new' ? null : editor;
    const payload = {
      ...form,
      repeatReason: explainRepeat ? form.repeatReason : undefined,
      quantity: Number(form.quantity),
      areaAcres: form.areaAcres === '' ? undefined : Number(form.areaAcres),
      reorderAt: form.reorderAt === '' ? undefined : Number(form.reorderAt),
      ...(existing ? { id: existing.id, version: existing.version } : {}),
    };
    const route = form.kind === 'application' ? source(form.field) : 'teaInput';
    const data =
      route === 'teaInput'
        ? payload
        : {
            ...payload,
            kind: 'input',
            item: form.product,
            inputCategory: form.category,
            inputMethod: form.applicationMethod,
          };
    if (await dispatch(route + '.save', data)) {
      setTab(form.kind === 'application' ? 'applications' : 'stock');
      setSearch('');
      setStockSearch('');
      setFilterStatus('all');
      setCrop('all');
      setEditor(null);
      notify('Input saved for manager approval.');
    }
  }
  async function reviewAction(kind: 'approve' | 'return' | 'cancel') {
    if (!review || busy) return;
    if (
      await dispatch(`${source(review.field)}.${kind}`, {
        id: review.id,
        version: review.version,
        ...(kind !== 'approve' ? { reason } : matchKey ? { confirmRepeat: confirmedMatch === matchKey } : {}),
      })
    ) {
      setReview(null);
      setReason('');
      notify(kind === 'approve' ? 'Input approved. The store is up to date.' : 'Input record updated.');
    }
  }
  function openReview(entry: TeaInputEntry) {
    setConfirmedMatch('');
    setReason('');
    setReview(entry);
  }
  function exportStock() {
    exportCSV(`horte-input-stock-${today}.csv`, [
      [
        'Category',
        'Product',
        'Intended use',
        'Assigned fields',
        'Unit',
        'Approved receipts',
        'Approved applications',
        'Balance',
        'Low stock threshold',
        'Last movement',
      ],
      ...shownStock.map((s) => [
        s.category,
        s.product,
        s.purpose || '',
        fieldNames(s.fields),
        s.unit,
        s.received,
        s.used,
        s.balance,
        s.reorderAt,
        s.lastMovement,
      ]),
    ]);
  }
  function exportReport() {
    if (!report) return;
    exportCSV(`horte-${store ? 'estate' : 'tea'}-inputs-${range.from}-to-${range.to}.csv`, [
      [
        'Date',
        'Activity',
        'Category',
        'Product',
        'Field',
        'Block',
        'Quantity',
        'Unit',
        'Area acres',
        'Method',
        'Purpose',
        'Supplier',
        'Product batch',
        'Source reference',
        'Recorded by',
        'Approved by',
        'Notes',
        'Repeat explanation',
        'Repeat confirmed by manager',
      ],
      ...report.rows.map((e) => [
        e.date,
        kindLabel[e.kind],
        e.category,
        e.product,
        e.field ? CROP_LABELS[e.field] : e.fields ? fieldNames(e.fields) : '',
        e.block,
        e.kind === 'assignment' ? '' : e.quantity,
        e.unit,
        e.areaAcres ?? '',
        e.applicationMethod || '',
        e.purpose || '',
        e.supplier || '',
        e.productBatch || '',
        e.reference,
        e.recordedByName,
        e.approvedByName || '',
        e.notes || '',
        e.repeatReason || '',
        e.repeatConfirmed ? 'Yes' : '',
      ]),
    ]);
  }
  const apply = form.kind === 'application';
  const useIssue = editor && apply ? inputAttendanceIssue(state, form.field, form.date) : '';
  const reviewIssue = review?.kind === 'application' && review.status === 'pending'
    ? inputAttendanceIssue(state, review.field || 'tea', review.date) : '';
  const assigning = form.kind === 'assignment';
  const restock = form.kind === 'restock';
  const selected = currentStock.find((s) => s.key === teaStockKey(form));
  const fieldsFilter = store && (
    <Field label="Field">
      <Select value={crop} onChange={(e) => setCrop(e.target.value as typeof crop)}>
        <option value="all">All fields</option>
        {INPUT_FIELDS.map((f) => (
          <option key={f} value={f}>
            {CROP_LABELS[f]}
          </option>
        ))}
      </Select>
    </Field>
  );

  return (
    <div className="stack tea-inputs-page">
      <PageHeading
        eyebrow={store ? 'ESTATE STORE' : 'TEA FIELD OPERATIONS'}
        title={store ? 'Store' : 'Tea operations'}
        description={
          store
            ? 'Manage one stock balance for Tea, Coffee and Hass.'
            : 'Record tea applications by block. Manage supplies and field assignments in Store.'
        }
      >
        {canRecord && (
          <div className="tea-inline-actions" style={{ alignItems: 'flex-end' }}>
            {store && (
              <Button variant="secondary" disabled={busy} onClick={() => start('opening')}>
                <PackagePlus size={16} /> Add input
              </Button>
            )}
            <Field label="Use date">
              <Input type="date" max={today} value={useDate} onChange={e => setUseDate(e.target.value)} />
            </Field>
            <Button
              disabled={busy || !canUse}
              onClick={() => start('application')}
            >
              <FlaskConical size={16} /> Record use
            </Button>
          </div>
        )}
      </PageHeading>
      {canRecord && !canUse && <Help tone="warning">
        {!useDate || useDate > today ? 'Choose a use date up to today.'
          : store && crop === 'all'
            ? 'No field casuals are marked present on this date. Check the daily register or choose another use date.'
            : inputAttendanceIssue(state, store && crop !== 'all' ? crop : 'tea', useDate)}
      </Help>}
      {canRecord && store && canUse && staffed.length < INPUT_FIELDS.length && <Help>
        Casual workers are marked present for {staffed.map(f => CROP_LABELS[f]).join(', ')} only. Other fields cannot use inputs on this date.
      </Help>}
      <div className="stat-grid tea-inputs-stats">
        <Stat
          label={store ? 'Stock items' : 'Assigned to Tea'}
          value={currentStock.length}
          note="Approved products by unit"
          icon={<Warehouse size={19} />}
        />
        <Stat
          label="Applications"
          value={report?.applicationCount ?? '—'}
          note="Approved in report period"
          icon={<Sprout size={19} />}
        />
        <Stat
          label="Low or empty"
          value={currentStock.filter(lowStock).length}
          note="At or below reorder level"
          icon={<AlertTriangle size={19} />}
        />
        <Stat
          label="Awaiting approval"
          value={awaiting}
          note="Across all dates"
          icon={<ClipboardCheck size={19} />}
        />
      </div>
      <div className="tabs tea-inputs-tabs tea-screen-only" role="tablist" aria-label="Input sections">
        {store && (
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'stock'}
            className={tab === 'stock' ? 'tab active' : 'tab'}
            onClick={() => setTab('stock')}
          >
            <Warehouse size={16} /> Input stock
            {awaiting > pendingUse && <Badge tone="amber">{awaiting - pendingUse}</Badge>}
          </button>
        )}
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'applications'}
          className={tab === 'applications' ? 'tab active' : 'tab'}
          onClick={() => setTab('applications')}
        >
          <FlaskConical size={16} /> Applications{pendingUse > 0 && <Badge tone="amber">{pendingUse}</Badge>}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'reports'}
          className={tab === 'reports' ? 'tab active' : 'tab'}
          onClick={() => setTab('reports')}
        >
          <Layers3 size={16} /> Reports
        </button>
      </div>
      {store && tab === 'stock' && (
        <Panel className="tea-screen-only">
          <div className="stack tea-inputs-panel">
            <div className="section-heading">
              <div>
                <h2>Stock on hand</h2>
                <span className="muted">Approved through {prettyDate(today)}</span>
              </div>
              <div className="tea-inline-actions">
                {canRecord && !!currentStock.length && (
                  <Button disabled={busy} onClick={() => start('restock')}>
                    <PackagePlus size={16} /> Receive stock
                  </Button>
                )}
                <Button variant="secondary" disabled={!shownStock.length} onClick={exportStock}>
                  <Download size={16} /> Export stock CSV
                </Button>
              </div>
            </div>
            {!currentStock.length ? (
              <Empty
                title="No approved stock yet"
                description="The clerk adds each product with its opening quantity and assigned fields. It becomes available after manager approval."
              />
            ) : (
              <>
                <div className="form-grid">
                  {fieldsFilter}
                  <Field label="Find a product">
                    <Input
                      type="search"
                      placeholder="Name, purpose or category"
                      value={stockSearch}
                      onChange={(e) => setStockSearch(e.target.value)}
                    />
                  </Field>
                </div>
                <div className="table-wrap">
                  <table className="data-table tea-stock-table">
                    <thead>
                      <tr>
                        <th>Product</th>
                        <th>Assigned fields</th>
                        <th className="numeric">Received</th>
                        <th className="numeric">Applied</th>
                        <th className="numeric">On hand</th>
                        {canRecord && <th>Actions</th>}
                      </tr>
                    </thead>
                    <tbody>
                      {shownStock.map((item) => (
                        <tr key={item.key}>
                          <td>
                            <strong>{item.product}</strong>
                            <small>
                              {item.category} · {item.unit}
                            </small>
                            {item.purpose && <small>{item.purpose}</small>}
                          </td>
                          <td>{fieldNames(item.fields)}</td>
                          <td className="numeric">{qty(item.received)}</td>
                          <td className="numeric">{qty(item.used)}</td>
                          <td className="numeric">
                            <strong>
                              {qty(item.balance)} {item.unit}
                            </strong>
                            <small>
                              {item.balance === 0 ? (
                                <Badge tone="red">Empty</Badge>
                              ) : lowStock(item) ? (
                                <Badge tone="amber">Low · reorder at {qty(item.reorderAt)}</Badge>
                              ) : (
                                'Available'
                              )}
                            </small>
                          </td>
                          {canRecord && (
                            <td>
                              <div className="tea-row-actions">
                                <Button variant="secondary" onClick={() => start('assignment', undefined, item)}>
                                  Assign fields
                                </Button>
                                <Button
                                  disabled={busy || !canUse || !item.balance || !item.fields.some(f => eligible.includes(f))}
                                  onClick={() => start('application', undefined, item)}
                                >
                                  Use
                                </Button>
                              </div>
                            </td>
                          )}
                        </tr>
                      ))}
                      {!shownStock.length && (
                        <tr>
                          <td colSpan={canRecord ? 6 : 5}>No products match these filters.</td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
                <p className="muted">
                  Fields share the same balance. Approved use on any crop page reduces it automatically.
                </p>
              </>
            )}
          </div>
        </Panel>
      )}
      {tab === 'applications' && !store && (
        <Panel>
          <div className="stack tea-inputs-panel">
            <div className="section-heading">
              <h2>Available for Tea</h2>
              <span className="muted">Shared balance today</span>
            </div>
            {currentStock.length ? (
              <div className="tea-inputs-product-strip">
                {currentStock.map((stock) => (
                  <span key={stock.key}>
                    <strong>{stock.product}</strong> · {qty(stock.balance)} {stock.unit}
                  </span>
                ))}
              </div>
            ) : (
              <Help>Use Store to add a product or assign it to Tea. A manager approves each change.</Help>
            )}
          </div>
        </Panel>
      )}
      {tab === 'reports' && (
        <div className="stack tea-reports-tab" role="tabpanel">
          <Panel>
            <div className="stack tea-inputs-panel tea-report-panel">
              <div className="tea-screen-only">
                <div className="section-heading">
                  <h2>{store ? 'Estate' : 'Tea'} input report</h2>
                  <span className="muted">Manager-approved records only</span>
                </div>
                <div className="form-grid">
                  <Field label="From date">
                    <Input
                      type="date"
                      max={today}
                      value={range.from}
                      onChange={(e) => setRange({ ...range, from: e.target.value })}
                    />
                  </Field>
                  <Field label="To date">
                    <Input
                      type="date"
                      max={today}
                      value={range.to}
                      onChange={(e) => setRange({ ...range, to: e.target.value })}
                    />
                  </Field>
                </div>
                <div className="tea-inline-actions">
                  <Button variant="secondary" disabled={!report} onClick={exportReport}>
                    <Download size={16} /> Export CSV
                  </Button>
                  <Button variant="secondary" disabled={!report} onClick={() => window.print()}>
                    <Printer size={16} /> Print / Save PDF
                  </Button>
                </div>
              </div>
              {!report ? <Help tone="warning">Choose both dates in order, ending on or before today.</Help> :
              <div className="tea-print-content">
                <div className="tea-report-title">
                  <div>
                    <h2>{store ? 'Estate' : 'Tea'} input usage report</h2>
                    <p>
                      {prettyDate(range.from)} – {prettyDate(range.to)} · Approved entries only
                    </p>
                  </div>
                  <Badge tone="green">{report.rows.length} approved records</Badge>
                </div>
                <div className="tea-report-metrics">
                  {store && (
                    <>
                      <div>
                        <span>Stock receipts</span>
                        <strong>{report.restockCount}</strong>
                      </div>
                      <div>
                        <span>Opening balances</span>
                        <strong>{report.openingCount}</strong>
                      </div>
                    </>
                  )}
                  <div>
                    <span>Field applications</span>
                    <strong>{report.applicationCount}</strong>
                  </div>
                  <div>
                    <span>Stock items at period end</span>
                    <strong>{report.stock.length}</strong>
                  </div>
                </div>
                <h3>Input use by product</h3>
                {!report.usage.length ? (
                  <p className="muted tea-report-empty">
                    No approved field applications within the selected dates.
                  </p>
                ) : (
                  <div className="table-wrap">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Category</th>
                          <th>Product</th>
                          <th>Unit</th>
                          <th className="numeric">Total applied</th>
                          <th className="numeric">Applications</th>
                        </tr>
                      </thead>
                      <tbody>
                        {report.usage.map((u) => (
                          <tr key={`${u.category}-${u.product}-${u.unit}`}>
                            <td>{u.category}</td>
                            <td>
                              <strong>{u.product}</strong>
                            </td>
                            <td>{u.unit}</td>
                            <td className="numeric">{qty(u.quantity)}</td>
                            <td className="numeric">{u.applications}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                <h3>Activity by field and block</h3>
                {!report.blocks.length ? (
                  <p className="muted tea-report-empty">
                    No approved applications by block for this reporting period.
                  </p>
                ) : (
                  <div className="table-wrap">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Field / block</th>
                          <th className="numeric">Applications</th>
                          <th className="numeric">Area recorded (acres)</th>
                          <th>Products used</th>
                        </tr>
                      </thead>
                      <tbody>
                        {report.blocks.map((b) => (
                          <tr key={b.field + b.block}>
                            <td>
                              <strong>
                                {CROP_LABELS[b.field]} · {b.block}
                              </strong>
                            </td>
                            <td className="numeric">{b.applications}</td>
                            <td className="numeric">{qty(b.areaAcres)}</td>
                            <td>
                              {b.products.map((p) => p.name + ' · ' + qty(p.quantity) + ' ' + p.unit).join(', ')}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                <h3>Shared stock across all fields as at {prettyDate(range.to)}</h3>
                <div className="table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Category / product</th>
                        <th>Unit</th>
                        <th className="numeric">Total received</th>
                        <th className="numeric">Total applied</th>
                        <th className="numeric">Balance</th>
                      </tr>
                    </thead>
                    <tbody>
                      {report.stock.length ? (
                        report.stock.map((s) => (
                          <tr key={s.key}>
                            <td>
                              {s.category} · <strong>{s.product}</strong>
                            </td>
                            <td>{s.unit}</td>
                            <td className="numeric">{qty(s.received)}</td>
                            <td className="numeric">{qty(s.used)}</td>
                            <td className="numeric">
                              <strong>{qty(s.balance)}</strong>
                            </td>
                          </tr>
                        ))
                      ) : (
                        <tr>
                          <td colSpan={5}>No approved input stock recorded by this date.</td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
                <p className="muted tea-report-footer">
                  Quantities remain in their recorded units. Record purchases separately under Expenses.
                </p>
              </div>}
            </div>
          </Panel>
        </div>
      )}

      {tab !== 'reports' && (
        <Panel className="tea-ledger-panel tea-screen-only">
          <div className="stack tea-inputs-panel">
            <div className="section-heading">
              <h2>{tab === 'stock' ? 'Receipts and assignments' : 'Field applications'}</h2>
              <span className="muted">
                {filtered.length} matching · {pagePending} awaiting review
              </span>
            </div>
            <div className="form-grid">
              {tab === 'applications' && fieldsFilter}
              <Field label="Approval status">
                <Select
                  value={filterStatus}
                  onChange={(event) => setFilterStatus(event.target.value as typeof filterStatus)}
                >
                  <option value="all">All statuses</option>
                  {(['pending', 'approved', 'returned', 'cancelled'] as const).map((s) => (
                    <option key={s} value={s}>
                      {statusLabel[s]}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Search records">
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Product, block, date or reference"
                />
              </Field>
            </div>
            {!filtered.length ? (
              <Empty
                title="No matching records"
                description={
                  entries.length
                    ? 'Change the search or status filter.'
                    : 'Real stock and application records will appear here after the clerk saves them.'
                }
              />
            ) : (
              <div className="tea-ledger-list">
                {filtered.map((entry) => (
                  <article className="tea-ledger-row" key={entry.id}>
                    <div className="tea-ledger-info">
                      <div className="tea-ledger-name">
                        <strong>
                          {kindLabel[entry.kind]} · {entry.product}
                        </strong>
                        <Badge
                          tone={
                            entry.status === 'approved'
                              ? 'green'
                              : entry.status === 'pending'
                                ? 'amber'
                                : entry.status === 'returned'
                                  ? 'red'
                                  : 'neutral'
                          }
                        >
                          {statusLabel[entry.status]}
                        </Badge>
                      </div>
                      <p className="muted">
                        {prettyDate(entry.date)} · {entry.category}
                        {entry.field
                          ? ` · ${CROP_LABELS[entry.field]} · ${entry.block}`
                          : entry.fields
                            ? ' · ' + fieldNames(entry.fields)
                            : ''}{' '}
                        · Ref: {entry.reference}
                      </p>
                      {entry.kind !== 'assignment' && (
                        <p>
                          <strong>
                            {qty(entry.quantity)} {entry.unit}
                          </strong>{' '}
                          {entry.kind === 'application' ? 'applied' : 'received into store'}
                        </p>
                      )}
                      {entry.status === 'returned' && entry.reviewNote && (
                        <p className="tea-return-note">Returned: {entry.reviewNote}</p>
                      )}
                    </div>
                    <div className="tea-row-actions">
                      {canRecord && ['pending', 'returned'].includes(entry.status) && (
                        <Button variant="secondary" disabled={busy} onClick={() => start(entry.kind, entry)}>
                          <Pencil size={15} /> Edit
                        </Button>
                      )}
                      <Button
                        variant={teaCanApprove(actor, entry) ? 'primary' : 'secondary'}
                        onClick={() => openReview(entry)}
                      >
                        {teaCanApprove(actor, entry) ? <CheckCircle2 size={15} /> : <ArrowUpRight size={15} />}{' '}
                        {teaCanApprove(actor, entry) ? 'Review' : 'Details'}
                      </Button>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </div>
        </Panel>
      )}
      <Modal
        open={editor !== null}
        onClose={() => setEditor(null)}
        title={editing ? 'Edit ' + kindLabel[form.kind] : kindLabel[form.kind]}
        description={
          assigning
            ? 'Select all fields that may use this product. The balance stays the same.'
            : 'The manager reviews this entry before the stock balance changes.'
        }
        wide
      >
        <form className="stack" onSubmit={save}>
          {useIssue && <Help tone="warning">{useIssue}</Help>}
          {(apply || originalWeek) && <Help>{originalWeek
            ? `Keep this correction in the week of ${prettyDate(originalWeek)}. The original date was ${prettyDate(editing!.date)}.`
            : 'Choose the work date first. Available products and quantities follow the assignments and stock for that date.'}</Help>}
          <div className="form-grid">
            <Field label="Date">
              <Input
                type="date"
                required
                min={originalWeek}
                max={originalWeek ? addDays(originalWeek, apply ? 5 : 6) : today}
                value={form.date}
                onChange={(e) => update('date', e.target.value)}
              />
            </Field>
            {apply ? (
              <>
                <Field label="Applied field">
                  <Select
                    disabled={!!editing || !store}
                    value={form.field}
                    onChange={(e) =>
                      setForm((f) => ({
                        ...f,
                        field: e.target.value as Crop,
                        product: selected?.fields.includes(e.target.value as Crop) ? f.product : '',
                        block: '',
                        purpose: '',
                      }))
                    }
                  >
                    {INPUT_FIELDS.map((f) => (
                      <option key={f} value={f}>
                        {CROP_LABELS[f]}
                      </option>
                    ))}
                  </Select>
                </Field>
                <InputPicker
                  state={state}
                  date={form.date}
                  field={form.field}
                  product={form.product}
                  category={form.category}
                  unit={form.unit}
                  quantity={form.quantity}
                  onPick={(s) =>
                    setForm((f) => ({ ...f, category: s.category, product: s.product, unit: s.unit }))
                  }
                />
                <Field label="Block / section">
                  <Input
                    required
                    maxLength={120}
                    value={form.block}
                    onChange={(e) => update('block', e.target.value)}
                    placeholder="Block name or number"
                  />
                </Field>
              </>
            ) : assigning ? (
              <Field label="Product">
                <Input readOnly value={form.product + ' · ' + form.unit} />
              </Field>
            ) : restock ? (
              <Field label="Product to restock">
                <Select
                  required
                  value={selected?.key || ''}
                  onChange={(e) => {
                    const s = currentStock.find((s) => s.key === e.target.value);
                    if (s)
                      setForm((f) => ({
                        ...f,
                        category: s.category,
                        product: s.product,
                        unit: s.unit,
                        fields: s.fields,
                      }));
                  }}
                >
                  <option value="" disabled>
                    Select a product
                  </option>
                  {currentStock.map((s) => (
                    <option key={s.key} value={s.key}>
                      {s.product} · {s.category} · {s.unit}
                    </option>
                  ))}
                </Select>
              </Field>
            ) : (
              <>
                <Field label="Input category">
                  <Select
                    value={form.category}
                    onChange={(e) =>
                      setForm((f) => ({
                        ...f,
                        category: e.target.value as TeaInputEntry['category'],
                        unit: e.target.value === 'Chemical' ? 'litres' : 'kg',
                      }))
                    }
                  >
                    {TEA_INPUT_CATEGORIES.map((c) => (
                      <option key={c}>{c}</option>
                    ))}
                  </Select>
                </Field>
                <Field label="Product name">
                  <Input
                    required
                    maxLength={120}
                    value={form.product}
                    onChange={(e) => update('product', e.target.value)}
                    placeholder="Enter the name on the label"
                  />
                </Field>
                <Field label="Unit">
                  <Select
                    value={form.unit}
                    onChange={(e) => update('unit', e.target.value as TeaInputEntry['unit'])}
                  >
                    {TEA_INPUT_UNITS.map((u) => (
                      <option key={u}>{u}</option>
                    ))}
                  </Select>
                </Field>
              </>
            )}
            {(assigning || form.kind === 'opening') && (
              <fieldset className="full input-assign">
                <legend>Assigned fields</legend>
                {INPUT_FIELDS.map((f) => (
                  <label key={f}>
                    <input
                      type="checkbox"
                      checked={form.fields.includes(f)}
                      onChange={(e) =>
                        update(
                          'fields',
                          e.target.checked ? [...form.fields, f] : form.fields.filter((x) => x !== f),
                        )
                      }
                    />
                    {CROP_LABELS[f]}
                  </label>
                ))}
                <small>Choose one or more fields. They share one stock balance.</small>
              </fieldset>
            )}
            {form.kind === 'opening' && (
              <Field label="Intended use">
                <Input
                  value={form.purpose}
                  onChange={(e) => update('purpose', e.target.value)}
                  placeholder="What is this product used for?"
                  maxLength={240}
                />
              </Field>
            )}
            {!assigning && (
              <Field label={(apply ? 'Amount used' : 'Quantity received') + ' (' + form.unit + ')'}>
                <Input
                  required
                  type="number"
                  min="0.001"
                  max="100000000"
                  step="0.001"
                  value={form.quantity}
                  onChange={(e) => update('quantity', e.target.value)}
                />
              </Field>
            )}
            <Field label="Source reference">
              <Input
                required
                maxLength={150}
                value={form.reference}
                onChange={(e) => update('reference', e.target.value)}
                placeholder="Book, voucher or invoice number"
              />
            </Field>
            {!assigning && (
              <Field label="Product batch / lot">
                <Input
                  maxLength={120}
                  value={form.productBatch}
                  onChange={(e) => update('productBatch', e.target.value)}
                  placeholder="Optional"
                />
              </Field>
            )}
            {apply && (
              <>
                <Field label="Application method">
                  <Input
                    maxLength={120}
                    value={form.applicationMethod}
                    onChange={(e) => update('applicationMethod', e.target.value)}
                  />
                </Field>
                <Field label="Area treated (acres)">
                  <Input
                    type="number"
                    step="0.001"
                    min="0"
                    value={form.areaAcres}
                    onChange={(e) => update('areaAcres', e.target.value)}
                  />
                </Field>
                {form.field === 'tea' && (
                  <Field label="Purpose of application">
                    <Input
                      maxLength={240}
                      value={form.purpose}
                      onChange={(e) => update('purpose', e.target.value)}
                    />
                  </Field>
                )}
              </>
            )}
            {!assigning && (!apply || form.field !== 'tea') && (
              <Field label="Supplier / source">
                <Input
                  maxLength={150}
                  value={form.supplier}
                  onChange={(e) => update('supplier', e.target.value)}
                  placeholder="Optional"
                />
              </Field>
            )}
            {!apply && !assigning && (
              <Field label="Low stock alert at" hint="Use the same unit as the product.">
                <Input
                  type="number"
                  min="0"
                  step="0.001"
                  value={form.reorderAt}
                  onChange={(e) => update('reorderAt', e.target.value)}
                  placeholder={restock ? 'Keep current level' : 'Optional'}
                />
              </Field>
            )}
          </div>
          <Field label="Notes / field observations">
            <textarea
              className="input"
              rows={3}
              maxLength={2000}
              value={form.notes}
              onChange={(e) => update('notes', e.target.value)}
              placeholder="Optional application observations or stock details"
            />
          </Field>
          {duplicate && <Help tone="warning">
            <strong>Receipt already recorded</strong>
            <p>{prettyDate(duplicate.date)} · {qty(duplicate.quantity)} {duplicate.unit} · {statusLabel[duplicate.status]}</p>
            Check the existing receipt. Combine quantities for the same product and batch, or enter the distinct batch shown on the invoice.
          </Help>}
          {matches.length > 0 && <Help tone="warning">
            <strong>Possible duplicate application</strong>
            <p>The same product, date, quantity, block and book reference appear in {matches.length} other {matches.length === 1 ? 'entry' : 'entries'}. Check the field book before saving.</p>
            {matches.map(e => <p key={e.id}>{statusLabel[e.status]} · {e.recordedByName}{e.repeatReason && ` · ${e.repeatReason}`}</p>)}
          </Help>}
          {explainRepeat && <Field label="Why is this a separate application?">
            <textarea className="input" required maxLength={500} rows={2} value={form.repeatReason}
              onChange={e => update('repeatReason', e.target.value)} />
          </Field>}
          <div className="form-actions">
            <Button type="button" variant="secondary" onClick={() => setEditor(null)}>
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={busy || !canRecord || !!useIssue || !!duplicate || (explainRepeat && !form.repeatReason.trim()) || ((assigning || form.kind === 'opening') && !form.fields.length)}
            >
              Save for manager approval
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={review !== null}
        onClose={() => {
          setReview(null);
          setReason('');
        }}
        title="Input record details"
        description="Manager approval locks this entry and updates the store."
        wide
      >
        {review && (
          <div className="stack tea-review-details">
            {reviewIssue && <Help tone="warning">{reviewIssue}</Help>}
            <div className="tea-ledger-name">
              <strong>
                {kindLabel[review.kind]} · {review.product}
              </strong>
              <Badge
                tone={
                  review.status === 'approved'
                    ? 'green'
                    : review.status === 'pending'
                      ? 'amber'
                      : review.status === 'returned'
                        ? 'red'
                        : 'neutral'
                }
              >
                {statusLabel[review.status]}
              </Badge>
            </div>
            {review.kind === 'opening' && review.purpose && <p>Intended use · {review.purpose}</p>}
            {review.fields && <p>Assigned fields · {fieldNames(review.fields)}</p>}
            <p>
              {review.kind !== 'assignment' && (
                <strong>
                  {qty(review.quantity)} {review.unit}
                </strong>
              )}{' '}
              · {review.category} · {prettyDate(review.date)}
            </p>
            <p>
              <strong>Reference:</strong> {review.reference} · <strong>Record ID:</strong> {review.id}
            </p>
            {review.kind === 'application' ? (
              <>
                <p>
                  <strong>{CROP_LABELS[review.field || 'tea']} block</strong> {review.block}
                </p>
                {review.applicationMethod && (
                  <p>
                    <strong>Application method:</strong> {review.applicationMethod}
                  </p>
                )}
                {review.purpose && (
                  <p>
                    <strong>Purpose:</strong> {review.purpose}
                  </p>
                )}
                {review.areaAcres !== undefined && (
                  <p>
                    <strong>Area treated:</strong> {qty(review.areaAcres)} acres
                  </p>
                )}
              </>
            ) : review.kind === 'assignment' ? null : (
              <>
                <p>
                  <strong>Supplier:</strong> {review.supplier || 'Not recorded'}
                </p>
                {review.reorderAt !== undefined && (
                  <p>
                    <strong>Stock alert level:</strong> {qty(review.reorderAt)} {review.unit}
                  </p>
                )}
              </>
            )}
            {review.productBatch && (
              <p>
                <strong>Product batch:</strong> {review.productBatch}
              </p>
            )}
            {review.notes && (
              <p>
                <strong>Notes:</strong> {review.notes}
              </p>
            )}
            {review.reviewNote && <Help>Review note: {review.reviewNote}</Help>}
            {reviewDuplicate && <Help tone="warning">
              This receipt already includes the same product and batch on {prettyDate(reviewDuplicate.date)} ({statusLabel[reviewDuplicate.status]}).
              Return the duplicate for correction or cancellation before approval.
            </Help>}
            {review.repeatReason && <p><strong>Reason for repeat</strong> · {review.repeatReason}</p>}
            {review.repeatConfirmed && <p>Separate application confirmed by {review.approvedByName}.</p>}
            {related.length > 0 && review.status === 'pending' && <Help tone="warning">
              <strong>Possible duplicate application</strong>
              <p>These entries have the same date, product, quantity, block and book reference.</p>
              {related.map(e => <p key={e.id}>{statusLabel[e.status]} · {e.recordedByName}{e.repeatReason && ` · ${e.repeatReason}`}</p>)}
              {manager && teaCanApprove(actor, review) && (missingReason
                ? <p>Return an entry to the clerk to explain the repeat or correct the duplicate.</p>
                : <label><input type="checkbox" checked={confirmedMatch === matchKey}
                    onChange={e => setConfirmedMatch(e.target.checked ? matchKey : '')} /> I checked the field book and confirmed these are separate applications.</label>)}
            </Help>}
            <p className="muted">
              Recorded by {review.recordedByName}
              {review.approvedAt ? ` · Approved by ${review.approvedByName}` : ' · ' + statusLabel[review.status]}
            </p>
            {(manager && teaCanApprove(actor, review)) ||
            (canRecord && ['pending', 'returned'].includes(review.status)) ? (
              <>
                <Field label={manager ? 'Reason required when returning' : 'Reason required to cancel'}>
                  <textarea
                    className="input"
                    rows={2}
                    maxLength={500}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                  />
                </Field>
                <div className="form-actions">
                  {manager && teaCanApprove(actor, review) && (
                    <>
                      <Button
                        variant="secondary"
                        disabled={busy || !reason.trim()}
                        onClick={() => void reviewAction('return')}
                      >
                        Return to clerk
                      </Button>
                      <Button disabled={busy || !!reviewIssue || !!reviewDuplicate || missingReason || (!!matchKey && confirmedMatch !== matchKey)} onClick={() => void reviewAction('approve')}>
                        <CheckCircle2 size={16} /> Approve & lock
                      </Button>
                    </>
                  )}
                  {canRecord && ['pending', 'returned'].includes(review.status) && (
                    <Button
                      variant="danger"
                      disabled={busy || !reason.trim()}
                      onClick={() => void reviewAction('cancel')}
                    >
                      Cancel entry
                    </Button>
                  )}
                </div>
              </>
            ) : null}
            <div className="form-actions">
              <Button
                variant="secondary"
                onClick={() => {
                  setReview(null);
                  setReason('');
                }}
              >
                Close
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
