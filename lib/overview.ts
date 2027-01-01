import { closure, calendarSchedule } from './work-calendar';
import { casualClock } from './casual-register';
import {
  availableRequisitionExpenses, getWeek, payrollEndDate, requisitionExpired,
  requisitionsForWeek, requisitionWindow,
} from './domain';
import { addDays, hasRole, mondayOf, prettyDate, weekDates } from './format';
import type { Actor, EstateState } from './types';
import { mobileWages, transferTotals } from './mobile-money';
import { loadComparison } from './tea-deliveries';
import { inWorkWeek } from './work-weeks';

export function overviewDeliveries(state: EstateState, weekStart: string, dates: string[]) {
  const loads = state.deliveries.filter(d => inWorkWeek(d.date, weekStart))
    .map(delivery => ({ delivery, comparison: loadComparison(state, delivery) }));
  const pending = loads.filter(row => row.comparison.pendingKg > 0);
  const recent = loads.filter(row => dates.includes(row.delivery.date))
    .sort((a,b) => b.delivery.date.localeCompare(a.delivery.date)).slice(0,4);
  return { pending, recent };
}

export function overviewWages(state: EstateState, weekStart: string, cash: { owed: number; reserved: number }) {
  const week = getWeek(state, weekStart);
  const wallet = mobileWages(state, week).balance;
  const totals = transferTotals(week.transfers);
  const pending = totals.committedWages - totals.wages;
  const cashGap = Math.max(0, cash.owed - cash.reserved);
  return { wallet, pending, toWithdraw: Math.min(wallet, cashGap),
    unfunded: Math.max(0, cashGap - wallet - pending) };
}

export const workDayLabel = (date: string) =>
  prettyDate(date, { weekday: 'short', day: 'numeric', month: 'short' });

/** Keep the chart tied to measurements, including explicit zero-leaf days. */
export function overviewLeaf(state: EstateState, weekStart: string) {
  const end = payrollEndDate(state, getWeek(state, weekStart));
  const weights = new Map<string, number>();
  for (const w of state.weighings) {
    if (w.date < weekStart || w.date > end) continue;
    weights.set(w.date, (weights.get(w.date) ?? 0) + Math.round(w.kg * 1000));
  }
  const series = weekDates(weekStart).filter(date => date <= end).map((date, i) => ({
    day: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][i], date,
    kg: weights.has(date) ? weights.get(date)! / 1000 : null,
  })).filter(point => !closure(state, point.date));
  return { end, series, fieldKg: Array.from(weights.values()).reduce((a, b) => a + b, 0) / 1000 };
}

/** Use only requests visible to this account. An unreleased supplement stays
 * separate from money already requested from the director. */
