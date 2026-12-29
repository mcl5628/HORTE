'use client';

import { useEffect, useState } from 'react';
import { CalendarDays, CheckCircle2, Clock, Leaf, UsersRound, UserRound, Printer } from 'lucide-react';
import type { PageProps } from '@/lib/types';
import { TEAM_LABELS } from '@/lib/types';
import { staffRoleLabel } from '@/lib/staff';
import { StaffRecordsPanel } from './operations';
import { dailyAttendance } from '@/lib/daily-attendance';
import { number, prettyDate, weekLabel } from '@/lib/format';
import { Badge, Button, Help, PageHeading, Panel, Stat } from './ui';

type Row = { workerNo: string; name: string; kg?: number };
function WorkerList({ title, rows, empty, tone = 'neutral' }: { title:string; rows:Row[]; empty:string; tone?:'green'|'red'|'amber'|'neutral' }) {
  return <div className="attendance-list"><div className="attendance-list-heading"><h3>{title}</h3><Badge tone={tone}>{rows.length}</Badge></div>
    {rows.length ? <ul>{rows.map((p,i)=><li key={`${p.workerNo}-${i}`}><span className="attendance-worker-id">{p.workerNo}</span><strong>{p.name}</strong>{p.kg!==undefined&&<span className="attendance-kg">{number(p.kg,3)} kg</span>}</li>)}</ul> : <p className="muted attendance-empty">{empty}</p>}
  </div>;
}
type PluckerSummary = NonNullable<ReturnType<typeof dailyAttendance>['pluckers']>;

function PluckerAttendance({ summary, offReason }: { summary: PluckerSummary; offReason?: string | null }) {
  const { morningReport, report, rows, reviewCount } = summary;
  const complete = !!morningReport && !!report;
  return <section className="attendance-section">
    <div className="attendance-section-heading">
      <div><h2>Tea pluckers</h2><p className="muted">Morning attendance and final weighing</p></div>
      <Leaf size={21}/>
    </div>
    <Panel className="attendance-sector attendance-pluckers">
      {!summary.expected ? <p className="muted">{offReason || 'No pluckers are due for attendance today.'}</p> : <>
        <div className="stat-grid attendance-stats">
          <Stat label="Morning check-ins" value={morningReport?.presentCount ?? 'Pending'}
            note={morningReport ? `Of ${morningReport.rows.length} on the morning list` : 'Awaiting morning report'}/>
          <Stat label="Pluckers with positive kg" value={report ? summary.weighed.length : 'Pending'}
            note={report ? `${summary.zero.length} with zero kg` : 'Awaiting final leaf report'}/>
          <Stat label="Final field weight" value={report ? `${number(report.totalKg, 3)} kg` : 'Pending'}
            note={report ? `${report.rows.length} weighing entries` : 'Awaiting final leaf report'}/>
        </div>
        {complete ? <div className="attendance-sector-head">
          <div>
            <h2>Manager review</h2>
            <p className="muted">{reviewCount ? 'Check the flagged entries against the field book. These flags do not change meals or wages.' : 'No differences to review.'}</p>
          </div>
          <Badge tone={reviewCount ? 'amber' : 'green'}>{reviewCount} flagged</Badge>
        </div> : <div className="attendance-pending">
          <Clock size={20}/><span>{!morningReport && !report ? 'Awaiting both reports.' : !morningReport ? 'Awaiting the morning attendance report.' : 'Awaiting the final leaf report.'} The comparison will appear once both reports are final.</span>
        </div>}
        {rows.length > 0 && <ul className="plucker-comparison">
          {rows.map(row => <li key={row.workerId}>
            <div><span className="attendance-worker-id">{row.workerNo}</span><strong>{row.name}</strong></div>
            <div><small>Morning</small>{!morningReport ? 'Pending' : row.checkedIn === undefined ? 'Not on list' : row.checkedIn ? 'Checked in' : 'No check-in'}</div>
            <div><small>Final weight</small>{!report ? 'Pending' : row.kg === undefined ? 'No entry' : `${number(row.kg, 3)} kg`}</div>
            {row.issue && <Badge tone="amber">{row.issue}</Badge>}
          </li>)}
        </ul>}
        <p className="muted attendance-footnote">A zero weight alone does not establish absence.</p>
      </>}
    </Panel>
  </section>;
}

