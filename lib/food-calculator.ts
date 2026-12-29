import { closure } from './work-calendar';
import type { EstateState, FoodItem, Person } from './types';
import { morningPluckerReport, morningPluckerRoster } from './morning-pluckers';

/** Read-only food plan from independent morning check-in + staff attendance.
 * The afternoon leaf report is used ONLY to recognise an explicitly final
 * 0-kg day, never to derive which pluckers attended in the morning.
 * No estimate is itself a stock movement or an approval.
 */
export interface DailyFoodEstimate {
  date: string;
  staffPresent: number;
  staffNotMarked: number;
  pluckersPresent: number;
  morningRoster: number;
  morningStatus: 'final' | 'pending' | 'off-duty' | 'no-pluckers';
  totalPeople: number;
  roundPosho: boolean;
  roundBeans: boolean;
  fieldKg: number | null;
  reportStatus: 'final-plucking' | 'final-zero' | 'pending' | 'off-duty';
  noPluckingOverride: boolean;
  canPrefill: boolean;
  quantities: Record<FoodItem, number>;
}

function validDate(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const parsed = new Date(`${date}T12:00:00Z`);
  return Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === date && Number(date.slice(0, 4)) >= 1900;
}

export function calculateDailyFood(state: EstateState, date: string, rounding: {posho?: boolean; beans?: boolean} = {}): DailyFoodEstimate {
  const {posho: roundPosho = false, beans: roundBeans = false} = rounding;
  if (!validDate(date)) throw new Error('Choose a valid food calculation date.');
  const attendance = new Map(state.attendance.filter(row => row.date === date).map(row => [row.personId, row]));
  const staff = state.people.filter((person): person is Person => person.kind === 'staff');
  const staffPresent = staff.filter(person => attendance.get(person.id)?.status === 'present').length;
  const offDuty = !!closure(state, date);
  const staffNotMarked = offDuty ? 0 : staff.filter(person => person.active && !attendance.has(person.id)).length;

  const leaf = (state.dailyPluckingReports || []).find(row => row.date === date);
  const morning = morningPluckerReport(state, date);
  const roster = morningPluckerRoster(state, date);
  const morningStatus: DailyFoodEstimate['morningStatus'] = offDuty ? 'off-duty' : morning ? 'final' : roster.length ? 'pending' : 'no-pluckers';
  const reportStatus: DailyFoodEstimate['reportStatus'] = offDuty ? 'off-duty' : leaf ? (leaf.totalKg > 0 ? 'final-plucking' : 'final-zero') : 'pending';
  // An immutable leaf report of zero kg establishes a no-plucking day; only
  // staff are counted regardless of the earlier expected morning attendance.
  const noPluckingOverride = !!leaf && leaf.totalKg === 0;
  const pluckersPresent = offDuty || noPluckingOverride || !morning ? 0 :
    new Set(morning.rows.filter(row => row.present).map(row => row.workerId)).size;
  const totalPeople = staffPresent + pluckersPresent;
  const canPrefill = offDuty || noPluckingOverride || !!morning || !roster.length;

  return {
    date, staffPresent, staffNotMarked, pluckersPresent, morningRoster: roster.length,
    morningStatus, totalPeople, roundPosho, roundBeans, fieldKg: leaf?.totalKg ?? null, reportStatus,
    noPluckingOverride, canPrefill,
    quantities: {
      posho: roundPosho ? Math.round(totalPeople / 4) : totalPeople / 4,
      beans: roundBeans ? Math.round(totalPeople / 8) : Math.floor(totalPeople / 8),
      salt: totalPeople ? 0.5 : 0,
    },
  };
}
