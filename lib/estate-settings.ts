import type { EstateState, Member } from './types';
import type { AttentionTarget } from './attention';
import { cashTotals, getWeek, payrollEndDate, requisitionsForWeek, transferRoom } from './domain';
import { calendarSchedule } from './work-calendar';
import { mondayOf, money, prettyDate } from './format';
import { activeRecipient, DIRECT_TRANSFER, mobileWages, totalSent } from './mobile-money';
import { livestockSummary } from './livestock';

export function estateSchedule(state: EstateState, today: string) {
  const start = mondayOf(today);
  const week = getWeek(state, start);
  const schedule = calendarSchedule(start, week.calendar);
  const sent = requisitionsForWeek(week).find(r =>
    r.directorSubmittedAt && r.paymentDate && !r.returnedAt && !r.cancelledAt && !r.payrollSupplement);
  const paymentDate = week.final || sent ? payrollEndDate(state, week) : schedule.paymentDate;
  return {
    ...schedule, start, calendar: week.calendar, paymentDate,
    requestDate: sent ? sent.cutoffDate : schedule.requestDate,
    released: !!sent, final: !!week.final,
  };
}

export type SettingsNavigate = (view: string, target?: AttentionTarget) => void;
export type SuspensionWarning = {
  detail: string;
  view?: 'production' | 'payroll';
  target?: AttentionTarget;
};

// Use the director's existing snapshot. Never fetch a manager's private work queue.
export function suspensionWarnings(state: EstateState, member: Member): SuspensionWarning[] {
  if (!member.roles.includes('manager')) return [];
  const warnings: SuspensionWarning[] = [];
  const email = member.email.toLowerCase();
  const assigned = (id?: string, address?: string) => member.assignedAt
    ? !!id && id === member.authUserId
    : activeRecipient(state, id, address)?.email.toLowerCase() === email;
  for (const week of state.weeks) {
    const weekStart = week.weekStart;
    const wages = mobileWages(state, week);
    for (const transfer of week.transfers ?? []) {
      if (!assigned(transfer.managerId, transfer.managerEmail)) continue;
      const available = wages.available(transfer);
      if (transfer.confirmation && available <= 0) continue;
      const status = transfer.confirmation ? 'Wages awaiting withdrawal' :
        transfer.report ? 'Disputed transfer' : 'Transfer awaiting acknowledgement';
      const amount = transfer.confirmation ? available : totalSent(transfer);
      warnings.push({
        detail: [status, money(amount), transfer.reference, prettyDate(weekStart)].join(' · '),
        view: 'payroll', target: { weekStart, payrollTab: 'transfers', recordId: transfer.requestId ?? DIRECT_TRANSFER },
      });
    }
    for (const request of requisitionsForWeek(week)) {
      if (!request.directorSubmittedAt || request.cancelledAt || request.returnedAt ||
        !assigned(request.directorSubmittedBy, request.directorSubmittedByEmail)) continue;
      const {remaining} = transferRoom(state, week, request);
      if (remaining > 0) warnings.push({
        detail: 'Released request awaiting funding · ' + money(remaining) + ' · ' + prettyDate(weekStart),
        view: 'payroll', target: {weekStart, payrollTab:'transfers', recordId:request.id},
      });
    }
    for (const {movement, review} of week.returnRequests ?? []) {
      if (!review) warnings.push({
        detail: 'Cash return awaiting review · ' + money(movement.amount) + ' · ' + movement.reference,
        view: 'payroll', target: {weekStart, payrollTab:'cash'},
      });
    }
  }
  // Physical cash belongs to a payroll week. Staff titles and sign-in accounts are independent.
  for (const weekStart of new Set(state.cash.map(c => c.weekStart))) {
    const amount = cashTotals(state, weekStart).expected;
    if (amount > 0) warnings.push({
      detail: 'Check estate payroll cash · ' + money(amount) + ' · Week of ' + prettyDate(weekStart),
      view: 'payroll', target: {weekStart, payrollTab:'cash'},
    });
  }

  for (const coffee of [false,true]) {
    const entries = (coffee ? state.coffeeTransactions : state.livestockEntries) ?? [];
    const holderIds = new Set<string>(member.assignedAt ? [] : [email]);
    if (member.authUserId) holderIds.add(member.authUserId);
    for (const entry of entries) {
      if (!member.assignedAt && entry.status === 'approved' && entry.managerId === email && entry.reviewedBy) holderIds.add(entry.reviewedBy);
    }
    const {holders} = livestockSummary(entries);
    for (const id of holderIds) {
      const holder = holders.get(id);
      if (holder && holder.held > 0) warnings.push({
        detail: (coffee?'Coffee':'Livestock')+' proceeds held · ' + money(holder.held) +
          (holder.pending ? ' (includes ' + money(holder.pending) + ' pending handover or refund)' : ''),
        view:'production', target:{productionTab:'Handovers',...(coffee && {recordId:'coffee-custody'})},
      });
    }
    for (const entry of entries) {
      if (entry.status === 'pending' && entry.managerId && holderIds.has(entry.managerId) && (entry.amount || entry.coffeeInvoice)) {
        warnings.push({detail: (entry.amount ? 'Buyer payment awaiting confirmation · ' + money(entry.amount) : 'Coffee credit sale awaiting approval') +
          ' · ' + (entry.reference || entry.buyer || entry.date), view:'production', target:{productionTab:coffee?'Crop sales':'Livestock sales',recordId:entry.id,weekStart:mondayOf(entry.date)}});
      }
    }
  }
  const pending = [
    ...(state.foodEntries ?? []), ...(state.foodDailyReports ?? []), ...(state.feedEntries ?? []),
    ...(state.teaInputEntries ?? []), ...(state.coffeeEntries ?? []), ...(state.hassEntries ?? []),
    ...(state.livestockEntries || []).filter(e => !e.managerId && e.kind !== 'handover' && e.kind !== 'reversal'),
  ].filter(entry => entry.status === 'pending').length + state.expenses.filter(e => !e.approvedAt).length;
  if (pending) warnings.push({detail: pending + (pending === 1 ? ' operational record awaits' : ' operational records await') + ' manager review.'});
  return warnings;
}
