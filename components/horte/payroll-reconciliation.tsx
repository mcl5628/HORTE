'use client';

import { ArrowUpRight, Download } from 'lucide-react';
import { currency, exportCSV, money, number, weekLabel } from '@/lib/format';
import { TEAM_LABELS } from '@/lib/types';
import type { Reconciliation } from '@/lib/payroll-reconciliation';
import { workDayLabel } from '@/lib/overview';
import { SupplementSummary } from './supplement-summary';
import { Badge, Button, Help, Panel } from './ui';

function varianceLabel(value: number | null) {
  if (value === null) return 'Awaiting payroll approval';
  if (!value) return 'Wages match the requisition';
  return money(Math.abs(value)) + (value > 0 ? ' over plan' : ' under plan');
}

export function ReconciliationSummary({ report, open }: { report: Reconciliation; open: () => void }) {
  return <div className="reconciliation-summary">
    <div><strong>{varianceLabel(report.variance)}</strong>
      <p>Wages in requisition · {money(report.planned)} &nbsp; {report.final ? 'Approved' : 'Recorded so far'} · {money(report.recorded)}</p>
    </div>
    <Button variant="secondary" onClick={open}>Reconciliation <ArrowUpRight size={16}/></Button>
  </div>;
}

type Line = Reconciliation['teams'][number] & { date?: string };
const unit = (line: Line) => line.team === 'tea_pluckers' ? 'kg' : 'worker-days';
function quantityChange(row: Line) {
  const change = Math.round((row.recordedQuantity - row.plannedQuantity) * 1000) / 1000;
  if (!change) return row.recorded === row.planned ? 'As planned' : 'Same quantity';
  if (row.team === 'tea_pluckers') return number(Math.abs(change), 3) + (change > 0 ? ' kg more' : ' kg less');
  return Math.abs(change) + (change > 0 ? ' more' : ' fewer') + (Math.abs(change) === 1 ? ' worker-day' : ' worker-days');
}
function ComparisonTable({ lines, final, daily = false }: { lines: Line[]; final: boolean; daily?: boolean }) {
  return <div className="table-wrap"><table className="data-table">
    <thead><tr><th scope="col">Team{daily && ' / day'}</th><th className="numeric">Planned units</th><th className="numeric">Recorded units</th>
      <th className="numeric">Planned UGX</th><th className="numeric">{final ? 'Approved' : 'Recorded'} UGX</th><th className="numeric">Difference UGX</th></tr></thead>
    <tbody>{lines.map(row => <tr key={row.team + row.date}>
      <th scope="row">{TEAM_LABELS[row.team]}<small>{row.date && workDayLabel(row.date)}{row.date && row.estimated ? ' · Estimate' : ''}</small></th>
      <td className="numeric">{number(row.plannedQuantity, 3)} {unit(row)}</td>
      <td className="numeric">{number(row.recordedQuantity, 3)} {unit(row)}{final ? <small>{quantityChange(row)}</small> : row.incomplete && <small>Incomplete</small>}</td>
      <td className="numeric">{currency(row.planned)}</td><td className="numeric">{currency(row.recorded)}{row.incomplete && <small>Incomplete</small>}</td>
      <td className="numeric">{final ? (row.recorded > row.planned ? '+' : '') + currency(row.recorded - row.planned) : '—'}</td>
    </tr>)}</tbody>
  </table></div>;
}

function download(report: Reconciliation, weekStart: string) {
  const { planned, recorded, final, variance, wageRequest, cashApplied, expenses, cash, cashBalance } = report;
  exportCSV('HORTE-reconciliation-' + weekStart + '.csv', [
    ['HORTE payroll reconciliation', weekLabel(weekStart), final ? 'Approved' : 'Provisional'],
    ['Requests sent', report.count], ['Original wage plan', planned], ['Recorded wages', recorded], ['Approved less planned', variance],
    ['Cash already applied', cashApplied], ['Wage funding requested', wageRequest], ['Expenses requested separately', expenses],
    ['Supplementary wages requested', report.supplement?.previouslyRequested ?? 0],
    ['Additional funding required', report.supplement?.amount ?? null],
    ['Mobile Money funding confirmed', report.mobile.confirmed], ['Withdrawal allowances confirmed', report.mobile.confirmedCharges],
    ['Total credited to manager', report.mobile.confirmed + report.mobile.confirmedCharges], ['Wages in Mobile Money', report.mobile.balance],
    ['Wage cash received', cash.received], ['Returned', cash.returned], ['Paid to workers', cash.paid],
    ['Cash on hand', cash.expected], ['Unpaid wages', cash.owed], ['Cash after unpaid wages', cashBalance],
    [], ['Date', 'Team', 'Basis', 'Unit', 'Planned units', 'Recorded units', 'Planned UGX', 'Recorded UGX', 'Approved less planned UGX', 'Status'],
    ...report.days.map(row => [row.date, TEAM_LABELS[row.team], row.estimated ? 'Estimate' : 'Recorded work', unit(row),
      row.plannedQuantity, row.recordedQuantity, row.planned,
      row.recorded, final ? row.recorded - row.planned : null, row.incomplete ? 'Incomplete' : final ? 'Approved' : 'Provisional']),
  ]);
}

