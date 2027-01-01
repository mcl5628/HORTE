'use client';
import { inputAttendanceIssue } from '@/lib/tea-inputs';
import { analyticsWeek } from '@/lib/analytics';
import { hassStockReport } from '@/lib/crop-stock';
import { ReportingPeriod, type CustomPeriod } from './reporting-period';
import { InputPicker } from './input-picker';

import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  Sprout,
  PackagePlus,
  Scale,
  ShieldCheck,
  Download,
  Pencil,
  CheckCircle2,
  ArrowUpRight,
} from 'lucide-react';
import type { HassEntry, PageProps } from '@/lib/types';
import { HASS_GRADES, HASS_INPUT_UNITS, hassCanApprove, hassCanRecord, hassSummary } from '@/lib/hass';
import { addDays, exportCSV, mondayOf, prettyDate, todayKampala } from '@/lib/format';
import { Badge, Button, Empty, Field, Help, Input, Modal, PageHeading, Panel, Select, Stat } from './ui';

const activityLabels: Record<HassEntry['kind'], string> = { input: 'Farm input', harvest: 'Avocado harvest' };
const statusLabels: Record<HassEntry['status'], string> = {
  pending: 'Pending approval',
  approved: 'Approved',
  returned: 'Returned',
  cancelled: 'Cancelled',
};
const unitLabels: Record<HassEntry['unit'], string> = {
  kg: 'kg',
  litres: 'litres',
  pieces: 'pieces',
  bags: 'bags',
};
const qty = (value: number) => value.toLocaleString('en-UG', { maximumFractionDigits: 3 });

function newForm(kind: HassEntry['kind'], today: string) {
  return {
    kind,
    date: today,
    block: '',
    item: kind === 'harvest' ? 'Hass avocados' : '',
    quantity: '',
    unit: 'kg' as HassEntry['unit'],
    reference: '',
    inputCategory: 'Fertilizer',
    supplier: '',
    productBatch: '',
    applicationMethod: '',
    areaAcres: '',
    grade: 'Mixed / ungraded',
    variety: 'Hass',
    fruitCount: '',
    crates: '',
    destination: '',
    notes: '',
  };
}

type HassForm = ReturnType<typeof newForm>;
function entryForm(entry: HassEntry): HassForm {
  return {
    kind: entry.kind,
    date: entry.date,
    block: entry.block,
    item: entry.item,
    quantity: String(entry.quantity),
    unit: entry.unit,
    reference: entry.reference,
    inputCategory: entry.inputCategory || 'Fertilizer',
    supplier: entry.supplier || '',
    productBatch: entry.productBatch || '',
    applicationMethod: entry.applicationMethod || '',
    areaAcres: entry.areaAcres === undefined ? '' : String(entry.areaAcres),
    grade: entry.grade || 'Mixed / ungraded',
    variety: entry.variety || 'Hass',
    fruitCount: entry.fruitCount === undefined ? '' : String(entry.fruitCount),
    crates: entry.crates === undefined ? '' : String(entry.crates),
    destination: entry.destination || '',
    notes: entry.notes || '',
  };
}

