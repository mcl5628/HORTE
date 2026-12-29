import type { Action, Actor, EstateState, FoodEntry, FoodEntryKind, FoodItem } from './types';
import { assertWorkDate } from './work-calendar';
import { newId } from './id';
import { casualClock } from './casual-register';
import { todayKampala } from './format';
import { assertPreviousDraftWeek, workWeekOf } from './work-weeks';

export const FOOD_ITEMS = ['beans', 'posho', 'salt'] as const;
export const FOOD_LABELS: Record<FoodItem, string> = { beans: 'Beans', posho: 'Posho', salt: 'Salt' };
export const FOOD_KIND_LABELS: Record<FoodEntryKind, string> = { opening: 'Opening stock', restock: 'Restock', usage: 'Daily usage' };

export interface FoodBalance {
  item: FoodItem; label: string; balanceKg: number; openingKg: number; restockedKg: number; usedKg: number;
  pendingInKg: number; pendingUsageKg: number; pendingCount: number; returnedCount: number;
}
export interface FoodPeriodRow {
  item: FoodItem; label: string; openingKg: number; openingAddedKg: number; restockedKg: number; usedKg: number;
  closingKg: number; restockCost: number; approvedEntries: number; pendingCount: number;
}
export interface FoodDailyUsage { date: string; beans: number; posho: number; salt: number; totalKg: number; }
export interface FoodReport {
  from: string; to: string; rows: FoodPeriodRow[]; daily: FoodDailyUsage[]; entries: FoodEntry[];
  pendingCount: number; returnedCount: number; totalUsageKg: number;
}

function fail(message: string): never { throw new Error(message); }
function text(value: unknown, label: string, required = true, max = 250): string {
  if (value === undefined || value === null) { if (required) fail(`${label} is required.`); return ''; }
  if (typeof value !== 'string') fail(`${label} must be text.`);
  const result = value.trim();
  if (required && !result) fail(`${label} is required.`);
  if (result.length > max) fail(`${label} is too long (maximum ${max} characters).`);
  return result;
}
function validDate(value: unknown, label = 'Food date'): string {
  const result = text(value, label, true, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(result) || Number(result.slice(0, 4)) < 1900) fail(`${label} must be a valid date in YYYY-MM-DD format.`);
  const parsed = new Date(`${result}T12:00:00Z`);
  if (!Number.isFinite(parsed.valueOf()) || parsed.toISOString().slice(0, 10) !== result) fail(`${label} must be a valid calendar date.`);
  return result;
}
function numeric(value: unknown, label: string, decimals: number, allowZero = false): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) fail(`${label} must be a finite number.`);
  if (value < 0 || (!allowZero && value === 0) || value > 1_000_000_000) fail(`${label} must be ${allowZero ? 'zero or greater' : 'greater than zero'} and no more than 1,000,000,000.`);
  const factor = 10 ** decimals, rounded = Math.round(value * factor);
  if (!Number.isSafeInteger(rounded) || Math.abs(value * factor - rounded) > .000001) fail(`${label} must have no more than ${decimals} decimal places.`);
  if (!allowZero && rounded === 0) fail(`${label} must be greater than zero at the recorded precision.`);
  return rounded / factor;
}
function grams(value: number): bigint { return BigInt(Math.round(numeric(value, 'Stored food quantity', 3, true) * 1000)); }
function safeNumber(value: bigint): number {
  if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < BigInt(Number.MIN_SAFE_INTEGER)) fail('The food total is too large to calculate safely.');
  return Number(value);
}
function kilos(value: bigint): number { return safeNumber(value) / 1000; }
function sumKg(entries: FoodEntry[]): number { return kilos(entries.reduce((sum, entry) => sum + grams(entry.quantityKg), 0n)); }
function netKg(entries: FoodEntry[]): number { return kilos(entries.reduce((sum, entry) => sum + (entry.kind === 'usage' ? -1n : 1n) * grams(entry.quantityKg), 0n)); }
function totalCost(entries: FoodEntry[]): number {
  return safeNumber(entries.reduce((sum, entry) => sum + BigInt(numeric(entry.totalCost ?? 0, 'Stored food cost', 0, true)), 0n));
}
function sorted(entries: FoodEntry[]): FoodEntry[] {
  const order: Record<FoodEntryKind, number> = { opening: 0, restock: 1, usage: 2 };
  return [...entries].sort((a, b) => a.date.localeCompare(b.date) || order[a.kind] - order[b.kind] || a.recordedAt.localeCompare(b.recordedAt) || a.id.localeCompare(b.id));
}

