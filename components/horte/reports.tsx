'use client';
import Image from 'next/image';
import { useEffect, useState, type ReactNode } from 'react';
import {
  Archive,
  Banknote,
  CalendarDays,
  CircleAlert,
  CookingPot,
  Milk,
  Egg,
  Download,
  Eye,
  Leaf,
  Printer,
  RefreshCw,
  Sprout,
  UsersRound,
  Warehouse,
} from 'lucide-react';
import type { FarmReport } from '@/lib/farm-report';
import { products } from '@/lib/livestock';
import { eggLabel } from '@/lib/eggs';
import { CROP_LABELS, TEAM_LABELS, type EstateState, type Actor } from '@/lib/types';
import { currency, number, prettyDate, todayKampala } from '@/lib/format';
import { Button, Field, Input, Select } from './ui';
import { MonthlyExports } from './management';

type EstateReport = Extract<FarmReport, { scope: 'estate' }>;
type TeamReport = Extract<FarmReport, { scope: 'team' }>;
type Result = { report: FarmReport; revision: number };
const fmt = (x: number) => number(x, 3);
const count = (value: number, one: string, many = one + 's') => fmt(value) + ' ' + (value === 1 ? one : many);
const kg = (x: number) => fmt(x) + ' kg';
const pct = (x: number | null) => (x === null ? '—' : number(x, 1) + '%');
const rangeLabel = (r: FarmReport) =>
  r.from === r.to ? prettyDate(r.from) : prettyDate(r.from) + ' – ' + prettyDate(r.to);
const generated = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', {
    timeZone: 'Africa/Kampala',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }) + ' EAT';
