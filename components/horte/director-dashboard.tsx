'use client';

import { useMemo, useState, type ReactNode } from 'react';
import { ArrowUpRight, Banknote, Bell, CalendarDays, ChevronRight, CircleCheck, Clock3, Leaf, Printer, ReceiptText, UsersRound } from 'lucide-react';
import { Pie, PieChart, Tooltip } from 'recharts';
import type { AttentionTarget } from '@/lib/attention';
import { directorDashboard, type DirectorReport } from '@/lib/director-dashboard';
import { currency, money, number, prettyDate, todayKampala, weekLabel } from '@/lib/format';
import { workDayLabel } from '@/lib/overview';
import { TEAM_LABELS, type PageProps, type Team } from '@/lib/types';
import { Badge, Button, PageHeading, Panel } from './ui';
import { ReconciliationSummary } from './payroll-reconciliation';
import { DIRECT_TRANSFER, totalSent } from '@/lib/mobile-money';
import { PlanSummary } from './weekly-plans';
import { coffeeLedger } from '@/lib/coffee-sales';
import { livestockSummary } from '@/lib/livestock';
import { animalRegister } from '@/lib/animals';

type Navigate = (view: string, target?: AttentionTarget) => void;
type DashboardProps = Pick<PageProps, 'state' | 'actor' | 'weekStart' | 'setWeekStart'> & {
  picker: ReactNode; onNavigate: Navigate;
};
const kg = (n: number) => number(n, 3) + ' kg';
const stamp = (value: string) => new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Kampala', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
}).format(new Date(value));

function Item({ label, value, emphasis = false }: { label: string; value: string; emphasis?: boolean }) {
  return <div className={emphasis ? 'director-line strong' : 'director-line'}><span>{label}</span><strong>{value}</strong></div>;
}

function WatchList({ report: r, weekStart, open }: { report: DirectorReport; weekStart: string; open: Navigate }) {
  const alerts: { label: string; detail: string; view: string; target?: AttentionTarget }[] = [];
  const count = r.cash.latestCount;
  if (count?.difference) alerts.push({
    label: 'Cash count difference', detail: money(Math.abs(count.difference)) + (count.difference < 0 ? ' short' : ' over') + ' · ' + workDayLabel(count.date),
    view: 'payroll', target: { payrollTab: 'cash' },
  });
  for (const t of r.directPending) {
    const gross = totalSent(t);
    alerts.push({
      label: t.report ? 'Direct transfer discrepancy' : 'Direct transfer awaiting acknowledgement',
      detail: t.reference + ' · ' + money(gross) + ' sent' + (t.report
        ? ' · ' + money(t.report.amount) + ' reported · ' + money(Math.abs(gross - t.report.amount)) +
          (gross > t.report.amount ? ' short' : ' over') : ' to ' + t.managerName),
      view: 'payroll', target: { payrollTab: 'transfers', recordId: t.id },
    });
  }
  for (const request of r.requests) {
    if (request.payrollSupplement && request.funding.remaining) alerts.push({
      label: 'Supplementary payroll request',
      detail: money(request.funding.remaining) + ' still to send · ' + number(request.payrollSupplement.plannedKg, 3)
        + ' kg planned · ' + number(request.payrollSupplement.actualKg, 3) + ' kg weighed',
      view: 'payroll', target: { payrollTab: 'transfers', recordId: request.id },
    });
    if (request.funding.disputed) alerts.push({ label: 'Mobile Money discrepancy', detail: money(request.funding.disputed) + ' of funding under review',
      view: 'payroll', target: { payrollTab: 'transfers', recordId: request.id } });
    if (request.funding.pending) alerts.push({ label: 'Awaiting manager acknowledgement', detail: money(request.funding.pending) + ' in funding pending',
      view: 'payroll', target: { payrollTab: 'transfers', recordId: request.id } });
  }
  if (r.wageExcess) alerts.push({
    label: 'Review additional wage funds', detail: money(r.wageExcess) + ' above the wage plan, including pending transfers',
    view: 'payroll', target: { payrollTab: 'transfers' },
  });
  if (r.planUncovered && !r.mobile.pending && !r.mobile.disputed) alerts.push({
    label: 'Wage funding pending', detail: money(r.planUncovered) + ' of planned wages still to cover',
    view: 'payroll', target: { payrollTab: 'cash' },
  });
  if (r.wageBalance !== null && r.wageBalance < 0) alerts.push({
    label: 'Wage cash shortfall', detail: money(-r.wageBalance) + ' needed in physical cash' + (r.mobile.balance ? ' · ' + money(r.mobile.balance) + ' in Mobile Money' : ''),
    view: 'payroll', target: { payrollTab: 'cash' },
  });
  if (r.approved && r.cash.owed) alerts.push({
    label: 'Workers awaiting payment', detail: money(r.cash.owed) + ' unpaid', view: 'payroll', target: { payrollTab: 'payments' },
  });
  if (r.payrollDue) alerts.push({ label: 'Payroll awaiting approval', detail: 'Review recorded wages', view: 'payroll', target: { payrollTab: 'weekly' } });
  if (r.pendingReceipts) alerts.push({
    label: 'Factory receipts pending', detail: kg(r.tea.pendingKg) + ' of field leaf unmatched', view: 'tea',
  });
  if (r.pendingReports) alerts.push({
    label: 'Daily leaf reports pending', detail: String(r.pendingReports) + ' outstanding', view: 'register', target: { registerSection: 'tea_pluckers' },
  });
  if (r.expenses.awaitingCount) alerts.push({
    label: 'Expenses awaiting approval', detail: r.expenses.awaitingCount + ' awaiting manager review', view: 'expenses',
  });
  for (const item of r.stock) alerts.push({ label: item.title, detail: item.actionLabel, view: item.view, target: item.target });
  return <Panel className="director-card director-watch">
    <div className="director-head"><h2><Bell size={18}/>Needs attention</h2><Badge tone={alerts.length ? 'amber' : 'green'}>{alerts.length} open</Badge></div>
    {!alerts.length && <p className="director-clear"><CircleCheck size={19}/>No outstanding alerts for this week.</p>}
    <div className="director-watch-items">
      {alerts.map((alert, i) => <button key={i} onClick={() => open(alert.view, { weekStart, ...alert.target })}>
        <span><strong>{alert.label}</strong><small>{alert.detail}</small></span><ChevronRight size={17}/>
      </button>)}
    </div>
    {!!r.earlier.length && <details className="director-earlier">
      <summary>Earlier unpaid wages · {money(r.earlier.reduce((sum, w) => sum + w.owed, 0))}</summary>
      {r.earlier.map(w => <button key={w.start} onClick={() => open('payroll', { weekStart: w.start, payrollTab: 'payments' })}>
        <span>{weekLabel(w.start)}</span><strong>{money(w.owed)}</strong><ChevronRight size={16}/>
      </button>)}
    </details>}
  </Panel>;
}

