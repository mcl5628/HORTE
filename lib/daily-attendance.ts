import { closure } from './work-calendar';
import { ATTENDANCE_CUTOFF, DAILY_TEAMS, casualClock } from './casual-register';
import { hasRole, mondayOf } from './format';
import type { Actor, AttendanceStatus, EstateState, Person, Team } from './types';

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
  const report = !offDuty && visible('tea_pluckers') ? (state.dailyPluckingReports || []).find(r => r.date === date) : undefined;
  // A draft weighing or attendance entry is not evidence of final daily output.
  // Only the immutable report is authoritative, including its zero-kg rows.
  const pluckers = visible('tea_pluckers') ? {
    report: report || null,
    present: report?.rows.filter(r => r.kg > 0) || [],
    zero: report?.rows.filter(r => r.kg === 0) || [],
  } : null;
  const staff = state.people.filter(p => p.kind === 'staff' && p.active && visible(p.team)).sort(sortPeople).map(person => {
    const status: AttendanceStatus | 'unmarked' = byPerson.get(person.id)?.status ?? (offDuty ? 'off' : 'unmarked');
    return { person, status };
  });
  return { date, week, offDuty, offReason, checkInOpen, sectors, pluckers, staff,
    registered: sectors.reduce((n,s)=>n+s.registered,0),
    present: sectors.reduce((n,s)=>n+s.present.length,0),
    absent: sectors.reduce((n,s)=>n+s.absent.length,0),
    notStarted: sectors.reduce((n,s)=>n+s.notStarted.length,0),
  };
}
