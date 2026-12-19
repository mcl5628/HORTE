'use client';
import { useMemo, useState, type ReactNode } from 'react';
import { Activity, ArrowDownRight, ArrowUpRight, CalendarDays, ChartNoAxesCombined, CheckCheck, CircleDollarSign, Coffee, Download, FileCheck2, Leaf, LockKeyhole, PackageCheck, Printer, Scale, ShieldCheck, Sprout, UsersRound, Wallet } from 'lucide-react';
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { AnalyticsResult } from '@/lib/analytics';
import { analyticsRange, buildAnalytics, previousAnalyticsRange } from '@/lib/analytics';
import { buildPrintableTeaTrend } from '@/lib/analytics-print-chart';
import type { PageProps, Team } from '@/lib/types';
import { TEAM_LABELS } from '@/lib/types';
import { addDays, currency, exportCSV, number, prettyDate, todayKampala } from '@/lib/format';
import { Button, Empty, Field, Input } from './ui';

const COLOURS={forest:'#184f3b',green:'#4c9271',olive:'#94ae83',brown:'#77513e',sand:'#c89b79',pale:'#e8d7c4',alert:'#c37d52',ink:'#263f36'};
const MONEY=(n:number)=>`UGX ${currency(n)}`;
const KG=(n:number)=>`${number(n,2)} kg`;
const compact=(n:number)=>Intl.NumberFormat('en-UG',{notation:'compact',maximumFractionDigits:1}).format(n);
const showDate=(d:string)=>prettyDate(d,{day:'numeric',month:'short',year:'numeric'});
const labelFor=(team:Team)=>TEAM_LABELS[team];
const tooltipMoney=(v:number | string | undefined)=>MONEY(Number(v||0));
const tooltipKg=(v:number | string | undefined)=>KG(Number(v||0));

function Trend({ current, previous, unit }: {current:number;previous:number;unit?:string}) {
  if(!Number.isFinite(current)||!Number.isFinite(previous))return <span className="analytics-trend neutral">Comparison unavailable</span>;
  if (previous===0) return <span className="analytics-trend neutral">{current===0?'No recorded change':'New vs prior period'}</span>;
  const ratio=(current-previous)/Math.abs(previous)*100;
  return <span className={`analytics-trend ${ratio>0?'positive':ratio<0?'negative':'neutral'}`}>{ratio>0?<ArrowUpRight size={14}/>:ratio<0?<ArrowDownRight size={14}/>:null}{ratio>0?'+':''}{ratio.toFixed(1)}% <span>vs previous {unit||'period'}</span></span>;
}
function Metric({label,value,description,icon:Icon,color,prior,current,unit}: {label:string;value:string;description:string;icon:typeof Leaf;color:string;prior:number;current:number;unit?:string}) {
  return <article className="analytics-metric"><div className="analytics-metric-heading"><span>{label}</span><span className="analytics-metric-icon" style={{color,background:`${color}12`}}><Icon size={18}/></span></div><div className="analytics-metric-value">{value}</div><div className="analytics-metric-desc">{description}</div><Trend current={current} previous={prior} unit={unit}/></article>;
}
function ChartPanel({title,subtitle,children,more}: {title:string;subtitle:string;children:ReactNode;more?:ReactNode}) {
  return <section className="analytics-panel"><div className="analytics-panel-head"><div><h2>{title}</h2><p>{subtitle}</p></div>{more}</div>{children}</section>;
}
function NoRecords({text}: {text:string}) {return <div className="analytics-empty"><Activity size={22}/><p>{text}</p></div>}
function MoneyRow({label,value,sub,emphasis}: {label:string;value:string;sub?:string;emphasis?:boolean}) {return <div className={`analytics-money-row ${emphasis?'emphasis':''}`}><div><span>{label}</span>{sub&&<small>{sub}</small>}</div><strong>{value}</strong></div>}
function IncomeBars({data}:{data:AnalyticsResult['sales']['byCrop']}) {return <div className="analytics-sales-list">{data.map(d=><div className="analytics-sales-line" key={d.crop}><div><span>{d.crop==='hass'?'Hass avocado':d.crop==='tea'?'Tea':'Coffee'}</span><strong>{MONEY(d.total)}</strong></div><div className="analytics-bar-track"><div style={{width:`${d.total>0?Math.min(100,d.total/Math.max(...data.map(x=>x.total),1)*100):0}%`,background:d.crop==='tea'?COLOURS.forest:d.crop==='coffee'?COLOURS.brown:COLOURS.olive}}/></div><small>{MONEY(d.received)} received</small></div>)}</div>}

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