const chartOptions = { kg: 'Green leaf', attendance: 'Turnout', wages: 'Wages' };
type Metric = keyof typeof chartOptions;
function DailyActivity({ report: r, open }: { report: DirectorReport; open: Navigate }) {
  const [metric, setMetric] = useState<Metric>('kg');
  const data = r.dayRows.map(d => ({ ...d, value: metric === 'attendance' && !d.eligible ? null : d[metric] }));
  const max = Math.max(1, ...data.map(d => d.value ?? 0));
  return <Panel className="director-card">
    <div className="director-head"><h2>Daily work</h2>
      <div className="director-switch" role="group" aria-label="Chart measure">
        {(Object.keys(chartOptions) as Metric[]).map(key => <button key={key} aria-pressed={metric === key}
          onClick={() => setMetric(key)}>{chartOptions[key]}</button>)}
      </div>
    </div>
    <div className="director-chart">
      {!data.length && <p>No working days scheduled.</p>}
      {data.map(d => {
        const value = d.value === null ? '—' : metric === 'attendance' ? d.attendance + ' / ' + d.eligible : number(d.value, 3);
        return <div key={d.date} className="director-bar">
          <strong>{value}{metric === 'wages' && d.value !== null && d.incomplete && '*'}</strong>
          <div><i style={{ height: (d.value ?? 0) / max * 100 + '%' }}/></div>
          <span>{d.day}</span>
        </div>;
      })}
    </div>
    <p className="director-note">{metric === 'kg' ? 'Recorded field kilograms' : metric === 'attendance' ? 'Day-paid casuals present / eligible' :
      r.approved ? 'Approved earnings in UGX' : 'Recorded earnings in UGX · provisional'} · A dash means no entry.</p>
    {metric === 'wages' && data.some(d => d.incomplete && d.value !== null) &&
      <p className="director-note">* Partial earnings. Some attendance, weights or rates are missing.</p>}
    <Item label="Casual worker-days" value={currency(r.workforce.presentDays)}/>
    <Item label="Plucker-days with leaf" value={currency(r.workforce.pluckersWorkedDays)}/>
    <Item label="Staff days present" value={currency(r.workforce.staffPresentDays)}/>
    <Button variant="ghost" onClick={() => open('analytics', { weekStart: r.weekStart })}>Estate analytics <ArrowUpRight/></Button>
  </Panel>;
}

