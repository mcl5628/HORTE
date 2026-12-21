import type { Actor, EstateState, MobileTransfer, PayRequisition, PayrollWeek } from './types';

export const DIRECT_TRANSFER = 'direct';

export function receivingManagers(state: EstateState) {
  return state.members.filter(m => m.active && m.roles.includes('manager') && !m.roles.includes('director'));
}

export function receivesTransfer(t: MobileTransfer, actor: Actor) {
  return actor.roles.includes('manager') && actor.id !== t.sentBy &&
    (t.managerId === actor.id || (!!t.managerEmail && t.managerId === t.managerEmail && t.managerEmail === actor.email.toLowerCase()));
}

export function transferStatus(t: MobileTransfer) {
  if (t.confirmation) return t.confirmation.amount ? 'Confirmed' : 'Not received';
  return t.report ? 'Disputed' : 'Awaiting manager';
}

export function transferTotals(transfers: MobileTransfer[] = []) {
  let confirmed = 0, wages = 0, pending = 0, disputed = 0, reservedWages = 0;
  for (const t of transfers) {
    if (t.confirmation) {
      confirmed += t.confirmation.amount;
      wages += t.confirmation.wages;
    } else {
      reservedWages += t.wages;
      if (t.report) disputed += t.amount;
      else pending += t.amount;
    }
  }
  return { confirmed, wages, expenses: confirmed - wages, pending, disputed,
    committed: confirmed + pending + disputed, committedWages: wages + reservedWages };
}

export function requestTransfers(week: PayrollWeek, request: PayRequisition) {
  const entries = (week.transfers ?? []).filter(t => t.requestId === request.id);
  const totals = transferTotals(entries);
  const remaining = request.total - totals.committed;
  const wageRoom = request.wageRequest - totals.committedWages;
  return { ...totals, entries, remaining, wageRoom, expenseRoom: remaining - wageRoom };
}

export function mobileWages(state: EstateState, week: PayrollWeek) {
  const transfers = week.transfers ?? [];
  const withdrawn = new Map<string, number>();
  for (const cash of state.cash) if (cash.weekStart === week.weekStart && cash.transferId)
    withdrawn.set(cash.transferId, (withdrawn.get(cash.transferId) ?? 0) + cash.amount);
  const available = (transfer: MobileTransfer) => (transfer.confirmation?.wages ?? 0) - (withdrawn.get(transfer.id) ?? 0);
  return { available, balance: transfers.reduce((sum, t) => sum + available(t), 0) };
}

export function transactionKey(value: string) {
  return value.toUpperCase().replace(/[\s-]/g, '');
}

export function transferReferenceUsed(state: EstateState, reference: string) {
  const key = transactionKey(reference);
  return state.weeks.some(w => w.transfers?.some(t => transactionKey(t.reference) === key)) ||
    !!state.livestockEntries?.some(e => e.method === 'mobile' && e.status !== 'rejected' && transactionKey(e.reference!) === key);
}
