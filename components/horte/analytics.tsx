'use client';
import { PlanSummary } from './weekly-plans';
import { useMemo, useState, type ReactNode } from 'react';
import { Egg, Milk, PawPrint } from 'lucide-react';
import { EGGS_PER_TRAY, eggLabel } from '@/lib/eggs';
import { products } from '@/lib/livestock';
import { Activity, ArrowDownRight, ArrowUpRight, CalendarDays, ChartNoAxesCombined, CheckCheck, CircleDollarSign, Coffee, Download, FileCheck2, Leaf, LockKeyhole, PackageCheck, Printer, Scale, ShieldCheck, Sprout, UsersRound, Wallet } from 'lucide-react';
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { AnalyticsResult } from '@/lib/analytics';
import { analyticsWeek, buildAnalytics, previousAnalyticsRange } from '@/lib/analytics';
import { summaryCsv } from '@/lib/analytics-csv';
import { buildPrintableTeaTrend } from '@/lib/analytics-print-chart';
import type { PageProps, Team } from '@/lib/types';
import { TEAM_LABELS } from '@/lib/types';
import { currency, exportCSV, number, prettyDate, todayKampala } from '@/lib/format';
import { Button, Empty } from './ui';
import { ReportingPeriod, type CustomPeriod } from './reporting-period';

const COLOURS={forest:'#184f3b',green:'#4c9271',olive:'#94ae83',brown:'#77513e',sand:'#c89b79',pale:'#e8d7c4',alert:'#c37d52',ink:'#263f36'};
const MONEY=(n:number)=>`UGX ${currency(n)}`;
const KG=(n:number)=>`${number(n,2)} kg`;
const litres=(n:number)=>`${number(n,3)} L`;
const compact=(n:number)=>Intl.NumberFormat('en-UG',{notation:'compact',maximumFractionDigits:1}).format(n);
const showDate=(d:string)=>prettyDate(d,{day:'numeric',month:'short',year:'numeric'});
const labelFor=(team:Team)=>TEAM_LABELS[team];
const tooltipMoney=(v:number | string | undefined)=>MONEY(Number(v||0));
const tooltipKg=(v:number | string | undefined)=>KG(Number(v||0));

function Trend({ current, previous, unit }: {current:number | null;previous?:number | null;unit?:string}) {
  if (previous === undefined) return null;
  if(current == null || previous == null || !Number.isFinite(current)||!Number.isFinite(previous))return <span className="analytics-trend neutral">Comparison unavailable</span>;
  if (previous===0) return <span className="analytics-trend neutral">{current===0?'No recorded change':'New vs prior period'}</span>;
  const ratio=(current-previous)/Math.abs(previous)*100;
  return <span className={`analytics-trend ${ratio>0?'positive':ratio<0?'negative':'neutral'}`}>{ratio>0?<ArrowUpRight size={14}/>:ratio<0?<ArrowDownRight size={14}/>:null}{ratio>0?'+':''}{ratio.toFixed(1)}% <span>vs previous {unit||'period'}</span></span>;
}
function Metric({label,value,description,icon:Icon,color,prior,current,unit}: {label:string;value:string;description:string;icon:typeof Leaf;color:string;prior?:number | null;current:number | null;unit?:string}) {
  return <article className="analytics-metric"><div className="analytics-metric-heading"><span>{label}</span><span className="analytics-metric-icon" style={{color,background:`${color}12`}}><Icon size={18}/></span></div><div className="analytics-metric-value">{value}</div><div className="analytics-metric-desc">{description}</div><Trend current={current} previous={prior} unit={unit}/></article>;
}
function ChartPanel({title,subtitle,children,more}: {title:string;subtitle:string;children:ReactNode;more?:ReactNode}) {
  return <section className="analytics-panel"><div className="analytics-panel-head"><div><h2>{title}</h2><p>{subtitle}</p></div>{more}</div>{children}</section>;
}
function NoRecords({text}: {text:string}) {return <div className="analytics-empty"><Activity size={22}/><p>{text}</p></div>}
function MoneyRow({label,value,sub,emphasis}: {label:string;value:string;sub?:string;emphasis?:boolean}) {return <div className={`analytics-money-row ${emphasis?'emphasis':''}`}><div><span>{label}</span>{sub&&<small>{sub}</small>}</div><strong>{value}</strong></div>}
function DateWarning({ amount }: { amount: number }) {
  if (!amount) return null;
  return <p className="analytics-mini-note">{MONEY(amount)} has no verified payment date and is excluded from period cash totals.</p>;
}
function IncomeBars({data, collected}:{data:AnalyticsResult['sales']['byCrop']; collected:AnalyticsResult['cashFlow']['byCrop']}) {return <div className="analytics-sales-list">{data.map(d=><div className="analytics-sales-line" key={d.crop}><div><span>{d.crop==='hass'?'Hass avocado':d.crop==='tea'?'Tea':'Coffee'}</span><strong>{MONEY(d.total)}</strong></div><div className="analytics-bar-track"><div style={{width:`${d.total>0?Math.min(100,d.total/Math.max(...data.map(x=>x.total),1)*100):0}%`,background:d.crop==='tea'?COLOURS.forest:d.crop==='coffee'?COLOURS.brown:COLOURS.olive}}/></div><small>{MONEY(collected[d.crop])} collected in period</small></div>)}</div>}