function summaryCsv(data:AnalyticsResult): (string|number)[][] {
  const rows:(string|number)[][]=[['HORTE Estate Analytics','From',data.from,'To',data.to],['Metric','Value','Unit'],
    ['Registered casuals',data.workforce.registered,'people'],['Casual worker-days present',data.workforce.presentDays,'worker-days'],['Casual worker-days absent',data.workforce.absentDays,'worker-days'],['Attendance rate',data.workforce.attendanceRate===null?'N/A':data.workforce.attendanceRate,'%'],
    ['Pluckers with positive kg (worker-days)',data.workforce.pluckersWorkedDays,'worker-days'],['Completed leaf reports',data.workforce.completedLeafReports,'reports'],
    ['Tea dispatched field weight',data.tea.fieldKg,'kg'],['Tea factory matched weight',data.tea.factoryKg,'kg'],['Tea matched field weight',data.tea.matchedFieldKg,'kg'],['Tea unmatched field weight',data.tea.pendingKg,'kg'],['Tea gain/loss matched',data.tea.varianceKg,'kg'],
    ['Work-date wages recorded',data.payroll.wagesEarned,'UGX'],['Approved weekly wages in period',data.payroll.approvedWeekWages,'UGX'],['Cash wages paid in period',data.payroll.wagesPaid,'UGX'],['Wage cash balance through period end',data.payroll.cashBalanceAllWeeks,'UGX'],
    ['Approved expenses',data.expenses.approvedAmount,'UGX'],['Approved expenses paid',data.expenses.paidAmount,'UGX'],['Foods used',data.foods.usedKg,'kg'],['Coffee harvested',data.coffee.harvestedKg,'kg'],['Coffee dried',data.coffee.driedKg,'kg'],
    ['Recorded sales',data.sales.recordedTotal,'UGX'],['Sales receipts',data.sales.receivedTotal,'UGX'],['Pending expense records',data.pending.expenses,'records'],['Pending food records',data.pending.foods,'records'],['Pending coffee records',data.pending.coffee,'records'],[],
    ['Date','Dispatched field kg','Factory kg attributed to delivery date','Casual present worker-days','Casual absent worker-days','Wages earned UGX','Wages paid UGX','Approved expenses UGX','Food used kg','Coffee harvest kg','Coffee dry kg'],
    ...data.daily.map(d=>[d.date,d.fieldKg,d.factoryKg,d.casualPresent,d.casualAbsent,d.wages,d.payments,d.expenseAmount,d.foodUsedKg,d.coffeeHarvestKg,d.coffeeDryKg])];
  return rows;
}
const presetDays={'7d':7,'30d':30,'90d':90} as const;
type Preset=keyof typeof presetDays|'year'|'custom';
export function AnalyticsPage({state,actor,initialRecordWeek}:PageProps) {
  const today=todayKampala();
  const dashboardWeek = actor.roles.includes('director') && initialRecordWeek && initialRecordWeek <= today ? initialRecordWeek : undefined;
  const [preset,setPreset]=useState<Preset>(dashboardWeek ? 'custom' : '30d');
  const [from,setFrom]=useState(dashboardWeek ?? addDays(today,-29));
  const [to,setTo]=useState(dashboardWeek && addDays(dashboardWeek,6) < today ? addDays(dashboardWeek,6) : today);
  const [draftFrom,setDraftFrom]=useState(from),[draftTo,setDraftTo]=useState(to);
  const [error,setError]=useState('');
  const data=useMemo(()=>buildAnalytics(state,from,to),[state,from,to]);
  const earlier=useMemo(()=>{const p=previousAnalyticsRange(from,to);return buildAnalytics(state,p.from,p.to);},[state,from,to]);
  const isSupervisor=actor.roles.length>0&&actor.roles.every(r=>r==='supervisor');
  if(isSupervisor)return <Empty title="Analytics unavailable" description="The estate-wide analytics dashboard is available to the director, manager and clerk. Supervisors continue to view their own team records."/>;
  const selectedPeriod=`${showDate(from)} – ${showDate(to)}`;
  function choose(value:Preset){setPreset(value);setError('');if(value==='custom')return;const start=value==='year'?`${today.slice(0,4)}-01-01`:addDays(today,1-presetDays[value]);setFrom(start);setTo(today);setDraftFrom(start);setDraftTo(today);}
  function applyRange(){try{analyticsRange(draftFrom,draftTo);if(draftTo>today)throw new Error('The reporting period cannot end in the future.');setFrom(draftFrom);setTo(draftTo);setError('');}catch(e){setError(e instanceof Error?e.message:'Invalid reporting period.');}}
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
        <Button variant="secondary" className="analytics-export-btn" onClick={()=>exportCSV(`HORTE-analytics-${from}-to-${to}.csv`,summaryCsv(data))}><Download size={17}/> Export CSV</Button>
        <Button variant="secondary" className="analytics-print-btn" aria-label="Print analytics report or save as PDF" title="Print analytics or save as PDF" onClick={()=>window.print()}><Printer size={17}/> Print / Save PDF</Button>
      </div>
    </div>
    <div className="analytics-filter"><div className="analytics-filter-top"><div><strong>Reporting period</strong><small>Choose a period to update every metric and chart</small></div><span className="analytics-filter-zone">Africa/Kampala · Uganda time</span></div><div className="analytics-preset-row">{([['7d','7 days'],['30d','30 days'],['90d','90 days'],['year','This year'],['custom','Custom range']] as [Preset,string][]).map(([id,label])=><button key={id} type="button" className={`analytics-preset ${preset===id?'active':''}`} aria-pressed={preset===id} onClick={()=>choose(id)}>{label}</button>)}</div>{preset==='custom'&&<div className="analytics-custom"><Field label="Start date"><Input type="date" value={draftFrom} max={today} onChange={e=>setDraftFrom(e.target.value)}/></Field><Field label="End date"><Input type="date" value={draftTo} max={today} onChange={e=>setDraftTo(e.target.value)}/></Field><Button onClick={applyRange}>Apply dates</Button></div>}{error&&<p className="analytics-error" role="alert">{error}</p>}</div>
    <div className="analytics-metrics">
      <Metric icon={Leaf} color={COLOURS.forest} label="Tea dispatched" value={KG(data.tea.fieldKg)} description="Field weight · dated deliveries" current={data.tea.fieldKg} prior={earlier.tea.fieldKg}/>
      <Metric icon={UsersRound} color={COLOURS.green} label="Casual attendance" value={attendancePct===null?'—':`${number(attendancePct,1)}%`} description={`${number(data.workforce.presentDays,0)} present worker-days · ${turnover} registered`} current={attendancePct||0} prior={earlier.workforce.attendanceRate||0}/>
      <Metric icon={Wallet} color={COLOURS.brown} label="Recorded wages" value={MONEY(data.payroll.wagesEarned)} description="Actual work · excludes Friday estimates" current={data.payroll.wagesEarned} prior={earlier.payroll.wagesEarned}/>
      <Metric icon={CircleDollarSign} color={COLOURS.alert} label="Approved expenses" value={MONEY(data.expenses.approvedAmount)} description={`${data.expenses.approvedCount} approved expenditure records`} current={data.expenses.approvedAmount} prior={earlier.expenses.approvedAmount}/>
      <Metric icon={Coffee} color={COLOURS.brown} label="Coffee harvested" value={KG(data.coffee.harvestedKg)} description="Approved fresh coffee harvest" current={data.coffee.harvestedKg} prior={earlier.coffee.harvestedKg}/>
      <Metric icon={ChartNoAxesCombined} color={COLOURS.green} label="Sales received" value={MONEY(data.sales.receivedTotal)} description="Recorded cash received from crop sales" current={data.sales.receivedTotal} prior={earlier.sales.receivedTotal}/>
    </div>
    <div className="analytics-charts"><ChartPanel title="Green leaf performance" subtitle="Field dispatches vs matched factory weights, grouped by delivery date" more={<span className="analytics-head-pill">{data.tea.deliveries} deliveries</span>}>
      {anyTea?<div className="analytics-chart-wrap"><ResponsiveContainer width="100%" height="100%"><AreaChart data={data.series} margin={{top:12,right:10,bottom:0,left:0}}><defs><linearGradient id="analyticsLeafArea" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={COLOURS.green} stopOpacity={.25}/><stop offset="100%" stopColor={COLOURS.green} stopOpacity={.015}/></linearGradient><linearGradient id="analyticsFactoryArea" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={COLOURS.sand} stopOpacity={.19}/><stop offset="100%" stopColor={COLOURS.sand} stopOpacity={.01}/></linearGradient></defs><CartesianGrid vertical={false} stroke="#eee7df" strokeDasharray="3 5"/><XAxis dataKey="label" tickLine={false} axisLine={false} tick={{fill:'#90877d',fontSize:11}} minTickGap={17}/><YAxis tickLine={false} axisLine={false} width={50} tick={{fill:'#90877d',fontSize:11}} tickFormatter={compact}/><Tooltip contentStyle={{border:'1px solid #e8e1db',borderRadius:12,boxShadow:'0 12px 28px #2b362012'}} formatter={(v,name)=>[tooltipKg(v as number),name]}/><Area dataKey="fieldKg" name="Field kg" stroke={COLOURS.green} strokeWidth={2.6} fill="url(#analyticsLeafArea)" type="monotone"/><Area dataKey="factoryKg" name="Factory kg" stroke={COLOURS.brown} strokeWidth={2.3} fill="url(#analyticsFactoryArea)" type="monotone"/></AreaChart></ResponsiveContainer></div>:<NoRecords text="No dated tea deliveries or factory figures in this period."/>}{anyTea&&<PrintedLeafTrend series={data.series} pendingKg={data.tea.pendingKg}/>}
      <div className="analytics-chart-legend"><span><i style={{background:COLOURS.green}}/> Field dispatched</span><span><i style={{background:COLOURS.brown}}/> Factory received</span><small>Unmatched loads remain pending, never zero.</small></div>
    </ChartPanel><ChartPanel title="Casual attendance" subtitle="Monday–Saturday attendance across the three day-paid sectors" more={<span className="analytics-head-pill">{data.workforce.registered} workers</span>}>
      {attendancePie.length?<div className="analytics-donut-layout"><div className="analytics-donut"><ResponsiveContainer width="100%" height="100%"><PieChart><Pie data={attendancePie} dataKey="value" nameKey="name" innerRadius="68%" outerRadius="87%" paddingAngle={3} stroke="none">{attendancePie.map(item=><Cell key={item.name} fill={item.color}/>)}</Pie><Tooltip formatter={(v,name)=>[`${number(Number(v),0)} worker-days`,name]}/></PieChart></ResponsiveContainer><div className="analytics-donut-center"><strong>{attendancePct===null?'—':`${number(attendancePct,1)}%`}</strong><span>Attendance rate</span></div></div><div className="analytics-donut-labels">{attendancePie.map(d=><div key={d.name}><span><i style={{background:d.color}}/>{d.name}</span><strong>{number(d.value,0)}</strong></div>)}</div></div>:<NoRecords text="No completed casual attendance days in this period."/>}
      <div className="analytics-inline-note">An unchecked worker on today's register is marked unconfirmed until 8:00 AM.</div>
    </ChartPanel></div>
    <div className="analytics-split"><ChartPanel title="Attendance by sector" subtitle="Worker-days, not unique workers · three casual sectors"><div className="analytics-table-scroll"><table className="analytics-table"><thead><tr><th>Sector</th><th>Registered</th><th>Present</th><th>Absent</th><th>Rate</th></tr></thead><tbody>{data.workforce.sector.map(s=><tr key={s.team}><td><span className="analytics-sector-symbol"><Sprout size={14}/></span><strong>{labelFor(s.team)}</strong></td><td>{number(s.registered,0)}</td><td>{number(s.presentDays,0)}</td><td>{number(s.absentDays,0)}</td><td><span className="analytics-rate-track"><span style={{width:`${s.attendanceRate||0}%`}}/></span><strong>{s.attendanceRate===null?'—':`${number(s.attendanceRate,0)}%`}</strong></td></tr>)}</tbody></table></div><div className="analytics-foot-stats"><span>Plucker active worker-days <strong>{data.workforce.pluckersWorkedDays}</strong></span><span>Final leaf reports <strong>{data.workforce.completedLeafReports}</strong></span><span>Staff present worker-days <strong>{data.workforce.staffPresentDays}</strong></span><span>Staff absent worker-days <strong>{data.workforce.staffAbsentDays}</strong></span></div></ChartPanel>
    <ChartPanel title="Payroll movements" subtitle="Actual dated wages earned and cash payments to workers">{anyPay?<div className="analytics-chart-small"><ResponsiveContainer width="100%" height="100%"><BarChart data={data.series} margin={{left:0,right:12,top:10,bottom:0}}><CartesianGrid vertical={false} stroke="#eee7df" strokeDasharray="3 5"/><XAxis dataKey="label" tickLine={false} axisLine={false} minTickGap={20} tick={{fill:'#90877d',fontSize:11}}/><YAxis width={54} axisLine={false} tickLine={false} tickFormatter={compact} tick={{fill:'#90877d',fontSize:11}}/><Tooltip contentStyle={{border:'1px solid #e8e1db',borderRadius:12}} formatter={(v,name)=>[tooltipMoney(v as number),name]}/><Bar dataKey="wages" name="Earned" fill={COLOURS.green} radius={[3,3,0,0]} maxBarSize={24}/><Bar dataKey="payments" name="Paid" fill={COLOURS.brown} radius={[3,3,0,0]} maxBarSize={24}/></BarChart></ResponsiveContainer></div>:<NoRecords text="No wages or payments recorded in this period."/>}<div className="analytics-chart-legend"><span><i style={{background:COLOURS.green}}/> Wages earned</span><span><i style={{background:COLOURS.brown}}/> Cash paid</span></div></ChartPanel></div>
    <div className="analytics-detail-grid"><ChartPanel title="Tea & factory" subtitle="Matched deliveries · original dispatch dates" more={<Leaf size={18} color={COLOURS.green}/>}><div className="analytics-list"><MoneyRow label="Final leaf report weight" value={KG(data.tea.reportedKg)}/><MoneyRow label="Factory weight" value={KG(data.tea.factoryKg)} sub={`${data.tea.receipts} linked factory receipts`}/><MoneyRow label="Field weight matched" value={KG(data.tea.matchedFieldKg)}/><MoneyRow label="Awaiting factory matching" value={KG(data.tea.pendingKg)}/><MoneyRow label="Gain / loss on matched loads" value={`${data.tea.varianceKg>0?'+':''}${KG(data.tea.varianceKg)}`} emphasis/><MoneyRow label="Variance percentage" value={data.tea.variancePercent===null?'—':`${number(data.tea.variancePercent,2)}%`}/></div></ChartPanel>
    <ChartPanel title="Payroll & cash" subtitle="Cash receipts and wage liabilities" more={<Wallet size={18} color={COLOURS.brown}/>}><div className="analytics-list"><MoneyRow label="Wages earned (period)" value={MONEY(data.payroll.wagesEarned)}/><MoneyRow label="Approved work-date wages" value={MONEY(data.payroll.approvedWeekWages)}/><MoneyRow label="Cash received (period)" value={MONEY(data.payroll.cashReceived)}/><MoneyRow label="Cash wages paid (period)" value={MONEY(data.payroll.wagesPaid)}/><MoneyRow label="Wage cash held through end" value={MONEY(data.payroll.cashBalanceAllWeeks)} emphasis/><MoneyRow label="Approved wages still owed" value={MONEY(data.payroll.wagesOwedAllWeeks)}/></div><div className="analytics-mini-note">{data.payroll.approvedWeeks} approved payroll weeks · {data.payroll.requisitionsApproved}/{data.payroll.requisitionsSubmitted} requisitions approved{data.payroll.incompleteDailyEntries>0?` · ${data.payroll.incompleteDailyEntries} daily wage entries still incomplete`:''}</div></ChartPanel>
    <ChartPanel title="Expense control" subtitle="Only manager-approved amounts are included" more={<FileCheck2 size={18} color={COLOURS.alert}/>}><div className="analytics-list"><MoneyRow label="Approved expense amount" value={MONEY(data.expenses.approvedAmount)} emphasis/><MoneyRow label="Payments recorded" value={MONEY(data.expenses.paidAmount)}/><MoneyRow label="Approved yet unpaid" value={MONEY(data.expenses.unpaidAmount)}/><MoneyRow label="Awaiting approval" value={`${data.expenses.awaitingCount} records`}/></div>{data.expenses.byCategory.length>0&&<div className="analytics-expenses"><strong>By expense category</strong>{data.expenses.byCategory.slice(0,5).map(e=><div key={e.category}><span>{e.category}</span><b>{MONEY(e.amount)}</b></div>)}</div>}</ChartPanel></div>
    <div className="analytics-detail-grid"><ChartPanel title="Food store" subtitle="Approved usage within the period · balance through period end" more={<PackageCheck size={18} color={COLOURS.olive}/>}><div className="analytics-food-grid">{data.foods.rows.map(f=><div key={f.item} className="analytics-food-item"><small>{f.item==='posho'?'Posho':f.item==='beans'?'Beans':'Salt'}</small><strong>{KG(f.usedKg)}</strong><span>Used</span><div className="analytics-food-rule"/><small>In stock: <b>{KG(f.balanceKg)}</b></small><small>Restocked: {KG(f.restockedKg)}</small></div>)}</div><div className="analytics-mini-note">Total usage {KG(data.foods.usedKg)} · {data.foods.pendingCount} unapproved food entries excluded</div></ChartPanel>
    <ChartPanel title="Coffee production" subtitle="Approved input, harvest and drying records" more={<Coffee size={18} color={COLOURS.brown}/>}><div className="analytics-coffee-grid"><div><span>Fresh harvested</span><strong>{KG(data.coffee.harvestedKg)}</strong></div><div><span>Dried weight</span><strong>{KG(data.coffee.driedKg)}</strong></div><div><span>Input applications</span><strong>{data.coffee.inputCount}</strong></div><div><span>Input materials</span><strong>{KG(data.coffee.inputKg)}</strong><small>{number(data.coffee.inputLitres,2)} litres additionally</small></div></div><div className="analytics-recovery"><Scale size={16}/><span>Linked batch recovery</span><strong>{data.coffee.meanRecoveryPct===null?'—':`${number(data.coffee.meanRecoveryPct,1)}%`}</strong></div><p className="analytics-mini-note">{data.coffee.dryingRecoveryPairs} linked, approved drying batches. This is not a ratio of unrelated period totals.</p></ChartPanel>
    <ChartPanel title="Production & sales" subtitle="Recorded sales by crop · receipt amounts" more={<CircleDollarSign size={18} color={COLOURS.green}/>}><div className="analytics-list"><MoneyRow label="Sales recorded" value={MONEY(data.sales.recordedTotal)}/><MoneyRow label="Sales cash received" value={MONEY(data.sales.receivedTotal)} emphasis/><MoneyRow label="Outstanding sale balance" value={MONEY(data.sales.outstandingTotal)}/></div><IncomeBars data={data.sales.byCrop}/><div className="analytics-mini-note">{data.sales.entries} sales and {data.sales.productionEntries} legacy production entries for this period</div></ChartPanel></div>
    <section className="analytics-pending"><div className="analytics-pending-head"><div><span className="analytics-pending-icon"><LockKeyhole size={18}/></span><div><h2>Completion & review</h2><p>Items needing action are separate from approved financial and production totals.</p></div></div><span>{pendingTotal} pending</span></div><div className="analytics-pending-grid">{[{name:'Expenses',count:data.pending.expenses},{name:'Foods',count:data.pending.foods},{name:'Coffee',count:data.pending.coffee},{name:'Pay requisitions',count:data.pending.requisitions},{name:'Daily leaf reports',count:data.pending.reports},{name:'Factory receipts',count:data.pending.factoryReceipts}].map(s=><div key={s.name}><span>{s.name}</span><strong>{s.count}</strong></div>)}</div><p className="analytics-mini-note">Past drafts remain assigned to their original activity week. Unapproved entries do not appear in approved totals. Missing daily reports are counted only on working days with registered pluckers.</p></section>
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