export function PayrollReconciliation({ report, weekStart, open, send, busy }: {
  report: Reconciliation | null; weekStart: string; open: (tab: 'weekly' | 'forecast' | 'cash' | 'transfers') => void;
  send?: () => void; busy: boolean;
}) {
  if (!report) return <Panel className="panel-pad stack">
    <h2>Requisition vs actual payroll</h2>
    <p>No requisition has been sent to the director for this week. The comparison will appear after release.</p>
    <div><Button variant="secondary" onClick={() => open('forecast')}>View requisitions</Button></div>
  </Panel>;
  const { planned, recorded, final, variance, wageRequest, cashApplied, expenses, cash, cashBalance } = report;
  const relevant = report.days.filter(row => row.estimated || row.planned !== row.recorded ||
    row.plannedQuantity !== row.recordedQuantity || row.incomplete);
  return <>
    <Panel className="panel-pad stack">
      <div className="section-heading">
        <div><h2>Requisition vs actual payroll</h2><p className="muted">{report.count} {report.count === 1 ? 'request' : 'requests'} sent to the director · {weekLabel(weekStart)}</p></div>
        <Button variant="secondary" onClick={() => download(report, weekStart)}><Download size={16}/>Export reconciliation</Button>
      </div>
      <div className="reconciliation-totals">
        <div>Wages in requisition<strong>{money(planned)}</strong></div>
        <div>{final ? 'Approved payroll' : 'Wages recorded so far'}<strong>{money(recorded)}</strong></div>
        <div>Wage difference<strong>{varianceLabel(variance)}</strong></div>
      </div>
      {final ? <p className="muted">Positive differences mean wages exceeded the plan. Negative differences mean wages came in below it.</p>
        : <Help>Figures are provisional. Complete attendance, field reports and rates, then approve payroll to see the final difference.</Help>}
      {report.teams.length > 0 && <ComparisonTable lines={report.teams} final={final}/>}
      {!report.detailed && <Help>Only totals are available for this historical request. The original team breakdown is incomplete.</Help>}
      <div className="toolbar">
        <Button variant="secondary" onClick={() => open('forecast')}>View requisition</Button>
        <Button variant="secondary" onClick={() => open('weekly')}>View payroll</Button>
      </div>
    </Panel>
    {report.supplement && report.supplement.amount > 0 && <Panel className="panel-pad stack">
      <SupplementSummary basis={report.supplement}/>
      <Help>Only additional plucking wages qualify. Casual wage savings and available wage funds reduce the amount. The original expenses stay fixed.</Help>
      {send && <div><Button disabled={busy} onClick={send}>Send supplementary request to director</Button></div>}
    </Panel>}
    {!!report.supplement?.previouslyRequested && <Panel className="panel-pad stack">
      <h2>Supplementary payroll funding</h2>
      <p>{money(report.supplement.previouslyRequested)} requested from the director. The original wage plan is unchanged.</p>
      <div><Button variant="secondary" onClick={() => open('transfers')}>Mobile Money &amp; acknowledgement</Button></div>
    </Panel>}
    {relevant.length > 0 && <Panel className="panel-pad stack">
      <h2>Estimates and changes by day</h2>
      <p className="muted">One worker-day is one casual attending for a day. Plucking wages use field kilograms. Differences can also reflect rate changes and rounding per worker.</p>
      <ComparisonTable lines={relevant} final={final} daily/>
    </Panel>}
    <div className="reconciliation-cash">
      <Panel className="panel-pad">
        <h2>Requested from director</h2>
        <div className="summary-row">Planned wages<strong>{money(planned)}</strong></div>
        <div className="summary-row">Covered by cash on hand<strong>{money(cashApplied)}</strong></div>
        {!!report.supplement?.previouslyRequested && <div className="summary-row">Additional wages requested<strong>{money(report.supplement.previouslyRequested)}</strong></div>}
        <div className="summary-row">Total wage funding requested<strong>{money(wageRequest)}</strong></div>
        <div className="summary-row">Expense balances<strong>{money(expenses)}</strong></div>
        <div className="summary-row">Total requested<strong>{money(wageRequest + expenses)}</strong></div>
        <p className="muted">Expense balances are excluded from the wage comparison.</p>
      </Panel>
      <Panel className="panel-pad">
        <h2>Physical wage cash</h2>
        {!!report.mobile.confirmed && <div className="summary-row">Wages still in Mobile Money<strong>{money(report.mobile.balance)}</strong></div>}
        {!!report.mobile.confirmedCharges && <div className="summary-row">Withdrawal allowances confirmed<strong>{money(report.mobile.confirmedCharges)}</strong></div>}
        <div className="summary-row">Received<strong>{money(cash.received)}</strong></div>
        <div className="summary-row">Returned<strong>{money(cash.returned)}</strong></div>
        <div className="summary-row">Paid to workers<strong>{money(cash.paid)}</strong></div>
        <div className="summary-row">Expected on hand<strong>{money(cash.expected)}</strong></div>
        <div className="summary-row">Unpaid wages<strong>{money(cash.owed)}</strong></div>
        {cashBalance !== null && <div className="summary-row">
          <Badge tone={cashBalance < 0 ? 'amber' : 'green'}>{cashBalance < 0 ? 'Cash shortfall' : cashBalance > 0 ? 'Cash after wages' : 'Cash balanced'}</Badge>
          <strong>{money(Math.abs(cashBalance))}</strong></div>}
        <Button variant="ghost" onClick={() => open('cash')}>Cash &amp; checks <ArrowUpRight/></Button>
      </Panel>
    </div>
  </>;
}
