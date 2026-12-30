'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import { LayoutDashboard, NotebookPen, Truck, UsersRound, Wallet, Banknote, ReceiptText, Sprout, ChartNoAxesCombined, History, Settings2, Leaf, Coffee, Menu, X, ChevronRight, ChevronLeft, CalendarDays, RefreshCw, Plus, CheckCircle2, AlertCircle, LoaderCircle, ArrowUpRight, ShieldCheck, Archive, Warehouse, FlaskConical } from 'lucide-react';
import { AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import type { EstateState, Actor, Action, PageProps, StoreSection, Team } from '@/lib/types';
import { TEAMS, TEAM_LABELS } from '@/lib/types';
import { addDays, currency, money, number, todayKampala, mondayOf, weekLabel, prettyDate, hasRole } from '@/lib/format';
import { emptyState, calculatePayroll, calculateCash, getWeek, deliveryFieldKg, receiptFactoryShares, plannedPaymentDate } from '@/lib/domain';
import { overviewLeaf, overviewWages, workDayLabel } from '@/lib/overview';
import { DirectorDashboard } from './director-dashboard';
import { WorkCalendarPage, CalendarSummary } from './work-calendar';
import { reconcilePayroll } from '@/lib/payroll-reconciliation';
import { OverviewFunding } from './overview-funding';
import { newId } from '@/lib/id';
import { LocalAuth } from './local-auth';
import { RegisterPage, TeaPage } from './operations';
import { DailyAttendancePage } from './daily-attendance';
import { CoffeePage } from './coffee';
import { HassPage } from './hass';
import { LivestockPage } from './livestock';
import { BookOpen, Egg } from 'lucide-react';
import { ReceiptBook } from './receipt-book';
import { TeaInputsPage } from './tea-inputs';
import { StorePage } from './store';
import { ReportsPage } from './reports';
import { AnalyticsPage } from './analytics';
import { AccountActions } from './account-actions';
import { DraftsPage } from './drafts';
import { previousWeekDrafts } from '@/lib/drafts';
import { inWorkWeek } from '@/lib/work-weeks';
import { SidebarAttentionBadge, type SidebarAttentionSummary } from './attention';
import { attentionAccountScope, type AttentionTarget } from '@/lib/attention';
import { RecruitmentPage } from './recruitment';
import { PayrollPage, RatesPage } from './finance';
import { ExpensesPage, ProductionPage, AuditPage, SettingsPage, activityLabel } from './management';
import { Badge, Button, Panel, PageHeading, Stat, Help, Empty, Modal, IconButton } from './ui';

import { clearSharedDeadline, readIdleSession, SessionTimeout, type ActivityControl, type IdleSession } from './session-timeout';

const nav = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard, group: 'ESTATE' },
  { id: 'calendar', label: 'Work calendar', icon: CalendarDays },
  { id: 'analytics', label: 'Analytics', icon: ChartNoAxesCombined },
  { id: 'recruitment', label: 'Recruitment', icon: UsersRound },
  { id: 'register', label: 'Daily register', icon: NotebookPen },
  { id: 'tea', label: 'Tea deliveries', icon: Truck },
  { id: 'tea-inputs', label: 'Tea operations', icon: FlaskConical },
  { id: 'workers', label: 'People & attendance', icon: UsersRound },
  { id: 'inputs', label: 'Store', icon: Warehouse },
  { id: 'coffee', label: 'Coffee', icon: Coffee },
  { id: 'hass', label: 'Hass operations', icon: Sprout },
  { id: 'livestock', label: 'Livestock', icon: Egg },
  { id: 'payroll', label: 'Payroll & cash', icon: Wallet, group: 'FINANCE' },
  { id: 'rates', label: 'Wage rates', icon: Banknote },
  { id: 'expenses', label: 'Expenses', icon: ReceiptText },
  { id: 'production', label: 'Production & sales', icon: Sprout },
  { id: 'receipt-book', label: 'Receipt book', icon: BookOpen },
  { id: 'drafts', label: 'Previous-week drafts', icon: Archive, group: 'MANAGEMENT' },
  { id: 'reports', label: 'Reports', icon: ChartNoAxesCombined },
  { id: 'audit', label: 'Activity & audit', icon: History },
  { id: 'settings', label: 'Estate settings', icon: Settings2 },
];
type ServerData = { state?: EstateState; actor?: Actor; revision?: number; error?: string };
type PendingOperation = { operationId: string; revision: number; action: Action; actorId: string };
const PENDING_KEY = 'horte-pending-save-v1';
const signedOutActor: Actor = { id: '', name: 'Your estate', email: '', roles: [] };

function WeeklyPicker({ week, end, onChange }: { week: string; end?: string; onChange: (week: string) => void }) {
  const label = end && end < addDays(week, 5)
    ? `${prettyDate(week, {day:'numeric', month:'short'})} – ${prettyDate(end)}`
    : weekLabel(week);
  return <div className="week-selector"><IconButton aria-label="Previous week" onClick={()=>onChange(addDays(week,-7))}><ChevronLeft/></IconButton><CalendarDays size={15}/><span>{label}</span><IconButton aria-label="Next week" onClick={()=>onChange(addDays(week,7))}><ChevronRight/></IconButton></div>;
}