export function canRecordFood(actor: Actor): boolean {
  return actor.roles.includes('clerk') && !actor.roles.includes('manager');
}
export function canApproveFood(actor: Actor, entry: FoodEntry): boolean {
  return actor.roles.includes('manager') && entry.status === 'pending' && (entry.recordedBy !== actor.id && entry.updatedBy !== actor.id);
}

/** Pending and returned entries never change stock. All arithmetic uses whole grams. */
export function foodBalances(state: EstateState, asOf = todayKampala(), pendingFrom?: string): FoodBalance[] {
  const end = validDate(asOf, 'Balance date');
  const entries = (state.foodEntries || []).filter(entry => entry.date <= end);
  const inScope = (row: {date: string}) => !pendingFrom || row.date >= pendingFrom;
  const reports = (state.foodDailyReports || []).filter(row => row.date <= end && inScope(row));
  return FOOD_ITEMS.map(item => {
    const own = entries.filter(entry => entry.item === item);
    const approved = own.filter(entry => entry.status === 'approved');
    const pending = own.filter(entry => entry.status === 'pending' && inScope(entry));
    const pendingReports = reports.filter(row => row.status === 'pending' && row.issuedKg[item] > 0);
    const individualGrams = pending.reduce((sum, entry) => entry.kind === 'usage' ? sum + grams(entry.quantityKg) : sum, 0n);
    const combinedGrams = pendingReports.reduce((sum, row) => sum + grams(row.issuedKg[item]), 0n);
    return {
      item, label: FOOD_LABELS[item], balanceKg: netKg(approved),
      openingKg: sumKg(approved.filter(entry => entry.kind === 'opening')),
      restockedKg: sumKg(approved.filter(entry => entry.kind === 'restock')),
      usedKg: sumKg(approved.filter(entry => entry.kind === 'usage')),
      pendingInKg: sumKg(pending.filter(entry => entry.kind !== 'usage')),
      pendingUsageKg: kilos(individualGrams + combinedGrams),
      pendingCount: pending.length + pendingReports.length,
      returnedCount: own.filter(entry => entry.status === 'returned' && inScope(entry)).length
        + reports.filter(row => row.status === 'returned' && row.issuedKg[item] > 0).length,
    };
  });
}

/** Inclusive period report. Starting stock is before `from`; opening counts inside the period are separate. */
export function foodReport(state: EstateState, from: string, to: string): FoodReport {
  const start = validDate(from, 'Report start'), end = validDate(to, 'Report end');
  if (start > end) fail('Report start must be on or before report end.');
  const all = state.foodEntries || [], within = all.filter(entry => entry.date >= start && entry.date <= end);
  const reports = (state.foodDailyReports || []).filter(row => row.date >= start && row.date <= end);
  const records = [...within, ...reports];
  const entries = sorted(within.filter(entry => entry.status === 'approved'));
  const rows = FOOD_ITEMS.map(item => {
    const before = all.filter(entry => entry.item === item && entry.status === 'approved' && entry.date < start);
    const own = entries.filter(entry => entry.item === item), restocks = own.filter(entry => entry.kind === 'restock');
    return {
      item, label: FOOD_LABELS[item], openingKg: netKg(before), openingAddedKg: sumKg(own.filter(entry => entry.kind === 'opening')),
      restockedKg: sumKg(restocks), usedKg: sumKg(own.filter(entry => entry.kind === 'usage')),
      closingKg: netKg([...before, ...own]), restockCost: totalCost(restocks), approvedEntries: own.length,
      pendingCount: within.filter(entry => entry.item === item && entry.status === 'pending').length
        + reports.filter(row => row.status === 'pending' && row.issuedKg[item] > 0).length,
    };
  });
  const dailyMap = new Map<string, Record<FoodItem, bigint>>();
  for (const report of reports.filter(row => row.status === 'approved')) {
    dailyMap.set(report.date, { beans: 0n, posho: 0n, salt: 0n });
  }
  for (const entry of entries.filter(entry => entry.kind === 'usage')) {
    const day = dailyMap.get(entry.date) || { beans: 0n, posho: 0n, salt: 0n };
    day[entry.item] += grams(entry.quantityKg); dailyMap.set(entry.date, day);
  }
  const daily = [...dailyMap].sort(([a], [b]) => a.localeCompare(b)).map(([date, day]) => ({ date, beans: kilos(day.beans), posho: kilos(day.posho), salt: kilos(day.salt), totalKg: kilos(day.beans + day.posho + day.salt) }));
  return { from: start, to: end, rows, daily, entries, pendingCount: records.filter(entry => entry.status === 'pending').length, returnedCount: records.filter(entry => entry.status === 'returned').length, totalUsageKg: sumKg(entries.filter(entry => entry.kind === 'usage')) };
}