function Section({
  title,
  icon,
  children,
  wide = false,
}: {
  title: string;
  icon: ReactNode;
  children: ReactNode;
  wide?: boolean;
}) {
  return (
    <section className={'farm-section' + (wide ? ' farm-wide' : '')}>
      <h3>
        {icon}
        {title}
      </h3>
      {children}
    </section>
  );
}
function Figures({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="farm-figures">
      {rows.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}
function Table({ headers, rows, label }: { headers: string[]; rows: ReactNode[][]; label: string }) {
  return (
    <div className="farm-scroll" role="region" aria-label={label} tabIndex={0}>
      <table aria-label={label} className={headers.length >= 5 ? 'farm-responsive' : undefined}>
        <thead>
          <tr>
            {headers.map((h) => (
              <th key={h} scope="col">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i}>
              {row.map((v, j) =>
                j === 0 ? (
                  <th key={j} scope="row">
                    {v}
                  </th>
                ) : (
                  <td key={j} data-label={headers[j]}>
                    {v}
                  </td>
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
function Highlights({ items }: { items: [string, string][] }) {
  return (
    <div className="farm-highlights">
      {items.map(([key, v]) => (
        <div key={key}>
          <span>{key}</span>
          <strong>{v}</strong>
        </div>
      ))}
    </div>
  );
}
function LivestockSummary({ l }: { l: EstateReport['livestock'] }) {
  const eggs = l.rows.find(row => row.product === 'eggs')!;
  return <>
    <Section title="Livestock production" icon={<Milk />}>
      <Figures rows={[
        ['Milk collected', fmt(l.milk) + ' L'],
        ['Morning / evening', fmt(l.morning) + ' L / ' + fmt(l.evening) + ' L'],
        ['Eggs collected', eggLabel(l.eggs)],
        ['Eggs available', eggLabel(eggs.available)],
        ['Registered milking cows', fmt(l.milking)],
        ['Registered laying hens', fmt(l.layers)],
      ]}/>
      <p>Animal counts and available eggs are at period end. Total milk includes any entries recorded without a session.</p>
    </Section>
    <Section title="Livestock proceeds · UGX" icon={<Banknote />}>
      <Figures rows={[
        ['Sales in period', currency(l.sales)],
        ['Net buyer collections', currency(l.collected)],
        ['Net received by director', currency(l.handedOver)],
        ['Held by managers at close', currency(l.held)],
        ['Awaiting handover confirmation', currency(l.pendingHandover)],
        ['Still to collect at close', currency(l.due)],
        ['Awaiting payment confirmation', currency(l.awaiting)],
      ]}/>
      <p>Collections and handovers include earlier sales and deduct refunds. Pending handovers remain in manager balances.</p>
    </Section>
    <Section wide title="Livestock stock movements" icon={<Egg />}>
      <Table label="Livestock stock movements"
        headers={['Product', 'Carried in', 'Added', 'Produced', 'Sold', 'Used', 'Lost', 'Closing', 'Reserved', 'Available']}
        rows={l.rows.map(row => [
          products[row.product] + (row.product === 'milk' ? ' (L)' : ''), fmt(row.opening), fmt(row.added),
          fmt(row.produced), fmt(row.sold), fmt(row.used), fmt(row.lost), fmt(row.closing), fmt(row.reserved), fmt(row.available),
        ])}/>
      <p>Egg counts include loose eggs. Additions include opening counts entered during this period. Approved movements determine closing stock. Pending sales, use and losses reserve stock.</p>
    </Section>
    <Section title="Livestock sales · UGX" icon={<Banknote />}>
      <Table label="Livestock sales by product" headers={['Product', 'Sales', 'Confirmed', 'Balance']}
        rows={l.rows.map(row => [products[row.product], currency(row.value), currency(row.received), currency(row.outstanding)])}/>
      <p>Balances include unconfirmed payments on sales from this period.</p>
    </Section>
    <Section wide title="Poultry feed" icon={<Warehouse />}>
      <Table label="Animal feed" headers={['Feed', 'Used', 'Available']}
        rows={l.feed.map(row => [row.name, fmt(row.used), fmt(row.available)])}/>
      {l.feeding.batches.length > 0 && <Table label="Feed by poultry batch" headers={['Batch','Planned kg','Used kg','Eggs collected']}
        rows={l.feeding.batches.map(b => [b.label,fmt(b.expected),fmt(b.actual),fmt(b.eggs)])}/>}
      <p>Approved sessions with rations used {fmt(l.feeding.actual)} kg against {fmt(l.feeding.expected)} kg planned.
        {' '}Variance {fmt(l.feeding.variance)} kg. Expired feed is excluded from available stock.</p>
      <p>Feed consumed {l.feeding.cost == null ? 'includes unpriced stock' : 'cost UGX ' + currency(l.feeding.cost)}.
        {' '}Layers used {fmt(l.feeding.layerKg)} kg for {fmt(l.feeding.eggs)} eggs.
        {' '}{l.feeding.perTray == null ? 'Feed cost per tray unavailable.' : 'Feed cost per tray UGX ' + currency(l.feeding.perTray) + '.'}</p>
    </Section>
  </>;
}
function EstateSummary({ r }: { r: EstateReport }) {
  const { tea: t, workforce: w, coffee, hass, expenses: e, sales: s, payroll: p, inputs } = r;
  const l = r.livestock;
  const pending = [
    ['Expenses', r.pending.expenses],
    ['Food', r.pending.food],
    ['Coffee', r.pending.coffee],
    ['Hass', r.pending.hass],
    ['Livestock', r.pending.livestock],
    ['Store and tea', r.pending.storeAndTea],
  ].filter(([, count]) => count);
  const matched = t.matchedFieldKg > 0;
  const staff = w.staff;
  return (
    <>
      <Highlights
        items={[
          ['Tea dispatched', kg(t.fieldKg)],
          ['Coffee harvested', kg(coffee.harvested)],
          ['Hass harvested', kg(hass.kg)],
          ['Estate sales · UGX', currency(s.recordedTotal + l.sales)],
        ]}
      />
      <div className="farm-grid">
        <Section title="Green leaf reconciliation" icon={<Leaf />}>
          <Figures
            rows={[
              ['Dispatched to factory', kg(t.fieldKg)],
              ['Field weight matched', kg(t.matchedFieldKg)],
              ['Factory weight', matched ? kg(t.factoryKg) : '—'],
              ['Gain / loss', matched ? kg(t.gainKg) + ' / ' + kg(t.lossKg) : '—'],
              [
                'Net difference',
                matched ? (t.varianceKg > 0 ? '+' : '') + kg(t.varianceKg) + ' · ' + pct(t.variancePercent) : '—',
              ],
              ['Awaiting factory figures', kg(t.pendingKg)],
            ]}
          />
          <p>
            {count(t.deliveries, 'delivery', 'deliveries')} · {count(t.receipts, 'receipt')} ·{' '}
            {t.pendingDeliveries} partial or unmatched. Only matched weights affect the difference.
          </p>
        </Section>
        <Section title="Coffee and Hass avocado" icon={<Sprout />}>
          <Figures
            rows={[
              ['Fresh coffee', kg(coffee.harvested)],
              ['Dried coffee', kg(coffee.dried)],
              ['Drying recovery', pct(coffee.recovery)],
              ['Hass harvest', kg(hass.kg)],
              ['Rejected Hass', kg(hass.rejectedKg)],
              ['Saleable Hass harvest', kg(hass.kg-hass.rejectedKg)],
              ['Hass paid directly to director', currency(hass.paidToDirector)],
              ['Hass awaiting director confirmation', currency(hass.pendingPayments)],
              ['Hass batches', fmt(hass.batches)],
              ['Fruit count / crates', fmt(hass.fruits) + ' / ' + fmt(hass.crates)],
            ]}
          />
          <p>
            Approved entries only.{' '}
            {coffee.paired
              ? 'Recovery uses ' + count(coffee.paired, 'matched batch', 'matched batches') + '.'
              : 'No matched drying batches.'}
          </p>
        </Section>
        {r.production.length > 0 && (
          <Section title="Separate production register" icon={<Archive />} wide>
            <p>
              {r.production.map((a) => CROP_LABELS[a.crop] + ' · ' + fmt(a.quantity) + ' ' + a.unit).join('  /  ')}
            </p>
            <p>Shown separately because these entries can overlap the crop reports.</p>
          </Section>
        )}
        <LivestockSummary l={l} />
        <Section wide title="People and attendance" icon={<UsersRound />}>
          <Table
            label="Day-paid attendance"
            headers={['Day-paid team', 'Present', 'Absent', 'Unconfirmed', 'Attendance']}
            rows={[
              ...w.sectors.map((a) => [
                TEAM_LABELS[a.team],
                fmt(a.presentDays),
                fmt(a.absentDays),
                fmt(a.unconfirmedDays),
                pct(a.attendanceRate),
              ]),
              [
                <b key="total">All day-paid teams</b>,
                fmt(w.present),
                fmt(w.absent),
                fmt(w.unconfirmed),
                pct(w.rate),
              ],
            ]}
          />
          <p>
            Worker-days · Pluckers recorded {fmt(w.pluckers)} with leaf and {fmt(w.zero)} with zero kg across{' '}
            {count(w.reports, 'leaf report')}.{' '}
            {t.missingReports > 0 && count(t.missingReports, 'report') + ' outstanding.'}
          </p>
          <p>
            Staff days · {staff.present} present · {staff.absent} absent · {staff.official} official duty ·{' '}
            {staff.leave} leave · {staff.off} off · {staff.no_work} no work.
          </p>
        </Section>
        <Section title="Sales and expenses · UGX" icon={<Banknote />}>
          <Table
            label="Estate sales by sector"
            headers={['Sector', 'Sales', 'Received', 'Balance']}
            rows={[
              ...s.byCrop.map((c) => [
                CROP_LABELS[c.crop],
                currency(c.total),
                currency(c.received),
                currency(c.total - c.received),
              ]),
              ['Livestock', currency(l.sales), currency(l.received), currency(l.sales - l.received)],
              [
                <b key="total">Total</b>,
                currency(s.recordedTotal + l.sales),
                currency(s.receivedTotal + l.received),
                currency(s.outstandingTotal + l.sales - l.received),
              ],
            ]}
          />
          <Figures
            rows={[
              ['Approved expenses', currency(e.approvedAmount)],
              ['Paid / outstanding', currency(e.paidAmount) + ' / ' + currency(e.unpaidAmount)],
            ]}
          />
          <p>Crop sales and expenses reflect the latest payment status. Livestock sales include confirmed payments through the end date.</p>
        </Section>
        <Section title="Casual payroll and cash · UGX" icon={<Banknote />}>
          <Figures
            rows={[
              ['Final wages by work date', currency(p.final)],
              ['Provisional wages', currency(p.provisional)],
              ['Wages paid by payment date', currency(p.paid)],
              ['Cash received', currency(p.received)],
              ['Cash returned', currency(p.returned)],
              ['Closing wage cash', currency(p.held)],
            ]}
          />
          <p>
            Closing cash includes earlier weeks.{' '}
            {p.incomplete
              ? count(p.incomplete, 'incomplete entry', 'incomplete entries') + ' excluded.'
              : 'Provisional wages await final payroll approval.'}
          </p>
        </Section>
        <Section wide title="Food stores · kg" icon={<CookingPot />}>
          <Table
            label="Food store balances"
            headers={['Item', 'Opening', 'Received', 'Used', 'Closing']}
            rows={r.food.map((f) => [f.name, fmt(f.opening), fmt(f.received), fmt(f.used), fmt(f.closing)])}
          />
          <p>Approved movements only. Receipts include initial stock entered during the period.</p>
        </Section>
        <Section wide title="Farm inputs" icon={<Warehouse />}>
          {inputs.rows.length ? (
            <>
              <Table
                label="Input stock by product"
                headers={[
                  'Product and unit',
                  'Opening',
                  'Received',
                  'Tea use',
                  'Coffee use',
                  'Hass use',
                  'Closing',
                ]}
                rows={inputs.rows.map((a) => [
                  <span key="name">
                    {a.product} · {a.unit}
                    <small>{a.category}</small>
                  </span>,
                  fmt(a.broughtForward),
                  fmt(a.received),
                  fmt(a.tea),
                  fmt(a.coffee),
                  fmt(a.hass),
                  <span key="balance" className={a.low ? 'farm-low' : ''}>
                    {fmt(a.closing)}
                    {a.low ? ' · Low' : ''}
                  </span>,
                ])}
              />
              <p>
                {count(inputs.applications, 'approved application')} · {count(inputs.low, 'low or empty item')}.
                Balances are per product and unit.
              </p>
            </>
          ) : (
            <p>No approved input stock by the end of this period.</p>
          )}
        </Section>
        {!!pending.length && (
          <div className="farm-pending farm-wide">
            <CircleAlert size={16} />
            <div>
              <strong>Pending or returned records excluded from totals</strong>
              <span>{pending.map(([label, n]) => label + ' ' + n).join(' · ')}</span>
            </div>
          </div>
        )}
      </div>
    </>
  );
}
function TeamSummary({ r }: { r: TeamReport }) {
  const leaf = r.team === 'tea_pluckers';
  return (
    <>
      <Highlights
        items={
          leaf
            ? [
                ['Leaf reported', kg(r.kg || 0)],
                ['Completed reports', fmt(r.completed || 0)],
                ['Days with leaf', fmt(r.present)],
                ['Zero kg days', fmt(r.absent)],
              ]
            : [
                ['Team', TEAM_LABELS[r.team]],
                ['Present days', fmt(r.present)],
                ['Absent days', fmt(r.absent)],
                ['Attendance', pct(r.present + r.absent ? (100 * r.present) / (r.present + r.absent) : null)],
              ]
        }
      />
      <Section title={TEAM_LABELS[r.team] + ' · daily summary'} icon={<UsersRound />} wide>
        {r.daily.length ? (
          <Table
            label="Team activity"
            headers={
              leaf ? ['Date', 'With leaf', 'Zero kg', 'Reported kg'] : ['Date', 'Present', 'Absent', 'Register']
            }
            rows={r.daily.map((d) =>
              leaf
                ? [
                    prettyDate(d.date),
                    d.pending ? '—' : d.present,
                    d.pending ? '—' : d.absent,
                    d.kg === null ? 'No report' : fmt(d.kg),
                  ]
                : [
                    prettyDate(d.date),
                    d.present,
                    d.absent,
                    d.pending ? 'Unconfirmed' : d.present + d.absent ? 'Counted' : 'No entries',
                  ],
            )}
          />
        ) : (
          <p>No working days in the selected period.</p>
        )}
        <p>
          Counts are worker-days for your assigned team. Sundays are excluded.{' '}
          {leaf
            ? 'Weights come from completed daily leaf reports.'
            : 'Unconfirmed attendance is excluded from the percentage.'}
        </p>
      </Section>
    </>
  );
}
function Exports({ result }: { result: Result }) {
  const [source, setSource] = useState<EstateState | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    async function read() {
      try {
        const response = await fetch('/api/state', { cache: 'no-store', signal: controller.signal });
        const data = (await response.json()) as { actor?: Actor; state?: EstateState; revision?: number };
        if (!response.ok || !data.actor?.roles.some((r) => r !== 'supervisor') || !data.state)
          throw new Error('Sign in with estate-wide access to download details.');
        if (data.revision !== result.revision)
          throw new Error('Records have changed. Refresh the report before downloading.');
        if (!controller.signal.aborted) setSource(data.state);
      } catch (e) {
        if (!controller.signal.aborted) setError(e instanceof Error ? e.message : 'Unable to load downloads.');
      }
    }
    void read();
    return () => controller.abort();
  }, [result]);
  return source ? (
    <MonthlyExports state={source} today={result.report.today} selectedDate={result.report.to} />
  ) : (
    <p role="status">{error || 'Loading downloads…'}</p>
  );
}
const presets = [
  ['today', 'Today'],
  ['week', 'This week'],
  ['month', 'This month'],
  ['previous', 'Last month'],
  ['custom', 'Custom dates'],
];
export function ReportsPage() {
  const [period, setPeriod] = useState('month');
  const [range, setRange] = useState(() => ({ from: todayKampala().slice(0, 7) + '-01', to: todayKampala() }));
  const [query, setQuery] = useState({ params: 'period=month' });
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState('');
  const [downloads, setDownloads] = useState(false);
  const [today, setToday] = useState(todayKampala);
  const [busy, setBusy] = useState(true);
  function load(next: string) {
    setBusy(true);
    setDownloads(false);
    setError('');
    setResult(null);
    const params = new URLSearchParams({ period: next, ...(next === 'custom' ? range : {}) });
    setQuery({ params: params.toString() });
  }
  useEffect(() => {
    const controller = new AbortController();
    async function read() {
      try {
        const response = await fetch('/api/reports?' + query.params, {
          cache: 'no-store',
          signal: controller.signal,
        });
        const data = (await response.json()) as Result & { error?: string };
        if (!response.ok || !data.report) throw new Error(data.error || 'Could not retrieve the farm report.');
        if (!controller.signal.aborted) {
          setResult(data);
          setRange({ from: data.report.from, to: data.report.to });
          setToday(data.report.today);
        }
      } catch (e) {
        if (!controller.signal.aborted)
          setError(e instanceof Error ? e.message : 'Check the connection to the estate PC.');
      } finally {
        if (!controller.signal.aborted) setBusy(false);
      }
    }
    void read();
    return () => controller.abort();
  }, [query]);
  const r = result?.report;
  const custom = period === 'custom';
  const changed = custom && r && (r.from !== range.from || r.to !== range.to);
  const invalid = custom && (!range.from || !range.to || range.from > range.to || range.to > today);
  return (
    <div className="farm-report">
      <div className="farm-controls">
        <div className="farm-top">
          <div>
            <div className="eyebrow">MANAGEMENT</div>
            <h1>Reports</h1>
          </div>
          <div className="farm-tools">
            <span>
              <Eye size={16} /> Read only
            </span>
            <Button disabled={!r || busy || !!changed} onClick={() => window.print()}>
              <Printer size={17} /> Print / Save PDF
            </Button>
          </div>
        </div>
        <div className="farm-filter">
          <Field label="Reporting period">
            <Select
              disabled={busy}
              value={period}
              onChange={(e) => {
                const next = e.target.value;
                setPeriod(next);
                if (next !== 'custom') load(next);
              }}
            >
              {presets.map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </Select>
          </Field>
          {custom && (
            <>
              <Field label="From">
                <Input
                  type="date"
                  min="1900-01-01"
                  max={today}
                  value={range.from}
                  disabled={busy}
                  onChange={(e) => setRange({ ...range, from: e.target.value })}
                />
              </Field>
              <Field label="To">
                <Input
                  type="date"
                  min={range.from}
                  max={today}
                  value={range.to}
                  disabled={busy}
                  onChange={(e) => setRange({ ...range, to: e.target.value })}
                />
              </Field>
            </>
          )}
          <Button variant="secondary" disabled={busy || invalid} onClick={() => load(period)}>
            <RefreshCw size={16} />
            {changed || (!r && custom) ? 'Apply dates' : 'Refresh report'}
          </Button>
          {r && !custom && (
            <span className="farm-period">
              <CalendarDays size={16} />
              {rangeLabel(r)}
            </span>
          )}
        </div>
        {invalid && <p role="alert">Choose a valid date range ending on or before today.</p>}
        {busy && <p role="status">Loading estate records…</p>}
        {error && <p role="alert">{error} Use Refresh report to retry.</p>}
        {changed && !invalid && <p role="status">Apply the new dates to show the updated figures.</p>}
      </div>
      {r && !changed && (
        <article className="farm-paper">
          <header className="farm-mast">
            <Image src="/horte-logo.webp" alt="HORTE" unoptimized width={128} height={71} loading="eager" />
            <div>
              <div className="farm-estate">Hippos of the River Tea Estate</div>
              <h2>{r.scope === 'team' ? TEAM_LABELS[r.team] + ' report' : 'Farm summary'}</h2>
              <p>{rangeLabel(r)}</p>
            </div>
            <div className="farm-loaded">
              Records as of<strong>{generated(r.generatedAt)}</strong>
            </div>
            <Image
              src="/horte-approved-stamp.webp"
              alt="Estate stamp"
              unoptimized
              width={100}
              height={100}
              loading="eager"
              className="farm-seal"
            />
          </header>
          {r.scope === 'estate' ? <EstateSummary r={r} /> : <TeamSummary r={r} />}
          <footer>
            <strong>HORTE · {rangeLabel(r)}</strong>
            <span>Generated {generated(r.generatedAt)}. The estate seal does not confer approval.</span>
          </footer>
        </article>
      )}
      {result && r?.scope === 'estate' && !changed && (
        <div className="farm-downloads">
          <Button variant="secondary" aria-expanded={downloads} onClick={() => setDownloads(!downloads)}>
            <Download size={17} />
            {downloads ? 'Hide monthly CSV downloads' : 'Monthly CSV downloads'}
          </Button>
          {downloads && <Exports result={result} />}
        </div>
      )}
    </div>
  );
}
