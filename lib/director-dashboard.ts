import { mobileWages, transferTotals } from './mobile-money';
import { buildAnalytics } from './analytics';
import { buildAttention } from './attention';
import { casualClock } from './casual-register';
import { calculateCash, calculatePayroll, getWeek, payrollEndDate, requisitionsForWeek, transferRoom } from './domain';
import { addDays, hasRole, mondayOf } from './format';
import { hassSummary } from './hass';
import { overviewLeaf } from './overview';
import { reconcilePayroll } from './payroll-reconciliation';
import { calendarSchedule } from './work-calendar';
import { TEAMS, type Actor, type EstateState } from './types';

/** Group records by the selected estate week. Settlements stay with the week they pay for. */
export function directorDashboard(state: EstateState, actor: Actor, start: string, now = new Date()) {
  if (!hasRole(actor, 'director')) return null;
  const { today } = casualClock(now);
  const current = mondayOf(today);
  const week = getWeek(state, start);
  const end = addDays(start, 6);
  const summary = buildAnalytics(state, start, end, now);
  const { tea, sales, expenses, workforce, coffee } = summary;
  const recruits = state.people.filter(p => p.kind === 'casual' && p.recruitmentWeek === start);
  const workerSectors = TEAMS.map(team => ({ team, count: recruits.filter(p => p.team === team).length }));
  const hass = hassSummary(state, start, end);
  const leaf = overviewLeaf(state, start);
  const payroll = calculatePayroll(state, start);
  const cash = calculateCash(state, start);
  const wages = week.final?.total ?? payroll.reduce((total, row) => total + row.gross, 0);
  const reconciliation = reconcilePayroll(state, start, payroll, cash);
  const requests = requisitionsForWeek(week)
    .filter(r => !!r.directorSubmittedAt && !r.cancelledAt && !r.returnedAt)
    .sort((a, b) => b.directorSubmittedAt!.localeCompare(a.directorSubmittedAt!))
    .map(r => ({
      id: r.id, funding: transferRoom(state, week, r), payrollSupplement: r.payrollSupplement, supplementary: r.kind === 'supplementary', amount: r.total, paymentDate: r.paymentDate,
      sentAt: r.directorSubmittedAt!, sentBy: r.directorSubmittedByName || r.approvedByName || 'Manager',
    }));
  const mobile = { ...transferTotals(week.transfers), balance: mobileWages(state, week).balance };
  const wagesToSend = requests.reduce((total, r) => total + r.funding.wageRoom, 0);
  const expensesToSend = requests.reduce((total, r) => total + r.funding.expenseRoom, 0);
  const schedule = week.calendar && calendarSchedule(start, week.calendar);
  const payday = week.final?.paymentDate ?? requests.find(r => r.paymentDate)?.paymentDate ?? schedule?.paymentDate;
  const lastWorkDay = payrollEndDate(state, week);
  const dayRows = leaf.series.map(point => {
    const day = summary.daily.find(day => day.date === point.date)!;
    const work = payroll.flatMap(row => row.daily.filter(d => d.date === day.date &&
      !['not_recruited', 'outside_week', 'other_team', 'not_started', 'future'].includes(d.status)));
    const recorded = work.filter(d => d.amount !== null);
    const hasEarnings = recorded.some(d => d.amount! > 0);
    const incomplete = recorded.length < work.length || day.casualUnconfirmed > 0;
    return { ...point, attendance: day.casualPresent, eligible: day.casualEligible,
      wages: day.date <= today && (hasEarnings || (recorded.length && !incomplete)) ? day.wages : null,
      incomplete };
  });
  const earlierPaid = new Map<string, number>();
  for (const payment of state.payments) {
    earlierPaid.set(payment.weekStart, (earlierPaid.get(payment.weekStart) ?? 0) + payment.amount);
  }
  const earlier = state.weeks.filter(w => w.weekStart < start && w.final)
    .map(w => ({ start: w.weekStart, owed: w.final!.total - (earlierPaid.get(w.weekStart) ?? 0) }))
    .filter(w => w.owed > 0).sort((a, b) => a.start.localeCompare(b.start));
  const stock = start === current ? buildAttention(state, actor, now).filter(item => item.view === 'foods' || item.view === 'inputs') : [];
  return {
    mobile, weekStart: start, today, current, requests, requested: requests.reduce((sum, request) => sum + request.amount, 0),
    wagesToSend, expensesToSend, remaining: wagesToSend + expensesToSend,
    wageExcess: requests[0]?.funding.weekWageExcess ?? 0,
    directPending: (week.transfers ?? []).filter(t => !t.requestId && !t.confirmation),
    payday, schedule, cash, reconciliation, wages, approved: !!week.final, earlier, stock,
    payrollDue: !week.final && !!payroll.length && lastWorkDay <= today,
    // Cash present before the request already reduced the requested amount.
    // Compare all recorded receipts against the gross plan to avoid deducting it twice.
    planUncovered: !week.final && reconciliation
      ? Math.max(0, reconciliation.planned - cash.received + cash.returned - mobile.balance) : null,
    wageBalance: week.final ? cash.expected - cash.owed : null,
    dayRows, fieldKg: leaf.fieldKg, tea, expenses, sales, workforce, workerSectors, workerTotal: recruits.length,
    coffeeKg: coffee.harvestedKg, hassKg: hass.harvestedKg,
    pendingReports: summary.pending.reports, pendingReceipts: summary.pending.factoryReceipts,
  };
}

export type DirectorReport = NonNullable<ReturnType<typeof directorDashboard>>;