function openingConflict(entries: FoodEntry[], item: FoodItem, date: string, excludeId?: string): boolean {
  return entries.some(other => other.id !== excludeId && other.item === item && other.kind === 'opening' && other.status !== 'cancelled' &&
    (other.status === 'approved' || workWeekOf(other.date) === workWeekOf(date)));
}
/** A prior week's unapproved count does not reserve the opening slot for the new week. */
export function canCreateFoodOpening(state: EstateState, item: FoodItem, date: string, excludeId?: string): boolean {
  return !openingConflict(state.foodEntries || [], item, date, excludeId);
}
function validateOpening(entries: FoodEntry[], entry: FoodEntry): void {
  if (entry.kind !== 'opening') return;
  if (openingConflict(entries, entry.item, entry.date, entry.id)) fail(`${FOOD_LABELS[entry.item]} already has an opening stock entry approved or pending in this week. Edit the matching pending record or use Restock for new supplies.`);
  if (entries.some(other => other.id !== entry.id && other.item === entry.item && other.status === 'approved' && other.date < entry.date)) fail('Opening stock must be dated no later than the first approved food movement.');
}
function assertStockTimeline(entries: FoodEntry[], item: FoodItem): void {
  const approved = sorted(entries.filter(entry => entry.item === item && entry.status === 'approved'));
  const opening = approved.find(entry => entry.kind === 'opening');
  if (opening && approved.some(entry => entry.date < opening.date)) fail('Opening stock must be dated no later than the first approved food movement.');
  let balance = 0n;
  // With date-only source books, same-day receipts are available for that day's usage.
  for (const entry of approved) {
    balance += (entry.kind === 'usage' ? -1n : 1n) * grams(entry.quantityKg);
    if (balance < 0n) fail(`${FOOD_LABELS[item]} usage exceeds approved stock on ${entry.date}. Approve the corresponding opening stock or restock first.`);
  }
}

/** Validate every approved food ledger independently before committing a bulk issue. */
export function assertFoodStockTimelines(entries: FoodEntry[]): void {
  for (const item of FOOD_ITEMS) assertStockTimeline(entries, item);
}

function validateMovement(state: EstateState, entry: FoodEntry): void {
  if (entry.kind === 'opening') return;
  if (entry.kind === 'usage') assertWorkDate(state, entry.date);
  const key = (value?: string) => (value || '').trim().replace(/\s+/g, ' ').toLowerCase();
  const duplicate = state.foodEntries?.some(row =>
    row.id !== entry.id && row.status !== 'cancelled' && row.kind === entry.kind &&
    row.date === entry.date && row.item === entry.item && grams(row.quantityKg) === grams(entry.quantityKg) &&
    key(row.source) === key(entry.source) && (entry.kind === 'restock'
      ? key(row.supplier) === key(entry.supplier)
      : key(row.recipient) === key(entry.recipient) && key(row.meal) === key(entry.meal)));
  if (duplicate) fail(`Duplicate ${FOOD_LABELS[entry.item]} ${entry.kind} for this date and reference. Check the ledger or use the separate book line for a different transaction.`);
}

