import { closure } from './work-calendar';
import { ATTENDANCE_CUTOFF, DAILY_TEAMS, casualClock, isDailyTeam } from './casual-register';
import { morningPluckerReport, morningPluckerRoster } from './morning-pluckers';
import { hasRole, mondayOf, weekDates } from './format';
import { TEAM_LABELS } from './types';
import type { Actor, AttendanceStatus, EstateState, Person, Team } from './types';

function comparePluckers(state: EstateState, date: string, offDuty: boolean) {
  // Both lists are frozen snapshots. A missing report or row is not a zero.
  const morningReport = offDuty ? null : morningPluckerReport(state, date) ?? null;
  const report = offDuty ? null : state.dailyPluckingReports?.find(r => r.date === date) ?? null;
  const morning = new Map(morningReport?.rows.map(row => [row.workerId, row]));
  const final = new Map(report?.rows.map(row => [row.workerId, row]));
  const ids = new Set([...morning.keys(), ...final.keys()]);
  const rows = Array.from(ids, workerId => {
    const checkIn = morning.get(workerId);
    const weight = final.get(workerId);
    const { workerNo, name } = (checkIn ?? weight)!;
    let issue = '';
    if (morningReport && report) {
      if (checkIn?.present && !weight) issue = 'Checked in, missing final entry';
      else if (checkIn?.present && weight?.kg === 0) issue = 'Checked in, zero kg';
      else if (!checkIn?.present && weight && weight.kg > 0) issue = 'Weighed without morning check-in';
    }
    return { workerId, workerNo, name, checkedIn: checkIn?.present, kg: weight?.kg, issue };
  });
  return {
    morningReport, report, rows,
    expected: !!(morningReport || report) || (!offDuty && morningPluckerRoster(state, date).length > 0),
    reviewCount: rows.filter(row => row.issue).length,
    weighed: report?.rows.filter(r => r.kg > 0) ?? [],
    zero: report?.rows.filter(r => r.kg === 0) ?? [],
  };
}

export function monthlyAttendanceCsv(state: EstateState, month: string, now = new Date()) {
  const clock = casualClock(now);
  const people = new Map(state.people.map(p => [p.id, p]));
  const key = (id: string, date: string) => `${id}|${date}`;
  const inMonth = (date: string) => date.startsWith(month + '-');
  const rows = new Map<string, (string | number | undefined)[]>();
  for (const entry of state.attendance) {
    if (!inMonth(entry.date)) continue;
    const p = people.get(entry.personId);
    rows.set(key(entry.personId, entry.date), [entry.date, p?.workerNo, p?.name, p?.kind, TEAM_LABELS[entry.team],
      entry.status, entry.source, entry.notes, p?.recruitmentWeek]);
  }

  // Only day-paid workers have an implicit no-work entry at the 8 am cutoff.
  for (const p of state.people) {
    if (!p.active || p.kind !== 'casual' || !p.recruitmentWeek || !isDailyTeam(p.team)) continue;
    for (const date of weekDates(p.recruitmentWeek)) {
      if (!inMonth(date) || date < (p.recruitedOn || p.recruitmentWeek) || date > clock.today ||
          (date === clock.today && clock.minutes < ATTENDANCE_CUTOFF) || closure(state, date)) continue;
      const id = key(p.id, date);
      if (!rows.has(id)) rows.set(id, [date, p.workerNo, p.name, p.kind, TEAM_LABELS[p.team],
        'no_work', 'Weekly casual register', 'Unchecked at daily cutoff', p.recruitmentWeek]);
    }
  }

  // A submitted roll supersedes draft ticks. Weights alone cannot establish a morning check-in.
  const dates = new Set([...(state.morningPluckerReports ?? []), ...(state.dailyPluckingReports ?? []),
    ...(state.morningPluckerMarks ?? [])].map(r => r.date).filter(inMonth));
  for (const date of dates) {
    const { morningReport, report, rows: pluckers } = comparePluckers(state, date, false);
    const byWorker = new Map(pluckers.map(row => [row.workerId, row]));
    if (!morningReport) {
      for (const mark of state.morningPluckerMarks ?? []) {
        if (mark.date !== date) continue;
        const p = people.get(mark.personId);
        const row = byWorker.get(mark.personId);
        if (row) row.checkedIn = mark.present;
        else if (p) byWorker.set(p.id, { workerId: p.id, workerNo: p.workerNo, name: p.name,
          checkedIn: mark.present, kg: undefined, issue: '' });
      }
    }
    for (const row of byWorker.values()) {
      const id = key(row.workerId, date);
      const status = row.checkedIn === undefined ? 'unconfirmed' : row.checkedIn ? 'present' : 'not_checked_in';
      const source = morningReport?.source ?? (row.checkedIn === undefined ? '' : 'Draft morning register');
      const entry = rows.get(id) ?? [date, row.workerNo, row.name, 'casual', TEAM_LABELS.tea_pluckers,
        status, source, row.issue, people.get(row.workerId)?.recruitmentWeek ?? mondayOf(date)];
      rows.set(id, [...entry, status, source, row.kg, row.kg === undefined ? '' : report?.source]);
    }
  }
  const header = ['Date', 'Worker ID', 'Name', 'Category', 'Team', 'Status', 'Source', 'Notes', 'Recruitment week',
    'Plucker morning check-in', 'Morning source', 'Final leaf kg', 'Leaf report source'];
  return [header, ...Array.from(rows.values(), row => row.length === header.length ? row : [...row, '', '', '', ''])
    .sort((a, b) => String(a[0]).localeCompare(String(b[0])) || String(a[1]).localeCompare(String(b[1])))];
}