const sectorColors: Record<Team, string> = {
  tea_pluckers: '#226448', tea_casuals: '#32829b', coffee: '#be7430', hass: '#91b645',
};

function WeeklyWorkers({ report }: { report: DirectorReport }) {
  const { workerTotal, workerSectors } = report;
  const sectors = workerSectors.map(({ team, count }) => ({
    team, count, name: TEAM_LABELS[team], fill: sectorColors[team],
  }));
  return <Panel className="director-card">
    <div className="director-head">
      <h2><UsersRound size={19}/>Weekly workers by sector</h2>
      <Badge tone={workerTotal ? 'green' : 'neutral'}>{number(workerTotal)} {workerTotal === 1 ? 'worker' : 'workers'}</Badge>
    </div>
    {workerTotal === 0 ? <p className="director-note">No workers recruited for this week.</p> :
      <div className="director-roster">
        <PieChart width={204} height={204} title="Weekly workers by sector">
          <Pie data={sectors.filter(s => s.count > 0)} dataKey="count" nameKey="name"
            outerRadius="100%" startAngle={90} endAngle={-270} stroke="#fff" strokeWidth={2} isAnimationActive={false}/>
          <Tooltip formatter={value => number(Number(value)) + (Number(value) === 1 ? ' worker' : ' workers')}/>
        </PieChart>
        <table aria-label="Weekly recruitment by sector">
          <thead><tr><th scope="col">Sector</th><th scope="col">Workers</th><th scope="col">Share</th></tr></thead>
          <tbody>{sectors.map(s => <tr key={s.team}>
            <th scope="row"><i style={{ backgroundColor: s.fill }}/>{s.name}</th>
            <td>{number(s.count)}</td><td>{number(100 * s.count / workerTotal, 1)}%</td>
          </tr>)}</tbody>
        </table>
      </div>}
    {workerTotal > 0 && <p className="director-note">Each weekly recruit counts once. Permanent staff are excluded.</p>}
  </Panel>;
}