const staffLabels = { present:'Present', absent:'Absent', no_work:'No work', leave:'On leave', off:'Off duty', official:'Official duty elsewhere', unmarked:'Unmarked' } as const;
export function DailyAttendancePage(props: PageProps) {
  const { state, actor } = props;
  const [manageStaff, setManageStaff] = useState(false);
  const director = actor.roles.includes('director');
  const [now,setNow] = useState(()=>new Date());
  useEffect(()=>{const timer=window.setInterval(()=>setNow(new Date()),15000);return()=>window.clearInterval(timer);},[]);
  const view = dailyAttendance(state,actor,now);
  const dateText = prettyDate(view.date,{weekday:'long',day:'numeric',month:'long',year:'numeric'});
  const absentLabel = view.checkInOpen?'Not checked in':'Absent';
  const staffPresent=view.staff.filter(s=>s.status==='present').length;
  const staffAbsent=view.staff.filter(s=>s.status==='absent'||s.status==='no_work').length;
  const staffOther=view.staff.length-staffPresent-staffAbsent;
  if (director && manageStaff) return <div className="stack">
    <PageHeading eyebrow="WORKFORCE" title="People & attendance">
      <Button variant="secondary" onClick={() => setManageStaff(false)}><CalendarDays/>Today’s attendance</Button>
    </PageHeading>
    <StaffRecordsPanel {...props}/>
  </div>;
  return <div className="stack daily-attendance">
    <PageHeading eyebrow="WORKFORCE · DAILY ATTENDANCE" title="People & attendance" description={`${dateText} · Today’s recorded attendance, by sector.`}>
      {director && <Button onClick={() => setManageStaff(true)}><UsersRound/>Manage staff</Button>}
      <Button variant="secondary" onClick={()=>window.print()}><Printer size={17}/>Print attendance</Button></PageHeading>
    <Panel className="attendance-date-panel"><div><span className="attendance-kicker"><CalendarDays size={16}/>CURRENT WORKING WEEK</span><h2>{weekLabel(view.week)}</h2><p className="muted">{view.offDuty?view.offReason + '. No worker is counted absent.':view.checkInOpen?'Check-in is open until 8:00 AM. Unchecked workers are not yet counted as final absences.':'The 8:00 AM check-in window has closed. Present workers may still be unchecked in the Daily Register.'}</p></div><Badge tone={view.offDuty?'neutral':view.checkInOpen?'green':'blue'}>{view.offDuty?'Off duty':view.checkInOpen?'Check-in open':'Check-in closed'}</Badge></Panel>
    {view.sectors.length>0&&<section className="attendance-section"><div className="attendance-section-heading"><div><h2>Day-paid casual workers</h2><p className="muted">Tea shamba, coffee and Hass · weekly recruits only</p></div></div>
      <div className="stat-grid attendance-stats"><Stat label="Weekly workers registered" value={view.registered} note="This working week" icon={<UsersRound/>}/><Stat label="Present today" value={view.present} note="Checked in on the Daily Register" icon={<CheckCircle2/>}/><Stat label={view.offDuty?'Absent today':absentLabel+' today'} value={view.absent} note={view.offDuty?view.offReason:view.checkInOpen?'Provisional until 8:00 AM':'Eligible workers not checked in'} icon={<UserRound/>}/></div>
      <div className="attendance-sector-grid">{view.sectors.map(s=><Panel key={s.team} className="attendance-sector"><div className="attendance-sector-head"><div><h2>{TEAM_LABELS[s.team]}</h2><p className="muted">{s.registered} registered this week</p></div><Badge tone="green">{s.present.length} present</Badge></div>
        {view.offDuty?<p className="muted attendance-empty">No attendance required today.</p>:<><div className="attendance-meter" role="img" aria-label={`${s.present.length} of ${s.present.length+s.absent.length} eligible workers present`}><div style={{width:`${s.present.length+s.absent.length ? 100*s.present.length/(s.present.length+s.absent.length):0}%`}}/></div><div className="attendance-person-lists"><WorkerList title="Present" rows={s.present} empty="No workers checked in." tone="green"/><WorkerList title={absentLabel} rows={s.absent} empty={s.registered?'No eligible workers in this group.':'No workers recruited this week.'} tone={view.checkInOpen?'amber':'red'}/></div>{s.notStarted.length>0&&<WorkerList title="Not yet eligible" rows={s.notStarted} empty=""/>}</>}
      </Panel>)}</div>
    </section>}
    {view.pluckers && <PluckerAttendance summary={view.pluckers} offReason={view.offReason}/>}
    {view.staff.length>0&&<Panel className="attendance-sector"><div className="attendance-sector-head"><div><h2>Estate staff attendance</h2><p className="muted">Separate from casual wages</p></div><Badge>{view.staff.length} staff</Badge></div><div className="attendance-staff-summary"><span><strong>{staffPresent}</strong> Present</span><span><strong>{staffAbsent}</strong> Absent / no work</span><span><strong>{staffOther}</strong> Other / unmarked</span></div><div className="attendance-staff-list">{view.staff.map(({person,status,actualTeam})=><div className="attendance-staff-row" key={person.id}><span className="attendance-worker-id">{person.workerNo}</span><div><strong>{person.name}</strong><small>{staffRoleLabel(person.staffRole)}{!person.active && " · Inactive"} · Home sector {TEAM_LABELS[person.team]}{actualTeam && <> · Recorded sector {TEAM_LABELS[actualTeam]}</>}</small></div><Badge tone={status==='present'?'green':status==='absent'||status==='no_work'?'red':status==='unmarked'?'amber':'neutral'}>{staffLabels[status]}</Badge></div>)}</div></Panel>}
    <Help>Read-only daily summary. Recruit workers in Recruitment and record attendance or kilograms in Daily Register. Use Refresh records at the top of the screen to see entries saved on another device.</Help>
  </div>;
}