/** Fixed-vector print rendition: never relies on Recharts animation or ResizeObserver. */
function PrintedLeafTrend({series, pendingKg}: {series:AnalyticsResult['series'];pendingKg:number}) {
  const chart=useMemo(()=>buildPrintableTeaTrend(series),[series]);
  return <figure className="analytics-print-leaf" aria-label="Green leaf performance chart prepared for printing">
    <svg className="analytics-print-leaf-svg" width={chart.width} height={chart.height} viewBox={`0 0 ${chart.width} ${chart.height}`} role="img" aria-label="Dated field kilograms in solid green and matched factory kilograms in dashed brown">
      <title>Green leaf performance — field and factory kilogram trend</title>
      <rect x="0" y="0" width={chart.width} height={chart.height} fill="#ffffff"/>
      {chart.grid.map(t=><g key={t.value}>
        <line x1={chart.plotLeft} x2={chart.plotRight} y1={t.y} y2={t.y} stroke="#dfe8de" strokeWidth="1" strokeDasharray="4 5"/>
        <text x={chart.plotLeft-11} y={t.y+4} textAnchor="end" fontSize="13" fontWeight="500" fill="#52675a">{t.label}</text>
      </g>)}
      <line x1={chart.plotLeft} x2={chart.plotRight} y1={chart.plotBottom} y2={chart.plotBottom} stroke="#869d8d" strokeWidth="1.2"/>
      {chart.labels.map((item,i)=><text key={`${item.label}-${i}`} x={item.x} y={chart.plotBottom+23} textAnchor="middle" fontSize="13" fill="#385145">{item.label}</text>)}
      {chart.factoryPath&&<path d={chart.factoryPath} fill="none" stroke="#77513e" strokeWidth="3.3" strokeDasharray="8 5" strokeLinecap="round" strokeLinejoin="round"/>}
      {chart.fieldPath&&<path d={chart.fieldPath} fill="none" stroke="#176b46" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round"/>}
      {chart.factoryPoints.map((item,i)=><circle key={`f-${i}`} cx={item.x} cy={item.y} r="4.2" fill="#ffffff" stroke="#77513e" strokeWidth="2.7"/>)}
      {chart.fieldPoints.map((item,i)=><circle key={`g-${i}`} cx={item.x} cy={item.y} r="4.2" fill="#176b46" stroke="#ffffff" strokeWidth="1.5"/>)}
    </svg>
    <figcaption className="analytics-print-leaf-note">Solid green: field dispatched. Dashed brown: recorded factory weight. {pendingKg>0?'Unmatched field deliveries are pending, not factory zeroes.':'All available factory figures are dated to their original deliveries.'}</figcaption>
  </figure>;
}

// Paper has a different width from the live dashboard. Render the same buckets
// in a fixed viewBox so a browser resize cannot clip the final payments.
function PrintedPayroll({ series }: Pick<AnalyticsResult, 'series'>) {
  const peak = Math.max(1, ...series.flatMap(row => [row.wages, row.payments]));
  const step = Math.ceil(peak / 4);
  const height = (amount: number) => amount / (step * 4) * 176;
  const slot = 650 / series.length;
  const width = Math.min(24, slot * .36);
  const labels = new Set(Array.from({length: 6}, (_, i) => Math.round(i * (series.length - 1) / 5)));
  return <svg className="analytics-print-payroll" viewBox="0 0 760 240" role="img" aria-label="Wages earned and cash paid in UGX">
    {[0,1,2,3,4].map(i => <g key={i} transform={`translate(0 ${196 - i * 44})`}>
      <line x1="76" x2="726" stroke="#e0e6e3" />
      <text x="68" y="4" textAnchor="end" fontSize="12" fill={COLOURS.ink}>{compact(i * step)}</text>
    </g>)}
    {series.map((row, i) => <g key={row.date} transform={`translate(${76 + (i + .5) * slot} 0)`}>
      <rect x={-width - 1} y={196 - height(row.wages)} width={width} height={height(row.wages)} fill={COLOURS.green}/>
      <rect x="1" y={196 - height(row.payments)} width={width} height={height(row.payments)} fill={COLOURS.brown}/>
      {labels.has(i) && <text y="219" textAnchor="middle" fontSize="12" fill={COLOURS.ink}>{row.label}</text>}
    </g>)}
  </svg>;
}

function LivestockAnalytics({data,customPeriod}: {data: AnalyticsResult; customPeriod:boolean}) {
  const l=data.livestock;
  const period=data.days>120?'Monthly':data.days>35?'Weekly':'Daily';
  const [feed]=l.feed;
  const byDate=new Map(l.dailyProduction.map(d=>[d.date,d]));
  const partial=l.dailyProduction.filter(d=>d.partialMilk);
  const eggs=l.rows.find(r=>r.product==='eggs')!;
  const carriedUsed=Math.max(0,eggs.opening-eggs.closing);
  const session=(v:number|null|undefined)=>v==null?'—':litres(v);
  const change=l.collected-l.handedOver;
  return <>
    <ChartPanel title="Livestock production" subtitle={`Approved sessions · ${showDate(data.from)} – ${showDate(data.to)}`}
      more={<PawPrint size={18} color={COLOURS.forest}/>}>
      <div className="analytics-split analytics-livestock-trends">
        {(['milk','eggs'] as const).map(key=>{
          const milk=key==='milk';
          return <div key={key}>
            <h3>{period} {milk?'milk production (L)':'egg collection'}</h3>
            {data.series.some(d=>d[key]!==null) ? <div className="analytics-production-plot">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.series} margin={{top:8, right:8, left:0, bottom:0}}>
                  <CartesianGrid vertical={false} stroke="#e1eae4" strokeDasharray="3 4"/>
                  <XAxis dataKey="label" tick={{fontSize:11}} tickLine={false} minTickGap={14}/>
                  <YAxis width={44} tick={{fontSize:11}} tickLine={false} axisLine={false} allowDecimals={milk} tickFormatter={compact}/>
                  <Tooltip formatter={v=>milk?litres(Number(v)):eggLabel(Number(v))}/>
                  <Bar dataKey={key} name={milk?'Milk':'Eggs'} fill={milk?COLOURS.green:COLOURS.sand} maxBarSize={40} radius={[5,5,0,0]} isAnimationActive={false}>
                    {milk && period==='Daily' && data.series.map(row=><Cell key={row.date}
                      fill={byDate.get(row.date)?.partialMilk?COLOURS.alert:COLOURS.green}/>)}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div> : <p className="analytics-mini-note">No approved {milk?'milk':'egg'} entries in this period.</p>}
          </div>;
        })}
      </div>
      {!!partial.length && <p className="analytics-milk-warning">
        <strong>Partial milk records</strong> · {partial.slice(0,4).map(d=>showDate(d.date)).join(', ')}
        {partial.length>4 && ` and ${partial.length-4} more days`}. At least one cow has only one approved milking.
        The period total includes that milk. Cow averages exclude incomplete days.
      </p>}
      {data.days<=7 && <div className="analytics-table-scroll">
        <table className="analytics-table livestock-breakdown" aria-label="Milk and eggs by day">
          <thead><tr><th>Date</th><th>Morning milk</th><th>Evening milk</th><th>Milk total</th><th>Eggs collected</th></tr></thead>
          <tbody>{data.daily.map(row=>{
            const entry=byDate.get(row.date);
            return <tr key={row.date}>
              <td>{prettyDate(row.date,{weekday:'short',day:'numeric',month:'short'})}</td>
              <td data-label="Morning">{session(entry?.morning)}</td><td data-label="Evening">{session(entry?.evening)}</td>
              <td data-label="Milk total"><strong>{session(row.milk)}</strong>{entry?.partialMilk && <small> · Partial</small>}</td>
              <td data-label="Eggs" className="livestock-wide">{row.eggs===null?'—':eggLabel(row.eggs)}</td>
            </tr>;
          })}</tbody>
          <tfoot><tr><th>Total</th><th data-label="Morning">{litres(l.morning)}</th><th data-label="Evening">{litres(l.evening)}</th>
            <th data-label="Milk total">{litres(l.milk)}</th><th data-label="Eggs" className="livestock-wide">{eggLabel(l.eggs)}</th></tr></tfoot>
        </table>
        <p className="analytics-mini-note">A dash means no approved entry. A recorded zero appears as 0.</p>
      </div>}
    </ChartPanel>
    <ChartPanel title="Livestock inventory" subtitle={`${customPeriod?'Custom period':'Weekly summary'} · ${showDate(data.from)} – ${showDate(data.to)}`}>
      <p className="analytics-mini-note">Opening stock + additions + production − sales − estate use − losses = closing stock.</p>
      <div className="analytics-table-scroll">
        <table className="analytics-table livestock-breakdown livestock-inventory" aria-label="Livestock movement and sales">
          <thead><tr><th>Product</th><th>Opening</th><th>Added</th><th>Produced</th><th>Sold</th><th>Estate use</th><th>Lost</th><th>Closing</th>
            {customPeriod && <><th>Reserved</th><th>Available</th></>}<th>Sales (UGX)</th></tr></thead>
          <tbody>{l.rows.map(r=>{
            const qty=(n:number)=>r.product==='milk'?litres(n):r.product==='eggs'&&n>=EGGS_PER_TRAY
              ? <>{number(n,0)}<small>{eggLabel(n,false)}</small></> : number(n,0);
            return <tr key={r.product}>
              <td><strong>{products[r.product]}</strong></td>
              <td data-label="Opening"><strong>{qty(r.opening)}</strong></td>
              <td data-label="Added">{qty(r.added)}</td><td data-label="Produced">{r.product==='cattle'||r.product==='birds'?'—':qty(r.produced)}</td>
              <td data-label="Sold">{qty(r.sold)}</td><td data-label="Estate use">{qty(r.used)}</td><td data-label="Lost">{qty(r.lost)}</td>
              <td data-label="Closing"><strong>{qty(r.closing)}</strong></td>
              {customPeriod && <><td data-label="Reserved">{qty(r.reserved)}</td><td data-label="Available"><strong>{qty(r.available)}</strong></td></>}
              <td data-label="Sales (UGX)">{currency(r.value)}</td>
            </tr>;
          })}</tbody>
        </table>
      </div>
      {carriedUsed>0 && <p className="analytics-mini-note">
        Egg sales, losses and estate use exceeded new stock by <strong>{eggLabel(carriedUsed)}</strong>. Carried stock covered the difference.
      </p>}
      <div className="analytics-foot-stats">
        <span>Poultry feed used <strong>{number(feed.used,3)} kg</strong></span>
        <span>Feed cost <strong>{l.feeding.cost==null?'Unpriced':MONEY(l.feeding.cost)}</strong></span>
        {customPeriod && <>
          <span>Milking cows <strong>{number(l.milking)}</strong></span>
          <span>Laying hens <strong>{number(l.layers)}</strong></span>
          <span>Feed available <strong>{number(feed.available,3)} kg</strong></span>
        </>}
      </div>
      <p className="analytics-mini-note">Opening stock is the balance carried into this period. Each tray holds {EGGS_PER_TRAY} eggs. {customPeriod && 'Available stock excludes reservations.'}</p>
    </ChartPanel>
    <ChartPanel title="Livestock payments" subtitle="Collections and handovers include payments for earlier sales">
      <div className="analytics-split">
        <div className="analytics-list">
          <MoneyRow label="Sales in period" value={MONEY(l.sales)}/>
          <MoneyRow label="Confirmed on these sales" value={MONEY(l.received)}/>
          <MoneyRow label="Unpaid or unconfirmed" value={MONEY(l.sales-l.received)} emphasis/>
        </div>
        <div className="analytics-list">
          <MoneyRow label="Net buyer collections" value={MONEY(l.collected)}/>
          <MoneyRow label="Net received by director" value={MONEY(l.handedOver)}/>
          <MoneyRow label="Change in funds held by managers" value={MONEY(change)} emphasis/>
        </div>
        {customPeriod && <div className="analytics-list">
          <MoneyRow label="Buyer balance at period end" value={MONEY(l.due)}/>
          <MoneyRow label="Held by managers at period end" value={MONEY(l.held)} emphasis/>
          <MoneyRow label="Pending handovers" value={MONEY(l.pendingHandover)}/>
        </div>}
      </div>
    </ChartPanel>
  </>;
}


