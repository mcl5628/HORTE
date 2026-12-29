'use client';

import { closure } from '@/lib/work-calendar';
import { useEffect, useRef, useState } from 'react';
import type { PageProps, Person, Team } from '@/lib/types';
import { TEAM_LABELS } from '@/lib/types';
import { addDays, hasRole, money, prettyDate, weekDates, weekLabel, exportCSV } from '@/lib/format';
import { ATTENDANCE_CUTOFF, DAILY_TEAMS, casualClock, canMarkCasual, weeklyPresent, type DailyTeam } from '@/lib/casual-register';
import { calculatePayroll, getWeek } from '@/lib/domain';
import { RegisterRate } from './register-rate';
import { Badge, Button, Empty, Help, PageHeading, Panel, SearchInput, Stat } from './ui';

const dayNames = ['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];

export function WeeklyCasualRegister(props: PageProps & { initialTeam?: Team; hideTeamTabs?: boolean }) {
  const {state, actor, busy, dispatch, weekStart, setWeekStart, selectedDate, setSelectedDate, notify} = props;
  const [now, setNow] = useState(() => new Date());
  const teams = hasRole(actor, 'clerk', 'manager', 'director') ? DAILY_TEAMS : DAILY_TEAMS.filter(t => t === actor.team);
  const [team, setTeam] = useState<DailyTeam>(teams.find(t=>t===props.initialTeam) || teams[0] || 'tea_casuals');
  const [search, setSearch] = useState('');
  // Explicit draft/attention targets keep their original week until Current register is chosen.
  const [followCurrent, setFollowCurrent] = useState(() => !props.initialRecordWeek);
  useEffect(() => { const timer = window.setInterval(() => setNow(new Date()), 1000); return () => window.clearInterval(timer); }, []);
  const clock = casualClock(now);
  const previousDay = useRef(clock.today);
  useEffect(() => { if (previousDay.current !== clock.today && selectedDate === previousDay.current && weekDates(weekStart).includes(clock.today)) setSelectedDate(clock.today); previousDay.current = clock.today; }, [clock.today, selectedDate, weekStart, setSelectedDate]);
  const defaultWeek = clock.registerWeek;
  useEffect(() => {
    if (followCurrent && weekStart !== defaultWeek) setWeekStart(defaultWeek);
  }, [defaultWeek, followCurrent, weekStart, setWeekStart]);
  const dates = weekDates(weekStart);
  const date = dates.includes(selectedDate) ? selectedDate : dates.includes(clock.today) ? clock.today : dates[0];
  const writable = hasRole(actor, 'clerk');
  const canSeeWages = hasRole(actor, 'clerk', 'manager', 'director');
  const final = !!getWeek(state, weekStart).final;
  const closed = closure(state, date);
  const dayOpen = !closed && writable && date === clock.today && clock.minutes < ATTENDANCE_CUTOFF && !final;
  const people = state.people.filter(p => p.recruitmentWeek === weekStart && p.team === team).sort((a,b) => (a.recruitmentSequence || 0) - (b.recruitmentSequence || 0));
  const rows = calculatePayroll(state, weekStart).filter(r => r.team === team && people.some(p => p.id === r.workerId));
  const found = people.filter(p => `${p.workerNo} ${p.name}`.toLowerCase().includes(search.trim().toLowerCase()));
  const presentCount = people.filter(p => weeklyPresent(state,p.id,date)).length;
  const totalDays = rows.reduce((s,r) => s+r.quantity,0);
  const total = rows.reduce((s,r) => s+r.gross,0);
  const dateText = prettyDate(date,{weekday:'long',day:'numeric',month:'short'});
  const stateLabel = closed || (!writable ? 'View only' : final ? 'Payroll approved' : date > clock.today ? 'Upcoming' : date < clock.today ? 'Day closed' : dayOpen ? 'Check-in open' : 'Checking locked');

  function chooseWeek(week: string) { setFollowCurrent(week === defaultWeek); setWeekStart(week); setSearch(''); }
  function chooseTeam(value: DailyTeam) { setTeam(value); setSearch(''); }
  async function mark(person: Person, checked: boolean) {
    if (busy || !writable || !canMarkCasual(state,person,date,checked,new Date())) return;
    await dispatch('casual.mark',{personId:person.id,date,present:checked});
  }
  function download() {
    exportCSV(`HORTE-${team}-${weekStart}.csv`,[['Week beginning','Worker ID','Full name','Team',...dates,'Days worked',...(canSeeWages?['Earned UGX']:[])],...rows.map(r=>[weekStart,r.workerNo,r.name,TEAM_LABELS[team],...r.daily.map(d=>d.status==='outside_week'?'Off':d.status==='not_recruited'?'Not started':d.quantity===null?'Upcoming':d.quantity),r.quantity,...(canSeeWages?[r.gross]:[])])]);
  }

  if (!teams.length) return <Empty title="Weekly casual register" description="Your account has access to a different work team."/>;
  return <div className="stack weekly-casual-register">
    <PageHeading eyebrow="CLERK · DAILY ATTENDANCE" title={`${TEAM_LABELS[team]} register`} description="Workers come from Recruitment. Mark each day's turnout. Attendance feeds weekly payroll automatically.">
      <Button variant="secondary" disabled={!rows.length} onClick={download}>Export weekly sheet</Button><Button variant="secondary" onClick={()=>window.print()}>Print register</Button>
    </PageHeading>
    <div className="toolbar casual-week-toolbar" style={{justifyContent:'space-between'}}>
      <div className="toolbar"><Button variant="secondary" aria-label="Previous week" onClick={()=>chooseWeek(addDays(weekStart,-7))}>‹</Button><strong>{weekLabel(weekStart)}</strong><Button variant="secondary" aria-label="Next week" disabled={weekStart>=defaultWeek} onClick={()=>chooseWeek(addDays(weekStart,7))}>›</Button><Button variant="ghost" onClick={()=>{setFollowCurrent(true);chooseWeek(defaultWeek)}}>Current register</Button></div>
      <div className="casual-clock"><span>Uganda time</span><strong>{clock.localTime}</strong><Badge tone={dayOpen?'green':'neutral'}>{stateLabel}</Badge></div>
    </div>
    {!props.hideTeamTabs && <div className="tabs casual-team-tabs" role="tablist" aria-label="Casual field">{teams.map(t=><button type="button" role="tab" aria-selected={t===team} className={`tab ${t===team?'active':''}`} key={t} onClick={()=>chooseTeam(t)}>{TEAM_LABELS[t]}</button>)}</div>}
    <div className="stat-grid casual-stats"><Stat label="Recruited this week" value={people.length} note={TEAM_LABELS[team]} /><Stat label="Present on selected day" value={presentCount} note={dateText} />{canSeeWages&&<><RegisterRate state={state} team={team} weekStart={weekStart} date={date}/><Stat label="Weekly wages earned" value={money(total)} note={`${totalDays} payable worker-days`} /></>}</div>
    {state.weeklyCasualStart && weekStart < state.weeklyCasualStart && <Help>The weekly recruitment register begins on {prettyDate(state.weeklyCasualStart)}. Earlier records remain available in Reports. The next roster opens Sunday at 6:00 PM.</Help>}
    <Panel className="casual-daily-panel casual-screen-only">
      <div className="casual-layout">
        <nav className="casual-days" aria-label="Days of the week"><div className="casual-day-caption">WORKING DAYS</div>{dates.map((d,i)=>{const count=people.filter(p=>weeklyPresent(state,p.id,d)).length;return <button type="button" key={d} aria-pressed={d===date} onClick={()=>setSelectedDate(d)} className={`casual-day ${d===date?'selected':''}`}><span><strong>{dayNames[i]}</strong><small>{prettyDate(d,{day:'numeric',month:'short'})}</small></span><span className="casual-day-count">{closure(state,d)?'Off':d>clock.today?'—':count}</span></button>})}<div className="casual-off">Sunday · Off duty</div></nav>
        <div className="casual-day-content">{closed ? <Help>{dateText} · {closed}. No attendance required.</Help> : <><div className="casual-recruit-head"><div><h2>{dateText}</h2><p className="muted">Tick workers who are physically present.</p></div><Badge tone={dayOpen?'green':final?'blue':'amber'}>{stateLabel}</Badge></div>
          <Help>{!writable?'Review only. The clerk records the attendance.':final?'Final payroll is approved; this register is read-only.':date>clock.today?'Upcoming attendance cannot be entered in advance.':date<clock.today?'Earlier days are locked.':dayOpen?'Checking closes at 8:00 AM. You may also uncheck a worker.':'8:00 AM has passed. Only unchecking workers already present is permitted today.'}</Help>
          <div className="toolbar"><SearchInput value={search} onChange={setSearch} placeholder="Find ID or worker name"/><span className="muted">{date>clock.today?'Upcoming':`${presentCount} present · ${people.length-presentCount} unchecked`}</span></div>
          {found.length ? <div className="casual-worker-list"><div className="casual-worker-row casual-worker-header"><span>ID</span><span>Full name</span><span>Present</span></div>{found.map(p=>{const checked=weeklyPresent(state,p.id,date), enabled=writable&&!busy&&canMarkCasual(state,p,date,!checked,now);return <div className={`casual-worker-row ${checked?'present':''}`} key={p.id}><span className="casual-worker-id">{p.workerNo}</span><div className="casual-worker-name"><strong>{p.name}</strong>{p.recruitedOn && date < p.recruitedOn && <small>Starts {prettyDate(p.recruitedOn)}</small>}</div><label className="casual-check"><input type="checkbox" aria-label={`Present: ${p.name}, ${p.workerNo}, ${dateText}`} checked={checked} disabled={!enabled} onChange={e=>void mark(p,e.target.checked)}/><span>{p.recruitedOn && date < p.recruitedOn ? 'Not started' : date>clock.today?'Upcoming':checked?'Present':'Unchecked'}</span></label></div>})}</div> : <Empty title={people.length?'No matching workers':'No workers recruited yet'} description={people.length?'Try a different name or ID.':'Create workers on the Recruitment page during the permitted window.'}/>}
        </>}</div>
      </div>
    </Panel>
    <Panel className="casual-summary"><div className="casual-recruit-head"><div><h2>Weekly attendance sheet</h2><p className="muted">{TEAM_LABELS[team]} · {weekLabel(weekStart)} · {final?'Approved payroll':'Current recorded attendance'}</p></div><Badge tone={final?'green':'amber'}>{final?'Approved':'Not yet approved'}</Badge></div>
      <div className="table-wrap"><table className="data-table casual-summary-table"><thead><tr><th>ID / Name</th>{dates.map((d,i)=><th key={d} className="numeric">{dayNames[i].slice(0,3)}<small>{prettyDate(d,{day:'numeric',month:'short'})}</small></th>)}<th className="numeric">Days</th>{canSeeWages&&<th className="numeric">UGX</th>}</tr></thead><tbody>{rows.map(r=><tr key={r.workerId}><th scope="row"><span className="casual-worker-id">{r.workerNo}</span><div>{r.name}</div></th>{r.daily.map(d=><td key={d.date} className="numeric">{d.status==='outside_week'?'Off':d.status==='not_recruited'?'N/A':d.quantity===null?'—':d.quantity>0?'✓':'0'}</td>)}<td className="numeric">{r.quantity}</td>{canSeeWages&&<td className="numeric">{money(r.gross)}</td>}</tr>)}</tbody>{rows.length>0&&<tfoot><tr><th colSpan={7}>Total</th><th className="numeric">{totalDays}</th>{canSeeWages&&<th className="numeric">{money(total)}</th>}</tr></tfoot>}</table></div>{!rows.length&&<p className="muted">No recruits in this field and week.</p>}<p className="muted">✓ means present, 0 means unchecked, N/A means before the first work day and — means upcoming. Sunday is off.{canSeeWages?' A checked day earns its applicable daily rate.':''}</p>
    </Panel>
  </div>;
}
