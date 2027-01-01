import type { Actor, EstateState, MobileTransfer, PayRequisition, PayrollWeek } from './types';

export const DIRECT_TRANSFER = 'direct';

// Agent cash-out, UGX. Keep a snapshot on each transfer so tariff changes
// never alter an existing acknowledgement or a historical discrepancy.
// https://www.mtn.co.ug/tariffs/mobile-money-tariffs/
// https://www.airtel.co.ug/airtelmoney/transaction_fees
export const TARIFF_DATE = '2026-12-26';
export const MAX_TRANSFER = 5_000_000;
const bands = [
  // Upper limit, MTN, Airtel
  [2500,330,330], [5000,440,440], [15000,700,700], [30000,880,880],
  [45000,1210,1210], [60000,1500,1500], [125000,1925,1925],
  [250000,3575,3575], [500000,7000,7000], [1000000,12500,12500],
  [2000000,15000,15000], [4000000,18000,18000], [MAX_TRANSFER,20000,18000],
] as const;

export function withdrawalQuote(network: MobileTransfer['network'], amount: number, cash: number[]) {
  if (!Number.isSafeInteger(amount) || amount <= 0 || amount > MAX_TRANSFER)
    throw new Error('Enter a funding amount up to UGX 5,000,000. Record larger amounts in separate transfers.');
  if (!Array.isArray(cash)) throw new Error('Check the planned withdrawals.');
  let fee = 0, tax = 0, totalCash = 0;
  for (const part of cash) {
    if (!Number.isSafeInteger(part) || part < (network === 'MTN' ? 500 : 1))
      throw new Error('Check each cash withdrawal. MTN requires at least UGX 500.');
    totalCash += part;
    if (totalCash > amount) throw new Error('Planned withdrawals exceed the funding amount.');
    const band = bands.find(([limit]) => part <= limit)!;
    fee += band[network === 'MTN' ? 1 : 2];
    tax += Math.round(part / 200); // 0.5% per withdrawal, rounded to whole shillings.
  }
  const total = amount + fee + tax;
  if (network === 'MTN' && total < 500) throw new Error('MTN requires a transfer of at least UGX 500.');
  if (total > MAX_TRANSFER)
    throw new Error('Including charges exceeds UGX 5,000,000. Reduce this instalment and record each transfer separately.');
  return { total, withdrawal: { cash: [...cash], fee, tax, tariff: TARIFF_DATE } };
}

export function withdrawalAllowance(t: MobileTransfer) {
  return t.withdrawal ? t.withdrawal.fee + t.withdrawal.tax : 0;
}
export function totalSent(t: MobileTransfer) {
  return t.amount + withdrawalAllowance(t);
}
export function totalReceived(c: NonNullable<MobileTransfer['confirmation']>) {
  return c.amount + (c.withdrawalCharge ?? 0);
}

export function receivingManagers(state: EstateState) {
  return state.members.filter(m => m.active && m.roles.includes('manager') && !m.roles.includes('director'));
}

// A released request stores the sign-in ID and, for accounts without an
// ID on the membership record, the email used at submission.
export function activeRecipient(state: EstateState, id?: string, email?: string) {
  return receivingManagers(state).find(m => m.authUserId === id && !!id ||
    !m.assignedAt && (!m.authUserId || id === email) && !!email && m.email.toLowerCase() === email.toLowerCase());
}

export function receivesTransfer(t: MobileTransfer, actor: Actor) {
  return actor.roles.includes('manager') && actor.id !== t.sentBy &&
    (t.managerId === actor.id || (!actor.managed && !!t.managerEmail && t.managerId === t.managerEmail && t.managerEmail === actor.email.toLowerCase()));
}

export function transferStatus(t: MobileTransfer) {
  if (t.confirmation) return totalReceived(t.confirmation) ? 'Confirmed' : 'Not received';
  return t.report ? 'Disputed' : 'Awaiting manager';
}

export function transferTotals(transfers: MobileTransfer[] = []) {
  let confirmedCharges = 0, pendingCharges = 0;
  let confirmed = 0, wages = 0, pending = 0, disputed = 0, reservedWages = 0;
  for (const t of transfers) {
    if (t.confirmation) {
      confirmed += t.confirmation.amount;
      confirmedCharges += t.confirmation.withdrawalCharge ?? 0;
      wages += t.confirmation.wages;
    } else {
      reservedWages += t.wages;
      pendingCharges += withdrawalAllowance(t);
      if (t.report) disputed += t.amount;
      else pending += t.amount;
    }
  }
  return { confirmed, confirmedCharges, pendingCharges, wages, expenses: confirmed - wages, pending, disputed,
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
  return state.weeks.some(w => w.transfers?.some(t => transactionKey(t.reference) === key ||
    (t.excessReturn && transactionKey(t.excessReturn.reference) === key))) ||
    state.cash.some(c => c.transferId && transactionKey(c.reference) === key) ||
    [...state.livestockEntries ?? [], ...state.coffeeTransactions ?? [], ...state.hassTransactions ?? []].some(e => (e.method === 'mobile' || e.kind === 'reversal') && e.status !== 'rejected' && !!e.reference && transactionKey(e.reference) === key);
}