export function AnalyticsPage({state,actor,weekStart,initialRecordWeek}:PageProps) {
  const today=todayKampala();
  const week=analyticsWeek(today,initialRecordWeek ?? weekStart);
  const [range,setRange]=useState<CustomPeriod | null>(null);
  const {from,to}=range ?? week;
  const data=useMemo(()=>buildAnalytics(state,from,to),[state,from,to]);
  const earlier=useMemo(()=>{
    if (!range) return null;
    const p=previousAnalyticsRange(range.from,range.to);
    return p ? buildAnalytics(state,p.from,p.to) : null;
  },[state,range]);
  const isSupervisor=actor.roles.length>0&&actor.roles.every(r=>r==='supervisor');
  if(isSupervisor)return <Empty title="Analytics unavailable" description="The estate-wide analytics dashboard is available to the director, manager and clerk. Supervisors continue to view their own team records."/>;
  const selectedPeriod=`${showDate(from)} – ${showDate(to)}`;
  const { buyers, suppliers, byCrop } = data.cashFlow;
  const attendancePie=[{name:'Present',value:data.workforce.presentDays,color:COLOURS.forest},{name:'Absent',value:data.workforce.absentDays,color:COLOURS.sand},{name:'Unconfirmed',value:data.workforce.unconfirmedDays,color:'#d8d6d1'}].filter(d=>d.value>0);
  const turnover=data.workforce.registered;
  const attendancePct=data.workforce.attendanceRate;
  const anyTea=data.tea.fieldKg>0||data.tea.factoryKg>0;
  const anyPay=data.payroll.wagesEarned>0||data.payroll.wagesPaid>0;
  const pendingTotal=Object.values(data.pending).reduce((a,b)=>a+b,0);
  return <div className="analytics-screen">
    <header className="analytics-header"><div><div className="analytics-eyebrow"><span className="analytics-dot"/> ESTATE INTELLIGENCE <span>·</span> HORTE</div><h1>Analytics <em>Dashboard</em></h1><p>A complete, read-only view of your estate. Figures come from the saved registers, approvals and receipts—not estimates.</p><div className="analytics-meta"><span><ShieldCheck size={14}/> Read-only</span><span><CalendarDays size={14}/> {selectedPeriod}</span></div></div></header>
    <div className="analytics-actionbar" role="toolbar" aria-label="Analytics report actions" data-horte-analytics-actions="2026-12-15">
      <div className="analytics-actionbar-label"><Printer size={19} aria-hidden="true"/><div><strong>Report actions</strong><small>Current period: {selectedPeriod}</small></div></div>
      <div className="analytics-export">
        <Button variant="secondary" className="analytics-export-btn" onClick={()=>exportCSV(`HORTE-analytics-${from}-to-${to}.csv`,summaryCsv(data,!!range))}><Download size={17}/> Export CSV</Button>
        <Button variant="secondary" className="analytics-print-btn" aria-label="Print analytics report or save as PDF" title="Print analytics or save as PDF" onClick={()=>window.print()}><Printer size={17}/> Print / Save PDF</Button>
      </div>
    </div>
    <ReportingPeriod today={today} week={week} range={range} setRange={setRange}/>
    <div className="analytics-metrics">
      <Metric icon={Leaf} color={COLOURS.forest} label="Tea dispatched" value={KG(data.tea.fieldKg)} description="Field weight · dated deliveries" current={data.tea.fieldKg} prior={earlier?.tea.fieldKg}/>
      <Metric icon={UsersRound} color={COLOURS.green} label="Casual attendance" value={attendancePct===null?'—':`${number(attendancePct,1)}%`} description={`${number(data.workforce.presentDays,0)} present worker-days · ${turnover} registered`} current={attendancePct} prior={earlier?.workforce.attendanceRate}/>
      <Metric icon={Wallet} color={COLOURS.brown} label="Recorded wages" value={MONEY(data.payroll.wagesEarned)} description="Actual work · excludes Friday estimates" current={data.payroll.wagesEarned} prior={earlier?.payroll.wagesEarned}/>
      <Metric icon={CircleDollarSign} color={COLOURS.alert} label="Approved expenses" value={MONEY(data.expenses.approvedAmount)} description={`${data.expenses.approvedCount} approved expenditure records`} current={data.expenses.approvedAmount} prior={earlier?.expenses.approvedAmount}/>
      <Metric icon={Coffee} color={COLOURS.brown} label="Coffee harvested" value={KG(data.coffee.harvestedKg)} description="Approved fresh coffee harvest" current={data.coffee.harvestedKg} prior={earlier?.coffee.harvestedKg}/>
      <Metric icon={ChartNoAxesCombined} color={COLOURS.green} label="Crop buyer collections" value={MONEY(buyers.inPeriod)} description="Dated crop payments received in period" current={buyers.undated ? null : buyers.inPeriod} prior={earlier?.cashFlow.buyers.inPeriod}/>
      <Metric icon={Milk} color={COLOURS.green} label="Milk produced" value={litres(data.livestock.milk)}
        description={`Morning ${litres(data.livestock.morning)} · Evening ${litres(data.livestock.evening)}`}
        current={data.livestock.milk} prior={earlier?.livestock.milk}/>
      <Metric icon={Egg} color={COLOURS.brown} label="Eggs collected" value={number(data.livestock.eggs,0)}
        description={eggLabel(data.livestock.eggs,false)} current={data.livestock.eggs} prior={earlier?.livestock.eggs}/>
      <Metric icon={PawPrint} color={COLOURS.forest} label="Livestock sales" value={MONEY(data.livestock.sales)}
        description="Milk, eggs, chickens and cattle" current={data.livestock.sales} prior={earlier?.livestock.sales}/>
    </div>
    <div className="analytics-charts"><ChartPanel title="Green leaf performance" subtitle="Field dispatches vs matched factory weights, grouped by delivery date" more={<span className="analytics-head-pill">{data.tea.deliveries} deliveries</span>}>
      {anyTea?<div className="analytics-chart-wrap"><ResponsiveContainer width="100%" height="100%"><AreaChart data={data.series} margin={{top:12,right:10,bottom:0,left:0}}><defs><linearGradient id="analyticsLeafArea" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={COLOURS.green} stopOpacity={.25}/><stop offset="100%" stopColor={COLOURS.green} stopOpacity={.015}/></linearGradient><linearGradient id="analyticsFactoryArea" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={COLOURS.sand} stopOpacity={.19}/><stop offset="100%" stopColor={COLOURS.sand} stopOpacity={.01}/></linearGradient></defs><CartesianGrid vertical={false} stroke="#eee7df" strokeDasharray="3 5"/><XAxis dataKey="label" tickLine={false} axisLine={false} tick={{fill:'#90877d',fontSize:11}} minTickGap={17}/><YAxis tickLine={false} axisLine={false} width={50} tick={{fill:'#90877d',fontSize:11}} tickFormatter={compact}/><Tooltip contentStyle={{border:'1px solid #e8e1db',borderRadius:12,boxShadow:'0 12px 28px #2b362012'}} formatter={(v,name)=>[tooltipKg(v as number),name]}/><Area dataKey="fieldKg" name="Field kg" dot={data.series.length === 1} stroke={COLOURS.green} strokeWidth={2.6} fill="url(#analyticsLeafArea)" type="monotone"/><Area dataKey="factoryKg" name="Factory kg" dot={{ r: 3 }} connectNulls={false} stroke={COLOURS.brown} strokeWidth={2.3} fill="url(#analyticsFactoryArea)" type="monotone"/></AreaChart></ResponsiveContainer></div>:<NoRecords text="No dated tea deliveries or factory figures in this period."/>}{anyTea&&<PrintedLeafTrend series={data.series} pendingKg={data.tea.pendingKg}/>}
      <div className="analytics-chart-legend"><span><i style={{background:COLOURS.green}}/> Field dispatched</span><span><i style={{background:COLOURS.brown}}/> Factory received</span><small>Gaps in factory weight indicate missing receipts or no deliveries.</small></div>
    </ChartPanel><ChartPanel title="Casual attendance" subtitle="Monday–Saturday attendance across the three day-paid sectors" more={<span className="analytics-head-pill">{data.workforce.registered} workers</span>}>
      {attendancePie.length?<div className="analytics-donut-layout"><div className="analytics-donut"><ResponsiveContainer width="100%" height="100%"><PieChart><Pie data={attendancePie} dataKey="value" nameKey="name" innerRadius="68%" outerRadius="87%" paddingAngle={3} stroke="none">{attendancePie.map(item=><Cell key={item.name} fill={item.color}/>)}</Pie><Tooltip formatter={(v,name)=>[`${number(Number(v),0)} worker-days`,name]}/></PieChart></ResponsiveContainer><div className="analytics-donut-center"><strong>{attendancePct===null?'—':`${number(attendancePct,1)}%`}</strong><span>Attendance rate</span></div></div><div className="analytics-donut-labels">{attendancePie.map(d=><div key={d.name}><span><i style={{background:d.color}}/>{d.name}</span><strong>{number(d.value,0)}</strong></div>)}</div></div>:<NoRecords text="No completed casual attendance days in this period."/>}
      <div className="analytics-inline-note">An unchecked worker on today's register is marked unconfirmed until 8:00 AM.</div>
    </ChartPanel></div>
    <div className="analytics-split"><ChartPanel title="Attendance by sector" subtitle="Worker-days, not unique workers · three casual sectors"><div className="analytics-table-scroll"><table className="analytics-table"><thead><tr><th>Sector</th><th>Registered</th><th>Present</th><th>Absent</th><th>Unconfirmed</th><th>Rate</th></tr></thead><tbody>{data.workforce.sector.map(s=><tr key={s.team}><td><span className="analytics-sector-symbol"><Sprout size={14}/></span><strong>{labelFor(s.team)}</strong></td><td>{number(s.registered,0)}</td><td>{number(s.presentDays,0)}</td><td>{number(s.absentDays,0)}</td><td>{number(s.unconfirmedDays,0)}</td><td><span className="analytics-rate-track"><span style={{width:`${s.attendanceRate||0}%`}}/></span><strong>{s.attendanceRate===null?'—':`${number(s.attendanceRate,0)}%`}</strong></td></tr>)}</tbody></table></div><div className="analytics-foot-stats"><span>Plucker active worker-days <strong>{data.workforce.pluckersWorkedDays}</strong></span><span>Final leaf reports <strong>{data.workforce.completedLeafReports}</strong></span><span>Staff present worker-days <strong>{data.workforce.staffPresentDays}</strong></span><span>Staff absent worker-days <strong>{data.workforce.staffAbsentDays}</strong></span></div></ChartPanel>
    <ChartPanel title="Payroll movements" subtitle="Actual dated wages earned and cash payments to workers">{anyPay?<div className="analytics-chart-small"><ResponsiveContainer width="100%" height="100%"><BarChart data={data.series} margin={{left:0,right:12,top:10,bottom:0}}><CartesianGrid vertical={false} stroke="#eee7df" strokeDasharray="3 5"/><XAxis dataKey="label" tickLine={false} axisLine={false} minTickGap={20} tick={{fill:'#90877d',fontSize:11}}/><YAxis width={54} axisLine={false} tickLine={false} tickFormatter={compact} tick={{fill:'#90877d',fontSize:11}}/><Tooltip contentStyle={{border:'1px solid #e8e1db',borderRadius:12}} formatter={(v,name)=>[tooltipMoney(v as number),name]}/><Bar isAnimationActive={false} dataKey="wages" name="Earned" fill={COLOURS.green} radius={[3,3,0,0]} maxBarSize={24}/><Bar isAnimationActive={false} dataKey="payments" name="Paid" fill={COLOURS.brown} radius={[3,3,0,0]} maxBarSize={24}/></BarChart></ResponsiveContainer></div>:<NoRecords text="No wages or payments recorded in this period."/>}{anyPay && <PrintedPayroll series={data.series}/>}<div className="analytics-chart-legend"><span><i style={{background:COLOURS.green}}/> Wages earned</span><span><i style={{background:COLOURS.brown}}/> Cash paid</span></div></ChartPanel></div>
    <div className="analytics-detail-grid"><ChartPanel title="Tea & factory" subtitle="Matched deliveries · original dispatch dates" more={<Leaf size={18} color={COLOURS.green}/>}><div className="analytics-list"><MoneyRow label="Final leaf report weight" value={KG(data.tea.reportedKg)}/><MoneyRow label="Factory weight" value={data.tea.matchedFieldKg ? KG(data.tea.factoryKg) : data.tea.pendingKg ? "Pending" : "—"} sub={`${data.tea.receipts} linked factory receipts`}/><MoneyRow label="Field weight matched" value={KG(data.tea.matchedFieldKg)}/><MoneyRow label="Awaiting factory matching" value={KG(data.tea.pendingKg)}/><MoneyRow label="Gain / loss on matched loads" value={data.tea.matchedFieldKg ? `${data.tea.varianceKg>0?'+':''}${KG(data.tea.varianceKg)}` : '—'} emphasis/><MoneyRow label="Variance percentage" value={data.tea.variancePercent===null?'—':`${number(data.tea.variancePercent,2)}%`}/></div></ChartPanel>
    <ChartPanel title="Payroll & cash" subtitle="Cash receipts and wage liabilities" more={<Wallet size={18} color={COLOURS.brown}/>}><div className="analytics-list"><MoneyRow label="Wages earned (period)" value={MONEY(data.payroll.wagesEarned)}/><MoneyRow label="Approved work-date wages" value={MONEY(data.payroll.approvedWeekWages)}/><MoneyRow label="Cash received (period)" value={MONEY(data.payroll.cashReceived)}/><MoneyRow label="Cash wages paid (period)" value={MONEY(data.payroll.wagesPaid)}/><MoneyRow label="Wage cash held through end" value={MONEY(data.payroll.cashBalanceAllWeeks)} emphasis/><MoneyRow label="Approved wages owed at period end" value={MONEY(data.payroll.wagesOwedAllWeeks)}/></div><div className="analytics-mini-note">{data.payroll.approvedWeeks} approved payroll weeks · {data.payroll.requisitionsApproved}/{data.payroll.requisitionsSubmitted} requisitions approved{data.payroll.incompleteDailyEntries>0?` · ${data.payroll.incompleteDailyEntries} daily wage entries still incomplete`:''}</div></ChartPanel>
    <ChartPanel title="Expense control" subtitle="Only manager-approved amounts are included" more={<FileCheck2 size={18} color={COLOURS.alert}/>}><div className="analytics-list"><MoneyRow label="Approved expense amount" value={MONEY(data.expenses.approvedAmount)} emphasis/><MoneyRow label="Paid to suppliers in period" value={MONEY(suppliers.inPeriod)}/><MoneyRow label="Supplier balance at period end" sub="All approved invoices through this date" value={suppliers.dueAtEnd === null ? "Unverified" : MONEY(suppliers.dueAtEnd)}/><DateWarning amount={suppliers.undated}/><MoneyRow label="Awaiting approval" value={`${data.expenses.awaitingCount} records`}/></div>{data.expenses.byCategory.length>0&&<div className="analytics-expenses"><strong>By expense category</strong>{data.expenses.byCategory.slice(0,5).map(e=><div key={e.category}><span>{e.category}</span><b>{MONEY(e.amount)}</b></div>)}</div>}</ChartPanel></div>
    <div className="analytics-detail-grid"><ChartPanel title="Food store" subtitle="Approved usage within the period · balance through period end" more={<PackageCheck size={18} color={COLOURS.olive}/>}><div className="analytics-food-grid">{data.foods.rows.map(f=><div key={f.item} className="analytics-food-item"><small>{f.item==='posho'?'Posho':f.item==='beans'?'Beans':'Salt'}</small><strong>{KG(f.usedKg)}</strong><span>Used</span><div className="analytics-food-rule"/><small>In stock: <b>{KG(f.balanceKg)}</b></small><small>Restocked: {KG(f.restockedKg)}</small></div>)}</div><div className="analytics-mini-note">Total usage {KG(data.foods.usedKg)} · {data.foods.pendingCount} food {data.foods.pendingCount === 1 ? "record" : "records"} awaiting review or correction</div></ChartPanel>
    <ChartPanel title="Coffee production" subtitle="Approved input, harvest and drying records" more={<Coffee size={18} color={COLOURS.brown}/>}><div className="analytics-coffee-grid"><div><span>Fresh harvested</span><strong>{KG(data.coffee.harvestedKg)}</strong></div><div><span>Dried weight</span><strong>{KG(data.coffee.driedKg)}</strong></div><div><span>Input applications</span><strong>{data.coffee.inputCount}</strong></div><div><span>Input materials</span>{data.coffee.inputTotals.length ? data.coffee.inputTotals.map(item =>
      <strong key={item.unit}>{number(item.quantity,3)} {item.unit}</strong>
    ) : <strong>None</strong>}</div></div><div className="analytics-recovery"><Scale size={16}/><span>Linked batch recovery</span><strong>{data.coffee.meanRecoveryPct===null?'—':`${number(data.coffee.meanRecoveryPct,1)}%`}</strong></div><p className="analytics-mini-note">{data.coffee.dryingRecoveryPairs} linked, approved drying batches. This is not a ratio of unrelated period totals.</p></ChartPanel>
    <ChartPanel title="Crop production & sales" subtitle="Crop sales by invoice date and collections by payment date" more={<CircleDollarSign size={18} color={COLOURS.green}/>}><div className="analytics-list"><MoneyRow label="Sales recorded" value={MONEY(data.sales.recordedTotal)}/><MoneyRow label="Collected from buyers in period" value={MONEY(buyers.inPeriod)} emphasis/><MoneyRow label="Buyer balance at period end" sub="All crop invoices through this date" value={buyers.dueAtEnd === null ? "Unverified" : MONEY(buyers.dueAtEnd)}/><DateWarning amount={buyers.undated}/></div><IncomeBars data={data.sales.byCrop} collected={byCrop}/><div className="analytics-mini-note">{data.sales.entries} sales and {data.sales.productionEntries} harvest entries for this period</div></ChartPanel></div>
    <ChartPanel title="Hass avocado" subtitle="Harvest and saleable stock in kilograms · Buyers pay the director directly">
      <div className="analytics-coffee-grid">
        <div><span>Harvested</span><strong>{KG(data.hass.harvestedKg)}</strong></div>
        <div><span>Rejected</span><strong>{KG(data.hass.rejectedKg)}</strong></div>
        <div><span>Paid to director</span><strong>{MONEY(data.hass.paidToDirector)}</strong></div>
        <div><span>Awaiting director confirmation</span><strong>{MONEY(data.hass.pendingPayments)}</strong></div>
      </div>
      {data.hass.stock.length>0 && <div className="table-wrap"><table className="data-table">
        <thead><tr><th>Grade</th><th>Opening</th><th>Saleable harvest</th><th>Earlier register</th><th>Sold</th><th>Restored</th><th>Closing</th><th>Reserved</th><th>Available</th></tr></thead>
        <tbody>{data.hass.stock.map(row=><tr key={row.grade}><td>{row.grade}</td>
          {[row.opening,row.harvest,row.legacy,row.sold,row.restored,row.closing,row.reserved,row.available].map((v,i)=><td key={i}>{number(v,3)}</td>)}
        </tr>)}</tbody></table></div>}
    </ChartPanel>
    {!range && state.weeklyPlans?.some(p=>p.weekStart===week.from) && <PlanSummary state={state} week={week.from} today={today}/>}
    <LivestockAnalytics data={data} customPeriod={!!range}/>
    <section className="analytics-pending"><div className="analytics-pending-head"><div><span className="analytics-pending-icon"><LockKeyhole size={18}/></span><div><h2>Completion & review</h2><p>Items needing action are separate from approved financial and production totals.</p></div></div><span>{pendingTotal} pending</span></div><div className="analytics-pending-grid">{[{name:'Expenses',count:data.pending.expenses},{name:'Foods',count:data.pending.foods},{name:'Coffee',count:data.pending.coffee},{name:'Hass',count:data.pending.hass},{name:'Livestock',count:data.pending.livestock},{name:'Pay requisitions',count:data.pending.requisitions},{name:'Daily leaf reports',count:data.pending.reports},{name:'Factory receipts',count:data.pending.factoryReceipts}].map(s=><div key={s.name}><span>{s.name}</span><strong>{s.count}</strong></div>)}</div><p className="analytics-mini-note">Past drafts remain assigned to their original activity week. Unapproved entries do not appear in approved totals. Missing daily reports are counted only on working days with registered pluckers.</p></section>
    <div className="analytics-recordstrip" aria-label="Estate record and audit counts">{[
      {label:'Staff members',value:data.records.activeStaff},
      {label:'Active system accounts',value:data.records.activeAccounts},
      {label:'Worker recruitments',value:data.records.workerRecruitments},
      {label:'Wage-rate changes',value:data.records.wageRates},
      {label:'Cash counts',value:data.records.cashCounts},
      {label:'Audit events',value:data.records.auditEvents},
    ].map(stat=><div key={stat.label}><span>{stat.label}</span><strong>{number(stat.value,0)}</strong></div>)}</div>
    <footer className="analytics-provenance"><CheckCheck size={17}/><div><strong>Verified from HORTE records</strong><p>Tea uses dispatched loads and factory receipt coverage; wages use daily work and work-date rates; expenses, foods and coffee use approved records. Sales use recorded transactions. All periods are inclusive and use Uganda dates. This screen makes no changes to estate data.</p></div></footer>
  </div>;
}
