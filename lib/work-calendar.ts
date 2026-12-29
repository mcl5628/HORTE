import { addDays, mondayOf, weekDates } from './format';
import type { CalendarDay, EstateState, WorkCalendar } from './types';

export const dayLabels: Record<CalendarDay, string> = {
  work: 'Working day',
  holiday: 'Public holiday',
  closed: 'Estate closed',
};

export function calendarSchedule(start: string, calendar?: WorkCalendar) {
  const dates = weekDates(start);
  const working = dates.filter((_, index) => !calendar || calendar.days[index] === 'work');
  const paymentDate = working.at(-1);
  const requestDate = working.at(-2);
  return { dates, working, paymentDate, requestDate };
}

/** A saved calendar overrides the regular six-day week. */
export function closure(state: EstateState, date: string): string | undefined {
  const weekday = new Date(date + 'T12:00:00Z').getUTCDay();
  if (!Number.isFinite(weekday)) return;
  if (weekday === 0) return 'Sunday off duty';
  const start = mondayOf(date);
  const day = state.weeks.find(w => w.weekStart === start)?.calendar?.days[weekday - 1];
  return day && day !== 'work' ? dayLabels[day] : undefined;
}

export function assertWorkDate(state: EstateState, date: string) {
  const reason = closure(state, date);
  if (reason) throw new Error(`${reason} on ${date}. Check the work calendar before recording work.`);
}

export function nextWorkDate(state: EstateState, from: string) {
  let date = from;
  while (closure(state, date)) date = addDays(date, 1);
  return date;
}

/** A calendar change cannot reclassify an existing attendance or field book. */
export function calendarConflict(state: EstateState, start: string, calendar: WorkCalendar) {
  const { dates, working, paymentDate } = calendarSchedule(start, calendar);
  const blocked = new Set(dates.filter(date => !working.includes(date)));
  const activeWork = (entry: { date: string; status: string }) =>
    entry.status !== 'cancelled' && blocked.has(entry.date);
  const coffee = state.coffeeEntries?.find(activeWork);
  if (coffee) return `Keep ${coffee.date} open. It already has a coffee ${coffee.kind} record.`;
  const hass = state.hassEntries?.find(activeWork);
  if (hass) return `Keep ${hass.date} open. It already has a Hass ${hass.kind} record.`;
  const application = state.teaInputEntries?.find(entry => entry.kind === 'application' && activeWork(entry));
  if (application) return `Keep ${application.date} open. It already has a tea input application.`;
  const production = state.production?.find(entry => blocked.has(entry.date));
  if (production) return `Keep ${production.date} open. It already has a ${production.crop} production record.`;
  const recorded = [
    ...state.attendance, ...state.weighings, ...state.deliveries,
    ...(state.morningPluckerMarks ?? []), ...(state.morningPluckerReports ?? []),
    ...(state.dailyPluckingReports ?? []), ...(state.foodDailyReports ?? []).filter(r => r.status !== 'cancelled'),
  ].find(record => blocked.has(record.date));
  if (recorded) return `Keep ${recorded.date} open. It already has attendance, field, delivery or food records.`;
  if (state.people.some(p => p.kind === 'casual' && p.recruitmentWeek === start && (!paymentDate || (p.recruitedOn ?? start) > paymentDate)))
    return 'Keep at least one working day on or after each recruited worker’s start date.';
}
