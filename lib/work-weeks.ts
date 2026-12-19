import { casualClock } from './casual-register';
import { addDays, mondayOf } from './format';

/** Work belongs to its source date's Monday week; Sunday does not roll it forward. */
export function workWeekOf(date: string): string { return mondayOf(date); }
/** Approval/draft boundaries roll over at Monday 00:00 in Uganda. */
export function currentWorkWeek(now = new Date()): string { return workWeekOf(casualClock(now).today); }
export function inWorkWeek(date: string, weekStart: string): boolean { return date >= weekStart && date <= addDays(weekStart, 6); }
export function isPreviousWeek(date: string, now = new Date()): boolean { return workWeekOf(date) < currentWorkWeek(now); }

/** A late edit may correct a source date within its week, never transfer an old draft into another week. */
export function assertPreviousDraftWeek(originalDate: string, proposedDate: string, now: Date, label: string): void {
  if (isPreviousWeek(originalDate, now) && workWeekOf(proposedDate) !== workWeekOf(originalDate)) {
    throw new Error(`${label} belongs to an earlier week. Complete it in its original week; its date cannot move to a different week.`);
  }
}
