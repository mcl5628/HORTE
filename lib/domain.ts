import { applyPlanAction } from './weekly-plans';
import { assertWorkDate, calendarConflict, calendarSchedule, closure } from './work-calendar';
import { cleanWorkerName, confirmDistinctWorkers, nameCorrectionLocked, recruitmentMatches } from './recruitment';
import { activeRecipient, mobileWages, receivesTransfer, receivingManagers, requestTransfers, transactionKey, transferReferenceUsed, transferTotals, totalSent, withdrawalAllowance, withdrawalQuote } from './mobile-money';
import type { MobileTransfer, CalendarDay, WorkCalendar } from './types';
import { isActiveManager, staffRoleValue } from './staff';
import { estateRole } from './account-access';
import { newId } from './id';
import type {
  Action, Actor, Attendance, AttendanceStatus, CashCount, CashMovement, Delivery, EstateState,
  Expense, FactoryReceipt, FinalPayroll, Member, PayrollRow,
  PayrollWeek, PayrollSupplement, Person, Role, Sale, Team, WageRate, Weighing, RequisitionSnapshot, RequisitionDay, PayRequisition, RequisitionWageLine,
} from './types';
import { TEAMS, TEAM_LABELS } from './types';
import { addDays, mondayOf, todayKampala, weekDates } from './format';
import { morningPluckerRoster, morningPluckerCheckInOpen, morningPluckerReport, morningPluckerMark, morningWeighingZeros, PLUCKER_MORNING_CUTOFF } from './morning-pluckers';
import { isWeeklyPlucker, pluckerNumber, pluckerSequence, pluckerRecruitmentOpen, pluckerFirstWorkDate, pluckerDayEditable, misplacedPluckers } from './plucker-register';
import { casualClock, casualFirstWorkDate, casualNumber, DAILY_TEAMS, isDailyTeam, nextCasualSequence, recruitmentOpen, ATTENDANCE_CUTOFF, canMarkCasual } from './casual-register';
import { applyFoodAction } from './food';
import { applyFoodDailyReportAction } from './food-daily-report';
import { applyCoffeeAction } from './coffee';
import { EGGS_PER_TRAY } from './eggs';
import { reversalFor } from './livestock-ledger';
import { activeHolderIds, canReview, checkAvailability, custodyIssues, livestockSummary, products, movements, sellingPrice, type LivestockEntry, type LivestockPrice, type Movement, type Product } from './livestock';
import { applyHassAction } from './hass';
import { prepareAnimal, checkAnimals, animalRegister, animalLabel } from './animals';
import { applyTeaInputAction } from './tea-inputs';
import { checkFeedConflicts, validatePlan, type FeedPlan, feedInvoiceExists, feedingSessions, type FeedingSession, type FeedEntry, type FeedLine } from './feed';
import { fundingInvoiceKey, invoiceKey, supplierPayments } from './expense-ledger';
import { saleableHass, checkHarvestSource, checkProduction, checkSaleStock, checkStockChange } from './crop-stock';
import { nextReceiptSerial, pageLabel } from './receipt-numbers';
import { activeInvoice, cropPrice, pendingCropPayment, repeatedCropSale } from './coffee-sales';
import { saleReference, wasPrinted } from './sales-receipt';
import { assertPreviousDraftWeek, currentWorkWeek, inWorkWeek } from './work-weeks';

// Quantities and rate amounts are stored with up to three decimal places.
// All arithmetic that creates a money amount uses integers; each person's
// daily earning is rounded half up to one whole Uganda shilling.
const SCALE = 1000n;
const MAX_VALUE = 1_000_000_000_000;
const ZERO_STATUSES: AttendanceStatus[] = ['no_work', 'absent', 'leave', 'off'];
const ROLES: Role[] = ['director', 'manager', 'clerk', 'supervisor'];
const STATUSES: AttendanceStatus[] = ['present', 'no_work', 'absent', 'leave', 'off', 'official'];

export function emptyState(): EstateState {
  return {
    schemaVersion: 1, people: [], attendance: [], weighings: [], rates: [],
    deliveries: [], dailyPluckingReports: [], morningPluckerMarks: [], morningPluckerReports: [], receipts: [], weeks: [], cash: [], payments: [], counts: [],
    expenses: [], foodEntries: [], foodDailyReports: [], weeklyPlans: [], coffeeEntries: [], coffeePrices: [], coffeeTransactions: [], hassPrices: [], hassTransactions: [], hassEntries: [], livestockEntries: [], livestockPrices: [], feedPlans: [], feedEntries: [], teaInputEntries: [], sales: [], production: [], audit: [], members: [],
  };
}

function fail(message: string): never { throw new Error(message); }
function id(prefix: string) { return `${prefix}_${newId()}`; }
function clone<T>(value: T): T { return structuredClone(value); }
function buyerPhone(value: unknown, required: boolean) {
  const phone = text(value, 'Buyer phone number', required, 32);
  if (phone && !/^\+?\d{7,15}$/.test(phone.replace(/[ ().-]/g, '')))
    fail('Enter a buyer phone number with 7 to 15 digits, including the country code if used.');
  return phone || undefined;
}
function text(value: unknown, label: string, required = true, max = 250): string {
  if (value === undefined || value === null) {
    if (required) fail(`${label} is required.`);
    return '';
  }
  if (typeof value !== 'string') fail(`${label} must be text.`);
  const result = value.trim();
  if (required && !result) fail(`${label} is required.`);
  if (result.length > max) fail(`${label} is too long (maximum ${max} characters).`);
  return result;
}
function bool(value: unknown, fallback: boolean, label: string): boolean {
  if (value === undefined) return fallback;
  if (typeof value !== 'boolean') fail(`${label} must be true or false.`);
  return value;
}
function cropPaymentUsed(state: EstateState, key: string) {
  return state.audit.some(event => {
    if (event.action !== 'sale.collect' && event.action !== 'sale.review') return false;
    try {
      const context = JSON.parse(event.detail)?.context;
      if (event.action === 'sale.review' && context?.decision !== 'approved') return false;
      const reference = context?.reference;
      return typeof reference === 'string' && transactionKey(reference) === key;
    } catch { return false; }
  });
}

function numeric(value: unknown, label: string, decimals = 3, positive = false): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) fail(`${label} must be a finite number.`);
  if (value < 0 || (positive && value === 0) || value > MAX_VALUE) {
    fail(`${label} must be ${positive ? 'greater than zero' : 'zero or greater'} and no more than ${MAX_VALUE}.`);
  }
  const factor = 10 ** decimals;
  const scaled = Math.round(value * factor);
  if (!Number.isSafeInteger(scaled) || Math.abs(value * factor - scaled) > 0.000001) {
    fail(`${label} must have no more than ${decimals} decimal places.`);
  }
  return scaled / factor;
}
function scaled(value: number): bigint {
  numeric(value, 'Stored quantity or rate');
  return BigInt(Math.round(value * Number(SCALE)));
}
function safeInteger(value: bigint, label = 'Calculated amount'): number {
  if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < BigInt(Number.MIN_SAFE_INTEGER)) {
    fail(`${label} is too large to record safely.`);
  }
  return Number(value);
}
function quantity(value: bigint): number { return safeInteger(value, 'Calculated quantity') / Number(SCALE); }
function sumMoney(values: number[]): number {
  return safeInteger(values.reduce((sum, value) => {
    if (!Number.isSafeInteger(value)) fail('Stored cash or wage amount is not a whole shilling.');
    return sum + BigInt(value);
  }, 0n));
}
function earning(qty: number, rate: number): number {
  const denominator = SCALE * SCALE;
  return safeInteger((scaled(qty) * scaled(rate) + denominator / 2n) / denominator);
}
export function calculateAmount(qty: number, rate: number): number {
  return earning(qty, rate);
}
function date(value: unknown, label = 'Date'): string {
  const result = text(value, label, true, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(result) || Number(result.slice(0, 4)) < 1900) {
    fail(`${label} must be a valid date in YYYY-MM-DD format.`);
  }
  const d = new Date(`${result}T12:00:00Z`);
  if (!Number.isFinite(d.valueOf()) || d.toISOString().slice(0, 10) !== result) {
    fail(`${label} must be a valid calendar date.`);
  }
  return result;
}
function actualDate(value: unknown, today: string, label = 'Date'): string {
  const result = date(value, label);
  if (result > today) fail(`${label} cannot be in the future. Record forecasts separately from actual work.`);
  return result;
}
function isSunday(value: string): boolean { return new Date(`${value}T12:00:00Z`).getUTCDay() === 0; }
function weekDate(value: unknown): string {
  const result = date(value, 'Week start');
  if (new Date(`${result}T12:00:00Z`).getUTCDay() !== 1) fail('The payroll week must start on Monday.');
  date(addDays(result, 5), 'Week end');
  return result;
}
function team(value: unknown): Team {
  if (!TEAMS.includes(value as Team)) fail('Choose a valid work team.');
  return value as Team;
}
function crop(value: unknown, allowShared = false): 'tea' | 'coffee' | 'hass' | 'shared' {
  if (!['tea', 'coffee', 'hass', ...(allowShared ? ['shared'] : [])].includes(value as string)) fail('Choose a valid crop.');
  return value as 'tea' | 'coffee' | 'hass' | 'shared';
}
function array(value: unknown, label: string): unknown[] {
  if (!Array.isArray(value) || value.length > 5000) fail(`${label} must be a list of no more than 5000 entries.`);
  return value;
}
function object(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(`${label} must be an object.`);
  return value as Record<string, unknown>;
}
function findPerson(state: EstateState, personId: unknown): Person {
  const person = state.people.find(p => p.id === text(personId, 'Worker ID'));
  if (!person) fail('The selected person does not exist.');
  return person;
}
function manager(state: EstateState, personId: unknown): Person {
  const person = findPerson(state, personId);
  if (!isActiveManager(person)) {
    fail('Cash must identify an active estate staff member whose role is manager.');
  }
  return person;
}
function existing<T extends { id: string }>(items: T[], value: unknown, label: string): T | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const itemId = text(value, `${label} ID`);
  const item = items.find(entry => entry.id === itemId);
  if (!item) fail(`${label} was not found. Refresh the page before editing.`);
  return item;
}
function feedLine(raw: unknown, kind: FeedEntry['kind'], received: string): FeedLine {
  const line = object(raw, 'Feed item');
  if (line.group !== 'poultry') fail('Choose the poultry feed group. Cattle feed belongs in the estate books.');
  const product = text(line.product, 'Feed type', true, 100).replace(/\s+/g, ' ');
  const unit = line.unit;
  if (kind === 'count') {
    if (unit !== 'kg') fail('Enter counted stock in kilograms.');
    const kg = numeric(line.quantity, 'Physical stock', 3);
    return { group: 'poultry', product, unit, quantity: kg, kg, price: 0, amount: 0 };
  }
  if (kind === 'feeding' && unit !== 'kg') fail('Enter the quantity fed in kilograms.');
  if (unit !== 'kg' && unit !== 'bag') fail('Choose kilograms or bags.');
  const qty = numeric(line.quantity, 'Feed quantity', unit === 'bag' ? 0 : 3, true);
  const kgPerBag = unit === 'bag' ? numeric(line.kgPerBag, 'Kilograms per bag', 3, true) : undefined;
  const kg = kgPerBag ? quantity(scaled(kgPerBag) * BigInt(qty)) : qty;
  if (kind === 'feeding') return { group: line.group as FeedLine['group'], product, unit, quantity: qty, kg, price: 0, amount: 0 };
  const purchase = kind === 'purchase';
  const price = purchase ? numeric(line.price, 'Feed unit price', 0, true) : 0;
  const amount = calculateAmount(qty, price);
  if (purchase && !amount) fail('Feed cost must be at least one shilling.');
  const expiry = line.expiry == null || line.expiry === '' ? undefined : date(line.expiry, 'Expiry date');
  if (expiry && expiry < received) fail('Expiry cannot precede the stock date.');
  const reorderKg = line.reorderKg == null ? undefined : numeric(line.reorderKg, 'Reorder level');
  const lot = text(line.lot, 'Feed lot number', false, 100);
  return { group: line.group as FeedLine['group'], product, unit, quantity: qty, kgPerBag, kg, price, amount, expiry, reorderKg, ...(lot ? { lot } : {}) };
}
function put<T extends { id: string }>(items: T[], value: T): void {
  const index = items.findIndex(item => item.id === value.id);
  if (index < 0) items.push(value); else items[index] = value;
}
function assertUnique(items: { id: string }[], ownId: string, value: string, read: (item: any) => string, label: string) {
  if (items.some(item => item.id !== ownId && read(item).trim().toLocaleLowerCase() === value.toLocaleLowerCase())) {
    fail(`${label} is already recorded. Edit the existing record instead of creating a duplicate.`);
  }
}
function emptyQuantities(): Record<Team, number> { return { tea_pluckers: 0, tea_casuals: 0, coffee: 0, hass: 0 }; }

export function getWeek(state: EstateState, weekStart: string): PayrollWeek {
  const start = weekDate(weekStart);
  return state.weeks.find(week => week.weekStart === start) ?? {
    weekStart: start, quantities: emptyQuantities(), forecasts: [], final: null, finalHistory: [],
  };
}
function mutableWeek(state: EstateState, weekStart: string): PayrollWeek {
  let result = state.weeks.find(week => week.weekStart === weekStart);
  if (!result) { result = getWeek(state, weekStart); state.weeks.push(result); }
  return result;
}

export const MIN_WAGE_RATE = 1;

export function rateFor(state: EstateState, forTeam: Team, workDate: string): WageRate | null {
  team(forTeam); date(workDate, 'Work date');
  let result: WageRate | null = null;
  // Same-effective-date corrections append a new version. The last recorded
  // version wins for drafts; approved/paid payroll keeps its stored snapshot.
  for (const rate of state.rates) {
    if (rate.team !== forTeam || rate.effectiveFrom > workDate) continue;
    if (!result || rate.effectiveFrom > result.effectiveFrom || (rate.effectiveFrom === result.effectiveFrom && rate.createdAt >= result.createdAt)) result = rate;
  }
  return result;
}

// Keep old rate versions available for history, but do not use an invalid
// rate to calculate new wages or to reduce a funding request.
function payableRate(state: EstateState, team: Team, date: string) {
  const rate = rateFor(state,team,date);
  return rate && rate.amount >= MIN_WAGE_RATE ? rate.amount : null;
}

function draftPayroll(state: EstateState, weekStart: string, today = todayKampala()): PayrollRow[] {
  const dates = weekDates(weekDate(weekStart));
  const end = payrollEndDate(state, getWeek(state, weekStart));
  const dateSet = new Set(dates);
  const people = new Map(state.people.map(person => [person.id, person]));
  const candidates = new Map<string, { person: Person; team: Team }>();
  for (const person of state.people) {
    if (person.kind === "casual" && person.recruitmentWeek === weekStart && (isDailyTeam(person.team) || isWeeklyPlucker(person))) candidates.set(`${person.id}|${person.team}`, { person, team: person.team });
  }
  const attendances = new Map<string, Attendance>();
  const weighings = new Map<string, Weighing[]>();
  for (const entry of state.attendance) {
    if (!dateSet.has(entry.date)) continue;
    const person = people.get(entry.personId);
    if (!person) fail('Attendance refers to a missing person. Correct the source record.');
    const key = `${entry.personId}|${entry.date}`;
    if (attendances.has(key)) fail('Duplicate attendance exists for a person and date. Resolve it before payroll.');
    attendances.set(key, entry);
    if (person.kind === 'casual') candidates.set(`${person.id}|${entry.team}`, { person, team: entry.team });
  }
  for (const entry of state.weighings) {
    if (!dateSet.has(entry.date)) continue;
    const person = people.get(entry.workerId);
    if (!person || person.kind !== 'casual') fail('A tea weighing must belong to a casual worker.');
    const key = `${entry.workerId}|${entry.date}`;
    weighings.set(key, [...(weighings.get(key) ?? []), entry]);
    candidates.set(`${person.id}|tea_pluckers`, { person, team: 'tea_pluckers' });
  }
  return Array.from(candidates.values()).map(({ person, team: workTeam }): PayrollRow => {
    const daily = dates.map(workDate => {
      if (workDate > end || closure(state, workDate)) return { date: workDate, quantity: 0, rate: null, amount: 0, status: 'outside_week', team: workTeam };
      const attendance = attendances.get(`${person.id}|${workDate}`);
      const rounds = weighings.get(`${person.id}|${workDate}`) ?? [];
      let qty: number | null = null;
      let status = 'pending';
      if (attendance && attendance.team !== workTeam) { qty = 0; status = 'other_team'; }
      else if (attendance && ZERO_STATUSES.includes(attendance.status)) { qty = 0; status = attendance.status; }
      else if (workTeam === 'tea_pluckers') {
        if (rounds.length) {
          qty = quantity(rounds.reduce((sum, round) => sum + scaled(round.kg), 0n));
          status = qty ? 'weighed' : 'confirmed_zero';
        } else if (isWeeklyPlucker(person) && person.recruitmentWeek === weekStart && workDate < (person.recruitedOn || weekStart)) { qty = 0; status = 'not_recruited'; }
        else if (attendance?.status === 'present') status = 'awaiting_weight';
      } else if (attendance?.status === 'present') { qty = 1; status = 'present'; }
      else if (person.recruitmentWeek === weekStart && isDailyTeam(workTeam) && workDate < (person.recruitedOn || weekStart)) { qty = 0; status = 'not_recruited'; }
      else if (person.recruitmentWeek === weekStart && isDailyTeam(workTeam) && workDate <= today) { qty = 0; status = 'no_work'; }
      const rate = payableRate(state, workTeam, workDate);
      const amount = qty === null ? null : qty === 0 ? 0 : rate === null ? null : (earning(qty, rate) || null);
      if (qty !== null && qty > 0 && amount === null) status = 'rate_needed';
      return { date: workDate, quantity: qty, rate, amount, status, team: workTeam };
    });
    return {
      workerId: person.id, workerNo: person.workerNo, name: person.name, team: workTeam,
      unit: workTeam === 'tea_pluckers' ? 'kg' : 'day', daily,
      quantity: quantity(daily.reduce((sum, day) => sum + scaled(day.quantity ?? 0), 0n)),
      gross: sumMoney(daily.map(day => day.amount ?? 0)),
      missingRates: daily.filter(day => day.status === 'rate_needed').length,
      missingDays: daily.filter(day => day.quantity === null).length,
    };
  }).sort((a, b) => TEAMS.indexOf(a.team) - TEAMS.indexOf(b.team) || a.workerNo.localeCompare(b.workerNo, 'en', { numeric: true }) || a.workerId.localeCompare(b.workerId));
}

export function calculatePayroll(state: EstateState, weekStart: string): PayrollRow[] {
  const approved = getWeek(state, weekStart).final;
  return approved ? clone(approved.rows) : draftPayroll(state, weekStart);
}

export type WorkerPaymentStatus = 'not_final' | 'unpaid' | 'part_paid' | 'paid' | 'no_wages';
export interface PaymentRegisterWorker {
  workerId: string; workerNo: string; name: string; rows: PayrollRow[];
  gross: number; paid: number; balance: number; status: WorkerPaymentStatus;
}

// Weekly worker IDs repeat; only the immutable internal ID within the selected
// payroll week identifies a payout. Historical multi-sector rows share one balance.
export function paymentRegister(state: EstateState, weekStart: string): PaymentRegisterWorker[] {
  const approved = !!getWeek(state, weekStart).final;
  const grouped = new Map<string, PayrollRow[]>();
  for (const row of calculatePayroll(state, weekStart)) {
    const list = grouped.get(row.workerId) || []; list.push(row); grouped.set(row.workerId, list);
  }
  const payments = new Map<string, number>();
  for (const p of state.payments) if (p.weekStart === weekStart) payments.set(p.workerId, sumMoney([payments.get(p.workerId) || 0, p.amount]));
  return Array.from(grouped, ([workerId, rows]) => {
    const gross = sumMoney(rows.map(r => r.gross)), paid = payments.get(workerId) || 0;
    const balance = Math.max(0, sumMoney([gross, -paid]));
    const status: WorkerPaymentStatus = !approved ? 'not_final' : gross === 0 ? 'no_wages' : balance === 0 ? 'paid' : paid > 0 ? 'part_paid' : 'unpaid';
    return {workerId, workerNo: rows[0].workerNo, name: rows[0].name, rows, gross, paid, balance, status};
  });
}

