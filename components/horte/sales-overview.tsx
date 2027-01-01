'use client';

import { useMemo } from 'react';
import { enterpriseSales } from '@/lib/enterprise-sales';
import { coffeeLedger, managerLedger } from '@/lib/coffee-sales';
import { activeHolderIds } from '@/lib/livestock';
import { money, number, prettyDate } from '@/lib/format';
import type { EstateState } from '@/lib/types';
import { ManagerCash } from './livestock';
import { Help, Panel, Stat } from './ui';

export function SalesOverview({state, from, to, today}: {
  state: EstateState; from:string; to:string; today:string;
}) {
  const {rows,total,livestock,buyers,collected,due} = useMemo(
    () => enterpriseSales(state, from, to, today), [state, from, to, today]);
  const coffee=coffeeLedger(state,to);
  const combined=managerLedger(state,to);
  const direct=(state.hassTransactions || []).filter(e=>e.date<=to && e.status!=='rejected');
  const directorReceived=direct.reduce((n,e)=>n+(e.date>=from && e.status==='approved'?e.amount || 0:0),0);
  const directorPending=direct.reduce((n,e)=>n+(e.status==='pending'?e.amount || 0:0),0);
  return <div className="stack">
    <div className="stat-grid">
      <Stat label="Total sales" value={money(total)} note="Crop and approved livestock invoices"/>
      <Stat label="Net collections" value={money(collected)} note="Dated buyer payments less refunds"/>
      <Stat label="Still to collect" value={due === null ? 'Unverified' : money(due)} note={'All invoices through ' + prettyDate(to)}/>
      <Stat label="Awaiting manager receipt" value={money(combined.awaiting)} note="Coffee and livestock payments awaiting confirmation"/>
    </div>
    {direct.length>0 && <Panel><div className="panel-header"><div><h2>Hass · direct payments to the director</h2>
      <p>{money(directorReceived)} confirmed in this period · {money(directorPending)} awaiting confirmation through {prettyDate(to)}</p>
    </div></div></Panel>}
    <ManagerCash source="Coffee and livestock" date={to} results={combined} current={to===today ? combined : undefined}
      active={activeHolderIds({...state,livestockEntries:[...state.livestockEntries||[],...state.coffeeTransactions||[]]})}/>
    <Help>Coffee held {money(coffee.held)} · Livestock held {money(livestock.held)}. Record each separately in Handovers.</Help>
    <Panel>
      <div className="panel-header"><div><h2>Sales by enterprise</h2>
        <p>{prettyDate(from)} – {prettyDate(to)} · Based on invoice dates</p></div></div>
      <div className="table-wrap"><table className="data-table">
        <thead><tr><th>Enterprise</th><th>Sales</th><th>Share of sales</th></tr></thead>
        <tbody>{rows.map(row => <tr key={row.label}>
          <td>{row.label}</td><td>{money(row.value)}</td>
          <td><div className="enterprise-share"><progress aria-label={row.label + ' share of sales'} max={total || 1} value={row.value}/>
            {total ? number(row.value * 100 / total, 1) + '%' : '—'}</div></td>
        </tr>)}</tbody>
        <tfoot><tr><td>Total</td><td>{money(total)}</td><td>{total ? '100%' : '—'}</td></tr></tfoot>
      </table></div>
      <Help>Collections include payments for earlier invoices. Only confirmed coffee and livestock payments enter manager cash. Historical coffee collections without a confirmed recipient stay in sales history.
        {buyers.undated > 0 && <> {money(buyers.undated)} in crop payments without verified dates is excluded from dated collections.</>}
      </Help>
    </Panel>
  </div>;
}
