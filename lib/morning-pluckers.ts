import { closure } from './work-calendar';
import { casualClock } from './casual-register';
import { mondayOf, weekDates } from './format';
import type { EstateState, MorningPluckerMark, MorningPluckerReport, Person } from './types';

/** 10:00 AM East Africa Time. These records never determine plucking wages. */
export const PLUCKER_MORNING_CUTOFF = 10 * 60;

export function morningPluckerRoster(state: EstateState, date: string): Person[] {
  const week = mondayOf(date);
  if (closure(state, date) || !weekDates(week).includes(date)) return [];
  return state.people
    .filter(p => p.kind === 'casual' && p.team === 'tea_pluckers' && p.recruitmentWeek === week && p.active && (p.recruitedOn || week) <= date)
    .sort((a, b) => a.workerNo.localeCompare(b.workerNo, undefined, { numeric: true }));
}

export function morningPluckerReport(state: EstateState, date: string): MorningPluckerReport | undefined {
  return (state.morningPluckerReports || []).find(r => r.date === date);
}

export function morningPluckerMark(state: EstateState, personId: string, date: string): MorningPluckerMark | undefined {
  return (state.morningPluckerMarks || []).find(mark => mark.personId === personId && mark.date === date);
}

// Default only blank weighings. Before submission an untouched checkbox is
// undecided. Afterwards use the exact roster frozen in the morning report.
export function morningWeighingZeros(state: EstateState, date: string) {
  const report = morningPluckerReport(state, date);
  const ids = new Set(report
    ? report.rows.filter(row => row.present === false).map(row => row.workerId)
    : (state.morningPluckerMarks ?? []).filter(mark => mark.date === date && mark.present === false).map(mark => mark.personId));
  for (const w of state.weighings) if (w.date === date) ids.delete(w.workerId);
  return ids;
}

export function morningPluckerCheckInOpen(state: EstateState, date: string, now = new Date()): boolean {
  const clock = casualClock(now);
  return !!state.weeklyPluckerStart && date === clock.today && !closure(state, date) &&
    clock.minutes < PLUCKER_MORNING_CUTOFF && !morningPluckerReport(state, date) &&
    !state.weeks.some(w => w.weekStart === mondayOf(date) && !!w.final);
}

export function morningPluckerReportNeeded(state: EstateState, date: string): boolean {
  return !!state.weeklyPluckerStart && !morningPluckerReport(state, date) && morningPluckerRoster(state, date).length > 0;
}