export function Overview(props: PageProps & {
  navigate: (view: string) => void;
  onNavigate: (view: string, target?: AttentionTarget) => void;
}) {
  const {state, actor, weekStart, setWeekStart, navigate, onNavigate} = props;
  if (hasRole(actor, 'director')) return <DirectorDashboard {...props}
    picker={<WeeklyPicker week={weekStart} onChange={setWeekStart}/>}/>;
  const {series, fieldKg, end} = overviewLeaf(state, weekStart);
  const dates = series.map(point => point.date);
  const week = getWeek(state, weekStart);
  const payroll = calculatePayroll(state, weekStart);
  const cash = calculateCash(state, weekStart);
  const wageFunds = overviewWages(state, weekStart, cash);
  const openPayroll = (payrollTab: 'transfers' | 'reconciliation' | 'forecast' | 'weekly' | 'payments', recordId?: string) =>
    onNavigate('payroll', { weekStart, payrollTab, recordId });
  const casualIds=new Set(state.people.filter(p=>p.kind==='casual').map(p=>p.id));
  const workers=new Set(state.attendance.filter(a=>dates.includes(a.date)&&a.status==='present'&&casualIds.has(a.personId)).map(a=>a.personId));
  const totalWages=payroll.reduce((s,r)=>s+r.gross,0), missingRates=payroll.reduce((s,r)=>s+r.missingRates,0);
  const today = todayKampala();
  const missingDays = payroll.reduce((s,r)=>s+r.daily.filter(day=>day.date<=today && day.quantity===null).length,0);
  const matches=new Map<string,{field:number;factory:number}>();
  state.receipts.forEach(r=>receiptFactoryShares(r).forEach(s=>{const x=matches.get(s.deliveryId)||{field:0,factory:0};matches.set(s.deliveryId,{field:x.field+s.fieldKg,factory:x.factory+s.factoryKg});}));
  const pending=state.deliveries.filter(d=>inWorkWeek(d.date,weekStart)&&deliveryFieldKg(d)-(matches.get(d.id)?.field||0)>0.0005);
  const olderDrafts=previousWeekDrafts(state,actor);
  const recent=[...state.deliveries].filter(d=>dates.includes(d.date)).sort((a,b)=>b.date.localeCompare(a.date)).slice(0,4);
  const final=week.final; const progress=totalWages?Math.min(100,cash.paid/totalWages*100):0;
  const supervisorOnly=actor.roles.length>0&&actor.roles.every(r=>r==='supervisor');
  const calendar = (week.calendar || hasRole(actor,'manager')) && <CalendarSummary week={week} open={()=>navigate('calendar')}/>;
  if(supervisorOnly)return <><PageHeading eyebrow="ESTATE" title="Your team overview" description="Review the work recorded from your team’s source books."><WeeklyPicker week={weekStart} onChange={setWeekStart}/></PageHeading>{calendar}<div className="stat-grid"><Stat label="Team workers" value={state.people.length}/><Stat label="Casuals who worked" value={workers.size}/><Stat label="Field kilograms" value={number(fieldKg)}/><Stat label="Recorded attendances" value={state.attendance.filter(a=>dates.includes(a.date)).length}/></div><Help>Supervisors continue to keep source books. The clerk enters attendance and weighings into HORTE.</Help><Button onClick={()=>navigate('register')}>Open team register</Button></>;
  return <><PageHeading eyebrow="YOUR ESTATE, AT A GLANCE" title="Estate overview" description="Recorded work, funding and payments for the selected week."><WeeklyPicker week={weekStart} end={end} onChange={setWeekStart}/><Button onClick={()=>navigate('register')}>{hasRole(actor,'clerk')?<><Plus/>Daily entry</>:<><NotebookPen/>View register</>}</Button></PageHeading>
    {calendar}
    {!state.people.length&&<div className="hero-card"><div className="hero-content"><div className="eyebrow">WELCOME TO HORTE</div><h2>A fresh start for your estate records.</h2><p>Add your workers and staff, assign account roles, and let the manager set the first wage rates. Every new record will build your estate’s history.</p><div className="heading-actions"><Button onClick={()=>navigate('recruitment')}><UsersRound/>Recruit workers</Button><Button variant="secondary" onClick={()=>navigate('settings')}>Set account roles</Button></div></div><Leaf className="hero-leaf" size={200}/></div>}
    <div className="stat-grid"><Stat label="Green leaf plucked" value={<>{number(fieldKg,3)}<small>kg</small></>} note="Recorded field weights" icon={<Leaf/>}/><Stat label="Casual workers" value={workers.size} note="Actual turnout across all four teams" icon={<UsersRound/>}/><Stat label="Actual wages" value={currency(totalWages)} note={missingRates?`UGX · ${missingRates} rate entries pending`:`UGX · ${final?'final approved':'recorded actual work'}`} icon={<Banknote/>}/><Stat label="Cash remaining" value={currency(cash.expected)} note={`${money(cash.reserved)} reserved for wages`} icon={<Wallet/>} tone="emphasis"/></div>
    <OverviewFunding state={state} actor={actor} weekStart={weekStart}
      report={reconcilePayroll(state, weekStart, payroll, cash)} onReconcile={() => openPayroll('reconciliation')}
      onTransfers={() => openPayroll('transfers')}
      onOpen={id => openPayroll('forecast', id)}
      onExpenses={() => onNavigate('expenses', { weekStart })} />
    <div className="dashboard-grid"><Panel><div className="panel-header"><div><h2>Green leaf production</h2><p>{workDayLabel(weekStart)} – {workDayLabel(end)}</p></div><Badge tone="green">Tea</Badge></div><div className="chart-container">{series.some(point => point.kg !== null) ? <ResponsiveContainer width="100%" height="100%"><AreaChart data={series} margin={{top:5,right:24,bottom:4,left:0}}><defs><linearGradient id="horteLeafFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#9bbd7c" stopOpacity={.45}/><stop offset="100%" stopColor="#dfead3" stopOpacity={.06}/></linearGradient></defs><CartesianGrid vertical={false} stroke="#edf1e6" strokeDasharray="3 4"/><XAxis dataKey="day" axisLine={false} tickLine={false} tick={{fill:'#89977e',fontSize:12}} dy={10}/><YAxis axisLine={false} tickLine={false} tick={{fill:'#93a185',fontSize:12}} width={52} tickFormatter={v=>number(v,0)}/><Tooltip contentStyle={{borderRadius:9,border:'1px solid #dfe8d6',fontSize:14}} formatter={(value)=>[`${number(Number(value),3)} kg`,'Field leaf']}/><Area type="monotone" dataKey="kg" stroke="#719950" strokeWidth={2.4} fill="url(#horteLeafFill)" dot={{r:3, fill:'#47713b'}} connectNulls={false} activeDot={{r:5,fill:'#466f33',stroke:'white',strokeWidth:3}}/></AreaChart></ResponsiveContainer> : <Empty title="No field weights recorded" description="The chart fills in as individual plucker weights are saved."/>}</div><div className="chart-footer"><span className="legend-dot"/> Recorded kilograms only · gaps indicate no entry</div></Panel>
    <Panel className="cash-card">
      <div className="cash-kicker">
        <h3>Weekly payroll</h3>
        <Badge tone={final?'green':'amber'}>{final ? (cash.owed ? 'Approved' : 'Settled') : 'Provisional'}</Badge>
      </div>
      <div className="cash-amount"><small>UGX </small>{currency(totalWages)}</div>
      <p className="muted" style={{fontSize:13,marginTop:5}}>
        {!dates.length ? 'No working days scheduled' : (final ? 'Approved work through ' : plannedPaymentDate(week) ? 'Last workday ' : 'Default week end ') + workDayLabel(end)}
      </p>
      <div className="progress-track"><div className="progress-fill" style={{width:`${progress}%`}}/></div>
      <div className="cash-detail"><span>Physical cash on hand</span><strong>{money(cash.expected)}</strong></div>
      <div className="cash-detail"><span>Wages in Mobile Money</span><strong>{money(wageFunds.wallet)}</strong></div>
      {wageFunds.pending > 0 && <div className="cash-detail"><span>Pending or disputed</span><strong>{money(wageFunds.pending)}</strong></div>}
      <div className="cash-detail"><span>Paid to workers</span><strong>{money(cash.paid)}</strong></div>
      <div className="cash-detail"><span>{final ? 'Unpaid wages' : 'Unpaid provisional wages'}</span><strong>{money(cash.owed)}</strong></div>
      {wageFunds.toWithdraw > 0 && <div className="cash-detail"><span>To withdraw for wages</span><strong>{money(wageFunds.toWithdraw)}</strong></div>}
      <div className="cash-detail"><span>Additional wage funding needed</span><strong>{money(wageFunds.unfunded)}</strong></div>
      <div className="help-note">
        {wageFunds.pending > 0 && <>Pending and disputed transfers count towards funding until resolved. Only physical cash can be paid out. </>}
        {final ? cash.owed ? 'Record each worker’s acknowledgement after payment.' : 'All approved wages have been paid.'
          : 'Wages use recorded attendance and field weights. Funding estimates are excluded.'}
      </div>
      {(wageFunds.wallet > 0 || wageFunds.pending > 0) && <Button variant="ghost" onClick={()=>openPayroll('transfers')}>Review Mobile Money</Button>}
      <Button variant="secondary" onClick={()=>openPayroll(final?'payments':'weekly')}>
        {final?'View payments':'Review weekly payroll'}
      </Button>
    </Panel></div>
    <div className="dashboard-grid"><Panel><div className="panel-header"><div><h2>Recent tea deliveries</h2><p>From the field to Muzizi Tea Factory</p></div><Button variant="ghost" onClick={()=>navigate('tea')}>View all</Button></div>{recent.length?<div className="table-wrap"><table className="data-table"><thead><tr><th>Delivery</th><th className="numeric">Field kg</th><th className="numeric">Factory kg</th><th>Status</th></tr></thead><tbody>{recent.map(d=>{const field=deliveryFieldKg(d),match=matches.get(d.id);const covered=match&&Math.abs(match.field-field)<.001;return <tr key={d.id}><td><strong>{d.code}</strong><small>{prettyDate(d.date,{day:'numeric',month:'short'})} · {d.vehicle||'Hired truck'}</small></td><td className="numeric">{number(field)}</td><td className="numeric">{match?number(match.factory):'—'}</td><td><Badge tone={covered?'green':match?'blue':'amber'}>{covered?'Matched':match?'Part matched':'Awaiting receipt'}</Badge></td></tr>;})}</tbody></table></div>:<Empty title="No deliveries this week" description="Create a load from the recorded field weighings, then match the factory receipt when it returns."><Button variant="secondary" onClick={()=>navigate('tea')}>Open tea deliveries</Button></Empty>}</Panel>
    <Panel><div className="panel-header"><div><h2>Across the estate</h2><p>Recorded labour by crop</p></div><Sprout size={19} color="#829875"/></div>{([{crop:'tea',label:'Tea fields',icon:Leaf},{crop:'coffee',label:'Coffee',icon:Coffee},{crop:'hass',label:'Hass avocado',icon:Sprout}] as const).map(c=>{const rows=payroll.filter(r=>r.quantity>0 && (c.crop==='tea'?r.team.startsWith('tea'):r.team===c.crop));return <div className="crop-row" key={c.crop}><div className={`crop-icon ${c.crop}`}><c.icon size={19}/></div><div className="crop-row-main"><strong>{c.label}</strong><small>{new Set(rows.map(r=>r.workerId)).size} workers with recorded activity</small></div><div className="crop-row-total">{currency(rows.reduce((s,r)=>s+r.gross,0))}<small>UGX earned</small></div></div>;})}<div style={{padding:'14px 22px',fontSize:12,color:'#8c997e'}}>Tea includes pluckers and shamba casuals.</div></Panel></div>
    <div className="two-column"><Panel><div className="panel-header"><div><h2>Needs your attention</h2><p>A few things to keep the week moving</p></div><ClipboardListIcon/></div><div className="action-list">{olderDrafts.length>0&&<button className="action-item" onClick={()=>navigate('drafts')}><Archive/><div>{olderDrafts.length} previous-week drafts<small>Kept in their original weeks for separate completion</small></div><ChevronRight size={16}/></button>}<button className="action-item" onClick={()=>navigate('tea')}><ReceiptText/><div>{pending.length?`${pending.length} ${pending.length===1?'delivery awaits':'deliveries await'} complete receipts`:'Selected-week factory records are up to date'}<small>Keep pending factory figures separate from confirmed weights</small></div><ChevronRight size={16}/></button><button className="action-item" onClick={()=>navigate(missingRates?'rates':'register')}><NotebookPen/><div>{missingRates?`${missingRates} work entries need a rate`:missingDays?`${missingDays} daily entries need confirmation`:'Daily work and attendance'}<small>Review worker IDs, quantities and source-book references</small></div><ChevronRight size={16}/></button><button className="action-item" onClick={()=>openPayroll(final?'payments':'weekly')}><Wallet/><div>{final ? cash.owed ? `${money(cash.owed)} in outstanding wages` : 'Payroll settled' : 'Review recorded wages'}<small>{final?'Check payouts against the approved register':`Complete actual work through ${workDayLabel(end)} before approval`}</small></div><ChevronRight size={16}/></button></div></Panel><Panel><div className="panel-header"><div><h2>Latest activity</h2><p>Entries and approvals, with a clear trail</p></div><Button variant="ghost" onClick={()=>navigate('audit')}>View all</Button></div><div className="action-list">{state.audit.length?[...state.audit].slice(-3).reverse().map(a=><div className="action-item" key={a.id}><CheckCircle2/><div>{activityLabel(a)}<small>{a.actor} · {new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',timeZone:'Africa/Kampala'}).format(new Date(a.at))}</small></div></div>):<div style={{padding:'18px 0 26px',fontSize:14,color:'#8a977d'}}>Your first saved record will appear here.</div>}</div></Panel></div>
  </>;
}
function ClipboardListIcon(){return <NotebookPen size={19} color="#829875"/>;}

export default function HorteApp() {
  const [expired, setExpired] = useState(false);
  const expire = useCallback(() => setExpired(true), []);
  // Unmount the entire workspace so late network responses cannot restore private data.
  if (expired) return <main className="horte-login-page">
    <LocalAuth expired onAuthenticated={async () => setExpired(false)}/>
  </main>;
  return <Workspace onExpire={expire}/>;
}

function Workspace({ onExpire }: { onExpire: () => void }) {
  const [session, setSession] = useState<IdleSession | null>(null);
  const activityControl = useRef<ActivityControl | null>(null);
  const [signingOut,setSigningOut] = useState(false);
  const [state,setState]=useState<EstateState>(emptyState); const stateRef=useRef(state);
  const [actor,setActor]=useState<Actor>(signedOutActor); const actorRef=useRef(actor);
  const [view,setView]=useState('overview'); const [registerTeam,setRegisterTeam]=useState<Team|'staff'|undefined>(); const [payrollTab,setPayrollTab]=useState<'transfers'|'reconciliation'|'forecast'|'weekly'|'payments'|'cash'>('forecast'); const [weekStart,setWeek]=useState(mondayOf(todayKampala())); const [selectedDate,setSelectedDate]=useState(todayKampala());
  const [loading,setLoading]=useState(true); const [busy,setBusy]=useState(false); const busyRef=useRef(false); const revision=useRef(0); const [error,setError]=useState(''); const [errorStatus,setErrorStatus]=useState(0);
  const [menu,setMenu]=useState(false);const [isMobile,setIsMobile]=useState(false);const [serverReachable,setServerReachable]=useState(true);const [help,setHelp]=useState(false);const [epoch,setEpoch]=useState(0);
  const [storeSection, setStoreSection] = useState<StoreSection>('crops');
  const [recordTarget,setRecordTarget]=useState<{recordId?:string;weekStart?:string}>({});
  const [sidebarAttention,setSidebarAttention]=useState<SidebarAttentionSummary|null>(null);
  const [toasts,setToasts]=useState<{id:string;text:string;kind:string}[]>([]); const requestNumber=useRef(0);
  function notify(text:string,kind:'success'|'error'='success'){const id=newId();setToasts(v=>[...v.slice(-2),{id,text,kind}]);setTimeout(()=>setToasts(v=>v.filter(t=>t.id!==id)),6500);}
  function snapshot(data:EstateState,user?:Actor,rev?:number){stateRef.current=data;setState(data);if(user){actorRef.current=user;setActor(user);}if(rev!==undefined)revision.current=rev;}
  function navigate(next:string, section:StoreSection='crops'){
    // A deliberate visit to an earlier draft must not leave the working register
    // on an old week after the user returns to ordinary navigation.
    const today=todayKampala();
    if(!hasRole(actor,'director') && recordTarget.weekStart && recordTarget.weekStart<mondayOf(today) && weekStart===recordTarget.weekStart){
      setWeek(mondayOf(today));setSelectedDate(today);setRegisterTeam(undefined);setPayrollTab('forecast');setEpoch(value=>value+1);
    }
    setStoreSection(section);
    setRecordTarget({});setView(next);setMenu(false);
    const url=new URL(window.location.href);url.searchParams.set('view',next);
    if (next === 'inputs' && section !== 'crops') url.searchParams.set('section', section);
    else url.searchParams.delete('section');
    window.history.replaceState({},'',url.pathname+url.search);window.scrollTo({top:0,behavior:'smooth'});
  }
  function selectWeek(value:string){const week=mondayOf(value);setWeek(week);const today=todayKampala();setSelectedDate(today>=week&&today<=addDays(week,5)?today:week>today?week:addDays(week,5));}
  async function fetchLive(showLoader=true) {
    const run=++requestNumber.current; if(showLoader)setLoading(true); setError(''); setErrorStatus(0);
    let reachedServer=false;
    try {
      const response=await fetch('/api/state',{cache:'no-store'}); reachedServer=true;
      const currentSession = readIdleSession(response);
      const data=await response.json() as ServerData;
      if(run!==requestNumber.current)return;
      if(response.status===401 && actorRef.current.id) return onExpire();
      setServerReachable(true);
      if(!response.ok||!data.state||!data.actor){setErrorStatus(response.status);if(response.status===401||response.status===403)snapshot(emptyState(),signedOutActor,0);throw new Error(data.error||'The estate could not be opened. Please retry.');}
      if (!currentSession) return onExpire();
      setSession(previous => previous?.id === currentSession.id ? previous : currentSession);
      snapshot(data.state,data.actor,data.revision);setErrorStatus(0);
    } catch(e) {
      if(run===requestNumber.current){if(!reachedServer)setServerReachable(false);setError(e instanceof Error?e.message:'The HORTE server could not be reached.');}
    } finally {if(run===requestNumber.current)setLoading(false);}
  }
  function openAttention(next:string, target?:AttentionTarget) {
    if(busyRef.current||!nav.some(item=>item.id===next))return;
    navigate(next, target?.storeSection ?? (target?.recordId?.startsWith('feed_') ? 'feeds' : 'crops'));
    if(target?.weekStart)selectWeek(target.weekStart);
    if(target?.date)setSelectedDate(target.date);
    if(target?.registerSection)setRegisterTeam(target.registerSection);
    if(target?.payrollTab)setPayrollTab(target.payrollTab);
    setEpoch(value=>value+1);
    setRecordTarget({recordId:target?.recordId,weekStart:target?.weekStart});
    // Refresh only after a deliberate navigation; background alert polls never replace an open form.
    void fetchLive();
  }
  async function logout() {
    if(busyRef.current)return;busyRef.current=true;setBusy(true);
    const deadline = activityControl.current?.stop() ?? session?.deadline;
    setSigningOut(true);
    // Discard any background state read started before the sign-out.
    requestNumber.current++;
    try {
      const response=await fetch('/api/auth',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'logout'}),signal:AbortSignal.timeout(15000)});
      const data=await response.json() as {ok?:boolean;error?:string};
      if(!response.ok||!data.ok)throw new Error(data.error||'Sign-out was not completed. Please retry.');
      if (session) clearSharedDeadline(session.id);
      setSession(null);
      snapshot(emptyState(),signedOutActor,0);setEpoch(value=>value+1);setMenu(false);navigate('overview');
      await fetchLive();
    } catch(cause) {
      if (!session || !deadline || Date.now() >= deadline) return onExpire();
      setSession({...session,deadline});
      notify(cause instanceof Error?cause.message:'The HORTE server could not be reached.','error');
    }
    finally {busyRef.current=false;setBusy(false);setSigningOut(false);}
  }
  useEffect(()=>{
    const media=window.matchMedia('(max-width:760px)');
    setIsMobile(media.matches);
    const update=()=>setIsMobile(media.matches);
    media.addEventListener('change',update);
    const url=new URL(window.location.href);
    const initialView=url.searchParams.get('view');
    if (initialView === 'foods') {
      url.searchParams.set('view', 'inputs');
      url.searchParams.set('section', 'foods');
      window.history.replaceState({}, '', url.pathname + url.search + url.hash);
    }
    if (initialView === 'inputs' || initialView === 'foods') {
      const section = url.searchParams.get('section');
      setStoreSection(section === 'foods' || section === 'feeds' ? section : 'crops');
      setView('inputs');
    } else if(initialView && nav.some(n=>n.id===initialView)) setView(initialView);
    // Old browser-only demo data must never become the active estate workspace.
    // Removing only these known demo keys does not touch SQLite estate records.
    try {localStorage.removeItem('horte-demo-workspace-v1');localStorage.removeItem('horte-workspace');}catch{}
    if(url.searchParams.has('workspace')){
      url.searchParams.delete('workspace');
      window.history.replaceState({},'',url.pathname+url.search+url.hash);
    }
    void fetchLive();
    return()=>{media.removeEventListener('change',update);};
  },[]);
  const supervisorOnly=actor.roles.length>0&&actor.roles.every(r=>r==='supervisor');
  const director = hasRole(actor, 'director');
  const viewLabel = director && view === 'overview' ? 'Director dashboard' : nav.find(n => n.id === view)?.label;
  useEffect(() => {
    if (!director || view !== 'overview' || loading || error) return;
    const refresh = () => {
      if (!document.hidden && !busyRef.current) void fetchLive(false);
    };
    const interval = window.setInterval(refresh, 60000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [director, view, loading, error]);
  const activeSidebarAttention=!loading&&!error&&hasRole(actor,'director','clerk','manager')&&sidebarAttention?.scope===attentionAccountScope(actor)?sidebarAttention:null;
  useEffect(()=>{if(supervisorOnly&&!['overview','calendar','register','workers','reports'].includes(view))setView('overview');},[supervisorOnly,view]);
  async function send(operation:PendingOperation) {
    const request=()=>fetch('/api/state',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(operation)});
    let result:Response;
    try {try{result=await request();}catch{result=await request();}}
    catch {setServerReachable(false);throw new Error('The HORTE server could not be reached. Keep this form open and retry when the server is running.');}
    setServerReachable(true);const data=await result.json() as ServerData;return{result,data};
  }
  async function dispatch(type:string,payload:Record<string,unknown>={}){
    if (busyRef.current) return false;
    busyRef.current=true;
    setBusy(true);
    // A background read started before this save must not restore an older revision.
    requestNumber.current++;
    try {
      const actorId=actorRef.current.id;
      const key=PENDING_KEY+':'+actorId;
      const legacy=sessionStorage.getItem(PENDING_KEY);
      if (legacy && JSON.parse(legacy).actorId===actorId && !sessionStorage.getItem(key)) {
        sessionStorage.setItem(key,legacy);
        sessionStorage.removeItem(PENDING_KEY);
      }
      const pending:PendingOperation|null=JSON.parse(sessionStorage.getItem(key)||'null');
      const action={type,payload};
      if (pending && pending.actorId!==actorId) throw new Error('Sign in with the original account to retry this save.');
      const different=pending && JSON.stringify(pending.action)!==JSON.stringify(action);
      if (different && !window.confirm('An earlier save ('+pending.action.type+') is unconfirmed. Retry only that save? This will close the current form without saving its changes. Choose Cancel to keep your entries.')) return false;
      const operation=pending ?? {operationId:newId(),revision:revision.current,action,actorId};
      if (!pending) sessionStorage.setItem(key,JSON.stringify(operation));
      const {result,data}=await send(operation);
      if (!result.ok || !data.state || !data.actor) {
        if (result.status===401 || result.status===403) {
          // A sign-in failure cannot tell us whether an earlier attempt committed.
          await fetchLive(false);
        } else if (result.status===409) {
          sessionStorage.removeItem(key);
          if (window.confirm((data.error || 'Another user saved a change.')+' Your changes were not saved. Refresh and discard your entries? Choose Cancel to keep the form open and copy your work before refreshing.')) {
            await fetchLive();
          }
          return false;
        } else if (result.status>=400 && result.status<500 && ![408,429].includes(result.status)) {
          sessionStorage.removeItem(key);
        }
        throw new Error(data.error||'The save could not be confirmed. Retry when connected.');
      }
      sessionStorage.removeItem(key);
      snapshot(data.state,data.actor,data.revision);
      if (different) {
        setEpoch(v=>v+1);
        notify('The previous save is confirmed. Reopen the current record before continuing.');
        return false;
      }
      if (type !== 'receipt.print') notify('Record saved to your estate.');
      return true;
    } catch(e) {
      notify(e instanceof Error?e.message:'The save could not be confirmed. Check your connection and retry.','error');
      return false;
    } finally {
      busyRef.current=false;
      setBusy(false);
    }
  }
  const props:PageProps={state,actor,dispatch,busy,weekStart,setWeekStart:selectWeek,selectedDate,setSelectedDate,notify,recordId:recordTarget.recordId,initialRecordWeek:recordTarget.weekStart};
  let page=<Overview {...props} navigate={navigate} onNavigate={openAttention}/>;
  if(view==='calendar')page=<WorkCalendarPage key={weekStart} {...props} picker={<WeeklyPicker week={weekStart} onChange={selectWeek}/>}/>;
  if(view==='analytics')page=<AnalyticsPage {...props}/>;if(view==='drafts')page=<DraftsPage {...props} onNavigate={openAttention}/>;if(view==='coffee')page=<CoffeePage {...props}/>;if(view==='livestock')page=<LivestockPage {...props}/>;if(view==='hass')page=<HassPage {...props}/>;if(view==='inputs')page=<StorePage key={recordTarget.recordId ?? "store"} {...props} section={storeSection} onSectionChange={section=>navigate('inputs',section)}/>;if(view==='tea-inputs')page=<TeaInputsPage key="tea" {...props}/>;if(view==='workers')page=<DailyAttendancePage {...props}/>;if(view==='recruitment')page=<RecruitmentPage {...props} openRegister={team=>{setRegisterTeam(team);navigate('register');}}/>;if(view==='register')page=<RegisterPage {...props} initialTeam={registerTeam}/>;if(view==='tea')page=<TeaPage {...props}/>;if(view==='payroll')page=<PayrollPage {...props} initialTab={payrollTab}/>;if(view==='rates')page=<RatesPage {...props}/>;if(view==='expenses')page=<ExpensesPage {...props}/>;if(view==='production')page=<ProductionPage {...props}/>;if(view==='reports')page=<ReportsPage key={actor.id} />;if(view==='audit')page=<AuditPage {...props}/>;if(view==='settings')page=<SettingsPage {...props} onNavigate={openAttention} onCredentialsChanged={()=>fetchLive(false)}/>;
  if (view === 'receipt-book' && hasRole(actor,'director','manager','clerk')) page = <ReceiptBook state={state} dispatch={dispatch}/>;
  const content = loading ? (
    <div className="loading-screen"><LoaderCircle size={28} className="spin"/><strong>Opening your estate</strong><span>Bringing your records together…</span></div>
  ) : error && (errorStatus===401 || errorStatus===403) ? (
    <LocalAuth onAuthenticated={()=>fetchLive()}/>
  ) : error ? (
    <div className="page-error"><div className="eyebrow">HORTE ESTATE MANAGER</div><h1>Let’s reconnect your estate</h1><p>{error}</p><div className="heading-actions"><Button onClick={()=>void fetchLive()}><RefreshCw/>Try again</Button></div></div>
  ) : (
    <div className="page-body" key={`${view}-${epoch}`}>{page}</div>
  );

  if (signingOut) return <main className="horte-login-page"><div className="loading-screen" role="status">Signing out…</div></main>;
  if (!actor.id) return <main className="horte-login-page">{content}</main>;

  return <div className="app-shell">{session && <SessionTimeout control={activityControl} session={session} onExpire={onExpire}/>}<button className={`nav-backdrop ${menu?'visible':''}`} aria-label="Close navigation" onClick={()=>setMenu(false)}/><aside className={`sidebar ${menu?'open':''}`} inert={isMobile&&!menu}><div className="brand horte-brand"><div className="horte-brand-card"><Image src="/horte-logo.webp" alt="HORTE — Hippos of the River Tea Estate" width={960} height={531} unoptimized className="horte-brand-image" priority /></div>{menu&&<button className="icon-button horte-brand-close" aria-label="Close navigation menu" onClick={()=>setMenu(false)}><X/></button>}</div><nav className="nav" aria-label="Main navigation">{nav.filter(n=>!supervisorOnly||['overview','calendar','register','workers','reports'].includes(n.id)).map(n=><div key={n.id}>{n.group&&<div className="nav-group">{n.group}</div>}<button className={`nav-link ${view===n.id?'active':''}`} aria-current={view===n.id?'page':undefined} onClick={()=>navigate(n.id)}><n.icon/><span className="nav-link-label">{director && n.id === 'overview' ? 'Director dashboard' : n.label}</span><SidebarAttentionBadge summary={activeSidebarAttention} view={n.id}/></button></div>)}</nav><div className="sidebar-footer"><div className="sidebar-estate">Hippos of the River<br/>Tea Estate<small>Tea · Coffee · Hass avocado</small></div><span className="sidebar-credit">Built by <strong>MCL Tech</strong></span></div></aside><div className="shell-main" inert={isMobile&&menu}><header className="topbar"><div className="topbar-title"><IconButton className="mobile-menu-button" aria-label="Open navigation menu" onClick={()=>setMenu(true)}><Menu/></IconButton><span className="breadcrumb-root">Estate workspace</span><ChevronRight className="breadcrumb-root" size={14}/><strong>{viewLabel}</strong></div>
      <AccountActions actor={actor} mobile={isMobile} busy={busy} loading={loading} error={error}
        connected={serverReachable} unread={!!activeSidebarAttention?.unread}
        onRefresh={() => void fetchLive()} onLogout={() => void logout()} onHelp={() => setHelp(true)}
        onNavigate={openAttention} onSidebarChange={setSidebarAttention}/>
    </header>{!serverReachable&&<div className="mode-banner offline">The HORTE server is unavailable. Keep your form open, then restart the server or reconnect to its network before saving.</div>}<main className="content">{!loading&&!error&&<header className="print-title horte-print-header"><div className="horte-print-heading"><strong>Hippos of the River Tea Estate</strong><span>HORTE · {viewLabel}</span><small>Printed {prettyDate(todayKampala())} · Estate seal does not replace recorded manager approval.</small></div><Image src="/horte-approved-stamp.webp" alt="Hippos of the River Tea Estate approved stamp" width={840} height={840} unoptimized loading="eager" className="horte-print-stamp" /></header>}{content}<footer className="footer-note"><div className="footer-note-block"><span>HORTE · A clearer view of your estate.</span><span className="footer-meta">Styled with care by <strong>MCL Tech</strong></span></div><span>Monday–Saturday · Africa/Kampala</span></footer></main></div><div className="toast-stack" aria-live="polite">{toasts.map(t=><div key={t.id} className={`toast ${t.kind==='error'?'error':''}`}>{t.kind==='error'?<AlertCircle/>:<CheckCircle2/>}<span>{t.text}</span><button aria-label="Dismiss notification" onClick={()=>setToasts(v=>v.filter(x=>x.id!==t.id))}><X size={15}/></button></div>)}</div><Modal open={help} onClose={()=>setHelp(false)} title="A connected week at HORTE" description="From supervisors’ books to a reconciled weekly pay run."><div className="stack"><Help><strong>Record the work.</strong> The clerk enters worker IDs, attendance and plucked kilograms from the source books. Keep each day and weighing traceable.</Help><Help><strong>Reconcile the leaf.</strong> Create deliveries from the field weighings and match Muzizi’s receipts. Pending receipts remain visible.</Help><Help><strong>Prepare the requisition on the previous working morning.</strong> The clerk estimates green leaf for the request day and payday. The request assumes full casual attendance on payday and includes this week’s approved unpaid expenses. The manager reviews, approves and sends it to the director before noon Uganda time.</Help><Help><strong>Acknowledge Mobile Money.</strong> The director records the transfer and the requesting manager confirms how much arrived. The clerk records wage withdrawals in Mobile Money and supplier payments in Expenses.</Help><Help><strong>Settle wages.</strong> Record actual work through payday and approve payroll. Open Reconciliation to check the wage difference and remaining cash. The manager pays workers and the clerk records each payout.</Help><Help><strong>Track the food store.</strong> The clerk records opening stock, restocks and daily issues of beans, posho and salt. A separate manager approves each entry before it affects stock or usage reports. Approved records are locked.</Help><Help><strong>Finish earlier drafts.</strong> Previous-week drafts keep unapproved food, expenses and unfinished reports in their original week. Complete them through their source pages; current-week approval counts remain separate.</Help><Help><strong>Follow your reminders.</strong> Open Notifications in your profile on mobile or select the bell on desktop to see work awaiting your role. Floating reminders count down to existing estate deadlines in Uganda time while HORTE is open. Snoozing a reminder does not complete the task.</Help><Help><strong>Keep accounts distinct.</strong> A worker attendance record does not create a sign-in account. The director assigns account roles in Estate settings.</Help><p className="muted">{!actor.id ? 'Sign in to open your estate.' : actor.online ? 'Online estate records are saved in Supabase. An internet connection is required.' : 'Estate records are saved on the computer running HORTE. Keep that server running while you work.'} Exports download CSV files; your browser’s print dialog can save pay sheets as PDF.</p></div></Modal></div>;
}