export function canRecordWorkerPayment(actor: Actor) {
  return actor.roles.includes('clerk') && !actor.roles.includes('manager');
}

export function cashTotals(state: EstateState, weekStart: string, through?: string) {
  const movements = state.cash.filter(m => m.weekStart === weekStart && (!through || m.date <= through));
  const received = sumMoney(movements.filter(m => m.type === 'receipt').map(m => m.amount));
  const returned = sumMoney(movements.filter(m => m.type === 'return').map(m => m.amount));
  const paid = sumMoney(state.payments.filter(p => p.weekStart === weekStart && (!through || p.date <= through)).map(p => p.amount));
  return { received, returned, paid, expected: sumMoney([received, -returned, -paid]) };
}

export function calculateCash(state: EstateState, weekStart: string) {
  weekDate(weekStart);
  const totals = cashTotals(state, weekStart);
  // Estimates never become wage liabilities. Known actual earnings reserve
  // cash even while the manager's final approval is still outstanding.
  const earned = sumMoney(calculatePayroll(state, weekStart).map(row => row.gross));
  const owed = Math.max(0, sumMoney([earned, -totals.paid]));
  const reserved = Math.min(Math.max(0, totals.expected), owed);
  const free = Math.max(0, totals.expected - owed);
  let latestCount: CashCount | null = null;
  for (const count of state.counts) {
    if (count.weekStart === weekStart && (!latestCount || count.date >= latestCount.date)) latestCount = count;
  }
  return { ...totals, owed, reserved, free, latestCount: latestCount ? clone(latestCount) : null };
}

export function deliveryFieldKg(delivery: Delivery): number {
  return quantity(delivery.allocations.reduce((sum, entry) => sum + scaled(entry.kg), 0n));
}

// The selected period is the weighing date. A later dispatch still clears that weighing.
export function unallocatedFieldKg(weighings: readonly Weighing[], deliveries: readonly Delivery[]): number {
  const remaining = new Map(weighings.map(w => [w.id, scaled(w.kg)]));
  for (const delivery of deliveries) {
    for (const { weighingId, kg } of delivery.allocations) {
      const balance = remaining.get(weighingId);
      if (balance !== undefined) remaining.set(weighingId, balance - scaled(kg));
    }
  }
  let total = 0n;
  for (const balance of remaining.values()) if (balance > 0n) total += balance;
  return quantity(total);
}

function proportionalShares(total: bigint, weights: bigint[]): bigint[] {
  const denominator = weights.reduce((sum, weight) => sum + weight, 0n);
  if (denominator <= 0n) fail('Factory receipt coverage must be greater than zero.');
  const shares = weights.map(weight => total * weight / denominator);
  let remainder = total - shares.reduce((sum, share) => sum + share, 0n);
  const order = weights.map((weight, index) => ({ index, fraction: total * weight % denominator }))
    .sort((a, b) => a.fraction === b.fraction ? a.index - b.index : a.fraction > b.fraction ? -1 : 1);
  for (const entry of order) { if (remainder === 0n) break; shares[entry.index] += 1n; remainder -= 1n; }
  return shares;
}

export function receiptFactoryShares(receipt: FactoryReceipt) {
  const shares = proportionalShares(scaled(receipt.factoryKg), receipt.coverage.map(entry => scaled(entry.fieldKg)));
  return receipt.coverage.map((entry, index) => ({ ...entry, factoryKg: quantity(shares[index]) }));
}

export function receiptPeriodShare(receipt: FactoryReceipt, deliveryIds: ReadonlySet<string>) {
  // Allocate the entire measurement before filtering so rounding is identical across periods.
  const shares = receiptFactoryShares(receipt);
  const included = shares.filter(share => deliveryIds.has(share.deliveryId));
  return {
    included,
    fieldKg: quantity(included.reduce((total, share) => total + scaled(share.fieldKg), 0n)),
    factoryKg: quantity(included.reduce((total, share) => total + scaled(share.factoryKg), 0n)),
    originalFieldKg: quantity(shares.reduce((total, share) => total + scaled(share.fieldKg), 0n)),
  };
}

export function getTeaSummary(state: EstateState, month?: string, dispatchDate?: string, weekStart?: string) {
  if (month !== undefined && (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || Number(month.slice(0, 4)) < 1900)) fail('Month must be YYYY-MM.');
  if (dispatchDate !== undefined) date(dispatchDate, 'Dispatch date');
  if (weekStart !== undefined) weekDate(weekStart);
  const deliveries = new Map(state.deliveries.map(delivery => [delivery.id, delivery]));
  const included = state.deliveries.filter(delivery => (!month || delivery.date.startsWith(`${month}-`)) && (!dispatchDate || delivery.date === dispatchDate) && (!weekStart || inWorkWeek(delivery.date, weekStart)));
  const matches = new Map<string, { field: bigint; factory: bigint }>();
  for (const receipt of state.receipts) {
    const weights = receipt.coverage.map(coverage => scaled(coverage.fieldKg));
    const shares = proportionalShares(scaled(receipt.factoryKg), weights);
    for (let i = 0; i < receipt.coverage.length; i += 1) {
      const coverage = receipt.coverage[i];
      if (!deliveries.has(coverage.deliveryId)) fail('A factory receipt refers to a missing delivery.');
      const match = matches.get(coverage.deliveryId) ?? { field: 0n, factory: 0n };
      match.field += weights[i]; match.factory += shares[i]; matches.set(coverage.deliveryId, match);
    }
  }
  let field = 0n, matched = 0n, factory = 0n, gain = 0n, loss = 0n;
  for (const delivery of included) {
    const load = scaled(deliveryFieldKg(delivery));
    const match = matches.get(delivery.id) ?? { field: 0n, factory: 0n };
    if (match.field > load) fail('Factory receipt coverage exceeds a delivery’s field weight.');
    field += load; matched += match.field; factory += match.factory;
    const difference = match.factory - match.field;
    if (difference > 0n) gain += difference; else loss -= difference;
  }
  const variance = factory - matched;
  return {
    fieldKg: quantity(field), matchedFieldKg: quantity(matched), factoryKg: quantity(factory),
    pendingKg: quantity(field - matched), gainKg: quantity(gain), lossKg: quantity(loss),
    varianceKg: quantity(variance), variancePct: matched > 0n ? Number(variance) / Number(matched) * 100 : null,
  };
}

function assertUnlocked(state: EstateState, workDate: string) {
  const start = mondayOf(workDate);
  if (getWeek(state, start).final || state.payments.some(payment => payment.weekStart === start)) {
    fail('This work week has final payroll approval. The manager must reopen an unpaid payroll before work can change. Paid payroll is protected.');
  }
}
function assertCashTimeline(state: EstateState, weekStart: string) {
  const days = new Map<string, { received: number[]; out: number[] }>();
  for (const entry of state.cash.filter(item => item.weekStart === weekStart)) {
    const day = days.get(entry.date) ?? { received: [], out: [] };
    (entry.type === 'receipt' ? day.received : day.out).push(entry.amount); days.set(entry.date, day);
  }
  for (const entry of state.payments.filter(item => item.weekStart === weekStart)) {
    const day = days.get(entry.date) ?? { received: [], out: [] }; day.out.push(entry.amount); days.set(entry.date, day);
  }
  let balance = 0;
  for (const [day, entries] of Array.from(days.entries()).sort(([a], [b]) => a.localeCompare(b))) {
    balance = sumMoney([balance, sumMoney(entries.received), -sumMoney(entries.out)]);
    if (balance < 0) fail(`Cash outflows exceed cash received by ${day}. Record the actual funding first.`);
  }
}

// Earlier manually dispatched days remain valid historical records. Every
// new weekly-plucker work date needs a submitted daily report for approval.
function requireDailyLeafReports(state: EstateState, week: string, days: number) {
  if (!state.weeklyPluckerStart) return;
  for (const workDate of weekDates(week).slice(0, days)) {
    if (closure(state, workDate)) continue;
    if (!state.people.some(p=>isWeeklyPlucker(p)&&p.active&&p.recruitmentWeek===week&&(p.recruitedOn||week)<=workDate)) continue;
    if (!(state.dailyPluckingReports||[]).some(r=>r.date===workDate) && !state.deliveries.some(d=>d.date===workDate)) fail(`Create the final daily leaf report for ${workDate} before approving payroll or funding.`);
  }
}

// The clerk prepares the request and an independent manager releases it.
// Dates and the noon deadline are determined by the server's Kampala clock.
export const REQUISITION_CASUAL_RATE = 5000; // Historical display default only; calculations use dated rates.
export const REQUISITION_CANCELLATION_REASON_MAX = 1000;
export function requisitionWindow(week: string, now = new Date(), calendar?: WorkCalendar) {
  const { today, minutes } = casualClock(now);
  return weekDate(week) === mondayOf(today) && today < addDays(week, 5) && minutes < 12 * 60 &&
    (!calendar || calendarSchedule(week, calendar).requestDate === today);
}
export function requisitionExpired(request: PayRequisition, now = new Date()) {
  return !!request.paymentDate && !request.directorSubmittedAt &&
    (request.cutoffDate !== casualClock(now).today || !requisitionWindow(request.weekStart, now));
}
export function requisitionsForWeek(week: PayrollWeek): PayRequisition[] {
  const all=[...(week.requisitions||[]),...(week.requisition?[week.requisition]:[])];
  return [...new Map(all.map(r=>[r.id,r])).values()];
}
export function allRequisitions(state: EstateState) {
  return state.weeks.flatMap(requisitionsForWeek);
}
export function requisitionById(week: PayrollWeek, id: string) {
  return requisitionsForWeek(week).find(r=>r.id===id);
}
function activeRequest(r: PayRequisition) {return !r.cancelledAt && !r.returnedAt;}

// Compare the whole week's commitments once. Withdrawals move money between
// wallet and cash, and payouts reduce cash and the liability together.
function wageFunding(state: EstateState, week: PayrollWeek) {
  const requests = requisitionsForWeek(week).filter(r => activeRequest(r) && r.directorSubmittedAt);
  const plans = requests.filter(r => !r.payrollSupplement);
  const planned = sumMoney(plans.map(r => r.wages));
  const cash = cashTotals(state, week.weekStart);
  const mobile = mobileWages(state, week).balance;
  const rooms = requests.map(request => ({ request, ...requestTransfers(week, request) }));
  const transfers = transferTotals(week.transfers);
  const pending = transfers.committedWages - transfers.wages;
  // A smaller final payroll creates a wage balance. It does not reduce the
  // director's original commitment. Independent wage advances still count.
  const need = sumMoney([Math.max(week.final?.total ?? 0, planned), -cash.paid, -cash.expected, -mobile, -pending]);
  const open = sumMoney(rooms.map(t => t.wageRoom));
  const outstanding = Math.min(open, Math.max(0, need));
  return { plans, planned, cash, mobile, pending, rooms, outstanding, covered: open - outstanding,
    excess: Math.max(0, -need), gap: Math.max(0, need - outstanding) };
}

/** The original wage plan remains the baseline even after extra funding is released. */
export function payrollSupplement(state: EstateState, week: PayrollWeek): PayrollSupplement | null {
  const final = week.final;
  if (!final) return null;
  const { plans, planned, cash, mobile, pending, rooms, outstanding, gap } = wageFunding(state, week);
  const original = plans.find(r => r.paymentDate && r.approvedAt);
  if (!original) return null;
  const previouslyRequested = sumMoney(rooms.filter(r => r.request.payrollSupplement).map(r => r.request.wageRequest));
  const pluckers = final.rows.filter(row => row.team === 'tea_pluckers');
  const plannedLeaf = sumMoney(plans.flatMap(r => [r.actualLeaf, r.estimatedLeaf]));
  const actualLeaf = sumMoney(pluckers.map(row => row.gross));
  // Casual savings offset plucking costs. An increase in casual earnings
  // never creates or enlarges a supplementary request.
  const eligible = Math.min(actualLeaf - plannedLeaf, final.total - planned);
  const amount = Math.max(0, Math.min(gap, eligible - previouslyRequested));
  const plannedKg = plans.flatMap(r => [
    ...(r.wageLines ?? []).filter(l => l.team === 'tea_pluckers').map(l => l.quantity),
    ...r.leafEstimates.map(e => e.kg),
  ]);
  return {
    originalId: original.id, payrollId: final.id, planned, approved: final.total,
    plannedKg: quantity(plannedKg.reduce((n, kg) => n + scaled(kg), 0n)),
    actualKg: quantity(pluckers.reduce((n, row) => n + scaled(row.quantity), 0n)),
    plannedLeaf, actualLeaf,
    paid: cash.paid, cash: cash.expected, mobile, pending, outstanding, previouslyRequested, amount,
  };
}

export function releasedExpenseRequest(state: EstateState, expenseId: string) {
  return allRequisitions(state).find(r => activeRequest(r) && r.directorSubmittedAt &&
    r.expenses.some(item => item.expense.id === expenseId));
}

// Older data may contain separate IDs for the same supplier invoice. Check
// only invoices in this operation, without blocking unrelated wages or bills.
function invoiceConflict(state: EstateState, selected: Expense[]) {
  if (!selected.length) return;
  const keys = new Map<string, Expense>();
  const seen = new Set<string>();
  for (const e of selected) {
    const key = fundingInvoiceKey(e);
    if (seen.has(e.id) || keys.has(key)) return e;
    seen.add(e.id);
    keys.set(key, e);
  }
  for (const e of state.expenses) {
    if (!e.approvedAt && !e.paid) continue;
    const match = keys.get(fundingInvoiceKey(e));
    if (match && match.id !== e.id) return match;
  }
}

function duplicateInvoiceMessage(e: Expense) {
  if (!invoiceKey(e.supplier, e.reference))
    return `Possible duplicate supplier invoice for ${e.supplier} on ${e.date}. Check the matching amounts and missing references.`;
  return `Duplicate supplier invoice for ${e.supplier} (${e.reference}). Check the expense register before proceeding.`;
}

/** Limit fresh transfers without changing the manager's original document. */
export function transferRoom(state: EstateState, week: PayrollWeek, request: PayRequisition) {
  const room = requestTransfers(week, request);
  const funding = wageFunding(state, week);
  // Reduce supplements first, oldest first within each group. Never deduct
  // the same receipt from both a supplement and the original request.
  let covered = funding.covered;
  let wageRoom = 0;
  const ordered = [...funding.rooms.filter(r => r.request.payrollSupplement),
    ...funding.rooms.filter(r => !r.request.payrollSupplement)];
  for (const entry of ordered) {
    if (entry.request.id === request.id) {
      if (!request.payrollSupplement || request.payrollSupplement.payrollId === week.final?.id)
        wageRoom = Math.max(0, entry.wageRoom - covered);
      break;
    }
    covered = Math.max(0, covered - entry.wageRoom);
  }
  // The frozen expense allocation is funded once. Marking a supplier paid
  // is evidence of settlement, not a revision to the funding document.
  const expenseRoom = room.expenseRoom;
  const remaining = wageRoom + expenseRoom;
  return { ...room, wageRoom, expenseRoom, remaining, covered: room.remaining - remaining,
    wageReduction: room.wageRoom - wageRoom, weekWageExcess: funding.excess };
}