// Display-only projection. Never creates an attendance entry or modifies wages.
export function dailyAttendance(state: EstateState, actor: Actor, now = new Date()) {
  const clock = casualClock(now);
  const date = clock.today;
  // Today's attendance uses today's work week, even when next week's recruitment
  // has opened on Sunday evening. Upcoming recruits cannot count as absent today.
  const week = mondayOf(date);
  const offReason = closure(state, date);
  const offDuty = !!offReason;
  const checkInOpen = !offDuty && clock.minutes < ATTENDANCE_CUTOFF && !state.weeks.some(w => w.weekStart === week && w.final);
  const visible = (team: Team) => hasRole(actor, 'director', 'manager', 'clerk') || (hasRole(actor, 'supervisor') && actor.team === team);
  const sortPeople = (a: Person, b: Person) => a.workerNo.localeCompare(b.workerNo, undefined, {numeric:true});
  const byPerson = new Map(state.attendance.filter(a => a.date === date).map(a => [a.personId, a]));
  const sectors = DAILY_TEAMS.filter(visible).map(team => {
    const roster = state.people.filter(p => p.kind === 'casual' && p.team === team && p.recruitmentWeek === week && p.active).sort(sortPeople);
    const present: Person[] = [], absent: Person[] = [], notStarted: Person[] = [];
    for (const p of roster) {
      if (offDuty || (p.recruitedOn || week) > date) { notStarted.push(p); continue; }
      const entry = byPerson.get(p.id);
      if (entry?.team === team && entry.status === 'present') present.push(p);
      else absent.push(p);
    }
    return { team, registered: roster.length, present, absent, notStarted };
  });
  const pluckers = visible('tea_pluckers') ? comparePluckers(state, date, offDuty) : null;
  const staff = state.people.filter(p => p.kind === 'staff' && (p.active || byPerson.has(p.id)) && visible(p.team)).sort(sortPeople).map(person => {
    const entry = byPerson.get(person.id);
    const status: AttendanceStatus | 'unmarked' = entry?.status ?? (offDuty ? 'off' : 'unmarked');
    return { person, status, actualTeam: entry?.team };
  });
  return { date, week, offDuty, offReason, checkInOpen, sectors, pluckers, staff,
    registered: sectors.reduce((n,s)=>n+s.registered,0),
    present: sectors.reduce((n,s)=>n+s.present.length,0),
    absent: sectors.reduce((n,s)=>n+s.absent.length,0),
    notStarted: sectors.reduce((n,s)=>n+s.notStarted.length,0),
  };
}
