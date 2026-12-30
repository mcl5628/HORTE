'use client';
import { inputAttendanceIssue } from '@/lib/tea-inputs';
import { InputPicker } from './input-picker';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Coffee, Leaf, PackagePlus, Sun, Download, ShieldCheck, Pencil, CheckCircle2 } from 'lucide-react';
import type { CoffeeEntry, PageProps } from '@/lib/types';
import { coffeeCanRecord, coffeeCanApprove, coffeeSummary, coffeeBatchBalance } from '@/lib/coffee';
import { addDays, mondayOf, todayKampala, exportCSV, prettyDate } from '@/lib/format';
import { Badge, Button, Empty, Field, Help, Input, Modal, PageHeading, Panel, Select, Stat } from './ui';

const labels: Record<CoffeeEntry['kind'], string> = {
  input: 'Farm inputs',
  harvest: 'Coffee harvest',
  drying: 'After drying',
};
const initial = (kind: CoffeeEntry['kind'], day: string) => ({
  kind,
  date: day,
  item: kind === 'input' ? '' : kind === 'harvest' ? 'Fresh coffee' : 'Dried coffee',
  block: '',
  quantity: '',
  unit: 'kg' as CoffeeEntry['unit'],
  reference: '',
  supplier: '',
  batchId: '',
  inputMethod: '',
  inputCategory: 'Fertilizer',
  productBatch: '',
  harvestForm: 'Fresh cherries',
  dryingMethod: 'Sun-dried',
  areaAcres: '',
  bags: '',
  moisturePct: '',
  storage: '',
  notes: '',
});
const kg = (v: number) => v.toLocaleString('en-US', { maximumFractionDigits: 3 });
export function CoffeePage({ state, actor, dispatch, busy, notify, recordId, initialRecordWeek }: PageProps) {
  const today = todayKampala();
  const entries = state.coffeeEntries || [];
  const canEdit = coffeeCanRecord(actor);
  const manager = actor.roles.includes('manager') && !actor.roles.includes('director');
  const [kind, setKind] = useState<'all' | CoffeeEntry['kind']>('all');
  const [status, setStatus] = useState<'all' | CoffeeEntry['status']>('all');
  const [search, setSearch] = useState('');
  const [editor, setEditor] = useState<CoffeeEntry | null | 'new'>(null);
  const [form, setForm] = useState(initial('input', today));
  const [review, setReview] = useState<CoffeeEntry | null>(null);
  const openedRecord = useRef<string | null>(null);
  useEffect(() => {
    if (!recordId || openedRecord.current === recordId) return;
    const match = (state.coffeeEntries || []).find((e) => e.id === recordId);
    if (match) {
      setReview(match);
      openedRecord.current = recordId;
    }
  }, [recordId, state.coffeeEntries]);
  const [reason, setReason] = useState('');
  const [range, setRange] = useState(actor.roles.includes('director') && initialRecordWeek && initialRecordWeek <= today
    ? { from: initialRecordWeek, to: addDays(initialRecordWeek, 6) < today ? addDays(initialRecordWeek, 6) : today }
    : { from: `${today.slice(0, 7)}-01`, to: today });
  const [dates, setDates] = useState(range);
  const validDates = !!dates.from && !!dates.to && dates.from <= dates.to && dates.to <= today;
  const rangeChanged = dates.from !== range.from || dates.to !== range.to;
  const showReport = validDates && !rangeChanged;
  const report = useMemo(() => coffeeSummary(state, range.from, range.to), [state, range]);
  const inputTotals =
    report.inputTotals.map((t) => kg(t.quantity) + ' ' + t.unit).join(' · ') || 'No approved inputs';
  const approvedHarvests = entries.filter((e) => e.kind === 'harvest' && e.status === 'approved');
  const harvestById = new Map(approvedHarvests.map(row => [row.id, row]));
  const pendingCount = entries.filter((e) => e.status === 'pending').length;
  const all = entries
    .filter(
      (e) =>
        (kind === 'all' || e.kind === kind) &&
        (status === 'all' || e.status === status) &&
        [e.id, e.batchId, e.productBatch, e.date, e.item, e.block, e.reference,
          e.batchId && harvestById.get(e.batchId)?.reference, e.supplier, e.notes].join(' ')
          .toLowerCase()
          .includes(search.trim().toLowerCase()),
    )
    .sort((a, b) => b.date.localeCompare(a.date) || b.recordedAt.localeCompare(a.recordedAt));
  function open(kind: CoffeeEntry['kind'], entry?: CoffeeEntry) {
    setForm(
      entry
        ? {
            kind: entry.kind,
            date: entry.date,
            item: entry.item,
            block: entry.block,
            quantity: String(entry.quantity),
            unit: entry.unit,
            reference: entry.reference,
            supplier: entry.supplier || '',
            batchId: entry.batchId || '',
            inputMethod: entry.inputMethod || '',
            inputCategory: entry.inputCategory || 'Fertilizer',
            productBatch: entry.productBatch || '',
            harvestForm: entry.harvestForm || 'Fresh cherries',
            dryingMethod: entry.dryingMethod || 'Sun-dried',
            areaAcres: entry.areaAcres == null ? '' : String(entry.areaAcres),
            bags: entry.bags == null ? '' : String(entry.bags),
            moisturePct: entry.moisturePct == null ? '' : String(entry.moisturePct),
            storage: entry.storage || '',
            notes: entry.notes || '',
          }
        : initial(kind, today),
    );
    setEditor(entry || 'new');
  }
  const set = (key: keyof typeof form, value: string) => setForm((prev) => ({ ...prev, [key]: value }));
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (useIssue) return;
    const original = editor && editor !== 'new' ? editor : null;
    const payload = {
      ...form,
      block: form.kind === 'drying' ? harvest?.block : form.block,
      quantity: Number(form.quantity),
      areaAcres: form.areaAcres === '' ? undefined : Number(form.areaAcres),
      bags: form.bags === '' ? undefined : Number(form.bags),
      moisturePct: form.moisturePct === '' ? undefined : Number(form.moisturePct),
      ...(original ? { id: original.id, version: original.version } : {}),
    };
    if (await dispatch('coffee.save', payload)) {
      setEditor(null);
      notify('Coffee record sent for manager approval.');
    }
  }
  async function action(type: 'approve' | 'return' | 'cancel') {
    if (!review) return;
    if (
      await dispatch(`coffee.${type}`, {
        id: review.id,
        version: review.version,
        ...(type === 'approve' ? {} : { reason }),
      })
    ) {
      setReview(null);
      setReason('');
      notify(type === 'approve' ? 'Coffee activity approved and locked.' : 'Coffee activity updated.');
    }
  }
  const todayIssue = canEdit ? inputAttendanceIssue(state, 'coffee', today) : '';
  const useIssue = editor && form.kind === 'input' ? inputAttendanceIssue(state, 'coffee', form.date) : '';
  const reviewIssue = review?.kind === 'input' && review.status === 'pending'
    ? inputAttendanceIssue(state, 'coffee', review.date) : '';
  const editing = editor && editor !== 'new' ? editor : null;
  const harvest = harvestById.get(form.batchId);
  const reviewHarvest = review?.batchId ? harvestById.get(review.batchId) : undefined;
  const earlierWeek = editing && editing.date < mondayOf(today) ? mondayOf(editing.date) : undefined;
  return (
    <div className="stack">
      <PageHeading
        eyebrow="COFFEE OPERATIONS"
        title="Coffee"
        description="Trace inputs, harvested coffee and dried output by block and batch. Approved applications reduce shared stock in Store."
      >
        {canEdit && (
          <Button onClick={() => open(todayIssue ? 'harvest' : 'input')}>
            <PackagePlus size={16} /> New record
          </Button>
        )}
      </PageHeading>
      {showReport && <div className="stat-grid">
        <Stat
          label="Harvested this period"
          value={`${kg(report.harvestedKg)} kg`}
          icon={<Leaf size={18} />}
          note="Approved fresh harvests"
        />
        <Stat
          label="Dried this period"
          value={`${kg(report.driedKg)} kg`}
          icon={<Sun size={18} />}
          note="Approved drying results"
        />
        <Stat label="Inputs applied" value={report.inputs} icon={<PackagePlus size={18} />} note={inputTotals} />
        <Stat
          label="Awaiting approval"
          value={pendingCount}
          icon={<ShieldCheck size={18} />}
          note="Across all dates"
        />
      </div>}
      <Panel>
        <div className="stack">
          <div className="section-heading">
            <h2>Record coffee activity</h2>
            <span className="muted">Records stay pending until manager approval.</span>
          </div>
          <div className="heading-actions" style={{ flexWrap: 'wrap' }}>
            {(['input', 'harvest', 'drying'] as const).map((item) => (
              <Button
                key={item}
                type="button"
                variant="secondary"
                disabled={!canEdit || busy || (item === 'input' && !!todayIssue)}
                onClick={() => open(item)}
              >
                {item === 'input' ? (
                  <PackagePlus size={16} />
                ) : item === 'harvest' ? (
                  <Leaf size={16} />
                ) : (
                  <Sun size={16} />
                )}{' '}
                {labels[item]}
              </Button>
            ))}
          </div>
          {todayIssue && <Help tone="warning">{todayIssue} For an earlier date, use Store.</Help>}
          <Help>
            Fresh harvests receive a permanent batch reference. Drying must be linked to an approved harvest. Dry
            weight cannot exceed the corresponding wet harvest quantity, and a batch cannot have multiple active
            drying records.
          </Help>
        </div>
      </Panel>
      <Panel>
        <div className="stack">
          <div className="section-heading">
            <h2>Period totals</h2>
            <span className="muted">{showReport ? `Approved activity · ${prettyDate(range.from)} – ${prettyDate(range.to)}` : 'Choose the reporting period'}</span>
          </div>
          <div className="form-grid">
            <Field label="From">
              <Input
                type="date"
                max={today}
                value={dates.from}
                onChange={(e) => setDates((d) => ({ ...d, from: e.target.value }))}
              />
            </Field>
            <Field label="To">
              <Input
                type="date"
                min={dates.from || undefined}
                max={today}
                value={dates.to}
                onChange={(e) => setDates((d) => ({ ...d, to: e.target.value }))}
              />
            </Field>
          </div>
          <div className="heading-actions">
            <Button
              variant="secondary"
              disabled={!validDates}
              onClick={() => setRange(dates)}
            >
              Generate report
            </Button>
            <Button
              variant="secondary"
              disabled={!showReport}
              onClick={() =>
                exportCSV(`horte-coffee-${range.from}-to-${range.to}.csv`, [
                  ['Date', 'Activity', 'Block', 'Product', 'Quantity', 'Unit', 'Reference', 'Status',
                    'Record ID', 'Harvest batch ID', 'Product lot', 'Input type', 'Application method',
                    'Area (acres)', 'Supplier', 'Harvest form', 'Bags', 'Drying method', 'Moisture (%)',
                    'Storage', 'Original wet kg', 'Recovery (%)'],
                  ...report.rows.map((e) => {
                    const wet = e.batchId && harvestById.get(e.batchId)?.quantity;
                    return [
                      e.date, labels[e.kind], e.block, e.item, e.quantity, e.unit, e.reference, e.status,
                      e.id, e.kind === 'harvest' ? e.id : e.batchId,
                      e.kind === 'input' ? e.productBatch : '', e.kind === 'input' ? e.inputCategory : '',
                      e.inputMethod, e.areaAcres, e.supplier, e.kind === 'harvest' ? e.harvestForm : '',
                      e.bags, e.kind === 'drying' ? e.dryingMethod : '', e.moisturePct, e.storage,
                      wet, wet ? Math.round(1000 * e.quantity / wet) / 10 : '',
                    ];
                  }),
                ])
              }
            >
              <Download size={16} /> Export CSV
            </Button>
          </div>
          {!validDates ? <Help tone="warning">Choose a valid date range ending today or earlier.</Help>
            : rangeChanged ? <Help>Choose Generate report to apply the dates before exporting.</Help>
            : <div className="form-grid">
            <div>
              <strong>Harvest</strong>
              <p>{kg(report.harvestedKg)} kg</p>
            </div>
            <div>
              <strong>Dried</strong>
              <p>{kg(report.driedKg)} kg</p>
            </div>
            <div>
              <strong>Input quantities</strong>
              <p>{inputTotals}</p>
            </div>
            <div>
              <strong>Approved records</strong>
              <p>{report.rows.length}</p>
            </div>
          </div>}
          <Help>
            The harvest and drying totals represent activities dated within the chosen period. The wet-to-dry
            recovery is shown per linked batch rather than dividing unrelated period totals.
          </Help>
        </div>
      </Panel>
      <Panel>
        <div className="stack">
          <div className="section-heading">
            <h2>Coffee activity ledger</h2>
            <span className="muted">{all.length} matching records</span>
          </div>
          <div className="form-grid">
            <Field label="Activity">
              <Select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
                <option value="all">All activities</option>
                {Object.entries(labels).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Status">
              <Select value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
                <option value="all">All statuses</option>
                {['pending', 'approved', 'returned', 'cancelled'].map((x) => (
                  <option key={x} value={x}>
                    {x}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <Input
            aria-label="Find coffee record"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search ID, harvest batch, product lot, block or reference"
          />
          {!all.length ? (
            <Empty
              title="No coffee records"
              description="Use the activity buttons to record your first fertilizer application or harvest."
            />
          ) : (
            <div className="stack">
              {all.map((e) => {
                const paired = e.kind === 'harvest' ? coffeeBatchBalance(entries, e.id) : null;
                return (
                  <div
                    key={e.id}
                    className="record-row"
                    style={{
                      display: 'flex',
                      gap: 14,
                      justifyContent: 'space-between',
                      flexWrap: 'wrap',
                      alignItems: 'center',
                      borderBottom: '1px solid var(--border, #e6e9e7)',
                      padding: '12px 0',
                    }}
                  >
                    <div style={{ flex: '1 1 230px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <strong>
                          {labels[e.kind]} · {e.item}
                        </strong>
                        <Badge
                          tone={
                            e.status === 'approved'
                              ? 'green'
                              : e.status === 'pending'
                                ? 'amber'
                                : e.status === 'returned'
                                  ? 'red'
                                  : 'neutral'
                          }
                        >
                          {e.status}
                        </Badge>
                      </div>
                      <div className="muted">
                        {prettyDate(e.date)} · {e.block} · {e.reference}
                      </div>
                      <div className="muted">
                        {e.kind === 'drying' ? `Harvest batch: ${e.batchId} · ` : ''}
                        {kg(e.quantity)} {e.unit}
                        {paired?.drying
                          ? ` · Dried ${kg(paired.dryKg)} kg (${((paired.dryKg / paired.wetKg) * 100).toFixed(1)}% recovery)`
                          : ''}
                      </div>
                      <small className="muted">ID: {e.id}</small>
                    </div>
                    <div className="heading-actions">
                      {canEdit && ['pending', 'returned'].includes(e.status) && (
                        <Button variant="secondary" onClick={() => open(e.kind, e)}>
                          <Pencil size={15} /> Edit
                        </Button>
                      )}
                      {manager && e.status === 'pending' && (
                        <Button
                          onClick={() => {
                            setReview(e);
                            setReason('');
                          }}
                        >
                          <CheckCircle2 size={15} /> Review
                        </Button>
                      )}
                      {(e.status !== 'pending' || !manager) && (
                        <Button
                          variant="secondary"
                          onClick={() => {
                            setReview(e);
                            setReason('');
                          }}
                        >
                          Details
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </Panel>
      <Modal
        open={editor !== null}
        onClose={() => setEditor(null)}
        title={editing ? `Edit ${labels[editing.kind]}` : `New ${labels[form.kind]}`}
        description="Only the clerk can change an unapproved coffee entry."
        wide
      >
        <form className="stack" onSubmit={submit}>
          {useIssue && <Help tone="warning">{useIssue}</Help>}
          <div className="form-grid">
            <Field label="Activity">
              <Select
                disabled={!!editing}
                value={form.kind}
                onChange={(e) => {
                  const k = e.target.value as CoffeeEntry['kind'];
                  setForm(initial(k, form.date));
                }}
              >
                {Object.entries(labels).map(([key, label]) => (
                  <option value={key} key={key}>
                    {label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Activity date">
              <Input
                required
                type="date"
                min={earlierWeek}
                max={earlierWeek ? addDays(earlierWeek, 5) : today}
                value={form.date}
                onChange={(e) => set('date', e.target.value)}
              />
            </Field>
            <Field label="Block / garden">
              <Input
                required
                readOnly={form.kind === 'drying'}
                value={form.kind === 'drying' ? harvest?.block || '' : form.block}
                onChange={(e) => set('block', e.target.value)}
                placeholder={form.kind === 'drying' ? 'Select a harvest batch below' : 'e.g. Coffee Block A'}
              />
            </Field>{' '}
            {form.kind === 'input' ? (
              <InputPicker
                state={state}
                field="coffee"
                date={form.date}
                category={form.inputCategory}
                product={form.item}
                unit={form.unit}
                quantity={form.quantity}
                onPick={(s) =>
                  setForm((f) => ({ ...f, item: s.product, inputCategory: s.category, unit: s.unit }))
                }
              />
            ) : (
              <Field label="Coffee description">
                <Input
                  required
                  maxLength={120}
                  placeholder="Product or variety"
                  value={form.item}
                  onChange={(e) => set('item', e.target.value)}
                />
              </Field>
            )}
            <Field label={form.kind === 'input' ? 'Quantity applied' : 'Quantity (kg)'}>
              <Input
                required
                type="number"
                min="0.001"
                max={form.kind === 'drying' ? harvest?.quantity : 100000000}
                step="0.001"
                value={form.quantity}
                onChange={(e) => set('quantity', e.target.value)}
              />
            </Field>
            <Field label="Unit">
              <Input readOnly value={form.unit} />
            </Field>
            <Field label="Source-book / voucher reference" hint="Use a separate book line for each distinct load or application.">
              <Input required value={form.reference} onChange={(e) => set('reference', e.target.value)} />
            </Field>
            {form.kind === 'input' && (
              <>
                <Field label="Supplier">
                  <Input value={form.supplier} onChange={(e) => set('supplier', e.target.value)} />
                </Field>
                <Field label="Product batch / lot">
                  <Input value={form.productBatch} onChange={(e) => set('productBatch', e.target.value)} />
                </Field>
                <Field label="Method / application">
                  <Input
                    value={form.inputMethod}
                    onChange={(e) => set('inputMethod', e.target.value)}
                    placeholder="e.g. foliar spray"
                  />
                </Field>
                <Field label="Area treated (acres)">
                  <Input
                    type="number"
                    min="0"
                    step="0.001"
                    value={form.areaAcres}
                    onChange={(e) => set('areaAcres', e.target.value)}
                  />
                </Field>
              </>
            )}
            {form.kind === 'harvest' && (
              <>
                <Field label="Harvest form">
                  <Select value={form.harvestForm} onChange={(e) => set('harvestForm', e.target.value)}>
                    <option value="Fresh cherries">Fresh cherries</option>
                    <option value="Parchment coffee">Parchment coffee</option>
                    <option value="Other">Other</option>
                  </Select>
                </Field>
                <Field label="Bags harvested">
                  <Input
                    type="number"
                    min="0"
                    step="0.001"
                    value={form.bags}
                    onChange={(e) => set('bags', e.target.value)}
                  />
                </Field>
              </>
            )}
            {form.kind === 'drying' && (
              <>
                <Field label="Approved harvest batch">
                  <Select required value={form.batchId} onChange={(e) => set('batchId', e.target.value)}>
                    <option value="">Select a batch</option>
                    {approvedHarvests
                      .filter(
                        (e) =>
                          !entries.some(
                            (d) =>
                              d.kind === 'drying' &&
                              d.batchId === e.id &&
                              d.status !== 'cancelled' &&
                              d.id !== editing?.id,
                          ),
                      )
                      .map((e) => (
                        <option value={e.id} key={e.id}>
                          {e.date} · {e.block} · {kg(e.quantity)} kg · {e.reference} · {e.id}
                        </option>
                      ))}
                  </Select>
                </Field>
                {harvest && (
                  <Help>
                    {harvest.block} · {kg(harvest.quantity)} kg wet
                    {Number(form.quantity) > harvest.quantity ? ' · Dry weight exceeds wet weight' :
                      Number(form.quantity) > 0 && harvest.quantity > 0 && ` · ${(Number(form.quantity) / harvest.quantity * 100).toFixed(1)}% recovery`}
                  </Help>
                )}
                <Field label="Drying method">
                  <Select value={form.dryingMethod} onChange={(e) => set('dryingMethod', e.target.value)}>
                    <option value="Sun-dried">Sun-dried</option>
                    <option value="Mechanical">Mechanical dryer</option>
                    <option value="Other">Other</option>
                  </Select>
                </Field>
                <Field label="Moisture (%)">
                  <Input
                    type="number"
                    min="0"
                    max="100"
                    step="0.001"
                    value={form.moisturePct}
                    onChange={(e) => set('moisturePct', e.target.value)}
                  />
                </Field>
                <Field label="Bags filled">
                  <Input
                    type="number"
                    min="0"
                    step="0.001"
                    value={form.bags}
                    onChange={(e) => set('bags', e.target.value)}
                  />
                </Field>
                <Field label="Storage location">
                  <Input value={form.storage} onChange={(e) => set('storage', e.target.value)} />
                </Field>
              </>
            )}
          </div>
          {earlierWeek && <Help>Keep this correction in the week of {prettyDate(earlierWeek)}.</Help>}
          <Field label="Notes">
            <textarea
              className="input"
              rows={3}
              value={form.notes}
              onChange={(e) => set('notes', e.target.value)}
            />
          </Field>
          <div className="form-actions">
            <Button type="button" variant="secondary" onClick={() => setEditor(null)}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || !canEdit || !!useIssue}>
              Save for approval
            </Button>
          </div>
        </form>
      </Modal>
      <Modal
        open={review !== null}
        onClose={() => setReview(null)}
        title="Coffee activity details"
        description="Manager approval makes the record read-only."
      >
        {review && (
          <div className="stack">
            <p>
              <strong>
                {labels[review.kind]} · {review.item}
              </strong>
            </p>
            <p>
              {prettyDate(review.date)} · {review.block} · {kg(review.quantity)} {review.unit}
            </p>
            <p>Book reference · {review.reference}</p>
            <p>{review.kind === 'harvest' ? 'Harvest batch' : 'Record ID'} · {review.id}</p>
            {review.kind === 'input' && <>
              {review.inputCategory && <p>Input type · {review.inputCategory}</p>}
              {review.productBatch && <p>Product lot · {review.productBatch}</p>}
              {review.inputMethod && <p>Application method · {review.inputMethod}</p>}
              {review.areaAcres != null && <p>Area treated · {kg(review.areaAcres)} acres</p>}
            </>}
            {review.kind === 'harvest' && review.harvestForm && <p>Harvest form · {review.harvestForm}</p>}
            {review.kind !== 'input' && review.bags != null && <p>Bags · {kg(review.bags)}</p>}
            {review.kind === 'drying' && <>
              {review.dryingMethod && <p>Drying method · {review.dryingMethod}</p>}
              <p>Harvest batch · {review.batchId}</p>
              {reviewHarvest && reviewHarvest.quantity > 0 ? <Help>
                {prettyDate(reviewHarvest.date)} · {reviewHarvest.block} · {reviewHarvest.reference}
                <br />{kg(reviewHarvest.quantity)} kg wet · {kg(review.quantity)} kg dry · {(100 * review.quantity / reviewHarvest.quantity).toFixed(1)}% recovery
              </Help> : <Help tone="warning">The approved harvest weight is unavailable.</Help>}
            </>}
            {review.kind === 'input' && (
              <Help>
                {review.status === 'cancelled' ? 'Cancelled. No stock deducted.' : review.stockLinked
                  ? review.status === 'approved'
                    ? 'Deducted from Store.'
                    : 'This quantity leaves the shared store on approval.'
                  : 'Earlier record without a stock link. Edit pending entries to select a product before approval.'}
              </Help>
            )}
            {review.supplier && <p>Supplier: {review.supplier}</p>}
            {review.moisturePct !== undefined && <p>Moisture: {review.moisturePct}%</p>}
            {review.storage && <p>Stored at: {review.storage}</p>}
            {review.notes && <p>Notes: {review.notes}</p>}
            {reviewIssue && <Help tone="warning">{reviewIssue}</Help>}
            {review.reviewNote && <Help>{review.status === 'cancelled' ? 'Cancellation reason' : 'Correction requested'} · {review.reviewNote}</Help>}
            <p className="muted">
              Recorded by {review.recordedByName} · {review.status === 'approved'
                ? `Approved by ${review.approvedByName || 'manager'}`
                : review.status === 'cancelled' ? 'Cancelled'
                : review.status === 'returned' ? 'Returned for correction' : 'Awaiting approval'}.
            </p>
            {((manager && review.status === 'pending') ||
              (canEdit && ['pending', 'returned'].includes(review.status))) && (
              <Field label={manager ? 'Reason (required only when returning)' : 'Cancellation reason'}>
                <textarea className="input" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
              </Field>
            )}
            {manager && review.status === 'pending' && (
              <>
                <div className="form-actions">
                  <Button
                    variant="secondary"
                    disabled={busy || !reason.trim()}
                    onClick={() => void action('return')}
                  >
                    Return to clerk
                  </Button>
                  <Button disabled={busy || !!reviewIssue} onClick={() => void action('approve')}>
                    Approve & lock
                  </Button>
                </div>
              </>
            )}
            {canEdit && ['pending', 'returned'].includes(review.status) && (
              <div className="form-actions">
                <Button variant="danger" disabled={busy || !reason.trim()} onClick={() => void action('cancel')}>
                  Cancel entry (reason required)
                </Button>
              </div>
            )}
            <Button variant="secondary" onClick={() => setReview(null)}>
              Close
            </Button>
          </div>
        )}
      </Modal>
    </div>
  );
}
