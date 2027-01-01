'use client';

import { closure } from '@/lib/work-calendar';
import { useEffect, useMemo, useState } from 'react';
import { CalendarClock, CheckCircle2, ClipboardList, Printer } from 'lucide-react';
import { casualClock } from '@/lib/casual-register';
import { morningPluckerCheckInOpen, morningPluckerMark, morningPluckerReport, morningPluckerRoster } from '@/lib/morning-pluckers';
import { addDays, exportCSV, hasRole, mondayOf, prettyDate, weekDates, weekLabel } from '@/lib/format';
import type { PageProps } from '@/lib/types';
import { Badge, Button, Empty, Field, Help, Input, PageHeading, Panel, SearchInput, Stat } from './ui';

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const eAT = (iso: string) => new Date(iso).toLocaleString('en-GB', { timeZone: 'Africa/Kampala' });

export function MorningPluckerRegister({ state, actor, dispatch, busy, weekStart, setWeekStart, selectedDate, setSelectedDate, notify }: PageProps) {
  const [now, setNow] = useState(() => new Date());
  const [search, setSearch] = useState('');
  const [source, setSource] = useState('');
  useEffect(() => { const interval = window.setInterval(() => setNow(new Date()), 15000); return () => window.clearInterval(interval); }, []);
  const clock = casualClock(now);
  const dates = weekDates(weekStart);
  const date = dates.includes(selectedDate) ? selectedDate : dates.includes(clock.today) ? clock.today : dates[0];
  const report = morningPluckerReport(state, date);
  const roster = useMemo(() => morningPluckerRoster(state, date), [state, date]);
  const marks = useMemo(() => new Map((state.morningPluckerMarks || []).filter(m => m.date === date).map(m => [m.personId, m])), [state.morningPluckerMarks, date]);
  const present = roster.filter(person => marks.get(person.id)?.present).length;
  const frozenPresent = report?.presentCount ?? present;
  const open = morningPluckerCheckInOpen(state, date, now);
  const writable = hasRole(actor, 'clerk') && !hasRole(actor, 'director');
  const rows = report ? report.rows : roster.map(person => ({ workerId: person.id, workerNo: person.workerNo, name: person.name, present: marks.get(person.id)?.present === true }));
  const filtered = rows.filter(row => `${row.workerNo} ${row.name}`.toLowerCase().includes(search.trim().toLowerCase()));
  const closed = closure(state, date);
  const remaining = date === clock.today && clock.minutes < 600 && !report ? 600 - clock.minutes : 0;
  const lateRecruits = report ? roster.filter(person => !report.rows.some(row => row.workerId === person.id)).length : 0;

  async function mark(workerId: string, checked: boolean) {
    if (!writable || !open || busy) return;
    await dispatch('plucker.morningMark', { date, personId: workerId, present: checked });
  }
  async function submit() {
    if (!writable || busy || report || date > clock.today || !state.weeklyPluckerStart) return;
    const message = `Create the final morning attendance report for ${prettyDate(date)}? ${present} marked Present. The remaining ${roster.length - present} will be marked absent and receive 0 kg in blank daily weighing entries. This locks the morning report.`;
    if (!window.confirm(message)) return;
    if (await dispatch('plucker.morningReport', { date, weekStart, source: source.trim() })) {
      setSource('');
      notify('Morning plucker report created. Foods now uses the saved morning headcount.');
    }
  }
  function csv() {
    if (!report) return;
    exportCSV(`HORTE-pluckers-morning-${date}.csv`, [
      ['Morning attendance date', 'Worker ID', 'Worker name', 'Morning status', 'Report created by', 'Created at (EAT)'],
      ...report.rows.map(row => [report.date, row.workerNo, row.name, row.present ? 'Present' : 'Absent', report.createdByName, eAT(report.createdAt)]),
      ['TOTAL PRESENT', report.presentCount, '', '', '', ''],
    ]);
  }
  return <div className="stack weekly-casual-register morning-plucker-register">
    <PageHeading eyebrow="TEA OPERATIONS · MORNING CHECK-IN" title="Pluckers' morning attendance" description="Mark pluckers Present before 10:00 AM Uganda time and create their morning attendance report for meal planning. Absences carry over to daily weighing as 0 kg.">
      <Button variant="secondary" disabled={!report} onClick={csv}>Export morning report</Button>
      <Button variant="secondary" onClick={() => window.print()}><Printer size={16}/> Print</Button>
    </PageHeading>
    <div className="toolbar casual-week-toolbar" style={{ justifyContent: 'space-between' }}>
      <div className="toolbar">
        <Button variant="secondary" aria-label="Previous week" onClick={() => setWeekStart(addDays(weekStart, -7))}>‹</Button>
        <strong>{weekLabel(weekStart)}</strong>
        <Button variant="secondary" aria-label="Next week" disabled={weekStart >= mondayOf(clock.today)} onClick={() => setWeekStart(addDays(weekStart, 7))}>›</Button>
        <Button variant="ghost" onClick={() => { setWeekStart(mondayOf(clock.today)); setSelectedDate(clock.today); }}>Current register</Button>
      </div>
      <div className="casual-clock"><CalendarClock size={16}/><span>Uganda time</span><strong>{clock.localTime.slice(0, 5)}</strong><Badge tone={report ? 'green' : open ? 'green' : 'neutral'}>{report ? 'Report locked' : open ? 'Open until 10:00' : 'Check-in closed'}</Badge></div>
    </div>
    <div className="stat-grid casual-stats">
      <Stat label="Eligible pluckers" value={roster.length} note="Current weekly recruits"/>
      <Stat label="Marked present" value={frozenPresent} note={report ? 'From final morning report' : 'Morning check-ins saved'}/>
      <Stat label={report ? 'Absent' : 'Not marked'} value={rows.filter(row => !row.present).length} note={report ? 'Blank weights default to 0 kg' : 'Check attendance before submitting'}/>
      <Stat label="Cutoff" value="10:00 AM" note="Uganda time · Monday–Saturday"/>
    </div>
    <Panel className="casual-daily-panel casual-screen-only"><div className="casual-layout">
      <nav className="casual-days" aria-label="Working days">
        <div className="casual-day-caption">WORKING DAYS</div>
        {dates.map((day, index) => {
          const saved = morningPluckerReport(state, day);
          const count = saved?.presentCount ?? (state.morningPluckerMarks || []).filter(mark => mark.date === day && mark.present).length;
          return <button type="button" key={day} aria-pressed={date === day} className={`casual-day ${date === day ? 'selected' : ''}`} onClick={() => { setSelectedDate(day); setSource(''); }}>
            <span><strong>{DAYS[index]}</strong><small>{prettyDate(day, { day: 'numeric', month: 'short' })}</small></span>
            <span className="casual-day-count">{closure(state, day) ? 'Off' : day > clock.today ? '—' : saved ? `${count} ✓` : count}</span>
          </button>;
        })}
        <div className="casual-off">Sunday · Off duty</div>
      </nav>
      <div className="casual-day-content">{closed ? <Help>{prettyDate(date)} · {closed}. No morning report required.</Help> : <>
        <div className="casual-recruit-head"><div><h2>{prettyDate(date, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</h2><p className="muted">Morning presence only. Kilograms are entered later in the Weighing tab.</p></div><Badge tone={report ? 'green' : open ? 'green' : 'amber'}>{report ? 'Final attendance report' : open ? `${remaining} min remaining` : 'Read only'}</Badge></div>
        {report ? <Help>Final morning attendance report submitted by {report.createdByName} on {eAT(report.createdAt)} EAT. The original names and marks are locked.{report.submittedAfterCutoff ? ' Report was generated after check-in closed, using previously saved marks.' : ''}</Help> : open ? <Help>Check Present for every plucker confirmed on site. Entries save immediately. Create morning report when the attendance list is ready; submission locks it even before 10:00 AM.</Help> : <Help tone="warning">The morning check-in window is closed or this is not today. The clerk cannot check or uncheck pluckers after 10:00 AM. If a report was missed, an immutable summary can be generated later from marks saved before the deadline.</Help>}
        {lateRecruits > 0 && <Help tone="warning">{lateRecruits} plucker(s) were recruited after this morning report was finalised. Their identities remain in the week's recruitment and weighing register, but they cannot be added to today's frozen food attendance.</Help>}
        {!state.weeklyPluckerStart && <Help tone="warning">The weekly plucker register must first be enabled in the database.</Help>}
        <div className="toolbar"><SearchInput value={search} onChange={setSearch} placeholder="Find PLC ID or name"/><span className="muted">{frozenPresent} of {rows.length} marked Present</span></div>
        {filtered.length ? <div className="plucker-list"><div className="plucker-row plucker-row-header morning-plucker-header"><span>Worker ID</span><span>Full name</span><span>Morning presence</span></div>
          {filtered.map(row => <div className="plucker-row morning-plucker-row" key={row.workerId}><span className="casual-worker-id">{row.workerNo}</span><div className="casual-worker-name"><strong>{row.name}</strong></div><div className="morning-plucker-cell"><label className="morning-plucker-check"><input type="checkbox" checked={row.present} disabled={!writable || !open || busy || !!report} aria-label={`Mark ${row.workerNo} ${row.name} present`} onChange={event => void mark(row.workerId, event.target.checked)}/><span>{row.present ? 'Present' : report ? 'Absent' : 'Not checked in'}</span></label></div></div>)}
        </div> : <Empty title={rows.length ? 'No matching pluckers' : 'No pluckers recruited for this day'} description={rows.length ? 'Try another name or worker ID.' : 'Recruit pluckers first. A zero-presence report can still be submitted for today.'}/>}
        {writable && !report && date <= clock.today && <div className="plucker-save morning-plucker-submit"><div className="morning-plucker-source"><Field label="Supervisor attendance book / page (optional)"><Input value={source} maxLength={250} onChange={e => setSource(e.target.value)} placeholder="Attendance book reference"/></Field><small className="muted">When submitted, unchecked pluckers are marked absent. Daily weighing fills their blank weights with 0 kg.</small></div><Button disabled={busy || !state.weeklyPluckerStart} onClick={() => void submit()}><ClipboardList size={17}/> Create morning report</Button></div>}
      </>}</div>
    </div></Panel>
    {report && <Panel className="casual-summary"><div className="casual-recruit-head"><div><h2>Final morning attendance report</h2><p className="muted">{prettyDate(report.date)} · {report.createdByName} · {eAT(report.createdAt)} EAT</p></div><Badge tone="green"><CheckCircle2 size={14}/> Locked</Badge></div><div className="table-wrap"><table className="data-table"><thead><tr><th>Worker ID</th><th>Name</th><th>Status</th></tr></thead><tbody>{report.rows.map(row => <tr key={row.workerId}><td>{row.workerNo}</td><td>{row.name}</td><td>{row.present ? 'Present' : 'Absent'}</td></tr>)}</tbody><tfoot><tr><th colSpan={2}>Total present for food planning</th><th>{report.presentCount}</th></tr></tfoot></table></div>{report.source && <p className="muted">Book reference: {report.source}</p>}<Help>Foods uses this morning count. Tea plucking kilograms and delivery totals come only from the separate final leaf report. A later final 0 kg leaf report makes the food calculator staff-only, without modifying actual food issues.</Help></Panel>}
  </div>;
}