export function DirectorDashboard({ state, actor, weekStart, setWeekStart, onNavigate, picker }: DashboardProps) {
  const coffee=coffeeLedger(state);
  const hassPending=(state.hassTransactions || []).filter(e=>e.status==='pending');
  const coffeeHandover=()=>onNavigate('production',{productionTab:'Handovers',recordId:'coffee-custody'});
  const livestock = livestockSummary(state.livestockEntries);
  const animals = animalRegister(state.livestockEntries || []);
  const milking = animals.filter(a => a.stage === 'milking' && a.count).length;
  const laying = animals.reduce((n,a) => a.stage === 'layer' ? n + a.count : n,0);
  const r = useMemo(() => directorDashboard(state, actor, weekStart), [state, actor, weekStart]);
  if (!r) return null;
  const { cash, requests, reconciliation, sales, tea, expenses } = r;
  const payroll = (payrollTab: AttentionTarget['payrollTab'], recordId?: string) =>
    onNavigate('payroll', { weekStart, payrollTab, recordId });
  const open = (view: string) => onNavigate(view, { weekStart });
  const status = r.approved ? cash.owed ? 'Approved' : 'Paid' : r.dayRows.length ? 'Provisional' : 'Closed week';
  return <div className="director-dashboard">
    <PageHeading eyebrow="ESTATE OVERSIGHT" title="Director’s dashboard" description="Weekly funding, payments and estate operations">
      {picker}
      {r.current !== weekStart && <Button variant="secondary" onClick={() => setWeekStart(r.current)}>This week</Button>}
      <Button variant="secondary" onClick={() => window.print()}><Printer/>Print</Button>
    </PageHeading>
    <div className="director-print-date">{weekLabel(weekStart)}</div>
    <div className="director-grid">
      <section className="director-funding">
        <div className="director-head"><h2><ReceiptText size={19}/>Still to send</h2>
          <span>{requests.length ? requests.length + (requests.length === 1 ? ' request' : ' requests') : 'No submission'}</span>
        </div>
        {requests.length > 0 && <div className="director-amount"><small>UGX</small> {currency(r.remaining)}</div>}
        {reconciliation ? <>
          <div className="director-funding-parts">
            <div>Wages to send<strong>{money(r.wagesToSend)}</strong></div>
            <div>Expenses to send<strong>{money(r.expensesToSend)}</strong></div>
          </div>
          {requests.map(req => <div className="director-transfer" key={req.id}>
          <button className="director-document" onClick={() => payroll('forecast', req.id)}>
            <span><strong>{req.payrollSupplement ? 'Supplementary payroll' : req.supplementary ? 'Supplementary request' : 'Pay requisition'}</strong>
              <small>Requested by {req.sentBy} · {stamp(req.sentAt)} EAT</small></span>
            <strong>{money(req.amount)}</strong><ArrowUpRight size={17}/>
          </button>
          <button className="director-mobile-link" onClick={() => payroll('transfers', req.id)}>
            <span>{req.funding.disputed ? 'Review discrepancy' : req.funding.remaining ? 'Review transfer' : 'View funding'} <ArrowUpRight size={15}/></span>
            <small>{req.funding.remaining ? money(req.funding.remaining) + ' still to send' : req.funding.pending ? 'Awaiting manager' : 'No further transfer'}</small>
          </button>
          </div>)}
        </> : <p>The manager’s requisition will appear here once submitted.</p>}
        <button className="director-mobile-link" onClick={() => payroll('transfers', DIRECT_TRANSFER)}>
          <span>Transfer without a requisition <ArrowUpRight size={15}/></span><small>Note required</small>
        </button>
        <button className="director-calendar" onClick={() => open('calendar')}>
          <CalendarDays size={17}/><span>{r.dayRows.length} working {r.dayRows.length === 1 ? 'day' : 'days'}
            {r.payday ? ' · Payday ' + workDayLabel(r.payday) : r.dayRows.length ? ' · Payday unconfirmed' : ' · Estate closed'}
            {!requests.length && r.schedule?.requestDate && ' · Send ' + workDayLabel(r.schedule.requestDate) + ' before noon'}
          </span><ChevronRight size={16}/>
        </button>
      </section>
      <WatchList report={r} weekStart={weekStart} open={onNavigate}/>
    </div>
    <PlanSummary state={state} week={weekStart} today={actor.today || todayKampala()} open={()=>open('plans')}/>
    {hassPending.length>0 && <Panel className="director-card">
      <div className="director-head"><h2>Hass · direct buyer payments</h2>
        <Button variant="ghost" onClick={()=>onNavigate('production',{productionTab:'Crop sales',recordId:hassPending[0].id})}>Review Hass sales <ArrowUpRight size={15}/></Button>
      </div>
      <p>{hassPending.length} awaiting review · {money(hassPending.reduce((n,e)=>n+(e.amount || 0),0))} awaiting your confirmation</p>
    </Panel>}
    {!!state.coffeeTransactions?.length && <Panel className="director-card">
      <div className="director-head"><h2>Coffee · current proceeds</h2>
        <Button variant="ghost" onClick={coffeeHandover}>Open handovers <ArrowUpRight size={15}/></Button>
      </div>
      <div className="director-metrics">
        <button onClick={coffeeHandover}>With managers <strong>{money(coffee.held)}</strong></button>
        <button onClick={()=>onNavigate('production',{productionTab:'Crop sales'})}>Awaiting manager receipt <strong>{money(coffee.awaiting)}</strong></button>
        <button onClick={coffeeHandover}>Awaiting your receipt <strong>{money(coffee.pendingHandover)}</strong></button>
      </div>
    </Panel>}
    {!!state.livestockEntries?.length && <Panel className="director-card">
      <div className="director-head"><h2>Livestock · current balances</h2>
        <Button variant="ghost" onClick={() => open('livestock')}>Open livestock <ArrowUpRight size={15}/></Button>
      </div>
      <div className="director-metrics">
        <button onClick={() => onNavigate('production',{productionTab:'Handovers',recordId:'livestock-custody'})}>With managers<strong>{money(livestock.held)}</strong></button>
        <button onClick={() => onNavigate('production',{productionTab:'Livestock sales'})}>Awaiting manager receipt<strong>{money(livestock.awaiting)}</strong></button>
        <button onClick={() => onNavigate('production',{productionTab:'Livestock sales'})}>Buyers still owe<strong>{money(livestock.due)}</strong></button>
        <button onClick={() => onNavigate('production',{productionTab:'Handovers',recordId:'livestock-custody'})}>Awaiting your receipt<strong>{money(livestock.pendingHandover)}</strong></button>
      </div>
      <div className="director-cash">
        <span>Total cattle <strong>{number(livestock.stock.cattle)}</strong></span>
        <span>Milking cows <strong>{number(milking)}</strong></span>
        <span>Total birds <strong>{number(livestock.stock.birds)}</strong></span>
        <span>Laying hens <strong>{number(laying)}</strong></span>
      </div>
    </Panel>}
    <Panel className="director-card director-money">
      <div className="director-head"><h2><Banknote size={20}/>Payroll and cash</h2><Badge tone={r.approved ? 'green' : 'neutral'}>{status}</Badge></div>
      <div className="director-metrics">
        <button onClick={() => payroll('weekly')}>{r.approved ? 'Approved wages' : 'Recorded wages'}<strong>{money(r.wages)}</strong></button>
        <button onClick={() => payroll('cash')}>Wage cash received<strong>{money(cash.received)}</strong></button>
        <button onClick={() => payroll('payments')}>Paid to workers<strong>{money(cash.paid)}</strong></button>
        <button onClick={() => payroll('payments')}>{r.approved ? 'Unpaid wages' : 'Provisional balance'}<strong>{money(cash.owed)}</strong></button>
      </div>
      <div className="director-cash">
        {r.mobile.confirmed > 0 && <button onClick={() => payroll('transfers')}>Wages in Mobile Money <strong>{money(r.mobile.balance)}</strong><ArrowUpRight size={14}/></button>}
        {r.mobile.confirmedCharges > 0 && <span>Withdrawal allowances confirmed <strong>{money(r.mobile.confirmedCharges)}</strong></span>}
        <span>Returned <strong>{money(cash.returned)}</strong></span>
        <span>Expected on hand <strong>{money(cash.expected)}</strong></span>
        {r.planUncovered === 0 && reconciliation && reconciliation.planned > 0 && <span>Planned wages covered</span>}
        {r.wageBalance !== null && <span>{r.wageBalance < 0 ? 'Shortfall' : 'After unpaid wages'} <strong>{money(Math.abs(r.wageBalance))}</strong></span>}
        <button onClick={() => payroll('cash')}>{cash.latestCount ? 'Counted ' + workDayLabel(cash.latestCount.date) + ' · ' + money(cash.latestCount.amount) : 'No cash count recorded'} <ArrowUpRight size={14}/></button>
      </div>
      {reconciliation && <ReconciliationSummary report={reconciliation} open={() => payroll('reconciliation')}/>}
    </Panel>
    <WeeklyWorkers report={r}/>
    <div className="director-grid">
      <DailyActivity report={r} open={onNavigate}/>
      <Panel className="director-card">
        <div className="director-head"><h2><Leaf size={18}/>Production</h2><Button variant="ghost" onClick={() => open('tea')}>Tea deliveries <ArrowUpRight/></Button></div>
        <Item label="Green leaf weighed" value={kg(r.fieldKg)} emphasis/>
        <Item label="Field leaf dispatched" value={kg(tea.fieldKg)}/>
        <Item label="Awaiting factory receipt" value={kg(tea.pendingKg)}/>
        <Item label="Field weight matched" value={kg(tea.matchedFieldKg)}/>
        <Item label="Factory weight" value={tea.receipts ? kg(tea.factoryKg) : '—'}/>
        <Item label="Factory gain / loss" value={tea.matchedFieldKg ? (tea.varianceKg > 0 ? '+' : '') + kg(tea.varianceKg) : '—'} emphasis/>
        <div className="director-harvest">
          <button onClick={() => open('coffee')}>Coffee harvested<strong>{kg(r.coffeeKg)}</strong></button>
          <button onClick={() => open('hass')}>Hass harvested<strong>{kg(r.hassKg)}</strong></button>
        </div>
        <p className="director-note">Factory variance uses matched leaf only. Harvest totals use approved records.</p>
      </Panel>
      <Panel className="director-card">
        <div className="director-head"><h2>Expenses</h2><Button variant="ghost" onClick={() => open('expenses')}>View expenses <ArrowUpRight/></Button></div>
        <Item label="Approved expenses" value={money(expenses.approvedAmount)}/>
        <Item label="Paid to suppliers" value={money(expenses.paidAmount)}/>
        <Item label="Unpaid balance" value={money(expenses.unpaidAmount)} emphasis/>
        <p className="director-note">By expense date. Earlier expenses in the requisition stay in their original week.</p>
      </Panel>
      <Panel className="director-card">
        <div className="director-head"><h2>Crop sales</h2><Button variant="ghost" onClick={() => onNavigate('production',{weekStart,productionTab:'Crop sales'})}>View sales <ArrowUpRight/></Button></div>
        <Item label="Recorded sales" value={money(sales.recordedTotal)}/>
        <Item label="Collected" value={money(sales.receivedTotal)}/>
        <Item label="Still receivable" value={money(sales.outstandingTotal)} emphasis/>
        <p className="director-note">Collections follow the original sale date.</p>
      </Panel>
    </div>
    <p className="director-note director-foot"><Clock3 size={15}/> Uganda time · Financial records include Sunday. Balances reflect the latest recorded payments.</p>
  </div>;
}