export function HassPage({ state, actor, dispatch, busy, notify, recordId, initialRecordWeek, weekStart }: PageProps) {
  const today = actor.today || todayKampala();
  const entries = state.hassEntries || [];
  const canEdit = hassCanRecord(actor);
  const manager = actor.roles.includes('manager') && !actor.roles.includes('director');

  const [filterKind, setFilterKind] = useState<'all' | HassEntry['kind']>('all');
  const [filterStatus, setFilterStatus] = useState<'all' | HassEntry['status']>('all');
  const [search, setSearch] = useState('');
  const [editor, setEditor] = useState<HassEntry | 'new' | null>(null);
  const [form, setForm] = useState<HassForm>(() => newForm('input', today));
  const [review, setReview] = useState<HassEntry | null>(null);
  const [reason, setReason] = useState('');
  const openedRecord = useRef<string | null>(null);
  const week=analyticsWeek(today,initialRecordWeek ?? weekStart);
  const [custom,setCustom]=useState<CustomPeriod|null>(null);
  const range=custom ?? week;
  const report=useMemo(()=>hassSummary(state,range.from,range.to),[state,range.from,range.to]);
  const stock=useMemo(()=>hassStockReport(state,range.from,range.to),[state,range.from,range.to]);
  const periodEntries=entries.filter(e=>e.date>=range.from && e.date<=range.to);

  useEffect(() => {
    if (!recordId || openedRecord.current === recordId) return;
    const entry = entries.find((item) => item.id === recordId);
    if (entry) {
      setReview(entry);
      openedRecord.current = recordId;
    }
  }, [recordId, entries]);

  const query = search.trim().replace(/\s+/g, ' ').toLowerCase();
  const all = periodEntries
    .filter(
      (e) =>
        (filterKind === 'all' || e.kind === filterKind) && (filterStatus === 'all' || e.status === filterStatus),
    )
    .filter((e) =>
      [e.id, e.date, e.block, e.item, e.reference, e.grade, e.inputCategory, e.productBatch,
        e.supplier, e.applicationMethod, e.variety, e.destination, e.notes]
        .join(' ').replace(/\s+/g, ' ').toLowerCase().includes(query),
    )
    .sort((a, b) => b.date.localeCompare(a.date) || b.recordedAt.localeCompare(a.recordedAt));
  const awaiting = periodEntries.filter((e) => e.status === 'pending').length;

  function open(kind: HassEntry['kind'], entry?: HassEntry) {
    setForm(entry ? entryForm(entry) : newForm(kind, today));
    setEditor(entry || 'new');
  }
  function update<K extends keyof HassForm>(field: K, value: HassForm[K]) {
    setForm((previous) => ({ ...previous, [field]: value }));
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (useIssue) return;
    if (!canEdit || busy || !editor) return;
    const original = editor === 'new' ? null : editor;
    const payload = {
      ...form,
      quantity: Number(form.quantity),
      areaAcres: form.areaAcres === '' ? undefined : Number(form.areaAcres),
      fruitCount: form.fruitCount === '' ? undefined : Number(form.fruitCount),
      crates: form.crates === '' ? undefined : Number(form.crates),
      ...(original ? { id: original.id, version: original.version } : {}),
    };
    if (await dispatch('hass.save', payload)) {
      setEditor(null);
      notify('Hass record saved for manager approval.');
    }
  }
  async function reviewAction(type: 'approve' | 'return' | 'cancel') {
    if (!review || busy) return;
    if (
      await dispatch(`hass.${type}`, {
        id: review.id,
        version: review.version,
        ...(type === 'approve' ? {} : { reason }),
      })
    ) {
      setReview(null);
      setReason('');
      notify(type === 'approve' ? 'Hass record approved and locked.' : 'Hass record updated.');
    }
  }
  function showReview(entry: HassEntry) {
    setReason('');
    setReview(entry);
  }
  function exportReport() {
    exportCSV(`horte-hass-${range.from}-to-${range.to}.csv`, [
      [
        'Date',
        'Activity',
        'Block',
        'Input category / harvest grade',
        'Item',
        'Quantity',
        'Unit',
        'Fruit count',
        'Crates',
        'Supplier / destination',
        'Area (acres)',
        'Source reference',
        'Record ID',
        'Harvest batch ID',
        'Product lot',
        'Application method',
        'Variety',
        'Recorded by',
        'Approved by',
        'Notes',
      ],
      ...report.rows.slice()
        .sort((a, b) => a.date.localeCompare(b.date))
        .map((e) => [
          e.date,
          activityLabels[e.kind],
          e.block,
          e.kind === 'input' ? e.inputCategory || '' : e.grade || '',
          e.item,
          e.quantity,
          e.unit,
          e.fruitCount ?? '',
          e.crates ?? '',
          e.kind === 'input' ? e.supplier || '' : e.destination || '',
          e.areaAcres ?? '',
          e.reference,
          e.id,
          e.kind === 'harvest' ? e.id : '',
          e.productBatch || '',
          e.applicationMethod || '',
          e.variety || '',
          e.recordedByName,
          e.approvedByName || '',
          e.notes || '',
        ]),
        [], ['Stock by grade (kg)',range.from,range.to],['Rejected kg',report.rejectedKg],
        ['Grade','Opening','Harvest','Legacy','Sold','Restored','Closing','Reserved','Available'],
        ...stock.map(r=>[r.grade,r.opening,r.harvest,r.legacy,r.sold,r.restored,r.closing,r.reserved,r.available]),
    ]);
  }
  const todayIssue = canEdit ? inputAttendanceIssue(state, 'hass', today) : '';
  const useIssue = editor && form.kind === 'input' ? inputAttendanceIssue(state, 'hass', form.date) : '';
  const reviewIssue = review?.kind === 'input' && review.status === 'pending'
    ? inputAttendanceIssue(state, 'hass', review.date) : '';
  const editing = editor && editor !== 'new' ? editor : null;
  const earlierWeek = editing && editing.date < mondayOf(today) ? mondayOf(editing.date) : undefined;
  const selectedInputs = HASS_INPUT_UNITS.filter((u) => report.inputTotals[u] > 0);

  return (
    <div className="stack hass-operations-page">
      <PageHeading
        eyebrow="HASS AVOCADO OPERATIONS"
        title="Hass operations"
        description="Log avocado inputs and harvests by block, with traceable source references and manager approvals."
      >
        {canEdit && (
          <Button disabled={busy} onClick={() => open('harvest')}>
            <Sprout size={17} /> Record harvest
          </Button>
        )}
      </PageHeading>

      <ReportingPeriod today={today} week={week} range={custom} setRange={setCustom}/>
      <div className="stat-grid">
        <Stat
          label="Approved harvest"
          value={
            <>
              {qty(report.harvestedKg)} <small>kg</small>
            </>
          }
          note={`${report.harvestBatches} ${report.harvestBatches === 1 ? 'batch' : 'batches'} this period`}
          icon={<Sprout size={18} />}
        />
        <Stat
          label="Input applications"
          value={report.inputs}
          note="Approved entries this period"
          icon={<PackagePlus size={18} />}
        />
        <Stat
          label="Harvest crates"
          value={qty(report.crates)}
          note={`${qty(report.fruits)} fruits, when counted`}
          icon={<Scale size={18} />}
        />
        <Stat
          label="Awaiting approval"
          value={awaiting}
          note="Pending activities this period"
          icon={<ShieldCheck size={18} />}
        />
      </div>
      <Panel>
        <div className="panel-header"><div><h2>Hass stock by grade · kg</h2>
          <p>{qty(report.harvestedKg)} kg harvested · {qty(report.rejectedKg)} kg rejected · {qty(report.harvestedKg-report.rejectedKg)} kg saleable harvest</p></div></div>
        {stock.length>0 && <div className="table-wrap"><table className="data-table" aria-label="Hass stock by grade">
          <thead><tr><th>Grade</th><th>Opening</th><th>Harvest</th>{stock.some(r=>r.legacy>0) && <th>Earlier register</th>}
            <th>Sold</th>{stock.some(r=>r.restored>0) && <th>Restored</th>}<th>Closing</th><th>Reserved</th><th>Available</th></tr></thead>
          <tbody>{stock.map(r=><tr key={r.grade}>
            <td data-label="Grade">{r.grade}</td><td data-label="Opening">{qty(r.opening)}</td>
            <td data-label="Harvest">{qty(r.harvest)}</td>{stock.some(s=>s.legacy>0) && <td data-label="Earlier register">{qty(r.legacy)}</td>}
            <td data-label="Sold">{qty(r.sold)}</td>{stock.some(s=>s.restored>0) && <td data-label="Restored">{qty(r.restored)}</td>}
            <td data-label="Closing">{qty(r.closing)}</td><td data-label="Reserved">{qty(r.reserved)}</td>
            <td data-label="Available"><strong>{qty(r.available)}</strong></td>
          </tr>)}</tbody></table></div>}
        <Help>Rejected fruit is excluded from stock. Pending sales reserve kilograms until the director reviews them. Crates and fruit counts describe the same harvest.</Help>
      </Panel>

      <Panel>
        <div className="stack">
          <div className="section-heading">
            <h2>Record Hass activity</h2>
            <span className="muted">Separate input and harvest records</span>
          </div>
          <div className="heading-actions" style={{ flexWrap: 'wrap' }}>
            <Button type="button" variant="secondary" disabled={!canEdit || busy || !!todayIssue} onClick={() => open('input')}>
              <PackagePlus size={17} /> Add farm input
            </Button>
            <Button type="button" variant="secondary" disabled={!canEdit || busy} onClick={() => open('harvest')}>
              <Sprout size={17} /> Add harvest
            </Button>
          </div>
          {todayIssue && <Help tone="warning">{todayIssue} For an earlier date, use Store.</Help>}
          <Help>
            Choose products assigned to Hass in Store. Manager approval deducts the quantity from shared stock.
            Harvests are recorded separately.
          </Help>
        </div>
      </Panel>

      <Panel>
        <div className="stack">
          <div className="section-heading">
            <h2>Hass activity report</h2>
            <Button type="button" variant="secondary" onClick={exportReport}><Download size={16}/> Export approved CSV</Button>
          </div>
          <div className="hass-summary-strip">
            <div>
              <span>Harvested weight</span>
              <strong>{qty(report.harvestedKg)} kg</strong>
            </div>
            <div>
              <span>Approved input quantities</span>
              <strong>
                {selectedInputs.length
                  ? selectedInputs.map((u) => `${qty(report.inputTotals[u])} ${unitLabels[u]}`).join(' · ')
                  : 'No approved inputs'}
              </strong>
            </div>
            <div>
              <span>Source entries</span>
              <strong>{report.rows.length} approved</strong>
            </div>
          </div>
          {report.blocks.length > 0 && (
            <div className="hass-block-report">
              <h3>Harvest by block</h3>
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Block / garden</th>
                      <th className="numeric">Harvest kg</th>
                      <th className="numeric">Batches</th>
                      <th className="numeric">Crates</th>
                      <th className="numeric">Fruits</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.blocks.map((block) => (
                      <tr key={block.block}>
                        <td>
                          <strong>{block.block}</strong>
                        </td>
                        <td className="numeric">{qty(block.kg)}</td>
                        <td className="numeric">{block.batches}</td>
                        <td className="numeric">{qty(block.crates)}</td>
                        <td className="numeric">{qty(block.fruits)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
          <Help>
            Inputs and harvest weights are not automatically treated as expenses or sales. Record purchases in
            Expenses and confirmed sales in Production & Sales to prevent double counting.
          </Help>
        </div>
      </Panel>

      <Panel>
        <div className="stack">
          <div className="section-heading">
            <h2>Hass activity ledger</h2>
            <span className="muted">{all.length} matching records</span>
          </div>
          <div className="form-grid">
            <Field label="Activity">
              <Select value={filterKind} onChange={(e) => setFilterKind(e.target.value as typeof filterKind)}>
                <option value="all">All activities</option>
                <option value="input">Farm inputs</option>
                <option value="harvest">Harvests</option>
              </Select>
            </Field>
            <Field label="Status">
              <Select
                value={filterStatus}
                onChange={(e) => setFilterStatus(e.target.value as typeof filterStatus)}
              >
                <option value="all">All statuses</option>
                {(['pending', 'approved', 'returned', 'cancelled'] as const).map((s) => (
                  <option key={s} value={s}>
                    {statusLabels[s]}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <Input
            aria-label="Search Hass records"
            placeholder="Search batch ID, lot, block, product, reference or grade"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {!all.length ? (
            <Empty
              title="No Hass entries found"
              description={
                entries.length
                  ? 'Check the reporting period, activity filters or search term.'
                  : 'Use Record harvest or record a farm input to begin.'
              }
            />
          ) : (
            <div className="stack">
              {all.map((entry) => (
                <div className="hass-entry-row" key={entry.id}>
                  <div className="hass-entry-main">
                    <div className="hass-entry-title">
                      <strong>
                        {activityLabels[entry.kind]} · {entry.item}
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
                        {statusLabels[entry.status]}
                      </Badge>
                    </div>
                    <p className="muted">
                      {prettyDate(entry.date)} · {entry.block} · {entry.reference}
                    </p>
                    <p>
                      {qty(entry.quantity)} {unitLabels[entry.unit]}
                      {entry.kind === 'harvest'
                        ? ` · ${entry.grade || 'Ungraded'}`
                        : ` · ${entry.inputCategory || 'Input'}`}
                    </p>
                    <small className="muted">{entry.kind === 'harvest' ? 'Harvest batch' : 'Record ID'} · {entry.id}</small>
                    {entry.productBatch && <small className="muted">Product lot · {entry.productBatch}</small>}
                    {entry.status === 'returned' && entry.reviewNote && (
                      <small className="hass-return-note">Returned: {entry.reviewNote}</small>
                    )}
                  </div>
                  <div className="heading-actions hass-entry-actions">
                    {canEdit && ['pending', 'returned'].includes(entry.status) && (
                      <Button variant="secondary" disabled={busy} onClick={() => open(entry.kind, entry)}>
                        <Pencil size={15} /> Edit
                      </Button>
                    )}
                    <Button
                      variant={manager && hassCanApprove(actor, entry) ? 'primary' : 'secondary'}
                      onClick={() => showReview(entry)}
                    >
                      {manager && hassCanApprove(actor, entry) ? (
                        <CheckCircle2 size={15} />
                      ) : (
                        <ArrowUpRight size={15} />
                      )}
                      {manager && hassCanApprove(actor, entry) ? 'Review' : 'Details'}
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </Panel>

      <Modal
        open={editor !== null}
        onClose={() => setEditor(null)}
        title={editing ? `Edit ${activityLabels[editing.kind]}` : `New ${activityLabels[form.kind]}`}
        description="Save this source-book record for independent manager approval."
        wide
      >
        <form className="stack" onSubmit={save}>
          {useIssue && <Help tone="warning">{useIssue}</Help>}
          <div className="form-grid">
            <Field label="Activity">
              <Select
                disabled={!!editing}
                value={form.kind}
                onChange={(e) => setForm(newForm(e.target.value as HassEntry['kind'], form.date))}
              >
                <option value="input">Farm input</option>
                <option value="harvest">Avocado harvest</option>
              </Select>
            </Field>
            <Field label="Activity date" hint={earlierWeek ? `Keep corrections in the week of ${prettyDate(earlierWeek)}.` : undefined}>
              <Input
                required
                type="date"
                min={earlierWeek}
                max={earlierWeek ? addDays(earlierWeek, 5) : today}
                value={form.date}
                onChange={(e) => update('date', e.target.value)}
              />
            </Field>
            <Field label="Block / garden">
              <Input
                required
                maxLength={120}
                placeholder="e.g. Hass Block A"
                value={form.block}
                onChange={(e) => update('block', e.target.value)}
              />
            </Field>
            {form.kind === 'input' ? (
              <InputPicker
                state={state}
                field="hass"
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
              <Field label="Harvest description">
                <Input
                  required
                  maxLength={120}
                  placeholder="Product or variety"
                  value={form.item}
                  onChange={(e) => update('item', e.target.value)}
                />
              </Field>
            )}
            <Field label={form.kind === 'input' ? 'Quantity applied' : 'Quantity (kg)'}>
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
            <Field label="Unit">
              <Input readOnly value={form.unit} />
            </Field>
            <Field label="Source-book / voucher reference" hint="Give each separate load or application its own book line.">
              <Input
                required
                maxLength={150}
                placeholder="e.g. HASS-BOOK-014"
                value={form.reference}
                onChange={(e) => update('reference', e.target.value)}
              />
            </Field>
            {form.kind === 'input' ? (
              <>
                <Field label="Supplier (optional)">
                  <Input
                    value={form.supplier}
                    maxLength={150}
                    onChange={(e) => update('supplier', e.target.value)}
                  />
                </Field>
                <Field label="Product lot / batch">
                  <Input
                    value={form.productBatch}
                    maxLength={120}
                    onChange={(e) => update('productBatch', e.target.value)}
                  />
                </Field>
                <Field label="Application method">
                  <Input
                    value={form.applicationMethod}
                    maxLength={120}
                    placeholder="e.g. foliar spray"
                    onChange={(e) => update('applicationMethod', e.target.value)}
                  />
                </Field>
                <Field label="Area treated (acres)">
                  <Input
                    type="number"
                    min="0"
                    step="0.001"
                    value={form.areaAcres}
                    onChange={(e) => update('areaAcres', e.target.value)}
                  />
                </Field>
              </>
            ) : (
              <>
                <Field label="Grade">
                  <Select value={form.grade} onChange={(e) => update('grade', e.target.value)}>
                    {HASS_GRADES.map((grade) => (
                      <option value={grade} key={grade}>
                        {grade}
                      </option>
                    ))}
                  </Select>
                  {form.grade==='Rejected' && <small>These kilograms count toward the harvest and cannot be sold.</small>}
                </Field>
                <Field label="Variety">
                  <Input maxLength={80} value={form.variety} onChange={(e) => update('variety', e.target.value)} />
                </Field>
                <Field label="Fruit count (optional)">
                  <Input
                    type="number"
                    min="0"
                    max="100000000"
                    step="1"
                    value={form.fruitCount}
                    onChange={(e) => update('fruitCount', e.target.value)}
                  />
                </Field>
                <Field label="Crates / boxes (optional)">
                  <Input
                    type="number"
                    min="0"
                    max="100000000"
                    step="1"
                    value={form.crates}
                    onChange={(e) => update('crates', e.target.value)}
                  />
                </Field>
                <Field label="Destination / collection point">
                  <Input
                    maxLength={150}
                    value={form.destination}
                    placeholder="e.g. estate packing area"
                    onChange={(e) => update('destination', e.target.value)}
                  />
                </Field>
              </>
            )}
          </div>
          <Field label="Notes">
            <textarea
              className="input"
              maxLength={2000}
              rows={3}
              value={form.notes}
              onChange={(e) => update('notes', e.target.value)}
              placeholder="Field observations, input instructions, weather or source details"
            />
          </Field>
          <div className="form-actions">
            <Button type="button" variant="secondary" onClick={() => setEditor(null)}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || !canEdit || !!useIssue}>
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
        title="Hass activity details"
        description="Approved records are locked. Return pending entries when corrections are needed."
        wide
      >
        {review && (
          <div className="stack hass-review-details">
            <div className="hass-entry-title">
              <strong>
                {activityLabels[review.kind]} · {review.item}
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
                {statusLabels[review.status]}
              </Badge>
            </div>
            <p>
              <strong>
                {qty(review.quantity)} {review.unit}
              </strong>{' '}
              · {prettyDate(review.date)} · {review.block}
            </p>
            <p>
              <strong>Source</strong> {review.reference} · <strong>{review.kind === 'harvest' ? 'Harvest batch' : 'Record ID'}</strong> {review.id}
            </p>
            {review.kind === 'input' ? (
              <>
                <Help>
                  {review.status === 'cancelled' ? 'Cancelled. No stock deducted.'
                    : review.status === 'returned' ? 'Returned for correction. No stock deducted.'
                    : review.stockLinked
                    ? review.status === 'approved'
                      ? 'Deducted from Store.'
                      : 'This quantity leaves the shared store on approval.'
                    : 'Earlier record without a stock link. Edit pending entries to select a product before approval.'}
                </Help>
                <p>
                  <strong>Category:</strong> {review.inputCategory || 'Not stated'}{' '}
                  {review.supplier ? ` · Supplier: ${review.supplier}` : ''}
                </p>
                {review.applicationMethod && (
                  <p>
                    <strong>Method:</strong> {review.applicationMethod}
                  </p>
                )}
                {review.productBatch && (
                  <p>
                    <strong>Product lot:</strong> {review.productBatch}
                  </p>
                )}
                {review.areaAcres !== undefined && (
                  <p>
                    <strong>Area treated:</strong> {qty(review.areaAcres)} acres
                  </p>
                )}
              </>
            ) : (
              <>
                <p>
                  <strong>Grade:</strong> {review.grade || 'Not stated'} · <strong>Variety:</strong>{' '}
                  {review.variety || 'Hass'}
                </p>
                {review.crates !== undefined && (
                  <p>
                    <strong>Crates:</strong> {qty(review.crates)}
                  </p>
                )}
                {review.fruitCount !== undefined && (
                  <p>
                    <strong>Fruits counted:</strong> {qty(review.fruitCount)}
                  </p>
                )}
                {review.destination && (
                  <p>
                    <strong>Destination:</strong> {review.destination}
                  </p>
                )}
              </>
            )}
            {review.notes && (
              <p>
                <strong>Notes:</strong> {review.notes}
              </p>
            )}
            {reviewIssue && <Help tone="warning">{reviewIssue}</Help>}
            {review.reviewNote && <Help>{review.status === 'cancelled' ? 'Cancellation reason' : 'Correction requested'} · {review.reviewNote}</Help>}
            <p className="muted">
              Recorded by {review.recordedByName}
              {review.status === 'approved' ? ` · Approved by ${review.approvedByName || 'manager'}` : ` · ${statusLabels[review.status]}`}.
            </p>
            {(manager && hassCanApprove(actor, review)) ||
            (canEdit && ['pending', 'returned'].includes(review.status)) ? (
              <>
                <Field
                  label={
                    manager
                      ? 'Correction reason (required when returning)'
                      : 'Cancellation reason (required when cancelling)'
                  }
                >
                  <textarea
                    className="input"
                    rows={2}
                    maxLength={500}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                  />
                </Field>
                <div className="form-actions">
                  {manager && hassCanApprove(actor, review) && (
                    <>
                      <Button
                        variant="secondary"
                        disabled={busy || !reason.trim()}
                        onClick={() => void reviewAction('return')}
                      >
                        Return to clerk
                      </Button>
                      <Button disabled={busy || !!reviewIssue} onClick={() => void reviewAction('approve')}>
                        <CheckCircle2 size={16} /> Approve & lock
                      </Button>
                    </>
                  )}
                  {canEdit && ['pending', 'returned'].includes(review.status) && (
                    <Button
                      variant="danger"
                      disabled={busy || !reason.trim()}
                      onClick={() => void reviewAction('cancel')}
                    >
                      Cancel record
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