export function overviewFunding(state: EstateState, actor: Actor, weekStart: string, now: Date) {
  const director = hasRole(actor, 'director');
  const manager = !director && hasRole(actor, 'manager');
  const clerk = !director && hasRole(actor, 'clerk');
  if (!director && !manager && !clerk) return null;
  const week = getWeek(state, weekStart);
  const { today } = casualClock(now);
  const schedule = week.calendar && calendarSchedule(weekStart, week.calendar);
  const payday = schedule?.paymentDate ?? addDays(today, 1);
  const saturday = addDays(weekStart, 5);
  const current = mondayOf(today) === weekStart;
  const requests = requisitionsForWeek(week);
  const released = requests.filter(r => r.directorSubmittedAt && !r.cancelledAt && !r.returnedAt);
  const latest = director ? released.at(-1) : requests.at(-1);
  const expired = !!latest && requisitionExpired(latest, now);
  const waiting = latest && !latest.directorSubmittedAt && !latest.cancelledAt && !latest.returnedAt && !expired
    ? latest : undefined;
  const sentDate = released.find(r => r.paymentDate)?.paymentDate;
  const open = !week.final && !released.length && requisitionWindow(weekStart, now, week.calendar);
  const expenses = open && !director ? availableRequisitionExpenses(state, weekStart, today, now) : [];
  const automatic = expenses.filter(e => e.date >= weekStart);
  const pending = open && !director ? state.expenses.filter(e =>
    e.date >= weekStart && e.date <= today && !e.approvedAt && e.amount > e.paid) : [];
  const canPrepare = clerk && open && !waiting;
  const payDate = waiting?.paymentDate ?? sentDate;
  const reviewing = manager && waiting && waiting.submittedBy !== actor.id;
  const focused = waiting ?? released.at(-1);
  const amounts = waiting ? [waiting] : released;
  const requestId = canPrepare ? undefined : focused?.id ?? latest?.id;
  const action = reviewing ? (waiting.approvedAt ? 'Review and send' : 'Review request')
    : canPrepare ? 'Prepare request'
    : requestId ? 'View requisition' : undefined;

  let status = 'No request';
  let detail = 'No requisition was submitted for this week.';
  if (waiting) {
    status = waiting.approvedAt ? 'Awaiting release' : 'Awaiting approval';
    detail = waiting.paymentDate
      ? `Payment on ${workDayLabel(waiting.paymentDate)}. The manager must send to the director before noon Uganda time.`
      : 'An earlier request is awaiting manager review.';
  } else if (released.length) {
    status = 'Sent to director';
    detail = payDate ? `Payment on ${workDayLabel(payDate)}.` : 'Funding submitted for this week.';
    if (released.length > 1) detail += ` Totals include all ${released.length} submitted requests.`;
  } else if (director) {
    status = 'No submission';
    detail = 'Requests appear here when the manager sends them to you.';
  } else if (week.final) {
    status = 'Payroll closed';
  } else if (open) {
    status = latest?.returnedAt ? 'Returned' : 'Open until noon';
    detail = `Paying on ${workDayLabel(payday)}? ` + (clerk
      ? 'Enter green leaf estimates for today and payday. The manager must send before noon Uganda time.'
      : 'The clerk prepares the request. Review and send it before noon Uganda time.');
  } else if (expired && !latest?.returnedAt && !latest?.cancelledAt) {
    status = 'Expired';
    detail = 'The noon deadline passed before the manager sent this request.';
  } else if (schedule) {
    status = !schedule.paymentDate ? 'Estate closed' : !schedule.requestDate ? 'One working day' : schedule.requestDate > today ? 'Next window' : 'Window closed';
    detail = !schedule.paymentDate ? 'No work or payment is scheduled this week.'
      : !schedule.requestDate ? 'There is no earlier working morning this week for a requisition.'
      : `Requisition deadline on ${workDayLabel(schedule.requestDate)} before noon Uganda time for payment on ${workDayLabel(payday)}.`;
  } else if (current || weekStart > today) {
    const nextMorning = current ? addDays(today, 1) : weekStart;
    if (nextMorning < saturday) {
      status = 'Next window';
      detail = `Request on ${workDayLabel(nextMorning)} before noon Uganda time for payment on ${workDayLabel(addDays(nextMorning, 1))}.`;
    } else {
      status = 'Window closed';
      detail = 'The last request window for this week closed at noon on Friday.';
    }
  }
  return {
    status, detail, requestId, action, waiting: !!waiting, released: !!released.length,
    pendingCount: pending.length,
    automaticBalance: automatic.reduce((total, e) => total + e.amount - e.paid, 0),
    earlierCount: expenses.length - automatic.length,
    showPreparation: open && !director && !focused,
    amounts: amounts.length ? {
      total: amounts.reduce((sum, r) => sum + r.total, 0),
      wageRequest: amounts.reduce((sum, r) => sum + r.wageRequest, 0),
      expenses: amounts.reduce((sum, r) => sum + r.expenseTotal, 0),
      estimated: amounts.reduce((sum, r) => sum + r.estimatedLeaf + r.estimatedCasual, 0),
      leaf: amounts.flatMap(r => r.leafEstimates),
      casuals: amounts.flatMap(r => r.casualEstimates).reduce((sum, e) => sum + e.registered, 0),
    } : null,
  };
}