export function calendarLock(state: EstateState, week: PayrollWeek, now = new Date()) {
  if (week.weekStart < mondayOf(casualClock(now).today)) return 'Past weeks are read-only.';
  if (week.final || state.payments.some(p => p.weekStart === week.weekStart)) return 'Approved or paid payroll locks this calendar.';
  const request = requisitionsForWeek(week).find(r => activeRequest(r) && !requisitionExpired(r, now));
  if (request) return request.directorSubmittedAt ? 'A requisition has already been sent to the director.' : 'Return or cancel the open requisition before changing this calendar.';
}
export function fundedPaymentDate(week: PayrollWeek): string | undefined {
  return requisitionsForWeek(week).find(r => activeRequest(r) && r.directorSubmittedAt && r.paymentDate)?.paymentDate;
}
export function plannedPaymentDate(week: PayrollWeek): string | undefined {
  return fundedPaymentDate(week) ?? (week.calendar ? calendarSchedule(week.weekStart, week.calendar).paymentDate : undefined);
}
export function payrollEndDate(state: EstateState, week: PayrollWeek) {
  const saturday = addDays(week.weekStart, 5);
  if (week.final) return week.final.paymentDate ?? saturday;
  let end = plannedPaymentDate(week) ?? saturday;
  if (end === saturday) return end;
  // A plan may change. Never omit work recorded after the planned last day.
  const workers = new Set(state.people.filter(p => p.kind === 'casual').map(p => p.id));
  for (const entry of state.attendance)
    if (entry.date > end && entry.date <= saturday && workers.has(entry.personId)) end = entry.date;
  for (const entry of [...state.weighings, ...(state.dailyPluckingReports ?? []), ...(state.morningPluckerMarks ?? [])])
    if (entry.date > end && entry.date <= saturday) end = entry.date;
  return end;
}
export function daysAfterPayroll(state: EstateState) {
  const closed = new Set<string>();
  for (const week of state.weeks) {
    const end = payrollEndDate(state, week);
    weekDates(week.weekStart).forEach((day, i) => {
      if (day > end || (week.calendar && week.calendar.days[i] !== 'work')) closed.add(day);
    });
  }
  return closed;
}
function fundingExpenseClaims(state:EstateState, week:string, excludeId?:string, now=new Date()) {
  const current=currentWorkWeek(now);
  return new Set(state.weeks.flatMap(w=>requisitionsForWeek(w).filter(r=>r.id!==excludeId && activeRequest(r) && !requisitionExpired(r, now) &&
    (r.approvedAt || r.directorSubmittedAt || (!w.final && (w.weekStart===week || w.weekStart===current)))).flatMap(r=>r.expenses.map(e=>e.expense.id))));
}
export function canRecordExpense(actor: Actor) {
  return actor.roles.includes('clerk') && !actor.roles.includes('manager');
}
export function expenseInRequisition(state: EstateState, expenseId: string) {
  return allRequisitions(state).some(r=>activeRequest(r)&&r.expenses.some(e=>e.expense.id===expenseId));
}
export function expenseDetailsLocked(state: EstateState, expense: Expense) {
  return !!expense.approvedAt || expense.paid > 0 || expenseInRequisition(state, expense.id);
}
export function expenseAwaitingRequisitionApproval(state: EstateState, expenseId: string, now = new Date()) {
  const current = currentWorkWeek(now);
  return state.weeks.some(w=>w.weekStart===current&&!w.final&&requisitionsForWeek(w).some(r=>activeRequest(r)&&!requisitionExpired(r, now)&&!r.approvedAt&&r.expenses.some(e=>e.expense.id===expenseId)));
}
export function canCancelPreviousRequisition(state: EstateState, weekStart: string, actor: Actor, now = new Date()) {
  const week=state.weeks.find(w=>w.weekStart===weekStart);
  return actor.roles.includes('manager')&&!actor.roles.includes('director')&&!actor.roles.includes('clerk')&&weekStart<currentWorkWeek(now) && !!week &&
    requisitionsForWeek(week).some(r=>!r.approvedAt&&!r.directorSubmittedAt&&activeRequest(r)&&r.submittedBy!==actor.id);
}
export function canApproveExpense(actor: Actor, expense: Expense) {
  return actor.roles.includes('manager') && !expense.approvedAt && (expense.recordedBy !== actor.id && expense.updatedBy !== actor.id);
}
function matchesRequisitionExpense(current: Expense, snapshot: Expense) {
  if (!current.approvedAt) return false;
  if (snapshot.approvedAt) return JSON.stringify(current) === JSON.stringify(snapshot);
  const { approvedAt, approvedBy, approvedByName, ...details } = current;
  return JSON.stringify(details) === JSON.stringify(snapshot);
}
export function availableRequisitionExpenses(state: EstateState, week: string, cutoff = addDays(week, 5), now=new Date(), excludeId?: string) {
  const requested=fundingExpenseClaims(state,week,excludeId,now);
  return state.expenses.filter(e=>!!e.approvedAt && e.date <=cutoff && e.amount>e.paid && !requested.has(e.id))
    .sort((a,b)=>a.date.localeCompare(b.date)||a.id.localeCompare(b.id));
}
/** Only report-backed field kilograms and confirmed casual presence create wage lines. */
function requisitionWork(state:EstateState,start:string,cutoff:string,now:Date, morning = false) {
  const today=casualClock(now).today, minute=casualClock(now).minutes;
  const days:RequisitionDay[]=[], lines:RequisitionWageLine[]=[], issues:string[]=[];
  const attend=new Map(state.attendance.map(e=>[`${e.personId}|${e.date}|${e.team}`,e]));
  const reports=new Map((state.dailyPluckingReports||[]).map(e=>[e.date,e]));
  const dates=weekDates(start).filter(d=>d<=cutoff&&d<=today&&!closure(state,d));
  for(const workDate of dates) {
    for(const workTeam of DAILY_TEAMS) {
      const roster=state.people.filter(p=>p.kind==='casual'&&p.active&&p.team===workTeam&&p.recruitmentWeek===start);
      const eligible=roster.filter(p=>(p.recruitedOn||start)<=workDate);
      if(!morning&&workDate===today&&minute<ATTENDANCE_CUTOFF&&eligible.length)issues.push(`Attendance for ${workDate} closes at 08:00. Prepare the requisition after check-in closes.`);
      const present=eligible.filter(p=>attend.get(`${p.id}|${workDate}|${workTeam}`)?.status==='present');
      const rate=payableRate(state,workTeam,workDate);
      if(present.length&&rate===null)issues.push(`Set ${TEAM_LABELS[workTeam]} wage rate for ${workDate}.`);
      if(rate!==null)for(const p of present)lines.push({workerId:p.id,workerNo:p.workerNo,workerName:p.name,team:workTeam,date:workDate,quantity:1,rate,amount:earning(1,rate)});
      const stillOpen = workDate === today && minute < ATTENDANCE_CUTOFF;
      days.push({date:workDate,team:workTeam,registered:roster.length,eligible:eligible.length,present:present.length,
        absent:stillOpen ? null : eligible.length-present.length,notRecruited:roster.length-eligible.length,
        kg:null,actualWages:rate===null&&present.length?null:sumMoney(present.map(()=>earning(1,rate??0))),status:'actual'});
    }
    const roster=state.people.filter(p=>p.kind==='casual'&&p.active&&isWeeklyPlucker(p)&&p.recruitmentWeek===start);
    const eligible=roster.filter(p=>(p.recruitedOn||start)<=workDate);
    if (morning && workDate === cutoff) {
      days.push({ date: workDate, team: 'tea_pluckers', registered: roster.length, eligible: eligible.length,
        present: null, absent: null, notRecruited: roster.length - eligible.length, kg: null, actualWages: null, status: 'estimate_day' });
      continue;
    }
    const report=reports.get(workDate);
    if(eligible.length&&!report)issues.push(`Create the final daily leaf report for ${workDate} before requesting tea wages.`);
    const rate=payableRate(state,'tea_pluckers',workDate);
    if(report?.totalKg && rate===null)issues.push(`Set the plucking rate for ${workDate}.`);
    if (report && rate !== null) for (const row of report.rows.filter(r => r.kg > 0)) {
      const amount = earning(row.kg,rate);
      if (!amount) issues.push('Plucking wages round to zero for ' + row.workerNo + ' on ' + workDate + '. Check kilograms and rate.');
      lines.push({workerId:row.workerId,workerNo:row.workerNo,workerName:row.name,team:'tea_pluckers',date:workDate,quantity:row.kg,rate,amount});
    }
    days.push({date:workDate,team:'tea_pluckers',registered:roster.length,eligible:eligible.length,present:report?report.rows.filter(r=>r.kg>0).length:eligible.length?null:0,absent:report?report.rows.filter(r=>r.kg===0).length:eligible.length?null:0,notRecruited:roster.length-eligible.length,kg:report?.totalKg??(eligible.length?null:0),actualWages:report&&rate!==null?sumMoney(report.rows.map(r=>earning(r.kg,rate))):eligible.length?null:0,status:report?'actual':eligible.length?'awaiting_report':'no_workers'});
  }
  return {days,lines,issues};
}
export interface PaymentPlan {
  paymentDate: string;
  requestLeafKg?: number;
  paymentLeafKg?: number;
}

// Dated team estimates are funding information only. They never create
// attendance, weighings, payroll rows, or a cash movement.
function estimateWork(state: EstateState, start: string, cutoff: string, plan: PaymentPlan, issues: string[]) {
  const casualEstimates: RequisitionSnapshot['casualEstimates'] = [];
  const leafEstimates: RequisitionSnapshot['leafEstimates'] = [];
  const roster = state.people.filter(p => p.active && p.kind === 'casual' && p.recruitmentWeek === start &&
    (p.recruitedOn || start) <= plan.paymentDate);
  for (const team of DAILY_TEAMS) {
    const registered = roster.filter(p => p.team === team).length;
    if (!registered) continue;
    const rate = payableRate(state, team, plan.paymentDate);
    if (rate === null) {
      issues.push(`Set the ${TEAM_LABELS[team]} rate for ${plan.paymentDate}.`);
      continue;
    }
    // Round each worker's wage first, just like the final register.
    const amount = safeInteger(BigInt(registered) * BigInt(earning(1, rate)));
    casualEstimates.push({ team, registered, rate, amount });
  }
  const pluckers = roster.some(isWeeklyPlucker);
  for (const [day, value] of [[cutoff, plan.requestLeafKg], [plan.paymentDate, plan.paymentLeafKg]] as const) {
    if (value === undefined && pluckers) issues.push(`Enter the green leaf estimate for ${day}, including zero if none is expected.`);
    const kg = value === undefined ? 0 : numeric(value, 'Estimated green leaf (kg)');
    const rate = payableRate(state, 'tea_pluckers', day);
    if (kg && rate === null) issues.push(`Set the plucking rate for ${day}.`);
    const amount = earning(kg, rate ?? 0);
    if (kg && rate !== null && !amount) issues.push('Estimated plucking wages round to zero on ' + day + '. Check kilograms and rate.');
    leafEstimates.push({ date: day, kg, rate, amount });
  }
  return { casualEstimates, leafEstimates };
}

// Without a plan this also reconstructs actual-work previews for historical records.
export function previewRequisition(state:EstateState,start:string,cutoffDate:string,expenseIds:string[],reasons:Record<string,string>={},now=new Date(),plan?:PaymentPlan,excludeId?:string):{snapshot:RequisitionSnapshot;issues:string[]} {
  weekDate(start);const today=casualClock(now).today;
  const cutoff=date(cutoffDate,'Work cutoff');
  if(cutoff<start||cutoff>addDays(start,5)||cutoff>today)fail('Work cutoff must be a completed date in this Monday-Saturday working week.');
  const issues:string[]=[];const week=getWeek(state,start);
  if (plan) {
    if (week.final) issues.push('Final payroll has closed funding for this week.');
    if (week.calendar && (!requisitionWindow(start, now, week.calendar) || cutoff !== today || plan.paymentDate !== calendarSchedule(start, week.calendar).paymentDate))
      issues.push('Use the calendar payday and send on the previous working morning before noon Uganda time.');
    else if (!week.calendar && (!requisitionWindow(start, now) || cutoff !== today || plan.paymentDate !== addDays(today, 1)))
      issues.push('Prepare and send before noon Uganda time on the day before payment, Monday to Friday.');
  }
  const earlier = requisitionsForWeek(week).filter(r => r.id !== excludeId && activeRequest(r) && !requisitionExpired(r, now));
  const fundedPlan = earlier.find(r => r.paymentDate);
  if (fundedPlan)
    issues.push('The director already has a funding request for this payroll week. Include missed expenses in a later week with an explanation.');
  if(earlier.some(r=>!r.directorSubmittedAt))issues.push('The previous request must be submitted to the director before preparing another. The manager can return it for correction.');
  if(earlier.some(r=>!r.wageLines))issues.push('The older estimated requisition has no dated wage claims. Reconcile or close it before creating a supplementary request.');
  const claims=new Set(earlier.flatMap(r=>r.wageLines||[]).map(l=>`${l.workerId}|${l.team}|${l.date}`));
  const worked = requisitionWork(state, start, cutoff, now, !!plan);
  issues.push(...worked.issues);
  // Pre-weekly records with earnings must be reconciled before funding.
  try {
    const rosterIds = new Set(state.people.filter(p=>p.kind==='casual'&&p.recruitmentWeek===start).map(p=>p.id));
    if(draftPayroll(state,start,today).some(row=>row.gross>0&&!rosterIds.has(row.workerId)))
      issues.push('Earlier worker records contain paid-rate work outside this weekly recruitment list. Reconcile these source records before funding.');
  } catch(error) {
    issues.push(`Check historical wage records before funding: ${error instanceof Error?error.message:'invalid source data'}`);
  }

  const wageLines = fundedPlan ? [] : worked.lines.filter(l => !claims.has(`${l.workerId}|${l.team}|${l.date}`));
  const { casualEstimates, leafEstimates } = plan && !fundedPlan
    ? estimateWork(state, start, cutoff, plan, issues)
    : { casualEstimates: [], leafEstimates: [] };
  const available = availableRequisitionExpenses(state, start, cutoff, now, excludeId);
  const availableById = new Map(available.map(e => [e.id, e]));
  const included = new Set(expenseIds);
  if (included.size !== expenseIds.length) issues.push('An expense cannot be requested twice.');
  if (plan) {
    for (const e of available) if (e.date >= start) included.add(e.id);
  }
  const expenses: RequisitionSnapshot['expenses'] = [];
  for (const id of included) {
    const e = availableById.get(id);
    if (!e) {
      issues.push('An expense is no longer eligible for funding. Refresh the request.');
      continue;
    }
    const carry = e.date < start;
    const reason = String(reasons[id] || '').trim();
    if (carry && (reason.length < 12 || reason.length > 500))
      issues.push(`Explain why the earlier-week expense ${e.reference || e.id} is carried forward (12–500 characters).`);
    expenses.push({ expense: clone(e), requested: e.amount - e.paid, ...(carry ? { carryReason: reason } : {}) });
  }
  const conflict = invoiceConflict(state, expenses.map(item => item.expense));
  if (conflict) issues.push(duplicateInvoiceMessage(conflict));
  expenses.sort((a, b) => a.expense.date.localeCompare(b.expense.date) || a.expense.id.localeCompare(b.expense.id));
  const staff=weekDates(start).filter(d=>d<=cutoff&&!closure(state,d)).map(workDate=>{const out={date:workDate,present:0,absent:0,leave:0,official:0,off:0,unmarked:0};for(const p of state.people.filter(p=>p.kind==='staff'&&p.active)){const status=state.attendance.find(a=>a.personId===p.id&&a.date===workDate)?.status;if(status==='present'||status==='absent'||status==='leave'||status==='official'||status==='off')out[status]++;else if(status==='no_work')out.absent++;else out.unmarked++;}return out;});
  const actualCasual=sumMoney(wageLines.filter(l=>l.team!=='tea_pluckers').map(l=>l.amount)),actualLeaf=sumMoney(wageLines.filter(l=>l.team==='tea_pluckers').map(l=>l.amount));
  const estimatedCasual = sumMoney(casualEstimates.map(e => e.amount));
  const estimatedLeaf = sumMoney(leafEstimates.map(e => e.amount));
  const wages = sumMoney([actualCasual, actualLeaf, estimatedCasual, estimatedLeaf]);
  const expenseTotal = sumMoney(expenses.map(e => e.requested));
  // Reserve the full wage commitment, including any cash on hand that
  // already reduced the previous request.
  const held = Math.max(0, sumMoney([cashTotals(state, start, cutoff).expected, mobileWages(state, week).balance]));
  const reserved = sumMoney(earlier.map(r => r.wages));
  const wageCashHeld = Math.max(0, held - reserved);
  const wageRequest = Math.max(0, wages - wageCashHeld);
  if (!wages && !expenseTotal) issues.push('Nothing new is eligible for funding.');
  return { snapshot: {
    weekStart: start, cutoffDate: cutoff, ...(plan && { paymentDate: plan.paymentDate }),
    kind: earlier.length ? 'supplementary' : 'regular', wageLines, days: worked.days,
    leafEstimates, casualEstimates, expenses, staff, actualCasual, actualLeaf,
    estimatedLeaf, estimatedCasual, wages, wageCashHeld, wageRequest, expenseTotal,
    total: sumMoney([wageRequest, expenseTotal]),
  }, issues };
}

// Rebuild from the current records at both manager actions. The estimates
// come from the clerk's locked document, never from the manager's payload.
function verifyMorningRequest(state: EstateState, request: PayRequisition, now: Date) {
  if (!request.paymentDate || !request.cutoffDate) return;
  if (requisitionExpired(request, now))
    fail('This request expired at noon Uganda time. Return it before preparing a new payment date.');
  const prior = request.expenses.filter(item => item.expense.date < request.weekStart);
  const { snapshot, issues } = previewRequisition(
    state, request.weekStart, request.cutoffDate, prior.map(item => item.expense.id),
    Object.fromEntries(prior.map(item => [item.expense.id, item.carryReason || ''])), now,
    { paymentDate: request.paymentDate, requestLeafKg: request.leafEstimates[0]?.kg, paymentLeafKg: request.leafEstimates[1]?.kg },
    request.id,
  );
  if (issues.length) fail(issues.join(' '));
  const fields = ['wageLines', 'casualEstimates', 'leafEstimates', 'expenses', 'wageCashHeld', 'total'] as const;
  if (fields.some(key => JSON.stringify(snapshot[key]) !== JSON.stringify(request[key])))
    fail('Attendance, wage rates, available cash or approved expenses changed. Return the request to the clerk for correction.');
}

const ACTION_ROLES: Record<string, Role[]> = {
  'transfer.send': ['director'], 'transfer.reassign': ['director'], 'transfer.resolve': ['director'],
  'transfer.acknowledge': ['manager'], 'transfer.withdraw': ['clerk'],
  'calendar.save': ['manager'],
  'person.save': ['director'], 'attendance.save': ['clerk'],
  'casual.recruit': ['clerk'], 'casual.rename': ['manager'], 'casual.mark': ['clerk'],
  'plucker.recruit': ['clerk'], 'plucker.morningMark': ['clerk'], 'plucker.morningReport': ['clerk'], 'plucker.correctWeek': ['manager'], 'plucker.rename': ['manager'], 'plucker.saveDay': ['clerk'], 'plucker.createReport': ['clerk'],
  'weighing.save': ['clerk'], 'weighing.delete': ['clerk'], 'delivery.save': ['clerk'],
  'receipt.save': ['clerk'], 'rate.save': ['manager'], 'forecast.save': ['clerk'],
  'requisition.supplement': ['manager'],
  'forecast.approve': ['manager'], 'requisition.submit': ['clerk'], 'requisition.approve': ['manager'], 'requisition.cancel': ['manager'], 'requisition.return': ['manager'], 'requisition.sendDirector': ['manager'], 'payroll.approve': ['manager'], 'payroll.reopen': ['manager'],
  'cash.save': ['clerk'], 'cash.reviewReturn': ['manager'], 'payment.save': ['clerk'], 'count.save': ['manager'],
  'expense.save': ['clerk'], 'expense.approve': ['manager'], 'expense.pay': ['clerk'], 'sale.save': ['clerk'],
  'coffee.save': ['clerk'], 'coffee.approve': ['manager'], 'coffee.return': ['manager'], 'coffee.cancel': ['clerk'],
  'livestock.record': ['clerk'], 'livestock.handover': ['manager'], 'livestock.price': ['manager'],
  'livestock.review': ['manager'], 'livestock.receive': ['director'], 'livestock.recover': ['director'], 'livestock.resolve': ['director'],
  'plan.save':['clerk'], 'plan.submit':['clerk'], 'plan.review':['manager'], 'plan.progress':['clerk'], 'plan.allocate':['clerk'], 'plan.exception':['clerk'],
  'hass.save': ['clerk'], 'hass.approve': ['manager'], 'hass.return': ['manager'], 'hass.cancel': ['clerk'],
  'teaInput.save': ['clerk'], 'teaInput.approve': ['manager'], 'teaInput.return': ['manager'], 'teaInput.cancel': ['clerk'],
  'feed.plan': ['manager'], 'feed.save': ['clerk'], 'feed.approve': ['manager'], 'feed.return': ['manager'], 'feed.cancel': ['clerk'],
  'food.save': ['clerk'], 'food.approve': ['manager'], 'food.return': ['manager'], 'food.cancel': ['clerk'],
  'foodReport.submit': ['clerk'], 'foodReport.approve': ['manager'], 'foodReport.return': ['manager'], 'foodReport.cancel': ['clerk'],
  'sale.collect': ['clerk'], 'sale.review': ['manager','director'], 'hass.price':['manager'], 'coffee.price': ['manager'], 'sale.void': ['manager'], 'production.save': ['clerk'], 'member.save': ['director'],
  'receipt.print': ['director','manager','clerk'],
};

