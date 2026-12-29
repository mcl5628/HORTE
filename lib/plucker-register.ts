import { closure, nextWorkDate } from './work-calendar';
import { casualClock } from './casual-register';
import { addDays, mondayOf, weekDates } from './format';
import type { EstateState, Person } from './types';

export function pluckerNumber(sequence: number) { return `PLC-${String(sequence).padStart(3, '0')}`; }
export function isWeeklyPlucker(person: Person) { return person.kind === 'casual' && person.team === 'tea_pluckers' && !!person.recruitmentWeek; }
export function pluckerSequence(state: EstateState, week: string) {
  return 1 + state.people.reduce((max,p) => isWeeklyPlucker(p) && p.recruitmentWeek === week ? Math.max(max, p.recruitmentSequence || 0) : max, 0);
}
// Recruitment is always for the actual working week, not the historical
// migration boundary. Recruits start on the next open date.
// An approved week is explicitly locked rather than silently skipping ahead.
export function pluckerRecruitmentWeek(state: EstateState, now = new Date()) {
  return mondayOf(pluckerFirstWorkDate(state, now));
}
export function pluckerFirstWorkDate(state: EstateState, now = new Date()) {
  const clock = casualClock(now);
  let workDate = clock.today;
  // Recruitment remains open after the day's final report, but its locked
  // work date cannot acquire new pluckers. Start on the next working day.
  if ((state.dailyPluckingReports || []).some(r=>r.date===workDate)) workDate=addDays(workDate,1);
  return nextWorkDate(state, workDate);
}
export function pluckerRecruitmentOpen(state: EstateState, week: string, now = new Date()) {
  return !!state.weeklyPluckerStart && week === pluckerRecruitmentWeek(state, now) && !state.weeks.some(w => w.weekStart === week && !!w.final);
}
export function pluckerDayEditable(state: EstateState, person: Person, date: string, today: string) {
  return !closure(state, date) && isWeeklyPlucker(person) && !(state.dailyPluckingReports || []).some(r => r.date === date) && !!state.weeklyPluckerStart && weekDates(person.recruitmentWeek!).includes(date) && date >= (person.recruitedOn || person.recruitmentWeek!) && date <= today && !state.weeks.find(w => w.weekStart === person.recruitmentWeek)?.final;
}

// Narrow recovery for the earlier auto-forwarding defect. Only a recruit
// originally created during this working week, with an untouched future
// assignment and no linked work or approval, can be recovered. The actual
// creation instant comes from the server-side audit event, never user input.
export function misplacedPluckers(state: EstateState, now = new Date()): {person: Person; firstWork: string}[] {
  const clock = casualClock(now), week = mondayOf(clock.today);
  if (clock.day === 0 || !pluckerRecruitmentOpen(state, week, now) || state.payments.some(p => p.weekStart === week)) return [];
  const nextWeek = addDays(week, 7);
  const candidates = new Map(state.people.filter(p => isWeeklyPlucker(p) && p.active && p.recruitmentWeek === nextWeek && p.recruitedOn === nextWeek).map(p => [p.id, p]));
  if (!candidates.size) return [];
  const result = new Map<string, {person: Person; firstWork: string}>();
  for (const event of state.audit) {
    if (event.action !== 'plucker.recruit') continue;
    const instant = new Date(event.at);
    if (!Number.isFinite(instant.valueOf())) continue;
    const original = casualClock(instant);
    if (!weekDates(week).includes(original.today) || closure(state, original.today) || instant > now ||
        (state.dailyPluckingReports || []).some(r => r.date >= original.today && r.date <= clock.today)) continue;
    try {
      const detail = JSON.parse(event.detail);
      // Calendar-aware recruitment records the chosen start explicitly. A later
      // change to the schedule must never turn that choice into a legacy error.
      if (detail.before != null || !Array.isArray(detail.after) || detail.context?.recruitedOn !== undefined ||
          (detail.context?.recruitmentDate && detail.context.recruitmentDate !== original.today) ||
          (detail.context?.weekStart && detail.context.weekStart !== nextWeek)) continue;
      if (state.audit.some(change => change.action === 'calendar.save' && new Date(change.at) >= instant &&
          JSON.parse(change.detail)?.context?.weekStart === week)) continue;
      for (const record of detail.after) {
        const p = candidates.get(record?.id);
        if (!p || record.recruitmentWeek !== p.recruitmentWeek || record.recruitedOn !== p.recruitedOn || record.workerNo !== p.workerNo || record.name !== p.name || record.team !== p.team) continue;
        if (state.weighings.some(w => w.workerId === p.id) || state.attendance.some(a => a.personId === p.id) || state.payments.some(pay => pay.workerId === p.id)) continue;
        if (state.morningPluckerMarks?.some(mark => mark.personId === p.id) ||
            state.morningPluckerReports?.some(report => report.rows.some(row => row.workerId === p.id)) ||
            state.dailyPluckingReports?.some(report => report.rows.some(row => row.workerId === p.id))) continue;
        if (state.weeks.some(w => w.weekStart === p.recruitmentWeek && (w.final || w.finalHistory.length || w.forecasts.length))) continue;
        if (state.weeks.some(w => w.final?.rows.some(r => r.workerId === p.id) || w.finalHistory.some(f => f.rows.some(r => r.workerId === p.id)))) continue;
        result.set(p.id, {person:p, firstWork:original.today});
      }
    } catch { /* malformed or old audit data cannot authorize a correction */ }
  }
  return [...result.values()].sort((a,b) => a.firstWork.localeCompare(b.firstWork) || (a.person.recruitmentSequence || 0) - (b.person.recruitmentSequence || 0));
}
