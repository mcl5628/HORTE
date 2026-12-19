'use client';

import { ArrowUpRight, CalendarDays, Clock3 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { money, number } from '@/lib/format';
import { overviewFunding, workDayLabel } from '@/lib/overview';
import type { PageProps } from '@/lib/types';
import type { Reconciliation } from '@/lib/payroll-reconciliation';
import { ReconciliationSummary } from './payroll-reconciliation';
import { Badge, Button, Panel } from './ui';

type Props = Pick<PageProps, 'state' | 'actor' | 'weekStart'> & {
  onOpen: (id?: string) => void;
  onExpenses: () => void;
  onReconcile: () => void;
  onTransfers: () => void;
  report: Reconciliation | null;
};

export function OverviewFunding({ state, actor, weekStart, onOpen, onExpenses, onReconcile, onTransfers, report }: Props) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const update = () => setNow(new Date());
    const timer = window.setInterval(update, 30000);
    window.addEventListener('focus', update);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', update);
    };
  }, []);
  const funding = overviewFunding(state, actor, weekStart, now);
  if (!funding) return null;
  const { amounts, waiting, released, pendingCount } = funding;
  const tone = waiting ? 'amber' : released ? 'green' : funding.showPreparation ? 'blue' : 'neutral';
  return (
    <Panel className="overview-funding">
      <div className="overview-funding-head">
        <div className="overview-funding-icon"><CalendarDays size={22} aria-hidden /></div>
        <div>
          <div className="overview-funding-title">
            <h2>Pay requisition</h2>
            <Badge tone={tone}>{funding.status}</Badge>
          </div>
          <p>{funding.detail}</p>
        </div>
        {funding.action && <Button onClick={() => onOpen(funding.requestId)}>
          {funding.action} <ArrowUpRight size={16} aria-hidden />
        </Button>}
      </div>
      {amounts && <>
        <dl className="overview-funding-metrics">
          <div><dt>{waiting ? 'For review' : 'Requested from director'}</dt><dd>{money(amounts.total)}</dd></div>
          <div><dt>Wage funding</dt><dd>{money(amounts.wageRequest)}</dd></div>
          <div><dt>Expense balances</dt><dd>{money(amounts.expenses)}</dd></div>
          <div><dt>Estimated portion of wages</dt><dd>{money(amounts.estimated)}</dd></div>
        </dl>
        {amounts.leaf.length > 0 && <div className="overview-funding-estimates">
          <strong>Estimates</strong>
          {amounts.leaf.map((e, index) => <span key={e.date + index}>{workDayLabel(e.date)} · {number(e.kg, 3)} kg leaf</span>)}
          <span>{number(amounts.casuals)} casual {amounts.casuals === 1 ? 'worker' : 'workers'} on payment day</span>
        </div>}
      </>}
      {released && <Button variant="secondary" onClick={onTransfers}>Mobile Money acknowledgements <ArrowUpRight size={15}/></Button>}
      {report && <ReconciliationSummary report={report} open={onReconcile}/>}
      {funding.showPreparation && <div className="overview-funding-estimates">
        <span>Payment day assumes full casual attendance.</span>
        <span>Approved unpaid expenses · <strong>{money(funding.automaticBalance)}</strong> included automatically</span>
        {funding.earlierCount > 0 && <span>{funding.earlierCount} earlier {funding.earlierCount === 1 ? 'balance' : 'balances'} optional with an explanation</span>}
      </div>}
      {pendingCount > 0 && <button className="overview-expense-link" onClick={onExpenses}>
        <Clock3 size={15} aria-hidden />
        {pendingCount} {pendingCount === 1 ? 'expense awaits' : 'expenses await'} approval · excluded from funding
        <ArrowUpRight size={15} aria-hidden />
      </button>}
    </Panel>
  );
}
