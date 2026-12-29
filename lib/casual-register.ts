import { closure, nextWorkDate } from './work-calendar';
import { addDays, mondayOf, weekDates } from './format';
import type { EstateState, Person, Team } from './types';

export const DAILY_TEAMS = ['tea_casuals', 'coffee', 'hass'] as const;
export type DailyTeam = typeof DAILY_TEAMS[number];
export const CASUAL_PREFIX: Record<DailyTeam, string> = { tea_casuals: 'TEA', coffee: 'CF', hass: 'HAS' };
export const ATTENDANCE_CUTOFF = 8 * 60;
export const EVENING_CUTOFF = 18 * 60;
export function isDailyTeam(team: Team | string): team is DailyTeam { return DAILY_TEAMS.includes(team as DailyTeam); }
// East Africa Time (UTC+3). Use the actual server instant for authorization.
export function casualClock(now = new Date()) {
  const local = new Date(now.getTime() + 3 * 60 * 60 * 1000);
  const today = local.toISOString().slice(0, 10);
  const day = local.getUTCDay();
  const minutes = local.getUTCHours() * 60 + local.getUTCMinutes();
  const next = day === 0 && minutes >= EVENING_CUTOFF;
  const registerWeek = addDays(mondayOf(today), next ? 7 : 0);
  return { today, day, minutes, registerWeek, localTime: local.toISOString().slice(11, 19), recruitmentOpen: next || day === 1 || (day === 2 && minutes < EVENING_CUTOFF) };
}
// A new day-paid worker must still have a chance to check in on the start date.
export function casualFirstWorkDate(state: EstateState, week: string, now = new Date()) {
  const { today, minutes } = casualClock(now);
  const earliest = minutes < ATTENDANCE_CUTOFF ? today : addDays(today, 1);
  return nextWorkDate(state, earliest < week ? week : earliest);
}
export function recruitmentOpen(state: EstateState, week: string, now = new Date()) {
  const clock = casualClock(now);
  return !!state.weeklyCasualStart && week >= state.weeklyCasualStart && week === clock.registerWeek && clock.recruitmentOpen &&
    casualFirstWorkDate(state, week, now) <= addDays(week, 5) && !state.weeks.find(w => w.weekStart === week)?.final;
}
export function nextCasualSequence(state: EstateState, week: string, team: DailyTeam) {
  return 1 + state.people.reduce((max, p) => p.recruitmentWeek === week && p.team === team ? Math.max(max, p.recruitmentSequence || 0) : max, 0);
}
export function casualNumber(team: DailyTeam, sequence: number) { return `${CASUAL_PREFIX[team]}-${String(sequence).padStart(3, '0')}`; }
export function currentPerson(person: Person, week: string, state: EstateState) {
  if (person.recruitmentWeek) return person.recruitmentWeek === week;
  if (person.kind !== 'casual') return true;
  return !(state.weeklyCasualStart && week >= state.weeklyCasualStart && isDailyTeam(person.team)) && !(state.weeklyPluckerStart && week >= state.weeklyPluckerStart && person.team === 'tea_pluckers');
}
export function weeklyPresent(state: EstateState, personId: string, date: string) {
  return state.attendance.some(a => a.personId === personId && a.date === date && a.status === 'present');
}
export function canMarkCasual(state: EstateState, person: Person, date: string, present: boolean, now = new Date()) {
  const clock = casualClock(now);
  if (!person.recruitmentWeek || person.recruitmentWeek !== mondayOf(date) || !weekDates(person.recruitmentWeek).includes(date) || date !== clock.today || closure(state, date) || state.weeks.find(w => w.weekStart === person.recruitmentWeek)?.final) return false;
  if (person.recruitedOn && date < person.recruitedOn) return false;
  if (present) return clock.minutes < ATTENDANCE_CUTOFF;
  return weeklyPresent(state, person.id, date);
}