/** Applies only to a private cloned state from applyAction; the caller supplies the shared audit event. */
export function applyFoodAction(state: EstateState, action: Action, actor: Actor, clockTime: Date): { before: FoodEntry | null; after: FoodEntry } {
  const entries = state.foodEntries ??= [], payload = action.payload;
  const now = clockTime.toISOString(), today = casualClock(clockTime).today;
  const actorId = text(actor.id, 'Account ID'), actorName = text(actor.name || actor.email, 'Account name');
  const entryId = text(payload.id, 'Food entry ID', false);
  const old = entryId ? entries.find(entry => entry.id === entryId) : undefined;
  if (entryId && !old) fail('Food entry was not found. Refresh and review the current records.');
  const before = old ? structuredClone(old) : null;

  if (action.type === 'food.save') {
    if (!canRecordFood(actor)) fail('Food details can only be recorded or edited by a clerk account without the manager role.');
    if (old && (old.status === 'approved' || old.status === 'cancelled')) fail('Approved or cancelled food entries are locked.');
    if (old && payload.expectedVersion !== old.version) fail('The food entry changed since editing. Refresh and review before saving.');
    if (!FOOD_ITEMS.includes(payload.item as FoodItem)) fail('Choose beans, posho or salt.');
    if (!['opening', 'restock', 'usage'].includes(payload.kind as string)) fail('Choose opening stock, restock or daily usage.');
    const item = payload.item as FoodItem, kind = payload.kind as FoodEntryKind, date = validDate(payload.date);
    if (kind === 'usage' || old?.kind === 'usage') {
      // Allow corrections to existing kitchen book lines without creating or moving issues.
      if (old?.kind !== 'usage' || kind !== old.kind || old.date !== date || old.item !== item || old.reportId) {
        fail('Use the consolidated food report for daily usage. Existing individual issues must keep their date and food.');
      }
      if (state.foodDailyReports?.some(report => report.date === date && report.status !== 'cancelled')) {
        fail('This day already has a consolidated food report.');
      }
    }
    if (date > today) fail('Food entries cannot be dated in the future.');
    if (old) assertPreviousDraftWeek(old.date, date, clockTime, 'This food draft');
    const entry: FoodEntry = {
      id: old?.id || `food_${newId()}`, item, kind, date,
      quantityKg: numeric(payload.quantityKg, 'Food quantity (kg)', 3, kind === 'opening'),
      source: text(payload.source, 'Source book or voucher reference'), notes: text(payload.notes, 'Food notes', false, 2000) || undefined,
      supplier: kind === 'restock' ? text(payload.supplier, 'Supplier', false, 150) || undefined : undefined,
      recipient: kind === 'usage' ? text(payload.recipient, 'Issued to', false, 150) || undefined : undefined,
      meal: kind === 'usage' ? text(payload.meal, 'Meal or purpose', false, 150) || undefined : undefined,
      peopleServed: kind === 'usage' && payload.peopleServed !== undefined && payload.peopleServed !== null ? numeric(payload.peopleServed, 'People served', 0, true) : undefined,
      totalCost: kind === 'restock' && payload.totalCost !== undefined && payload.totalCost !== null ? numeric(payload.totalCost, 'Total food cost (UGX)', 0, true) : undefined,
      status: 'pending', version: `food_version_${newId()}`,
      recordedAt: old?.recordedAt || now, recordedBy: old?.recordedBy || actorId, recordedByName: old?.recordedByName || actorName,
      ...(old ? { updatedAt: now, updatedBy: actorId, updatedByName: actorName, reviewNote: old.reviewNote, reviewedAt: old.reviewedAt, reviewedBy: old.reviewedBy, reviewedByName: old.reviewedByName } : {}),
    };
    validateMovement(state, entry);
    validateOpening(entries, entry);
    if (old) entries[entries.indexOf(old)] = entry; else entries.push(entry);
    return { before, after: entry };
  }

  if (!old) fail('Select a food entry to review.');
  if (old.status === 'approved' || old.status === 'cancelled') fail('Approved or cancelled food entries are locked.');
  if (payload.expectedVersion !== old.version) fail('The food entry changed since review. Refresh and review the current details.');
  if (action.type === 'food.cancel') {
    if (!canRecordFood(actor)) fail('Only a clerk account without the manager role can cancel unapproved food entries.');
    old.reviewNote = text(payload.reason, 'Cancellation reason', true, 1000);
    old.status = 'cancelled'; old.cancelledAt = now; old.cancelledBy = actorId; old.cancelledByName = actorName;
  } else if (action.type === 'food.approve' || action.type === 'food.return') {
    if (!canApproveFood(actor, old)) fail('A different manager account must review a pending food entry.');
    if (action.type === 'food.approve') {
      if (validDate(old.date) > today) fail('Food entries cannot be approved before their work date.');
      validateMovement(state, old);
      validateOpening(entries, old);
      old.status = 'approved'; old.approvedAt = now; old.approvedBy = actorId; old.approvedByName = actorName;
      assertStockTimeline(entries, old.item);
    } else {
      old.reviewNote = text(payload.reason, 'Reason for correction', true, 1000);
      old.status = 'returned'; old.reviewedAt = now; old.reviewedBy = actorId; old.reviewedByName = actorName;
    }
  } else fail('This food action is not supported.');
  old.version = `food_version_${newId()}`;
  return { before, after: old };
}
