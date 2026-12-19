import { mobileWages, transferTotals } from './mobile-money';
import { calculateCash, calculatePayroll, getWeek, payrollSupplement, requisitionsForWeek } from './domain';
import { TEAMS, type EstateState, type PayrollRow, type Team } from './types';

interface Comparison {
  planned: number;
  recorded: number;
  plannedQuantity: number;
  recordedQuantity: number;
  estimated: boolean;
  incomplete: boolean;
}
function blank(): Comparison {
  return { planned: 0, recorded: 0, plannedQuantity: 0, recordedQuantity: 0, estimated: false, incomplete: false };
}
function combine(target: Comparison, entry: Comparison) {
  target.planned += entry.planned;
  target.recorded += entry.recorded;
  // Keep kilograms in thousandths when adding worker quantities.
  target.plannedQuantity = (Math.round(target.plannedQuantity * 1000) + Math.round(entry.plannedQuantity * 1000)) / 1000;
  target.recordedQuantity = (Math.round(target.recordedQuantity * 1000) + Math.round(entry.recordedQuantity * 1000)) / 1000;
  target.estimated ||= entry.estimated;
  target.incomplete ||= entry.incomplete;
  return target;
}

/** Compare the original gross wage commitment to earnings. A request is never a cash receipt. */
export function reconcilePayroll(state: EstateState, start: string, rows: PayrollRow[] = calculatePayroll(state, start),
  cash = calculateCash(state, start)) {
  const week = getWeek(state, start);
  const requests = requisitionsForWeek(week).filter(r => r.directorSubmittedAt && !r.cancelledAt && !r.returnedAt);
  if (!requests.length) return null;
  const final = !!week.final;
  const supplement = payrollSupplement(state, week);
  const planned = requests.reduce((sum, r) => sum + r.wages, 0);
  const recorded = week.final?.total ?? rows.reduce((sum, row) => sum + row.gross, 0);
  const wageRequest = requests.reduce((sum, r) => sum + r.wageRequest, 0);
  const expenses = requests.reduce((sum, r) => sum + r.expenseTotal, 0);
  const days = new Map<string, Comparison & { date: string; team: Team }>();
  function entry(date: string, team: Team) {
    const key = date + team;
    const line = days.get(key) ?? { date, team, ...blank() };
    days.set(key, line);
    return line;
  }
  for (const request of requests) {
    for (const line of request.wageLines ?? []) {
      combine(entry(line.date, line.team), { ...blank(), planned: line.amount, plannedQuantity: line.quantity });
    }
    for (const estimate of request.leafEstimates) {
      combine(entry(estimate.date, 'tea_pluckers'), { ...blank(), planned: estimate.amount, plannedQuantity: estimate.kg, estimated: true });
    }
    if (request.paymentDate) for (const estimate of request.casualEstimates) {
      combine(entry(request.paymentDate, estimate.team), { ...blank(), planned: estimate.amount, plannedQuantity: estimate.registered, estimated: true });
    }
  }
  for (const row of week.final?.rows ?? rows) {
    for (const day of row.daily) {
      if (day.status === 'outside_week' || day.status === 'not_recruited') continue;
      combine(entry(day.date, row.team), { ...blank(), recorded: day.amount ?? 0, recordedQuantity: day.quantity ?? 0,
        incomplete: day.quantity === null || day.amount === null });
    }
  }
  const detail = [...days.values()].sort((a, b) => a.date.localeCompare(b.date) || TEAMS.indexOf(a.team) - TEAMS.indexOf(b.team));
  // Older requests may only contain totals. Never attribute an unknown balance to a team.
  const detailed = detail.reduce((sum, day) => sum + day.planned, 0) === planned &&
    detail.reduce((sum, day) => sum + day.recorded, 0) === recorded;
  const teams = detailed ? TEAMS.filter(team => detail.some(d => d.team === team)).map(team => ({
    team, ...detail.filter(d => d.team === team).reduce(combine, blank()),
  })) : [];
  return {
    final, planned, recorded, variance: final ? recorded - planned : null,
    count: requests.length, wageRequest, supplement,
    cashApplied: planned - wageRequest + (supplement?.previouslyRequested ?? 0), expenses,
    cash, cashBalance: final ? cash.expected - cash.owed : null,
    mobile: { ...transferTotals(week.transfers), balance: mobileWages(state, week).balance },
    detailed, teams, days: detailed ? detail : [],
  };
}

export type Reconciliation = NonNullable<ReturnType<typeof reconcilePayroll>>;