export function applyAction(state: EstateState, action: Action, actor: Actor, clockTime = new Date()): EstateState {
  if (!action || typeof action.type !== 'string' || !Object.hasOwn(ACTION_ROLES, action.type)) fail('This action is not supported.');
  if (!actor || !Array.isArray(actor.roles) || !ACTION_ROLES[action.type].some(role => actor.roles.includes(role))) {
    if (action.type === 'casual.rename' || action.type === 'plucker.rename')
      fail('Recruit identity is locked after creation. Only the manager can approve a spelling correction.');
    fail('Your role does not permit this action.');
  }
  // The director may log funding, but cannot act as its recipient or clerk.
  if (actor.roles.includes('director') && !['sale.review','person.save', 'member.save', 'transfer.send', 'transfer.resolve', 'transfer.reassign', 'livestock.receive', 'livestock.recover', 'livestock.resolve', 'receipt.print'].includes(action.type)) {
    fail('Director access is read-only except for Hass and livestock financial reviews, Mobile Money funding, staff records and account administration.');
  }
  const actorId = text(actor.id, 'Account ID');
  const actorName = text(actor.name || actor.email, 'Account name');
  const today = date(actor.today ?? todayKampala(), 'Current date');
  const payload = object(action.payload, 'Action data');
  const next = clone(state);
  next.dailyPluckingReports ??= [];
  next.morningPluckerMarks ??= [];
  next.morningPluckerReports ??= [];
  next.foodEntries ??= [];
  next.foodDailyReports ??= [];
  next.coffeeEntries ??= [];
  next.coffeePrices ??= [];
  next.coffeeTransactions ??= [];
  next.hassEntries ??= [];
  next.hassPrices ??= [];
  next.hassTransactions ??= [];
  next.livestockEntries ??= [];
  next.livestockPrices ??= [];
  next.feedEntries ??= [];
  next.feedPlans ??= [];
  next.teaInputEntries ??= [];
  const now = clockTime.toISOString();
  const clock = casualClock(clockTime);
  let detail: unknown;
  const audit = (before: unknown, after: unknown, extra?: unknown) => { detail = { before: before ?? null, after, ...(extra === undefined ? {} : { context: extra }) }; };

  if (['casual.mark', 'plucker.morningMark', 'plucker.morningReport', 'plucker.saveDay', 'plucker.createReport',
    'attendance.save', 'weighing.save', 'delivery.save', 'foodReport.submit'].includes(action.type)
    && typeof payload.date === 'string' && !isSunday(payload.date.trim())) {
    assertWorkDate(next, payload.date.trim());
  }

  const coffeeFund = payload.fund === 'coffee' && action.type.startsWith('livestock.');
  const financeEntries = coffeeFund ? next.coffeeTransactions : next.livestockEntries;
  const fundState = coffeeFund ? {...next, livestockEntries:financeEntries} : next;
  const receiptUsed = (key:string) => cropPaymentUsed(next,key) ||
    [...next.livestockEntries!,...next.coffeeTransactions!,...next.hassTransactions!].some(e =>
      e.status !== 'rejected' && !!e.reference && transactionKey(e.reference) === key);
  function submitCropPayment(sale:Sale, amount:number, day:string, initial:boolean) {
    const hass=sale.crop==='hass';
    const email = hass ? '' : text(payload.managerEmail,'Receiving manager').toLowerCase();
    const manager = hass ? undefined : receivingManagers(next).find(m => m.email.toLowerCase() === email);
    if (actor.roles.includes('manager') || (!hass && (!manager || manager.authUserId === actorId || email === actor.email.toLowerCase())))
      fail('Select another active manager to review the coffee sale.');
    if (hass && payload.managerEmail) fail('Hass buyers pay the director directly.');
    if (amount > sale.total - sale.received - pendingCropPayment(next,sale.id))
      fail('The payment exceeds the remaining balance after pending receipts.');
    const reference = amount ? text(initial ? payload.paymentReference : payload.reference,'Payment reference',true,80) : undefined;
    if (reference) {
      if (payload.method !== 'cash' && payload.method !== 'mobile') fail('Choose cash or Mobile Money.');
      const key = transactionKey(reference);
      if (!/[\p{L}\p{N}]/u.test(key) || receiptUsed(key) || (payload.method === 'mobile' && transferReferenceUsed(next,reference)))
        fail('Use a unique receipt or transaction reference.');
    }
    const transaction:LivestockEntry = {
      id:id(hass?'hass_payment':'coffee_payment'),kind:'payment',...(hass?{hassInvoice:initial}:{coffeeInvoice:initial}),saleId:sale.id,buyer:sale.buyer,
      date:day,status:'pending',amount,reference,method:amount ? payload.method as 'cash'|'mobile' : undefined,
      ...(manager && {managerId:manager.authUserId || email,managerName:manager.name}),
      recordedBy:actorId,recordedName:actorName,recordedAt:now,note:text(payload.note,'Note',false,250),
    };
    (hass?next.hassTransactions!:next.coffeeTransactions!).push(transaction);
    return transaction;
  }

  switch (action.type) {
    case 'calendar.save': {
      const start = weekDate(payload.weekStart);
      const week = mutableWeek(next, start);
      const locked = calendarLock(next, week, clockTime);
      if (locked) fail(locked);
      const days = Array.from(array(payload.days, 'Working week'));
      if (days.length !== 6 || !days.every(d => d === 'work' || d === 'holiday' || d === 'closed'))
        fail('Choose working day, public holiday or estate closed for each day from Monday to Saturday.');
      const calendar = { days: days as CalendarDay[] };
      const conflict = calendarConflict(next, start, calendar);
      if (conflict) fail(conflict);
      audit(week.calendar, calendar, { weekStart: start });
      week.calendar = calendar;
      break;
    }
    case 'foodReport.submit':
    case 'foodReport.approve':
    case 'foodReport.return':
    case 'foodReport.cancel': { const result = applyFoodDailyReportAction(next, action, actor, clockTime); audit(result.before, result.after); break; }
    case 'coffee.save':
    case 'coffee.approve':
    case 'coffee.return':
    case 'coffee.cancel': {
      const { before, after } = applyCoffeeAction(next, action, actor, clockTime);
      if (after.kind === 'harvest' && ['coffee.save', 'coffee.approve'].includes(action.type))
        checkHarvestSource(next, 'coffee', after.date, after.block, false);
      if (after.kind === 'drying' && (action.type === 'coffee.save' || action.type === 'coffee.approve')) {
        // Recheck against the full batch without counting its own reservation twice.
        const previous = before ? {...state, coffeeEntries:state.coffeeEntries?.filter(e => e.id !== after.id)} : state;
        checkStockChange(previous, next);
      }
      audit(before, after); break;
    }
    case 'livestock.price': {
      const product = payload.product as Product;
      if (typeof product !== 'string' || !Object.hasOwn(products, product)) fail('Choose a livestock product.');
      const effectiveFrom = date(payload.effectiveFrom, 'Effective date');
      if (product === 'eggs' && payload.priceUnit !== 'tray')
        fail('Enter the selling price per full tray. Refresh the price form and try again.');
      const animalId = text(payload.animalId, 'Animal or batch', false) || undefined;
      const animal = animalId ? animalRegister(next.livestockEntries, effectiveFrom)
        .find(a => a.id === animalId && a.species === product && a.count > 0) : undefined;
      if (animalId && !animal) fail('Choose a registered animal or batch available on the effective date.');
      const previous = sellingPrice(next.livestockPrices, product, effectiveFrom, animalId);
      const unitPrice = payload.unitPrice === null && animalId ? null : numeric(payload.unitPrice, 'Selling price', 0, true);
      if (unitPrice === null && !previous?.animalId) fail('This animal or batch already uses the product price.');
      if (previous && previous.animalId === animalId && previous.effectiveFrom === effectiveFrom && previous.unitPrice === unitPrice)
        fail('This price is already set for that date.');
      const price: LivestockPrice = {
        id: id('livestock_price'), product, animalId, animalLabel: animal && animalLabel(animal),
        ...(product === 'eggs' && { priceUnit: 'tray' as const }),
        effectiveFrom, unitPrice, sequence: next.livestockPrices.length + 1, note: text(payload.note, 'Price note', false),
        recordedAt: now, recordedBy: actorId, recordedName: actorName,
      };
      next.livestockPrices.push(price);
      audit(previous, price);
      break;
    }
    case 'livestock.resolve': {
      const entry = custodyIssues(fundState).pending.find(e => e.id === payload.id);
      if (!entry || entry.recordedBy === actorId) fail('Select an unresolved receipt assigned to an inactive manager.');
      const before = { ...entry };
      const evidence = text(payload.note, 'Evidence of resolution');
      if (payload.decision === 'reject') {
        entry.reason = evidence;
        if (coffeeFund && entry.coffeeInvoice) {
          const sale = next.sales.find(s => s.id === entry.saleId && s.coffeeStatus === 'pending');
          if (!sale) fail('This coffee invoice is no longer pending.');
          sale.coffeeStatus='rejected';
          sale.rejectionReason=evidence;
        }
        entry.status = 'rejected';
        entry.reviewedBy = actorId;
        entry.reviewedName = actorName;
        entry.reviewedAt = now;
      } else if (payload.decision === 'reassign') {
        const manager = receivingManagers(next).find(m => m.email.toLowerCase() === payload.managerEmail);
        if (!manager || manager.authUserId === entry.recordedBy || manager.authUserId === actorId)
          fail('Select an independent active manager to confirm receipt.');
        entry.resolution = 'Reassigned from ' + entry.managerName + ' by ' + actorName + ' · ' + evidence;
        entry.managerId = manager.authUserId || manager.email.toLowerCase();
        entry.managerName = manager.name;
      } else fail('Choose reassignment or rejection.');
      audit(before, entry, coffeeFund ? {fund:'coffee'} : undefined);
      break;
    }
    case 'livestock.recover':
    case 'livestock.record':
    case 'livestock.handover': {
      if (coffeeFund && action.type === 'livestock.record') fail('Use Crop sales to record coffee.');
      const entries = financeEntries;
      const recovery = action.type === 'livestock.recover';
      const handover = action.type === 'livestock.handover' || recovery;
      const kind = handover ? 'handover' : payload.kind as Movement;
      if (typeof kind !== 'string' || !Object.hasOwn(movements, kind) || (!handover && kind === 'handover'))
        fail('Choose a valid livestock entry.');
      const entry: LivestockEntry = {
        id: id('livestock'), kind, date: recovery || kind === 'reversal' ? today : actualDate(payload.date, today), status: 'pending',
        note: text(payload.note, 'Explanation', recovery || ['loss', 'use', 'addition', 'health', 'change', 'reversal'].includes(kind)),
        recordedAt: now, recordedBy: actorId, recordedName: actorName,
      };
      if (kind === 'use' || kind === 'loss') entry.bookLine = text(payload.bookLine, 'Book line', false, 80);
      if (recovery) {
        const fund = custodyIssues(fundState).funds.find(([id]) => id === payload.holderId);
        if (!fund || fund[0] === actorId) fail('Select proceeds held by an inactive manager.');
        entry.holderId = fund[0];
        entry.holderName = fund[1].name;
        entry.status = 'approved';
        entry.reviewedBy = actorId;
        entry.reviewedName = actorName;
        entry.reviewedAt = now;
      }
      if (kind === 'reversal' || kind === 'payment') {
        const summary = livestockSummary(entries);
        const invoice = summary.sales.find(row => row.sale.id === payload.saleId);
        const sale = invoice?.sale;
        if (!invoice || !sale) fail('Select an approved livestock sale.');
        if (reversalFor(entries,sale.id)) fail('This invoice already has a reversal in progress.');
        if (kind === 'reversal') {
          if (invoice.pending) fail('Resolve pending payments before reversing this sale.');
          if (payload.stockVerified !== true) fail('Verify the stock is physically available before requesting a reversal.');
          entry.refundTotal = invoice.confirmed;
          if (entry.refundTotal) {
            entry.directorRefund = numeric(payload.directorRefund, 'Director refund', 0);
            if (entry.directorRefund > entry.refundTotal) fail('Refund exceeds the confirmed payments.');
            if (entry.directorRefund < entry.refundTotal) {
              entry.holderId = text(payload.holderId, 'Refunding manager');
              entry.holderName = summary.holders.get(entry.holderId)?.name;
              if (!entry.holderName || !activeHolderIds(next).has(entry.holderId))
                fail('Choose an active manager with confirmed funds or recover the proceeds first.');
            }
            entry.reference = text(payload.reference, 'Refund evidence reference', true, 80);
            const key = transactionKey(entry.reference);
            if (!key || entries.some(e => e.status !== 'rejected' && e.reference && transactionKey(e.reference) === key)
              || transferReferenceUsed(next,entry.reference)) fail('Use a unique refund reference.');
          }
        }
        if (entry.date < sale.date) fail('Payment cannot precede the sale.');
        entry.saleId = sale.id;
        entry.buyer = sale.buyer;
        entry.product = sale.product;
      } else if (!handover && !['register', 'health', 'change'].includes(kind)) {
        const product = payload.product as Product;
        if (typeof product !== 'string' || !Object.hasOwn(products, product)) fail('Choose a livestock product.');
        const animal = product === 'birds' || product === 'cattle';
        if ((kind === 'production' && animal) || (kind === 'addition' && !animal)) fail('Choose the correct stock movement.');
        entry.product = product;
        entry.quantity = numeric(payload.quantity, 'Quantity', product === 'milk' ? 3 : 0, kind !== 'production');
        if (kind === 'sale') {
          entry.receiptSerial = nextReceiptSerial(next);
          entry.buyer = text(payload.buyer, 'Buyer', true, 100);
          entry.buyerPhone = buyerPhone(payload.buyerPhone, true);
          entry.buyerAddress = text(payload.buyerAddress, 'Buyer address', true, 200);
          const animalId = animal && typeof payload.animalId === 'string' ? payload.animalId : undefined;
          const price = sellingPrice(next.livestockPrices, product, entry.date, animalId);
          if (!price?.unitPrice) fail('Ask the manager to set a selling price for this product and date.');
          if ((payload.priceId !== undefined && payload.priceId !== price.id) ||
              (payload.unitPrice !== undefined && payload.unitPrice !== price.unitPrice))
            fail('The selling price does not match the manager’s price. Refresh and review the sale.');
          entry.priceId = price.id;
          entry.unitPrice = price.unitPrice;
          if (product === 'eggs') {
            if (entry.quantity % EGGS_PER_TRAY !== 0) fail('Egg sales require full trays of ' + EGGS_PER_TRAY + ' eggs.');
            entry.priceUnit = 'tray';
          }
          const unitsSold = product === 'eggs' ? entry.quantity / EGGS_PER_TRAY : entry.quantity;
          entry.total = earning(unitsSold, entry.unitPrice);
          if (!entry.total) fail('Sale value must be at least one shilling.');
        }
      }
      if (kind === 'payment' || handover || (kind === 'sale' && payload.amount !== undefined)) {
        entry.amount = numeric(payload.amount, 'Payment', 0, kind !== 'sale');
        if (entry.total && entry.amount > entry.total) fail('Payment exceeds the sale value.');
        if (entry.amount) {
          if (payload.method !== 'cash' && payload.method !== 'mobile') fail('Choose cash or Mobile Money.');
          entry.method = payload.method;
          entry.reference = text(payload.reference, 'Receipt or transaction reference', true, 80);
          const key = transactionKey(entry.reference);
          if (!key || receiptUsed(key)
            || (entry.method === 'mobile' && transferReferenceUsed(next, entry.reference)))
            fail('Use a unique receipt or transaction reference.');
          if (!handover) {
            const email = text(payload.managerEmail, 'Receiving manager').toLowerCase();
            const manager = receivingManagers(next).find(m => m.email.toLowerCase() === email);
            if (!manager || manager.authUserId === actorId || email === actor.email.toLowerCase())
              fail('Select another active manager to confirm the payment.');
            entry.managerId = manager.authUserId || email;
            entry.managerName = manager.name;
          }
        }
      }
      prepareAnimal(entries, entry, payload);
      entries.push(entry);
      checkAnimals(entries, entry);
      checkAvailability(entries, entry);
      livestockSummary(entries);
      audit(null, entry, coffeeFund ? {fund:'coffee'} : undefined);
      break;
    }
    case 'livestock.review':
    case 'livestock.receive': {
      const entries = financeEntries;
      const entry = entries.find(e => e.id === payload.id);
      if (!entry || entry.status !== 'pending') fail('This entry is no longer awaiting review.');
      if (coffeeFund && entry.kind !== 'handover') fail('Review this payment under Crop sales.');
      if ((entry.kind === 'handover' || entry.kind === 'reversal') !== (action.type === 'livestock.receive') || !canReview(entry, actor))
        fail('You cannot confirm this livestock entry.');
      const before = { ...entry };
      if (payload.decision === 'reject') {
        entry.status = 'rejected';
        entry.reason = text(payload.reason, 'Reason for rejection');
      } else if (payload.decision === 'approve') {
        entry.status = 'approved';
      } else fail('Choose whether to approve or reject the entry.');
      entry.reviewedBy = actorId;
      entry.reviewedName = actorName;
      entry.reviewedAt = now;
      if (entry.status === 'approved') {
        if (entry.kind === 'reversal') {
          if (entries.some(e => e.departureId === entry.saleId && e.status === 'pending'))
            fail('Resolve the pending milking exemption first.');
          if (entry.holderId) checkAvailability(entries, { ...entry, kind: 'handover' });
        }
        checkAnimals(entries, entry);
        checkAvailability(entries, entry);
      }
      livestockSummary(entries);
      audit(before, entry, coffeeFund ? {fund:'coffee'} : undefined);
      break;
    }
    case 'plan.save':
    case 'plan.submit':
    case 'plan.review':
    case 'plan.allocate':
    case 'plan.progress':
    case 'plan.exception': {
      const {before,after}=applyPlanAction(next,action,actor,weekDate(payload.weekStart),now,(sector,day)=>payableRate(next,sector,day));
      const changed=(plan:typeof before)=> {
        if (!plan) return null;
        const {id,version,sector,weekStart,workDate}=plan;
        const record=action.type==='plan.progress'?plan.progress.find(r=>r.taskId===payload.taskId)
          :action.type==='plan.allocate'?plan.allocations?.findLast(a=>a.date===payload.date)
          :action.type==='plan.exception'?plan.exceptions.at(-1):plan.draft ?? plan.approved;
        return {id,version,sector,weekStart,workDate,record};
      };
      audit(changed(before),changed(after),{decision:payload.decision});
      break;
    }
    case 'hass.save':
    case 'hass.approve':
    case 'hass.return':
    case 'hass.cancel': {
      const { before, after } = applyHassAction(next, action, actor, clockTime);
      if (after.kind === 'harvest' && ['hass.save', 'hass.approve'].includes(action.type))
        checkHarvestSource(next, 'hass', after.date, after.block, false);
      audit(before, after); break;
    }
    case 'feed.plan': {
      const stage = text(payload.stage, 'Bird stage') as FeedPlan['stage'];
      const effectiveFrom = date(payload.effectiveFrom, 'Ration start date');
      const previous = next.feedPlans.find(p => p.stage === stage && p.effectiveFrom === effectiveFrom);
      if (previous && previous.id !== payload.replaceId) fail('Review the existing ration for this start date before replacing it.');
      const plan: FeedPlan = {
        id: previous?.id ?? id('feed_plan'), stage, effectiveFrom,
        product: text(payload.product, 'Feed product', true, 100).replace(/\s+/g, ' '),
        grams: numeric(payload.grams, 'Daily grams per bird', 0, true),
        sessions: [...array(payload.sessions, 'Feeding sessions')] as FeedingSession[],
        recordedBy: actorId, recordedByName: actorName, recordedAt: now,
      };
      validatePlan(next, plan);
      put(next.feedPlans, plan);
      audit(previous, plan);
      break;
    }
    case 'feed.save':
    case 'feed.approve':
    case 'feed.return':
    case 'feed.cancel': {
      const old = existing(next.feedEntries, payload.id, 'Feed record');
      if (old && (old.status === 'approved' || old.status === 'cancelled')) fail('This feed record is closed.');
      if (old && payload.expectedVersion !== old.version) fail('This record changed. Refresh and review it again.');
      if (action.type === 'feed.save') {
        const kind = payload.kind;
        if (kind !== 'opening' && kind !== 'purchase' && kind !== 'feeding' && kind !== 'count') fail('Choose a valid feed activity.');
        if (kind === 'feeding' && (typeof payload.session !== 'string' || !Object.hasOwn(feedingSessions, payload.session)))
          fail('Choose morning, afternoon or evening for the feeding session.');
        const session = kind === 'feeding' ? payload.session as FeedingSession : undefined;
        if (old && kind !== old.kind) fail('Cancel the old record before changing its kind.');
        const received = actualDate(payload.date, today, 'Stock date');
        if (old) assertPreviousDraftWeek(old.date, received, clockTime, 'This feed draft');
        const purchase = kind === 'purchase';
        const supplier = purchase ? text(payload.supplier, 'Supplier', true, 150) : '';
        const reference = text(payload.reference, 'Reference', purchase);
        if (purchase && !transactionKey(reference)) fail('Enter an invoice or receipt reference.');
        if (!Array.isArray(payload.lines) || !payload.lines.length || payload.lines.length > 100) fail('Include between 1 and 100 feed items.');
        const lines = payload.lines.map(line => feedLine(line, kind, received));
        const total = numeric(sumMoney(lines.map(line => line.amount)), 'Feed cost', 0, purchase);
        const entry: FeedEntry = {
          id: old?.id ?? id('feed'), version: id('feed_version'), date: received, kind, session, supplier, reference,
          batchId: kind === 'feeding' ? text(payload.batchId, 'Poultry batch') : undefined,
          explanation: kind === 'feeding' || kind === 'count' ? text(payload.explanation, 'Explanation', false, 500) : undefined,
          lines, total, status: 'pending', recordedBy: old?.recordedBy ?? actorId,
          recordedByName: old?.recordedByName ?? actorName, recordedAt: old?.recordedAt ?? now,
          updatedBy: actorId, updatedByName: actorName, updatedAt: now,
        };
        checkFeedConflicts(next, entry);
        put(next.feedEntries, entry);
        audit(old, entry);
        break;
      }
      if (!old) fail('Select a feed record.');
      const cancel = action.type === 'feed.cancel';
      if (!cancel && (old.status !== 'pending' || old.recordedBy === actorId || old.updatedBy === actorId))
        fail('Only a different manager can review a pending feed record.');
      const approve = action.type === 'feed.approve';
      const entry: FeedEntry = {
        ...old, version: id('feed_version'), status: approve ? 'approved' : cancel ? 'cancelled' : 'returned',
        reviewedAt: now, reviewedBy: actorId, reviewedByName: actorName,
        reviewNote: approve ? undefined : text(payload.reason, 'Reason', true, 500),
      };
      if (approve) checkFeedConflicts(next, entry);
      let expense: Expense | undefined;
      if (approve && entry.kind === 'purchase') {
        entry.expenseId = id('expense');
        expense = {
          id: entry.expenseId, date: entry.date, supplier: entry.supplier, reference: entry.reference,
          category: 'inputs', crop: 'shared', asset: 'Poultry feed', amount: entry.total, paid: 0,
          description: 'Poultry feed · ' + entry.lines.map(l => l.product + ' (' + l.kg + ' kg)').join(', ').slice(0, 975),
          recordedBy: entry.recordedBy, recordedByName: entry.recordedByName, recordedAt: entry.recordedAt,
          updatedBy: entry.updatedBy, updatedByName: entry.updatedByName, updatedAt: entry.updatedAt,
          approvedBy: actorId, approvedByName: actorName, approvedAt: now, version: id('expense_version'),
        };
        next.expenses.push(expense);
      }
      put(next.feedEntries, entry);
      audit(old, entry, expense);
      break;
    }
    case 'teaInput.save':
    case 'teaInput.approve':
    case 'teaInput.return':
    case 'teaInput.cancel': { const result = applyTeaInputAction(next, action, actor, clockTime); audit(result.before, result.after); break; }
    case 'food.save':
    case 'food.approve':
    case 'food.return':
    case 'food.cancel': {
      const result = applyFoodAction(next, action, actor, clockTime);
      audit(result.before, result.after); break;
    }
    case 'casual.recruit': {
      const start = weekDate(payload.weekStart);
      const workTeam = team(payload.team);
      if (!isDailyTeam(workTeam)) fail('Weekly recruitment is for tea shamba, coffee and Hass only.');
      const recruitedOn = casualFirstWorkDate(next, start, clockTime);
      if (clock.registerWeek === start && clock.recruitmentOpen && recruitedOn > addDays(start, 5))
        fail('Recruitment is closed. No working day with an open check-in remains this week.');
      if (!recruitmentOpen(next, start, clockTime)) fail('Recruitment is closed. It opens Sunday at 18:00 and closes Tuesday at 18:00, Uganda time.');
      if (payload.recruitedOn !== undefined && payload.recruitedOn !== recruitedOn)
        fail('The first work day has changed. Review the recruitment date and try again.');
      const names = array(payload.names, 'Worker names');
      if (!names.length || names.length > 250) fail('Enter between 1 and 250 worker names.');
      let sequence = nextCasualSequence(next, start, workTeam);
      const recruited: Person[] = names.map(value => {
        const name = cleanWorkerName(text(value, 'Worker full name', true, 150));
        const n = sequence++;
        return { id: id('person'), workerNo: casualNumber(workTeam, n), name, kind: 'casual', team: workTeam, active: true, recruitmentWeek: start, recruitmentSequence: n, recruitedOn };
      });
      const confirmation = confirmDistinctWorkers(recruitmentMatches(next, start, recruited.map(p => p.name)), payload.confirmedDistinct);
      next.people.push(...recruited);
      audit(null, recruited, { weekStart: start, team: workTeam, recruitedOn, recruitmentDate: clock.today, localTime: clock.localTime, ...confirmation }); break;
    }
    case 'casual.rename':
    case 'plucker.rename': {
      const person = findPerson(next, payload.personId);
      if (!person.recruitmentWeek || nameCorrectionLocked(next, person) ||
          (action.type === 'plucker.rename') !== isWeeklyPlucker(person))
        fail('Choose an active weekly recruit without approved payroll or payments.');
      if (payload.originalName !== person.name) fail('The name has changed. Refresh the register before correcting it.');
      const name = cleanWorkerName(text(payload.name, 'Corrected full name', true, 150));
      if (name === person.name) fail('Enter a different spelling.');
      const reason = text(payload.reason, 'Correction reason', true, 500);
      const confirmation = confirmDistinctWorkers(recruitmentMatches(next, person.recruitmentWeek, [name], person.id), payload.confirmedDistinct);
      const corrected = { ...person, name };
      put(next.people, corrected);
      audit(person, corrected, { weekStart: person.recruitmentWeek, reason, ...confirmation }); break;
    }
    case 'casual.mark': {
      const person = findPerson(next, payload.personId);
      const workDate = date(payload.date, 'Work date');
      if (typeof payload.present !== 'boolean') fail('Choose checked or unchecked.');
      const present = payload.present;
      if (!person.recruitmentWeek || !isDailyTeam(person.team) || !next.weeklyCasualStart || person.recruitmentWeek < next.weeklyCasualStart) fail('Select a worker in the weekly casual register.');
      if (workDate !== clock.today || !weekDates(person.recruitmentWeek).includes(workDate)) fail('Attendance can only be changed on the current working day.');
      if (person.recruitedOn && workDate < person.recruitedOn) fail(`This worker starts on ${person.recruitedOn}. Attendance cannot be recorded before the first work day.`);
      assertUnlocked(next, workDate);
      if (!canMarkCasual(next, person, workDate, present, clockTime)) fail(present ? 'Attendance checking closes at 08:00 AM Uganda time. You can only uncheck workers already present.' : 'Only a currently checked worker can be unchecked.');
      const old = next.attendance.find(a => a.personId === person.id && a.date === workDate);
      const entry: Attendance = { id: old?.id ?? id('attendance'), personId: person.id, date: workDate, team: person.team, status: present ? 'present' : 'no_work', source: 'Weekly casual register', notes: present ? '' : 'Unchecked by clerk; no payable day' };
      put(next.attendance, entry); audit(old, entry, { weekStart: person.recruitmentWeek, localTime: clock.localTime }); break;
    }
    case 'plucker.morningMark': {
      const workDate = date(payload.date, 'Morning attendance date');
      const person = findPerson(next, payload.personId);
      if (typeof payload.present !== 'boolean') fail('Choose present or not present.');
      if (!morningPluckerCheckInOpen(next, workDate, clockTime)) {
        fail('Morning plucker check-in closes at 10:00 AM Uganda time. Earlier dates and submitted reports are locked.');
      }
      const roster = morningPluckerRoster(next, workDate);
      if (!roster.some(p => p.id === person.id)) fail('Only a current-week plucker recruited on or before today can be checked in.');
      const old = morningPluckerMark(next, person.id, workDate);
      const entry = { id: old?.id ?? id('morning-mark'), personId: person.id, date: workDate,
        weekStart: mondayOf(workDate), present: payload.present, markedAt: now, markedBy: actorId };
      put(next.morningPluckerMarks!, entry);
      audit(old, entry, { date: workDate, cutoff: '10:00 EAT', localTime: clock.localTime });
      break;
    }
    case 'plucker.morningReport': {
      // The entry window closes at 10:00, but the clerk may submit a
      // late report built ONLY from marks recorded before the cutoff.
      // There is no permission to create or change old attendance marks.
      const workDate = actualDate(payload.date, clock.today, 'Morning report date');
      const start = weekDate(payload.weekStart);
      if (!next.weeklyPluckerStart || !weekDates(start).includes(workDate) || isSunday(workDate) || workDate < next.weeklyPluckerStart) {
        fail('Choose a working day in the weekly plucker morning register.');
      }
      if (morningPluckerReport(next, workDate)) fail('The morning attendance report is already final and locked.');
      const roster = morningPluckerRoster(next, workDate);
      const marks = (next.morningPluckerMarks || []).filter(m => m.date === workDate);
      if (new Set(marks.map(m => m.personId)).size !== marks.length) fail('Duplicate morning marks must be reviewed before finalising.');
      if (marks.some(m => !roster.some(p => p.id === m.personId))) fail('Morning records include an ineligible plucker. Review the source before finalising.');
      if (workDate !== clock.today && marks.length === 0) fail('A past morning with no recorded check-ins cannot be reconstructed. Preserve the missing report instead.');
      const rows = roster.map(p => ({ workerId: p.id, workerNo: p.workerNo, name: p.name,
        present: marks.find(m => m.personId === p.id)?.present === true }));
      const report = { id: id('morning-report'), date: workDate, weekStart: start, rows,
        presentCount: rows.filter(r => r.present).length, source: text(payload.source, 'Attendance book reference', false, 250),
        createdAt: now, createdBy: actorId, createdByName: actorName,
        submittedAfterCutoff: workDate < clock.today || clock.minutes >= PLUCKER_MORNING_CUTOFF };
      next.morningPluckerReports.push(report);
      audit(null, report, { date: workDate, deadline: '10:00 EAT', localTime: clock.localTime });
      break;
    }
    case 'plucker.recruit': {
      const start = weekDate(payload.weekStart);
      if (next.weeks.some(w => w.weekStart === start && !!w.final)) fail('This week’s payroll is approved and locked. Ask the manager to review an unpaid payroll before further recruitment.');
      if (!pluckerRecruitmentOpen(next, start, clockTime)) fail('Select the current eligible plucker recruitment week. Refresh Recruitment.');
      const recruitedOn = pluckerFirstWorkDate(next, clockTime);
      if (payload.recruitedOn !== undefined && payload.recruitedOn !== recruitedOn) fail('The first work date is set by the server. Backdating is not permitted.');
      if (!weekDates(start).includes(recruitedOn)) fail('The recruitment date must be a working day in this week.');
      const names = array(payload.names, 'Plucker names');
      if (!names.length || names.length > 250) fail('Enter between 1 and 250 plucker names.');
      let sequence = pluckerSequence(next, start);
      const recruits: Person[] = names.map(value => {
        const n = sequence++;
        return { id: id('person'), workerNo: pluckerNumber(n), name: cleanWorkerName(text(value, 'Plucker full name', true, 150)), kind: 'casual', team: 'tea_pluckers', active: true, recruitmentWeek: start, recruitmentSequence: n, recruitedOn };
      });
      const matches = recruitmentMatches(next, start, recruits.map(p => p.name), undefined, misplacedPluckers(next, clockTime).map(item => item.person));
      const confirmation = confirmDistinctWorkers(matches, payload.confirmedDistinct);
      next.people.push(...recruits); audit(null, recruits, { weekStart: start, recruitedOn, recruitmentDate: clock.today, localTime: clock.localTime, ...confirmation }); break;
    }
    case 'plucker.correctWeek': {
      const person = findPerson(next, payload.personId);
      const eligible = misplacedPluckers(next, clockTime).find(entry => entry.person.id === person.id);
      if (!eligible) fail('Only an unused plucker incorrectly assigned to a future week during this working week can be corrected. Approved or linked records are locked.');
      const reason = text(payload.reason, 'Correction reason', true, 500);
      const start = mondayOf(clock.today);
      const confirmation = confirmDistinctWorkers(recruitmentMatches(next, start, [person.name], person.id), payload.confirmedDistinct);
      const sequence = pluckerSequence(next, start);
      const corrected: Person = { ...person, workerNo: pluckerNumber(sequence), recruitmentWeek: start, recruitmentSequence: sequence, recruitedOn: eligible.firstWork };
      put(next.people, corrected); audit(person, corrected, { reason, originalRecruitmentDate: eligible.firstWork, previousStart: person.recruitedOn, correctedStart: corrected.recruitedOn, weekStart: start, ...confirmation }); break;
    }
    case 'plucker.saveDay':
    case 'plucker.createReport': {
      const start = weekDate(payload.weekStart);
      const workDate = actualDate(payload.date, clock.today, 'Work date');
      if (!next.weeklyPluckerStart || !weekDates(start).includes(workDate)) fail('Choose a working day in a weekly plucker register.');
      assertUnlocked(next, workDate);
      if (next.dailyPluckingReports.some(r => r.date === workDate)) fail('The daily leaf report is final and locked.');
      if (next.deliveries.some(d=>d.date===workDate)) fail('This date already has a delivery; its field entries are locked.');
      const creatingReport = action.type === 'plucker.createReport';
      const eligible = next.people.filter(p => isWeeklyPlucker(p) && p.active && p.recruitmentWeek === start && (p.recruitedOn || start) <= workDate);
      const entries = [...array(payload.entries, 'Daily plucker quantities')];
      if (creatingReport && entries.length < eligible.length) {
        const zeros = morningWeighingZeros(next, workDate);
        const supplied = new Set(entries.map(value => object(value, 'Daily plucker quantity').personId));
        for (const p of eligible) {
          if (zeros.has(p.id) && !supplied.has(p.id)) entries.push({ personId: p.id, kg: 0 });
        }
      }
      if (creatingReport && (!eligible.length || entries.length !== eligible.length)) fail('Enter kilograms for every eligible plucker, including explicit zeros, before creating the report.');
      if (!entries.length || entries.length > 5000) fail('Enter at least one daily quantity.');
      const source = text(payload.source, 'Source book/page', false, 250);
      const seen = new Set<string>(), before: unknown[] = [], after: unknown[] = [];
      for (const value of entries) {
        const entry = object(value, 'Daily plucker quantity');
        const person = findPerson(next, entry.personId);
        if (!pluckerDayEditable(next, person, workDate, clock.today) || !person.active || person.recruitmentWeek !== start) fail('This plucker cannot have quantities entered for that date.');
        if (seen.has(person.id)) fail('A plucker can have only one daily total in this save.');
        seen.add(person.id);
        const kg = numeric(entry.kg, 'Plucked kilograms');
        const rounds = next.weighings.filter(w => w.workerId === person.id && w.date === workDate);
        if (rounds.length > 1 || rounds.some(w => w.round !== 'Daily field total')) fail('This day has independent weighing rounds. Do not replace those source records with a daily total.');
        const old = rounds[0];
        const allocated = old ? next.deliveries.reduce((sum,d) => sum + d.allocations.filter(a => a.weighingId === old.id).reduce((n,a)=>n+scaled(a.kg),0n),0n) : 0n;
        if (allocated > scaled(kg)) fail('Plucked kilograms cannot be reduced below kilograms already dispatched. Correct the delivery allocations first.');
        const oldAttendance = next.attendance.find(a => a.personId === person.id && a.date === workDate);
        const ref = source || old?.source || oldAttendance?.source || 'Weekly plucker register';
        const weighing: Weighing = { id: old?.id ?? id('weighing'), workerId: person.id, date: workDate, kg, round: 'Daily field total', block: old?.block ?? '', source: ref };
        const attendance: Attendance = { id: oldAttendance?.id ?? id('attendance'), personId: person.id, date: workDate, team: 'tea_pluckers', status: kg > 0 ? 'present' : 'no_work', source: ref, notes: kg > 0 ? '' : 'Confirmed zero kilograms' };
        before.push({ weighing: old ?? null, attendance: oldAttendance ?? null });
        put(next.weighings, weighing); put(next.attendance, attendance);
        after.push({ weighing, attendance });
      }
      if (creatingReport) {
        // Preserve earlier manually dispatched loads; never create a duplicate daily dispatch.
        const weights = next.weighings.filter(w => w.date === workDate);
        if (weights.some(w => !eligible.some(p => p.id === w.workerId))) fail('This date contains earlier plucking records outside the weekly roster. Keep the original delivery history; choose an unreported working day.');
        if (next.deliveries.some(d => d.date === workDate || d.allocations.some(a => weights.some(w => w.id === a.weighingId)))) fail('This date already has a manual delivery. The original delivery is retained; a second daily report cannot be created.');
        const rows = eligible.map(p => ({ workerId: p.id, workerNo: p.workerNo, name: p.name, kg: weights.find(w => w.workerId === p.id)!.kg })).sort((a,b)=>a.workerNo.localeCompare(b.workerNo, undefined, {numeric:true}));
        const totalKg = quantity(rows.reduce((n,r)=>n+scaled(r.kg),0n));
        const delivery: Delivery = { id: id('delivery'), code: `HORTE-DAY-${workDate}`, date: workDate, factory:'Muzizi Tea Factory', transporter:'', vehicle:'', allocations: weights.filter(w=>w.kg>0).map(w=>({weighingId:w.id,kg:w.kg})), notes:'Automatically generated from the final daily leaf report.' };
        assertUnique(next.deliveries, delivery.id, delivery.code, d=>d.code, 'Daily delivery reference');
        const report = { id: id('leaf-report'), date: workDate, weekStart:start, deliveryId:delivery.id, totalKg, rows, source, createdAt:now, createdBy:actorId, createdByName:actorName };
        next.deliveries.push(delivery); next.dailyPluckingReports.push(report);
        audit(before, { entries:after, report, delivery }, { weekStart:start, date:workDate });
      } else audit(before, after, { weekStart: start, date: workDate });
      break;
    }
    case 'person.save': {
      const old = existing(next.people, payload.id, 'Person');
      if (payload.kind !== 'staff' || (old && old.kind !== 'staff')) {
        fail('Only the director can create or edit estate staff records. Casual workers are managed through Recruitment.');
      }
      if (old?.recruitmentWeek) fail('The weekly casual register protects recruited identities. Their name, week, ID and team cannot be changed.');
      if ((next.weeklyCasualStart || next.weeklyPluckerStart) && old?.kind === 'casual') fail('Historical casual identity is locked. It cannot be changed or converted into staff.');
      const personId = old?.id ?? id('person');
      const workerNo = text(payload.workerNo, 'Worker number/ID', true, 50);
      assertUnique(next.people.filter(p => !p.recruitmentWeek), personId, workerNo, p => p.workerNo, 'Worker number/ID');
      if (payload.kind !== 'staff' && payload.kind !== 'casual') fail('Choose staff or casual worker.');
      const kind = payload.kind;
      if (old && old.kind !== kind && (next.attendance.some(entry => entry.personId === old.id) || next.weighings.some(entry => entry.workerId === old.id) || next.payments.some(entry => entry.workerId === old.id))) {
        fail('A person with work or payment history cannot change between staff and casual. This protects the wage basis.');
      }
      const person: Person = {
        id: personId, workerNo, name: text(payload.name, 'Full name', true, 150), kind,
        team: team(payload.team), active: bool(payload.active, old?.active ?? true, 'Active status'),
        phone: text(payload.phone, 'Phone', false, 40), notes: text(payload.notes, 'Notes', false, 2000),
        ...(kind === 'staff' ? { staffRole: staffRoleValue(text(payload.staffRole, 'Staff role', true, 80)) } : {}),
      };
      put(next.people, person); audit(old, person); break;
    }
    case 'attendance.save': {
      const old = existing(next.attendance, payload.id, 'Attendance');
      const person = findPerson(next, payload.personId);
      const workDate = actualDate(payload.date, today, 'Work date');
      if (old && (person.kind === 'staff' || findPerson(next, old.personId).kind === 'staff') &&
          (old.personId !== person.id || old.date !== workDate)) {
        fail('Staff attendance corrections must keep the original person and date.');
      }
      // The authenticated estate date is supplied by the server in Uganda time.
      // A missed mark is locked at the same boundary as an existing one.
      if (person.kind === 'staff' && workDate !== today) {
        fail('Staff attendance is locked for this date. Only today’s attendance can be marked or corrected.');
      }
      if (person.kind === 'staff' && !person.active && !old) {
        fail('Cannot add attendance for inactive staff. Only existing marks can be corrected.');
      }
      // Same-day staff attendance remains independent of casual payroll.
      if (person.kind === 'casual') assertUnlocked(next, workDate);
      if (old && findPerson(next, old.personId).kind === 'casual') assertUnlocked(next, old.date);
      const workTeam = team(payload.team);
      const oldPerson = old ? findPerson(next, old.personId) : undefined;
      if (isWeeklyPlucker(person) || (oldPerson && isWeeklyPlucker(oldPerson)) || (next.weeklyPluckerStart && ((person.kind === 'casual' && workDate >= next.weeklyPluckerStart && (person.team === 'tea_pluckers' || workTeam === 'tea_pluckers')) || (old && oldPerson?.kind === 'casual' && old.date >= next.weeklyPluckerStart && (oldPerson.team === 'tea_pluckers' || old.team === 'tea_pluckers'))))) fail('Use the weekly plucker register to enter daily kilograms.');
      if (person.recruitmentWeek || oldPerson?.recruitmentWeek || (next.weeklyCasualStart && ((person.kind === 'casual' && workDate >= next.weeklyCasualStart && (isDailyTeam(person.team) || isDailyTeam(workTeam))) || (old && oldPerson?.kind === 'casual' && old.date >= next.weeklyCasualStart && isDailyTeam(old.team))))) fail('Use the weekly casual register for day-paid casual attendance. Its daily cutoff cannot be bypassed.');
      if ((next.weeklyCasualStart || next.weeklyPluckerStart) && (person.kind === 'casual' || oldPerson?.kind === 'casual')) fail('Historical casual attendance is read-only. Use the weekly casual or plucker register for current work.');
      if (!STATUSES.includes(payload.status as AttendanceStatus)) fail('Choose a valid attendance status.');
      const status = payload.status as AttendanceStatus;
      if (person.kind === 'staff' && !(isSunday(workDate) ? status === 'off' : status === 'present' || status === 'absent')) {
        fail('Staff attendance can only be marked Present or Absent (Sunday is Off duty).');
      }
      if (person.kind === 'casual' && status === 'official') fail('Official-duty status is for estate staff; record a casual worker’s actual worked day.');
      if (isSunday(workDate) && status !== 'off') fail('Sunday is the estate’s day off. Sunday attendance must be Off duty.');
      if (next.attendance.some(entry => entry.id !== old?.id && entry.personId === person.id && entry.date === workDate)) fail('Attendance for this person and date already exists. Edit the existing record.');
      const hasWeight = next.weighings.some(entry => entry.workerId === person.id && entry.date === workDate && entry.kg > 0);
      if (hasWeight && (workTeam !== 'tea_pluckers' || status !== 'present')) fail('Positive plucked kilograms require Present attendance in Tea pluckers on the same date.');
      if (old && (old.personId !== person.id || old.date !== workDate) && next.weighings.some(entry => entry.workerId === old.personId && entry.date === old.date && entry.kg > 0)) {
        fail('Attendance linked to plucked kilograms cannot move to another person or date. Correct the source records together.');
      }
      const entry: Attendance = { id: old?.id ?? id('attendance'), personId: person.id, date: workDate, team: workTeam, status, source: text(payload.source, 'Source book/page', true, 250), notes: text(payload.notes, 'Notes', false, 2000) };
      put(next.attendance, entry); audit(old, entry); break;
    }
    case 'weighing.save': {
      const old = existing(next.weighings, payload.id, 'Weighing');
      const person = findPerson(next, payload.workerId);
      const previousWorker = old ? findPerson(next, old.workerId) : undefined;
      if (isWeeklyPlucker(person) || (previousWorker && isWeeklyPlucker(previousWorker)) || (next.weeklyPluckerStart && (String(payload.date) >= next.weeklyPluckerStart || (old && old.date >= next.weeklyPluckerStart)))) fail('Use the weekly plucker register to enter daily kilograms.');
      if (person.recruitmentWeek || (next.weeklyCasualStart && person.kind === 'casual' && isDailyTeam(person.team) && String(payload.date) >= next.weeklyCasualStart)) fail('Day-paid weekly casual workers cannot be used for plucker weighings.');
      if (next.weeklyPluckerStart) fail('Historical plucker records are read-only. Use the weekly plucker register for current work.');
      if (person.kind !== 'casual') fail('Tea plucking wages belong to casual workers, not staff attendance.');
      const workDate = actualDate(payload.date, today, 'Work date');
      if (isSunday(workDate)) fail('Tea plucking is recorded Monday to Saturday; Sunday is off.');
      assertUnlocked(next, workDate); if (old) assertUnlocked(next, old.date);
      const kg = numeric(payload.kg, 'Plucked kilograms');
      const round = text(payload.round, 'Weighing round', true, 80);
      if (next.weighings.some(entry => entry.id !== old?.id && entry.workerId === person.id && entry.date === workDate && entry.round.toLocaleLowerCase() === round.toLocaleLowerCase())) fail('That weighing round is already recorded for this worker and date.');
      const attendance = next.attendance.find(entry => entry.personId === person.id && entry.date === workDate);
      if (kg > 0 && attendance && (attendance.team !== 'tea_pluckers' || attendance.status !== 'present')) fail('This weighing conflicts with the worker’s attendance. Correct attendance before recording positive kilograms.');
      if (old) {
        const allocated = next.deliveries.reduce((sum, delivery) => sum + delivery.allocations.filter(a => a.weighingId === old.id).reduce((total, a) => total + scaled(a.kg), 0n), 0n);
        if (allocated > scaled(kg)) fail('Plucked kilograms cannot be reduced below kilograms already dispatched. Correct the delivery allocations first.');
        if (next.deliveries.some(delivery => delivery.allocations.some(a => a.weighingId === old.id) && delivery.date < workDate)) fail('A weighing cannot be dated after its linked dispatch.');
      }
      const entry: Weighing = { id: old?.id ?? id('weighing'), workerId: person.id, date: workDate, round, kg, block: text(payload.block, 'Block', false, 120), source: text(payload.source, 'Source book/page', true, 250) };
      put(next.weighings, entry); audit(old, entry); break;
    }
    case 'weighing.delete': {
      const old = existing(next.weighings, payload.id, 'Weighing'); if (!old) fail('Select a weighing to delete.');
      if (isWeeklyPlucker(findPerson(next, old.workerId))) fail('Correct daily totals in the weekly plucker register. Enter an explicit zero when no leaf was plucked.');
      if (next.weeklyPluckerStart) fail('Historical plucker records are read-only.');
      const reason = text(payload.reason, 'Correction reason', true, 2000);
      assertUnlocked(next, old.date);
      if (next.deliveries.some(delivery => delivery.allocations.some(a => a.weighingId === old.id))) fail('This weighing has dispatched kilograms. Correct the delivery allocations before deleting it.');
      next.weighings = next.weighings.filter(entry => entry.id !== old.id); audit(old, null, { reason }); break;
    }
    case 'delivery.save': {
      const old = existing(next.deliveries, payload.id, 'Delivery');
      if (old && next.dailyPluckingReports.some(r=>r.deliveryId===old.id)) fail('Field weight from a final daily report is locked.');
      if (next.weeklyPluckerStart) fail('Manual dispatch editing is disabled. Create the final daily leaf report; earlier deliveries remain read-only.');
      const deliveryId = old?.id ?? id('delivery');
      const code = text(payload.code, 'Delivery reference', true, 80);
      assertUnique(next.deliveries, deliveryId, code, d => d.code, 'Delivery reference');
      const dispatchDate = actualDate(payload.date, today, 'Dispatch date');
      if (next.dailyPluckingReports.some(r=>r.date===dispatchDate)) fail('A final daily report already supplies this date’s delivery.');
      const seen = new Set<string>();
      const allocations = array(payload.allocations, 'Weighing allocations').map(value => {
        const a = object(value, 'Weighing allocation'); const weighingId = text(a.weighingId, 'Weighing ID');
        if (seen.has(weighingId)) fail('A delivery cannot repeat the same weighing allocation.'); seen.add(weighingId);
        const weighing = next.weighings.find(entry => entry.id === weighingId); if (!weighing) fail('A selected weighing does not exist.');
        if (weighing.date > dispatchDate) fail('Dispatch cannot occur before the leaf was weighed in the field.');
        if (isWeeklyPlucker(findPerson(next,weighing.workerId))) fail('Create the final daily leaf report in the plucker register instead of manually allocating weekly plucker weights.');
        const kg = numeric(a.kg, 'Allocated kilograms', 3, true);
        const used = next.deliveries.filter(d => d.id !== deliveryId).reduce((sum, d) => sum + d.allocations.filter(item => item.weighingId === weighingId).reduce((total, item) => total + scaled(item.kg), 0n), 0n);
        if (used + scaled(kg) > scaled(weighing.kg)) fail('This allocation exceeds the weighing’s undispatched kilograms.');
        return { weighingId, kg };
      });
      if (!allocations.length) fail('A delivery needs at least one positive field weighing allocation.');
      const entry: Delivery = { id: deliveryId, code, date: dispatchDate, factory: text(payload.factory, 'Factory', true, 150), transporter: text(payload.transporter, 'Transporter', false, 150), vehicle: text(payload.vehicle, 'Vehicle', false, 80), allocations, notes: text(payload.notes, 'Notes', false, 2000) };
      const covered = next.receipts.reduce((sum, receipt) => sum + receipt.coverage.filter(c => c.deliveryId === deliveryId).reduce((total, c) => total + scaled(c.fieldKg), 0n), 0n);
      if (covered > scaled(deliveryFieldKg(entry))) fail('The delivery cannot be reduced below the field kilograms already matched to factory receipts.');
      if (next.receipts.some(receipt => receipt.coverage.some(c => c.deliveryId === deliveryId) && receipt.date < dispatchDate)) fail('Dispatch cannot be dated after its factory receipt.');
      put(next.deliveries, entry); audit(old, entry); break;
    }
    case 'receipt.save': {
      const old = existing(next.receipts, payload.id, 'Factory receipt');
      if (old && old.coverage.some(c=>next.dailyPluckingReports!.some(r=>r.deliveryId===c.deliveryId))) fail('A submitted daily factory receipt is locked.');
      const receiptId = old?.id ?? id('receipt');
      const number = text(payload.number, 'Factory receipt number', true, 100);
      assertUnique(next.receipts, receiptId, number, r => r.number, 'Factory receipt number');
      const receiptDate = actualDate(payload.date, today, 'Factory receipt date');
      const receivedDate = actualDate(payload.receivedDate, today, 'Receipt received date');
      if (receivedDate < receiptDate) fail('A receipt cannot be returned to the estate before its factory date.');
      const factoryKg = numeric(payload.factoryKg, 'Factory kilograms');
      const billableKg = payload.billableKg === null || payload.billableKg === undefined || payload.billableKg === '' ? null : numeric(payload.billableKg, 'Billable kilograms');
      if (billableKg !== null && scaled(billableKg) > scaled(factoryKg)) fail('Billable kilograms cannot exceed the measured factory kilograms.');
      const seen = new Set<string>(), factories = new Set<string>();
      const coverage = array(payload.coverage, 'Receipt coverage').map(value => {
        const c = object(value, 'Receipt coverage'); const deliveryId = text(c.deliveryId, 'Delivery ID');
        if (seen.has(deliveryId)) fail('A receipt cannot repeat the same delivery.'); seen.add(deliveryId);
        const delivery = next.deliveries.find(entry => entry.id === deliveryId); if (!delivery) fail('A selected delivery does not exist.');
        if (delivery.date > receiptDate) fail('A factory receipt cannot predate its delivery.');
        factories.add(delivery.factory.toLocaleLowerCase());
        const fieldKg = numeric(c.fieldKg, 'Matched field kilograms', 3, true);
        const used = next.receipts.filter(r => r.id !== receiptId).reduce((sum, r) => sum + r.coverage.filter(item => item.deliveryId === deliveryId).reduce((total, item) => total + scaled(item.fieldKg), 0n), 0n);
        if (used + scaled(fieldKg) > scaled(deliveryFieldKg(delivery))) fail('Receipt coverage exceeds this delivery’s unmatched field kilograms.');
        return { deliveryId, fieldKg };
      });
      if (!coverage.length) fail('Match the factory receipt to at least one delivery.');
      const daily = coverage.map(c=>next.dailyPluckingReports!.find(r=>r.deliveryId===c.deliveryId)).filter(r=>r!==undefined);
      if (daily.length) {
        const report=daily[0];
        if (old || coverage.length!==1 || daily.length!==1 || scaled(coverage[0].fieldKg)!==scaled(report.totalKg)) fail('A daily factory receipt must cover the complete original daily field figure, without splitting or editing it.');
        if (clock.today<=report.date || receivedDate<=report.date || receivedDate>clock.today || receiptDate>clock.today) fail('Record the factory receipt from the following day onward, against the original delivery date.');
      }
      if (factories.size > 1) fail('One factory receipt cannot cover deliveries to different factories.');
      const entry: FactoryReceipt = { id: receiptId, number, date: receiptDate, receivedDate, factoryKg, billableKg, coverage, attachmentId: text(payload.attachmentId, 'Attachment ID', false, 250) || undefined, notes: text(payload.notes, 'Notes', false, 2000) };
      const linkedSales = next.sales.filter(sale => !sale.voided && sale.receiptId === receiptId);
      if (linkedSales.length > 1) fail('This factory receipt is linked to more than one sale. Resolve the duplicate sales before changing it.');
      if (linkedSales.length && billableKg === null) fail('A linked sale requires confirmed billable kilograms. Keep the agreed weight on this receipt.');
      if (linkedSales.some(sale => sale.date < receiptDate)) fail('The factory receipt cannot be dated after the linked sale.');
      if (billableKg !== null && linkedSales.some(sale => sale.unit.toLocaleLowerCase() !== 'kg' || scaled(sale.quantity) !== scaled(billableKg))) {
        fail('The revised billable kilograms conflict with the linked sale. Correct the sale or record a separate documented settlement before changing the receipt.');
      }
      put(next.receipts, entry); audit(old, entry); break;
    }
    case 'rate.save': {
      const workTeam = team(payload.team);
      const effectiveFrom = date(payload.effectiveFrom, 'Rate effective date');
      const amount = numeric(payload.amount, 'Wage rate');
      if (amount < MIN_WAGE_RATE) fail('Enter a wage rate of at least UGX ' + MIN_WAGE_RATE + '.');
      const reason = text(payload.reason, 'Rate change reason', true, 2000);
      const old = rateFor(next, workTeam, effectiveFrom);
      if (old?.effectiveFrom === effectiveFrom && old.amount === amount)
        fail('This rate is already set for this team and effective date.');
      const entry: WageRate = { id: id('rate'), team: workTeam, amount, effectiveFrom, reason, createdAt: now, createdBy: actorId, createdByName: actorName };
      next.rates.push(entry); audit(old, entry); break;
    }
    case 'forecast.save':
    case 'forecast.approve':
      fail('The old Friday funding worksheet has been retired. Use Pay requisition.');
    case 'requisition.submit': {
      const start=weekDate(payload.weekStart),week=mutableWeek(next,start);
      if(start !== currentWorkWeek(clockTime))fail('Prepare funding requests in the current working week. Older records remain in their original week.');
      if (week.calendar && !requisitionWindow(start, clockTime, week.calendar)) fail('Send on the previous working morning before noon Uganda time. Check the work calendar.');
      if (!requisitionWindow(start, clockTime)) fail('Send before noon Uganda time, Monday to Friday, for payment the next day.');
      const paymentDate = date(payload.paymentDate, 'Payment date');
      if (week.calendar && paymentDate !== calendarSchedule(start, week.calendar).paymentDate) fail('Use the payment date on the work calendar.');
      if (!week.calendar && paymentDate !== addDays(clock.today, 1)) fail('Payment must be tomorrow, in the same Monday–Saturday week.');
      const plan: PaymentPlan = {
        paymentDate,
        requestLeafKg: payload.requestLeafKg === undefined ? undefined : numeric(payload.requestLeafKg, 'Request day green leaf'),
        paymentLeafKg: payload.paymentLeafKg === undefined ? undefined : numeric(payload.paymentLeafKg, 'Payment day green leaf'),
      };
      const expenseIds=array(payload.expenseIds ?? [],'Expense selection').map(e=>text(e,'Expense ID'));
      const reasons=object(payload.reasons||{},'Earlier-week explanations');
      const carry=Object.fromEntries(Object.entries(reasons).map(([key,value])=>[key,text(value,'Carry-forward explanation',false,500)]));
      const {snapshot,issues}=previewRequisition(next,start,clock.today,expenseIds,carry,clockTime,plan);
      if(issues.length)fail(issues.join(' '));
      const req:PayRequisition={...snapshot,id:id('requisition'),submittedAt:now,submittedBy:actorId,submittedByName:actorName};
      if(week.requisition)(week.requisitions??=[]).push(week.requisition);
      week.requisition=req;audit(null,req,{weekStart:start});break;
    }
    case 'requisition.approve':
    case 'requisition.sendDirector':
    case 'requisition.return':
    case 'requisition.cancel': {
      const start=weekDate(payload.weekStart),week=mutableWeek(next,start);
      const req=requisitionById(week,text(payload.id,'Requisition ID'));
      if(!req)fail('Select an existing requisition.');
      if(req.cancelledAt||req.returnedAt)fail('This requisition is closed or returned and remains read-only.');
      if(req.directorSubmittedAt)fail('This requisition has already been submitted to the director and is permanently locked.');
      if(req.submittedBy===actorId)fail('An independent manager must review the clerk’s requisition.');
      const before=clone(req);
      if(action.type==='requisition.cancel') {
        if(req.approvedAt)fail('An approved requisition cannot be closed as an unapproved draft. Return it with a reason before director submission.');
        if(start>=currentWorkWeek(clockTime))fail('Only an earlier-week unapproved requisition can be closed as a draft.');
        req.cancelledAt=now;req.cancelledBy=actorId;req.cancelledByName=actorName;req.cancellationReason=text(payload.reason,'Cancellation reason',true,REQUISITION_CANCELLATION_REASON_MAX);
      } else if(action.type==='requisition.return') {
        req.returnReason=text(payload.reason,'Return reason',true,REQUISITION_CANCELLATION_REASON_MAX);
        req.returnedAt=now;req.returnedBy=actorId;req.returnedByName=actorName;
      } else {
        if(action.type==='requisition.approve'&&req.approvedAt)fail('This requisition is already approved.');
        if(week.final&&!req.approvedAt)fail('Final payroll has closed new funding approval for this week. Return or close this historical draft.');
        if(action.type==='requisition.sendDirector'&&!req.approvedAt)fail('Manager approval is required before director submission.');
        if(req.expenses.some(item=>!next.expenses.find(e=>e.id===item.expense.id)?.approvedAt))fail('Approve each selected expense before approving this requisition.');
        if(req.expenses.some(item=>{const current=next.expenses.find(e=>e.id===item.expense.id);return !current||!matchesRequisitionExpense(current,item.expense);}))fail('A selected expense changed after preparation. Return this requisition to the clerk for correction.');
        const duplicate=allRequisitions(next).some(other=>other.id!==req.id&&activeRequest(other)&&!requisitionExpired(other,clockTime)&& (other.approvedAt||other.directorSubmittedAt||other.weekStart===currentWorkWeek(clockTime)) && other.expenses.some(item=>req.expenses.some(claim=>claim.expense.id===item.expense.id)));
        if(duplicate)fail('An expense is already claimed by another active or approved requisition. It cannot be funded twice.');
        const conflict = invoiceConflict(next, req.expenses.map(item => item.expense));
        if (conflict) fail(duplicateInvoiceMessage(conflict));
        if (req.paymentDate) {
          verifyMorningRequest(next, req, clockTime);
        } else if(req.wageLines){
          const previous=requisitionsForWeek(week).filter(other=>other.id!==req.id&&activeRequest(other));
          const claimed=new Set(previous.flatMap(other=>other.wageLines||[]).map(l=>`${l.workerId}|${l.team}|${l.date}`));
          if(req.wageLines.some(l=>claimed.has(`${l.workerId}|${l.team}|${l.date}`)))fail('A worker-day was already requested in another requisition.');
          const latest=requisitionWork(next,start,req.cutoffDate||addDays(start,4),clockTime);
          const eligible=latest.lines.filter(l=>!claimed.has(`${l.workerId}|${l.team}|${l.date}`));
          if(latest.issues.length||JSON.stringify(eligible)!==JSON.stringify(req.wageLines))fail('Work records or wage rates changed since this request was prepared. Return it to the clerk for a corrected request.');
        }
        if(action.type==='requisition.approve') {req.approvedAt=now;req.approvedBy=actorId;req.approvedByName=actorName;}
        else {req.directorSubmittedAt=now;req.directorSubmittedBy=actorId;req.directorSubmittedByEmail=actor.email.toLowerCase();req.directorSubmittedByName=actorName;}
      }
      audit(before,req,{weekStart:start});break;
    }
    case 'payroll.approve': {
      const start = weekDate(payload.weekStart); const week = mutableWeek(next, start);
      if (week.final) fail('This payroll is already approved. Reopen an unpaid payroll before approving a revision.');
      const end = payrollEndDate(next, week);
      if (week.calendar && !week.calendar.days.includes('work')) fail('There are no working days on this calendar.');
      if (today < end) fail(end === addDays(start, 5) ? 'Final payroll must include actual Saturday work and can only be approved on or after Saturday.' : `Final payroll must include actual work through payment day, ${end}.`);
      if (next.weeklyCasualStart && start >= next.weeklyCasualStart && clock.today === end && clock.minutes < ATTENDANCE_CUTOFF) fail('Wait until payment day attendance closes at 08:00 and actual work is complete before final approval.');
      const rows = draftPayroll(next, start, today);
      if (!rows.length) fail('Record actual work or confirmed attendance before approving payroll.');
      if (rows.some(row => row.missingDays > 0)) fail(!week.calendar && end === addDays(start, 5)
        ? 'Confirm all six Monday–Saturday entries for each included worker. Blank days are pending, not zero.'
        : 'Confirm all work days through payment day for each worker. Blank days are pending, not zero.');
      requireDailyLeafReports(next, start, weekDates(start).indexOf(end) + 1);
      for (const row of rows) {
        const issue = row.daily.find(day => day.status === 'rate_needed');
        if (!issue) continue;
        if (issue.rate !== null) fail('Wages round to zero for ' + row.workerNo + ' on ' + issue.date + '. Check the quantity and wage rate.');
        fail('Set the missing work-date wage rates before final payroll approval. Check ' + row.workerNo + ' on ' + issue.date + '.');
      }
      const final: FinalPayroll = { id: id('payroll'), approvedAt: now, approvedBy: actorId, paymentDate: end, rows: clone(rows), total: sumMoney(rows.map(row => row.gross)) };
      week.final = final; audit(null, final, { weekStart: start }); break;
    }
    case 'requisition.supplement': {
      const start = weekDate(payload.weekStart), week = mutableWeek(next, start);
      const basis = payrollSupplement(next, week);
      if (!basis || !week.final) fail('Approve actual payroll against a released pay requisition first.');
      const cutoffDate = payrollEndDate(next, week);
      if (clock.today < cutoffDate) fail('Supplementary payroll funding opens on payment day.');
      if (!basis.amount) fail('There is no additional wage shortfall to request. Check existing funding.');
      if (payload.payrollId !== basis.payrollId || payload.amount !== basis.amount)
        fail('Payroll or funding has changed. Review the latest reconciliation before sending.');
      const request: PayRequisition = {
        id: id('requisition'), weekStart: start, cutoffDate, kind: 'supplementary', payrollSupplement: basis,
        // Funding only. No second claim for the same work, estimates or invoices.
        days: [], wageLines: [], leafEstimates: [], casualEstimates: [], expenses: [], staff: [],
        actualCasual: 0, actualLeaf: 0, estimatedLeaf: 0, estimatedCasual: 0, wages: 0,
        wageCashHeld: 0, expenseTotal: 0, wageRequest: basis.amount, total: basis.amount,
        submittedAt: now, submittedBy: actorId, submittedByName: actorName,
        approvedAt: now, approvedBy: actorId, approvedByName: actorName,
        directorSubmittedAt: now, directorSubmittedBy: actorId, directorSubmittedByEmail: actor.email.toLowerCase(), directorSubmittedByName: actorName,
      };
      if (week.requisition) (week.requisitions ??= []).push(week.requisition);
      week.requisition = request;
      audit(null, request, { weekStart: start, payrollId: basis.payrollId, originalId: basis.originalId });
      break;
    }
    case 'payroll.reopen': {
      const start = weekDate(payload.weekStart); const week = mutableWeek(next, start);
      const reason = text(payload.reason, 'Reopening reason', true, 2000);
      if (!week.final) fail('There is no final payroll approval to reopen.');
      if (next.payments.some(payment => payment.weekStart === start)) fail('This payroll has cash payments and cannot be reopened. Paid history must remain unchanged.');
      if (requisitionsForWeek(week).some(r => r.payrollSupplement?.payrollId === week.final!.id))
        fail('A supplementary request has already been sent against this approved payroll.');
      const before = clone(week.final); week.finalHistory.push(before); week.final = null; audit(before, null, { weekStart: start, reason }); break;
    }
    case 'transfer.send': {
      const start = weekDate(payload.weekStart), week = mutableWeek(next, start);
      const amount = numeric(payload.amount, 'Amount sent', 0, true);
      const wages = numeric(payload.wages, 'Wage portion', 0);
      let receiver: Pick<MobileTransfer, 'managerId' | 'managerName' | 'managerEmail' | 'requestId'>;
      let note: string;
      let releasedAt: string | undefined;
      if (payload.direct === true) {
        if (payload.requestId) fail('Choose either a requisition or a direct transfer.');
        note = text(payload.note, 'Transaction note', true, 500);
        const email = text(payload.managerEmail, 'Receiving manager').toLowerCase();
        const member = receivingManagers(next).find(m => m.email === email);
        if (!member || member.email === actor.email.toLowerCase() || member.authUserId === actorId)
          fail('Choose an active receiving manager other than the director.');
        if (wages > amount) fail('The wage portion exceeds the transfer amount.');
        receiver = { managerId: member.authUserId || email, managerName: member.name, managerEmail: email };
      } else {
        const request = requisitionById(week, text(payload.requestId, 'Requisition'));
        if (!request?.approvedAt || !request.directorSubmittedAt || !request.directorSubmittedBy || !activeRequest(request))
          fail('Select an approved requisition sent to the director.');
        if (request.directorSubmittedBy === actorId) fail('The sender and receiving manager must be different people.');
        if (amount > wages) {
          const conflict = invoiceConflict(next, request.expenses.map(item => item.expense));
          if (conflict) fail(duplicateInvoiceMessage(conflict));
        }
        const { remaining, wageRoom, expenseRoom } = transferRoom(next, week, request);
        if (amount > remaining) fail('This exceeds the unfunded requisition balance. Check existing wage funds and pending transfers.');
        if (wages > amount || wages > wageRoom || amount - wages > expenseRoom) fail('Check the remaining wage and expense amounts on this request.');
        note = text(payload.note, 'Reason for partial funding', amount < remaining, 500);
        releasedAt = request.directorSubmittedAt;
        const original = activeRecipient(next, request.directorSubmittedBy, request.directorSubmittedByEmail);
        if (original) {
          receiver = { requestId: request.id, managerId: request.directorSubmittedBy,
            managerEmail: original.email.toLowerCase(), managerName: original.name };
        } else {
          const replacement = receivingManagers(next).find(m => m.email.toLowerCase() === payload.managerEmail);
          if (!replacement || replacement.authUserId === actorId || replacement.email === actor.email)
            fail('Select an active replacement manager. The original receiving account is inactive or unverified.');
          note = text(payload.note, 'Reason and evidence for changing the receiving manager', true, 500);
          receiver = { requestId: request.id, managerId: replacement.authUserId || replacement.email.toLowerCase(),
            managerEmail: replacement.email.toLowerCase(), managerName: replacement.name };
        }
      }
      const network = payload.network;
      if (network !== 'MTN' && network !== 'Airtel') fail('Choose MTN or Airtel.');
      // Previously saved clients report only the principal. Never invent an
      // extra payment for a transfer already made without an allowance.
      const quote = withdrawalQuote(network, amount, payload.withdrawals === undefined ? [] :
        array(payload.withdrawals, 'Planned withdrawals').map(v => numeric(v, 'Cash withdrawal', 0, true)));
      if ((payload.withdrawals !== undefined || payload.totalSent !== undefined) && payload.totalSent !== quote.total)
        fail('The total including withdrawal charges changed. Review the amount before recording the transfer.');
      const phone = text(payload.phone, 'Manager’s Mobile Money number').replace(/[\s()-]/g, '').replace(/^\+?256/, '0');
      if (!/^07\d{8}$/.test(phone)) fail('Enter the manager’s Uganda mobile number, for example 07XX XXX XXX.');
      const reference = text(payload.reference, 'Mobile Money transaction ID', true, 80).toUpperCase();
      if (!/^[A-Z0-9-]+$/.test(reference) || !transactionKey(reference)) fail('Enter the transaction ID from the transfer message.');
      if (transferReferenceUsed(next, reference) || next.cash.some(c => transactionKey(c.reference) === transactionKey(reference)))
        fail('This transaction ID is already recorded.');
      const local = text(payload.sentAt, 'Time sent');
      if (!/^\d{4}-\d\d-\d\dT([01]\d|2[0-3]):[0-5]\d$/.test(local)) fail('Enter the transfer date and time in Uganda time.');
      date(local.slice(0, 10), 'Transfer date');
      const instant = new Date(local + ':00+03:00');
      if (instant > clockTime) fail('Transfer time cannot be in the future.');
      if (releasedAt && instant.getTime() + 59999 < Date.parse(releasedAt)) fail('Transfer time must be after manager submission.');
      const attachmentId = text(payload.attachmentId, 'Transfer evidence', false, 80);
      const transfer: MobileTransfer = {
        id: id('transfer'), ...receiver, amount, wages, network, phone, reference,
        ...(payload.withdrawals !== undefined && { withdrawal: quote.withdrawal }),
        sentAt: instant.toISOString(), recordedAt: now, sentBy: actorId, sentByName: actorName,
        ...(note && { note }), ...(attachmentId && { attachmentId }),
      };
      (week.transfers ??= []).push(transfer);
      audit(null, transfer, { weekStart: start }); break;
    }
    case 'transfer.reassign':
    case 'transfer.acknowledge':
    case 'transfer.resolve':
    case 'transfer.withdraw': {
      const start = weekDate(payload.weekStart), week = mutableWeek(next, start);
      const transferId = text(payload.transferId, 'Transfer ID');
      const transfer = week.transfers?.find(t => t.id === transferId);
      if (!transfer) fail('Choose an existing transfer in this payroll week.');
      const before = clone(transfer);
      if (action.type === 'transfer.withdraw') {
        const amount = numeric(payload.amount, 'Wage cash withdrawn', 0, true);
        if (!transfer.confirmation || amount > mobileWages(next, week).available(transfer))
          fail('Withdraw only the confirmed wage balance still held in Mobile Money.');
        const cashDate = actualDate(payload.date, clock.today, 'Withdrawal date');
        if (cashDate < casualClock(new Date(transfer.sentAt)).today) fail('Withdrawal cannot precede the transfer.');
        const reference = text(payload.reference, 'Withdrawal transaction ID', true, 80).toUpperCase();
        if (!/^[A-Z0-9-]+$/.test(reference) || !transactionKey(reference)) fail('Enter the withdrawal transaction ID.');
        if (transferReferenceUsed(next, reference) || next.cash.some(c => transactionKey(c.reference) === transactionKey(reference)))
          fail('This transaction ID is already recorded.');
        const entry: CashMovement = { id: id('cash'), weekStart: start, transferId, type: 'receipt', amount,
          date: cashDate, managerId: manager(next, payload.managerId).id, recordedBy: actorId, reference };
        next.cash.push(entry); assertCashTimeline(next, start);
        audit(null, entry, { weekStart: start, transferId }); break;
      }
      if (transfer.confirmation) fail('This acknowledgement is final.');
      const identity = { at: now, by: actorId, name: actorName };
      if (action.type === 'transfer.reassign') {
        if (activeRecipient(next, transfer.managerId, transfer.managerEmail))
          fail('This transfer already has an active manager.');
        const replacement = receivingManagers(next).find(m => m.email.toLowerCase() === payload.managerEmail);
        if (!replacement || replacement.authUserId === actorId || replacement.email === actor.email)
          fail('Select an active replacement manager.');
        const note = text(payload.note, 'Evidence of custody', true, 500);
        (transfer.assignments ??= []).push({ ...identity, previousId: transfer.managerId, previousName: transfer.managerName, note });
        transfer.managerEmail = replacement.email.toLowerCase();
        transfer.managerId = replacement.authUserId || transfer.managerEmail;
        transfer.managerName = replacement.name;
        if (transfer.report) {
          (transfer.previousReports ??= []).push(transfer.report);
          delete transfer.report;
        }
      } else if (action.type === 'transfer.acknowledge') {
        if (!receivesTransfer(transfer, actor)) fail(transfer.requestId ? 'Only the manager who sent this requisition can acknowledge the transfer.' : 'Only the receiving manager can acknowledge this direct transfer.');
        const amount = numeric(payload.amount, 'Amount received', 0);
        if (amount !== totalSent(transfer)) {
          if (transfer.report) {
            if (transfer.report.amount === amount) fail('This amount has already been reported.');
            (transfer.previousReports ??= []).push(transfer.report);
          }
          const note = text(payload.note, 'Discrepancy explanation', true, 500);
          transfer.report = { ...identity, amount, note };
        } else {
          if (transfer.report) transfer.resolution = { ...identity, note: text(payload.note, 'How the discrepancy was resolved', true, 500) };
          const charge = withdrawalAllowance(transfer);
          transfer.confirmation = { ...identity, amount: transfer.amount, wages: transfer.wages,
            ...(charge && { withdrawalCharge: charge }) };
        }
      } else {
        const report = transfer.report;
        if (!activeRecipient(next,transfer.managerId,transfer.managerEmail)) fail('Verify the receiving manager and reassign confirmation first.');
        if (!report || actorId === transfer.managerId) fail('A manager discrepancy report is required before director review.');
        // Release the original reservation and validate the corrected allocation against all other transfers.
        const request = transfer.requestId && requisitionById(week, transfer.requestId);
        const { wageRoom, expenseRoom } = request ? transferRoom(next, week, request) : { wageRoom: 0, expenseRoom: 0 };
        const wages = numeric(payload.wages, 'Confirmed wage portion', 0);
        const charge = numeric(payload.withdrawalCharge ?? 0, 'Confirmed withdrawal allowance', 0);
        if (charge > withdrawalAllowance(transfer) || charge > report.amount)
          fail('Check the withdrawal allowance against the amount received and the original charges.');
        // An overpayment must be returned and evidenced before closing the
        // discrepancy. It cannot be allocated to another wage or supplier claim.
        const excess = Math.max(0, report.amount - totalSent(transfer));
        if (excess) {
          const reference = text(payload.returnReference, 'Evidence reference for the returned excess', true, 80).toUpperCase();
          const key = transactionKey(reference);
          if (!key || transferReferenceUsed(next,reference) || next.cash.some(c => transactionKey(c.reference) === key))
            fail('Use a unique reference for the returned excess.');
          transfer.excessReturn = {amount: excess, reference};
        }
        const funded = report.amount - excess - charge;
        if (funded > transfer.amount || wages > funded || wages > wageRoom + transfer.wages ||
          funded - wages > expenseRoom + transfer.amount - transfer.wages)
          fail('The corrected payment exceeds the wage or expense balance. Check the transfer with the manager.');
        transfer.resolution = { ...identity, note: text(payload.note, 'Resolution explanation', true, 500) };
        transfer.confirmation = { at: report.at, by: report.by, name: report.name, amount: funded, wages,
          ...(charge && { withdrawalCharge: charge }) };
      }
      audit(before, transfer, { weekStart: start }); break;
    }
    case 'cash.reviewReturn': {
      const start = weekDate(payload.weekStart);
      const request = getWeek(next,start).returnRequests?.find(r => r.movement.id === payload.id);
      if (!request || request.review) fail('This return is no longer awaiting approval.');
      const entry = request.movement;
      if (entry.recordedBy === actorId) fail('An independent manager must review this return.');
      const before = clone(request);
      const decision = payload.decision;
      if (decision !== 'approve' && decision !== 'reject') fail('Choose whether to approve or reject this return.');
      const note = text(payload.note, 'Return review evidence', true, 500);
      if (decision === 'approve') {
        manager(next, entry.managerId);
        if (entry.amount > cashTotals(next, start, entry.date).expected || entry.amount > cashTotals(next, start).expected)
          fail('The cash balance has changed. Reject the request and check the cash held.');
        if (transferReferenceUsed(next,entry.reference) || next.cash.some(c => c.weekStart === start &&
            c.type === 'return' && transactionKey(c.reference) === transactionKey(entry.reference)))
          fail('This return reference is already recorded.');
        next.cash.push(clone(entry));
        assertCashTimeline(next,start);
      }
      request.review = {decision,note,by:actorId,name:actorName,at:now};
      audit(before,request,{weekStart:start});
      break;
    }
    case 'cash.save': {
      const start = weekDate(payload.weekStart); const cashDate = actualDate(payload.date, today, 'Cash date');
      if (payload.type !== 'receipt' && payload.type !== 'return') fail('Choose a cash receipt or cash return.');
      const amount = numeric(payload.amount, 'Cash amount', 0, true); const cashManager = manager(next, payload.managerId);
      if (payload.type === 'return' && amount > cashTotals(next, start, cashDate).expected) fail('The cash return exceeds the cash held for this payroll week on that date.');
      const entry: CashMovement = { id: id('cash'), weekStart: start, type: payload.type, date: cashDate, amount, managerId: cashManager.id, reference: text(payload.reference, 'Cash reference', true, 250), recordedBy: actorId };
      const key = transactionKey(entry.reference);
      if (!key) fail('Enter a cash reference.');
      if (cashDate < start) {
        if (entry.type === 'return') fail('The return date cannot precede the payroll week.');
        entry.reason = text(payload.reason, 'Explanation for receiving cash before this payroll week', true, 500);
      }
      if (transferReferenceUsed(next, entry.reference))
        fail('This Mobile Money transaction is already recorded. Use the linked withdrawal in Mobile Money.');
      if (next.cash.some(c => c.weekStart === start && c.type === entry.type && transactionKey(c.reference) === key))
        fail('This cash reference is already recorded for this type of movement this week. Check the cash register before adding a separate transaction.');
      if (entry.type === 'receipt' && getWeek(next, start).transfers?.length && payload.separateReceipt !== true)
        fail('Use the linked Mobile Money withdrawal or confirm this is a separate physical cash receipt.');
      if (entry.type === 'return') {
        const week = mutableWeek(next,start);
        if (week.returnRequests?.some(r => !r.review && transactionKey(r.movement.reference) === key))
          fail('This return is already awaiting manager approval.');
        const cash = calculateCash(next,start);
        // Validate even a proposed return against already posted, later payouts.
        assertCashTimeline({...next,cash:[...next.cash,entry]},start);
        const dated = cashTotals(next,start,cashDate);
        const free = Math.min(cash.free, Math.max(0,dated.expected - (cash.owed + cash.paid - dated.paid)));
        if (amount > free) {
          if (payload.requestReview !== true) fail('This return uses cash reserved for unpaid wages. Request manager approval.');
          entry.reason = text(payload.reason, 'Reason for returning reserved wages', true, 500);
          const request = {movement:entry, requestedAt:now, requestedByName:actorName};
          (week.returnRequests ??= []).push(request);
          audit(null,request,{weekStart:start,reservedAmount:amount-free});
          break;
        }
      }
      next.cash.push(entry); assertCashTimeline(next, start); audit(null, entry); break;
    }
    case 'payment.save': {
      if (!canRecordWorkerPayment(actor)) fail('Only a clerk account without the manager role can record worker payments.');
      const start = weekDate(payload.weekStart); const week = getWeek(next, start);
      if (!week.final) fail('The manager must approve final actual payroll before wages are paid.');
      if (payload.payrollId !== week.final.id) fail('Review the current approved payroll before confirming payment.');
      if (payload.confirmed !== true) fail('Confirm that the worker actually received their full remaining wages.');
      const paymentDate = actualDate(payload.date, today, 'Payment date');
      const end = payrollEndDate(next, week);
      if (paymentDate < end) fail(end === addDays(start, 5) ? 'This weekly payout must follow the completion of Saturday work.' : 'This weekly payout must follow completion of work on the approved payment day.');
      const person = findPerson(next, payload.workerId), cashManager = manager(next, payload.managerId);
      if (person.kind !== 'casual' || !week.final.rows.some(row => row.workerId === person.id)) fail('Select a casual worker from this approved payroll.');
      const due = sumMoney(week.final.rows.filter(row => row.workerId === person.id).map(row => row.gross));
      const alreadyPaid = sumMoney(next.payments.filter(payment => payment.weekStart === start && payment.workerId === person.id).map(payment => payment.amount));
      const balance = sumMoney([due, -alreadyPaid]);
      const confirmedAmount = numeric(payload.amount, 'Payment amount', 0, true);
      if (balance <= 0 || confirmedAmount > balance) fail('The payment exceeds this worker’s remaining approved wages.');
      if (confirmedAmount !== balance) fail('Confirm the full remaining approved wages. Partial payouts cannot be created on the payments page.');
      if (balance > cashTotals(next, start, paymentDate).expected) fail('There is not enough recorded payroll cash for this payment on the selected date.');
      const entry = { id: id('payment'), weekStart: start, workerId: person.id, date: paymentDate, amount: balance, managerId: cashManager.id, acknowledgement: text(payload.acknowledgement, 'Worker payment acknowledgement', true, 1000), recordedBy: actorId };
      next.payments.push(entry); assertCashTimeline(next, start); audit(null, entry, { payrollId: week.final.id, confirmed: true }); break;
    }
    case 'count.save': {
      const start = weekDate(payload.weekStart), countDate = actualDate(payload.date, today, 'Count date');
      if (countDate < start) fail('The count date cannot precede the payroll week.');
      const cashManager = manager(next, payload.managerId), amount = numeric(payload.amount, 'Counted cash', 0);
      const expected = cashTotals(next, start, countDate).expected;
      const entry: CashCount = { id: id('count'), weekStart: start, date: countDate, amount, expected, difference: sumMoney([amount, -expected]), managerId: cashManager.id, notes: text(payload.notes, 'Explanation for the cash count difference', amount !== expected, 2000), recordedBy: actorId };
      next.counts.push(entry); audit(null, entry); break;
    }
    case 'expense.save': {
      if (!canRecordExpense(actor)) fail('Expense details can only be recorded or edited by a clerk account without the manager role.');
      const old = existing(next.expenses, payload.id, 'Expense');
      if (old && expenseDetailsLocked(next, old)) fail('Approved, previously paid or requisition-linked expense details are locked.');
      if (old && payload.expectedVersion !== (old.version ?? null)) fail('The expense changed since editing. Refresh and review the current details before saving.');
      if (!['fuel', 'transport', 'mowing', 'inputs', 'maintenance', 'other'].includes(payload.category as string)) fail('Choose a valid expense category.');
      const amount = numeric(payload.amount, 'Expense amount', 0, true), paid = old?.paid ?? 0;
      if (payload.paid !== undefined && numeric(payload.paid, 'Paid amount', 0) !== paid) fail('Record expense payments with the payment action; saving an invoice cannot change money paid.');
      if (amount < paid) fail('The expense amount cannot be reduced below payments already recorded.');
      const deliveryId = text(payload.deliveryId, 'Delivery ID', false, 250) || undefined;
      if (deliveryId && !next.deliveries.some(delivery => delivery.id === deliveryId)) fail('The linked delivery does not exist.');
      const expenseDate = actualDate(payload.date, today, 'Expense date');
      if (old) assertPreviousDraftWeek(old.date, expenseDate, clockTime, 'This expense draft');
      const entry: Expense = { id: old?.id ?? id('expense'), date: expenseDate, crop: crop(payload.crop, true), category: payload.category as Expense['category'], asset: text(payload.asset, 'Asset', false, 120), supplier: text(payload.supplier, 'Supplier/payee', true, 150), description: text(payload.description, 'Expense description', true, 1000), amount, paid, reference: text(payload.reference, 'Expense reference', false, 250), deliveryId, attachmentId: text(payload.attachmentId, 'Attachment ID', false, 250) || undefined,
        recordedAt: old ? old.recordedAt : now, recordedBy: old ? old.recordedBy : actorId, recordedByName: old ? old.recordedByName : actorName,
        updatedAt: now, updatedBy: actorId, updatedByName: actorName, version: id('expense_version') };
      // A duplicate invoice would otherwise acquire a second ID and could
      // bypass the per-invoice claim check on the next requisition.
      const key = invoiceKey(entry.supplier, entry.reference);
      if (!key) fail('Enter a receipt or voucher reference for this expense.');
      if (feedInvoiceExists(next, entry.supplier, entry.reference))
        fail('This invoice is already in Poultry feed. Approval creates its supplier expense automatically.');
      if (next.expenses.some(e => e.id !== entry.id && invoiceKey(e.supplier, e.reference) === key))
        fail('An invoice with this supplier and reference already exists. Check the expense register before entering it again.');
      put(next.expenses, entry); audit(old, entry); break;
    }
    case 'expense.approve': {
      const expense = existing(next.expenses, payload.id, 'Expense');
      if (!expense) fail('Select an expense to approve.');
      if (expense.approvedAt) fail('This expense has already been approved and is locked.');
      if (!canApproveExpense(actor, expense)) fail('A different manager account must approve the clerk’s expense.');
      if (payload.expectedVersion !== (expense.version ?? null)) fail('The expense changed since review. Refresh and review the current details before approving.');
      const conflict = invoiceConflict(next, [expense]);
      if (conflict) fail(duplicateInvoiceMessage(conflict));
      const before = clone(expense);
      expense.approvedAt = now; expense.approvedBy = actorId; expense.approvedByName = actorName;
      audit(before, expense); break;
    }
    case 'expense.pay': {
      if (!canRecordExpense(actor)) fail('Only a clerk account without the manager role can record expense payments.');
      const expense = existing(next.expenses, payload.id, 'Expense'); if (!expense) fail('Select an expense to pay.');
      if (!expense.approvedAt) fail('The manager must approve this expense before recording a payment.');
      if (expenseAwaitingRequisitionApproval(next, expense.id, clockTime)) fail('This expense is awaiting manager requisition approval.');
      const amount = numeric(payload.amount, 'Expense payment', 0, true), reference = text(payload.reference, 'Payment reference', true, 250);
      const paymentDate = actualDate(payload.date ?? today, today, 'Expense payment date');
      if (paymentDate < expense.date) fail('An expense payment cannot be dated before the expense.');
      if (amount > expense.amount - expense.paid) fail('The payment exceeds the unpaid expense balance.');
      const key = transactionKey(reference);
      if (!key) fail('Enter a supplier payment reference.');
      if (supplierPayments(next.audit).get(expense.id)?.some(p => transactionKey(p.reference) === key))
        fail('This payment reference is already recorded on this invoice. Check the supplier payments before recording another instalment.');
      const before = clone(expense);
      const request = releasedExpenseRequest(next, expense.id);
      if (request && amount !== expense.amount - expense.paid) fail('Record the full outstanding supplier payment for this requisition.');
      expense.paid = sumMoney([expense.paid, amount]);
      audit(before, expense, { amount, reference, date: paymentDate, ...(request && { requestId: request.id }) }); break;
    }
    case 'hass.price':
    case 'coffee.price': {
      const cropName=action.type==='hass.price'?'hass':'coffee';
      const prices=cropName==='hass'?next.hassPrices:next.coffeePrices;
      const product = text(payload.product,'Product or grade',true,150);
      const unit = text(payload.unit,'Unit',true,40);
      const effectiveFrom = date(payload.effectiveFrom,'Effective date');
      const price = numeric(payload.price,'Selling price',0,true);
      if (cropName==='hass' && !saleableHass(product,unit)) fail('Set a price per kilogram for a saleable Hass grade.');
      const previous = cropPrice(next,cropName,product,unit,effectiveFrom);
      if (previous?.effectiveFrom === effectiveFrom && previous.price === price) fail('This selling price is already set.');
      const entry = {id:id(cropName+'_price'),product,unit,effectiveFrom,price,sequence:prices.length+1,
        recordedBy:actorId,recordedName:actorName,recordedAt:now};
      prices.push(entry);
      audit(previous,entry);
      break;
    }
    case 'sale.review': {
      const direct=next.hassTransactions.find(t=>t.kind==='payment' && t.id===payload.id);
      const payment=direct ?? next.coffeeTransactions.find(t=>t.kind==='payment' && t.id===payload.id);
      if (!payment || (direct ? !actor.roles.includes('director') || payment.status!=='pending' || payment.recordedBy===actorId
        : !canReview(payment,actor)))
        fail(direct?'Only the director can confirm a pending Hass entry.':'Only the assigned manager can review this pending coffee entry.');
      const sale=next.sales.find(s=>s.id===payment.saleId && s.crop===(direct?'hass':'coffee') && !s.voided);
      const initial=direct?payment.hassInvoice:payment.coffeeInvoice;
      const status=direct?'hassStatus':'coffeeStatus';
      if (!sale || (initial ? sale[status]!=='pending' : !activeInvoice(sale)))
        fail('This invoice is no longer available for review.');
      const before = clone(sale);
      if (payload.decision === 'approve') {
        if (initial) {
          checkSaleStock(next,sale);
          sale[status]='approved';
          sale.approvedByName=actorName;
        }
        sale.received=sumMoney([sale.received,payment.amount || 0]);
        if (sale.received > sale.total) fail('This payment exceeds the buyer balance.');
        payment.status='approved';
      } else if (payload.decision === 'reject') {
        payment.status='rejected';
        payment.reason=text(payload.reason,'Reason for rejection',true,500);
        if (initial) {
          sale[status]='rejected';
          sale.rejectionReason=payment.reason;
        }
      } else fail('Choose whether to approve or reject this entry.');
      payment.reviewedAt=now;
      payment.reviewedBy=actorId;
      payment.reviewedName=actorName;
      if (!direct) livestockSummary(next.coffeeTransactions);
      audit(before,sale,{paymentId:payment.id,decision:payment.status,reason:payment.reason,date:payment.date,
        amount:payment.status==='approved' ? payment.amount : 0,reference:payment.reference,method:payment.method});
      break;
    }
    case 'receipt.print': {
      const serial = payload.receiptSerial;
      const sale = next.sales.find(s => activeInvoice(s) && s.id === payload.id && s.receiptSerial === serial);
      if (serial === undefined && sale) {
        if (sale.received !== payload.received) fail('This page has changed. Refresh the book.');
        audit(null, {id:sale.id, received:sale.received, reference:saleReference(sale)});
        break;
      }
      if (typeof serial !== 'number' || !Number.isSafeInteger(serial) || serial < 1) fail('Choose a numbered receipt.');
      const livestock = !sale && livestockSummary(next.livestockEntries).sales.find(row =>
        row.sale.id === payload.id && row.sale.receiptSerial === serial);
      const received = sale ? sale.received : livestock ? livestock.confirmed : undefined;
      if (received === undefined || received !== payload.received) fail('This page has changed or cannot be printed. Refresh the book.');
      audit(null, {id:payload.id, receiptSerial:serial, received, reference:pageLabel(serial)});
      break;
    }
    case 'sale.void': {
      const sale = existing(next.sales, payload.id, 'Sale');
      if (!sale || !activeInvoice(sale) || sale.received || pendingCropPayment(next,sale.id) || (!sale.coffeeStatus && !sale.hassStatus && !wasPrinted(next,sale,0)))
        fail('Only a printed or approved unpaid invoice without pending payments can be voided.');
      if (payload.stockVerified !== true) fail('Verify that the goods are still in stock before voiding.');
      const before = clone(sale);
      sale.voided = {at:now, by:actorId, name:actorName, reason:text(payload.reason,'Reason for voiding',true,500)};
      audit(before,sale);
      break;
    }
    case 'sale.save': {
      const old = existing(next.sales, payload.id, 'Sale');
      if (old?.voided || (old && wasPrinted(next,old,old.received))) fail('Printed or void invoices cannot be edited.');
      const saleCrop = crop(payload.crop) as Sale['crop'];
      if (old && (old.crop !== 'tea' || saleCrop !== 'tea')) fail('Coffee and Hass invoices cannot be edited. Reject or void the incorrect invoice first.');
      const qty = numeric(payload.quantity, 'Sale quantity', 3, true), price = numeric(payload.price, 'Unit price');
      const total = earning(qty, price), received = old?.received ?? 0;
      if (payload.received !== undefined && numeric(payload.received, 'Money received', 0) !== received) fail('Record customer collections separately; saving a sale cannot change money received.');
      if (received > 0) fail('A sale with recorded collections cannot be edited. Record additional payments separately.');
      if (total < 1) fail('The sale total must be at least UGX 1. Check the price and quantity.');
      const saleDate = actualDate(payload.date, today, 'Sale date');
      const receiptId = text(payload.receiptId, 'Factory receipt ID', false, 250) || undefined;
      const saleUnit = text(payload.unit, 'Quantity unit', true, 40);
      if (old?.receiptId && !receiptId) fail('Keep a factory receipt linked to this sale. Enter an adjustment separately.');
      if (receiptId) {
        const receipt = next.receipts.find(item => item.id === receiptId);
        if (saleCrop !== 'tea' || !receipt) fail('A linked factory receipt must exist and belong to a tea sale.');
        if (next.sales.some(sale => !sale.voided && sale.id !== old?.id && sale.receiptId === receiptId)) fail('This factory receipt already has a recorded sale. Edit that sale or record a separate documented settlement without reusing the receipt.');
        if (saleUnit.toLocaleLowerCase() !== 'kg') fail('A sale linked to a factory receipt must use kilograms (kg).');
        if (saleDate < receipt.date) fail('A linked sale cannot be dated before the factory receipt.');
        if (receipt.billableKg == null || receipt.billableKg <= 0 || receipt.billableKg > receipt.factoryKg)
          fail('Confirm the billable kilograms on the factory receipt before linking a sale.');
        if (scaled(qty) !== scaled(receipt.billableKg)) fail('The sale quantity must match the receipt’s billable kilograms. Record a different agreed settlement separately with its own reference.');
      }
      const receiptSerial = old ? old.receiptSerial : nextReceiptSerial(next);
      const reference = payload.reference === undefined && receiptSerial
        ? pageLabel(receiptSerial) : text(payload.reference, 'Sale reference');
      const buyer = text(payload.buyer, 'Buyer', true, 150);
      const key = invoiceKey(buyer, reference);
      if (!key) fail('Enter a valid sale reference.');
      if (payload.reference !== undefined && next.sales.some(s => !s.voided && (s.coffeeStatus ?? s.hassStatus) !== 'rejected' && s.id !== old?.id &&
        invoiceKey(s.buyer, s.reference) === key))
        fail('An invoice with this buyer and reference already exists. Check the sales register.');
      const entry: Sale = { id: old?.id ?? id('sale'), date: saleDate, originalDate: old?.originalDate ?? old?.date ?? saleDate,
        ...(receiptSerial && {receiptSerial, issuedBy:old?.issuedBy || actorName}),
        crop: saleCrop, buyer, product: text(payload.product, 'Product', true, 150), quantity: qty,
        buyerPhone: buyerPhone(payload.buyerPhone ?? old?.buyerPhone, saleCrop!=='tea'),
        buyerAddress: text(payload.buyerAddress ?? old?.buyerAddress, 'Buyer address', saleCrop!=='tea', 200) || undefined,
        unit: receiptId ? 'kg' : saleUnit, price, total, received, reference, receiptId };
      checkSaleStock(next, entry);
      if (saleCrop !== 'tea') {
        const rate = cropPrice(next,saleCrop,entry.product,entry.unit,saleDate);
        if (!rate || rate.price !== price || payload.priceId !== rate.id)
          fail('Use the manager’s current '+saleCrop+' price for this product and sale date.');
        if (repeatedCropSale(next,entry) && (!payload.reference || payload.distinctSale !== true))
          fail('Matching '+saleCrop+' sale already recorded. Confirm a separate sale and enter its own external reference.');
        if (saleCrop==='hass') {
          entry.hassPriceId=rate.id;
          entry.hassStatus='pending';
        } else {
          entry.coffeePriceId=rate.id;
          entry.coffeeStatus='pending';
        }
        const payment=submitCropPayment(entry,numeric(payload.amount ?? 0,'Buyer payment',0),saleDate,true);
        put(next.sales,entry);
        audit(null,entry,{payment});
      } else {
        put(next.sales, entry);
        audit(old,entry);
      }
      break;
    }
    case 'sale.collect': {
      const sale = existing(next.sales, payload.id, 'Sale'); if (!sale || !activeInvoice(sale)) fail('Select an active sale to collect.');
      const amount = numeric(payload.amount, 'Collection amount', 0, true), reference = text(payload.reference, 'Collection reference', true, 250);
      const collectionDate = actualDate(payload.date ?? today, today, 'Collection date');
      if (collectionDate < sale.date) fail('A buyer collection cannot be dated before the sale.');
      const key = transactionKey(reference);
      if (!/[\p{L}\p{N}]/u.test(key)) fail('Enter a valid payment reference.');
      if (receiptUsed(key)) fail('This payment reference is already recorded. Use a unique reference for each collection.');
      if (sale.crop !== 'tea') {
        const payment=submitCropPayment(sale,amount,collectionDate,false);
        // Only confirmation by the recipient posts a dated collection to analytics and receipts.
        audit(null,payment);
        break;
      }
      if (amount > sale.total - sale.received) fail('The collection exceeds the buyer’s remaining balance.');
      const before = clone(sale); sale.received = sumMoney([sale.received, amount]); audit(before, sale, { amount, reference, date: collectionDate }); break;
    }
    case 'production.save': {
      const old = existing(next.production, payload.id, 'Production record');
      const workDate = actualDate(payload.date, today, 'Production date');
      assertWorkDate(next, workDate);
      const entry = {
        id: old?.id ?? id('production'), date: workDate, crop: crop(payload.crop) as 'tea' | 'coffee' | 'hass',
        block: text(payload.block, 'Block', true, 120), quantity: numeric(payload.quantity, 'Production quantity', 3, true),
        unit: text(payload.unit, 'Quantity unit', true, 40), grade: text(payload.grade, 'Grade', false, 100),
        notes: text(payload.notes, 'Production notes', false, 2000),
      };
      checkProduction(next, entry);
      break;
    }
    case 'member.save': {
      if (!actor.isOwner) fail('Only the estate owner can manage accounts.');
      const email = text(payload.email, 'Member email', true, 254).toLocaleLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail('Enter a valid email address.');
      if (actor.email.toLowerCase() === email) fail('The estate owner must retain active director access.');
      const roles = array(payload.roles, 'Member roles');
      if (roles.some(role => !ROLES.includes(role as Role)) || new Set(roles).size !== roles.length) fail('Choose valid, nonduplicate member roles.');
      const active = bool(payload.active, true, 'Member active status');
      const old = next.members.find(member => member.email.toLocaleLowerCase() === email);
      if (!active && !old) fail('Select an existing account to suspend.');
      const entry: Member = !active && old ? { ...old, active:false } : {
        ...(old?.authUserId && { authUserId: old.authUserId }), email, name: text(payload.name, 'Member name', true, 150), roles: roles as Role[], active,
      };
      if (active) {
        const slot = estateRole(entry);
        entry.accessSince = old?.active ? old.accessSince : clockTime.getTime();
        if (!slot) fail('Select one account role, manager or clerk. Supervisors use paper books.');
        if (old?.active && estateRole(old) !== slot) fail('Suspend the old assignment before changing roles.');
        if (next.members.some(m => m !== old && m.active && estateRole(m) === slot))
          fail('An active ' + slot + ' already exists. Suspend that account before assigning a replacement.');
      }
      if (old) next.members[next.members.indexOf(old)] = entry; else next.members.push(entry);
      audit(old, entry); break;
    }
  }
  next.audit.push({ id: id('audit'), at: now, actor: actorName, actorId, action: action.type, detail: JSON.stringify(detail) });
  return next;
}
