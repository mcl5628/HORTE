import type { Action, Actor, EstateState, FoodDailyReport, FoodItem, FoodEntry } from './types';
import { FOOD_ITEMS, FOOD_LABELS, assertFoodStockTimelines, canRecordFood } from './food';
import { calculateDailyFood } from './food-calculator';
import { morningPluckerReport } from './morning-pluckers';
import { mondayOf } from './format';
import { casualClock } from './casual-register';
import { assertWorkDate } from './work-calendar';
import { newId } from './id';

function fail(message: string): never { throw new Error(message); }
function required(value: unknown, label: string, min = 1, max = 250): string {
  if (typeof value !== 'string') fail(`${label} is required.`);
  const result = value.trim();
  if (result.length < min || result.length > max) fail(`${label} must contain ${min}–${max} characters.`);
  return result;
}
function optional(value: unknown, label: string, max = 1500): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string') fail(`${label} must be text.`);
  const result = value.trim();
  if (result.length > max) fail(`${label} is too long.`);
  return result || undefined;
}
function isoDate(value: unknown): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || Number(value.slice(0, 4)) < 1900) fail('Select a valid food-report date.');
  const time = new Date(`${value}T12:00:00Z`);
  if (!Number.isFinite(time.valueOf()) || time.toISOString().slice(0, 10) !== value) fail('Select a valid food-report date.');
  return value;
}
function issuedQuantity(value: unknown, item: FoodItem): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1_000_000_000) fail(`Enter a valid ${FOOD_LABELS[item]} issue in kilograms.`);
  const grams = Math.round(value * 1000);
  if (!Number.isSafeInteger(grams) || Math.abs(value * 1000 - grams) > .000001) fail(`${FOOD_LABELS[item]} supports a maximum of three decimal places.`);
  return grams / 1000;
}
function issueQuantities(input: unknown): Record<FoodItem, number> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail('Provide the beans, posho and salt issue quantities.');
  const values = input as Record<string, unknown>;
  if (Object.keys(values).some(key => !FOOD_ITEMS.includes(key as FoodItem))) fail('The daily report can only contain beans, posho and salt.');
  return { beans: issuedQuantity(values.beans, 'beans'), posho: issuedQuantity(values.posho, 'posho'), salt: issuedQuantity(values.salt, 'salt') };
}
export function hasOtherIssue(state: EstateState, date: string, excludeReportId?: string): boolean {
  return (state.foodEntries || []).some(entry => entry.date === date && entry.kind === 'usage' && entry.status !== 'cancelled' && (!excludeReportId || entry.reportId !== excludeReportId));
}
function adjusted(issued: Record<FoodItem, number>, recommended: Record<FoodItem, number>): boolean {
  return FOOD_ITEMS.some(item => Math.round(issued[item] * 1000) !== Math.round(recommended[item] * 1000));
}
/** Compare the approved kitchen book amounts to the estimates frozen at submission. */
export function foodComparison(state: EstateState, from: string, to: string) {
  const approved = (state.foodDailyReports || []).filter(row => row.status === 'approved' && row.date >= from && row.date <= to);
  const rows = FOOD_ITEMS.map(item => {
    const expected = approved.reduce((sum, row) => sum + Math.round(row.recommendedKg[item] * 1000), 0);
    const actual = approved.reduce((sum, row) => sum + Math.round(row.issuedKg[item] * 1000), 0);
    return { item, expected: expected / 1000, actual: actual / 1000, difference: (actual - expected) / 1000 };
  });
  return { days: approved.length, rows };
}

export function canApproveFoodDailyReport(actor: Actor, report: FoodDailyReport): boolean {
  return actor.roles.includes('manager') && !actor.roles.includes('director') && report.status === 'pending' && report.recordedBy !== actor.id;
}

/** One dated, audited submission covering all three foods. Approval creates
 *  only positive ledger movements atomically; pending reports consume no stock.
 *  Report quantities are frozen when submitted, even if afternoon leaf figures
 *  become available later. This records actual food issued, not a future plan. */
export function applyFoodDailyReportAction(state: EstateState, action: Action, actor: Actor, clockTime = new Date()): { before: FoodDailyReport | null; after: FoodDailyReport } {
  const reports = state.foodDailyReports ??= [];
  const payload = action.payload;
  const now = clockTime.toISOString();
  const today = casualClock(clockTime).today;
  const id = payload.id === undefined ? undefined : required(payload.id, 'Food report ID');
  const existing = id ? reports.find(report => report.id === id) : undefined;
  if (id && !existing) fail('Daily food report not found. Refresh the page.');
  const before = existing ? structuredClone(existing) : null;

  if (action.type === 'foodReport.submit') {
    if (!canRecordFood(actor)) fail('Only a clerk account can submit the daily food report.');
    if (existing && existing.status !== 'returned') fail('Submitted or approved food reports are locked. Managers may return a report for correction.');
    if (existing && payload.expectedVersion !== existing.version) fail('The report has changed. Refresh before resubmitting.');
    const date = isoDate(payload.date);
    if (date > today) fail('A food report cannot be submitted for a future day.');
    if (existing && date !== existing.date) fail('Returned food reports must retain their original date and week.');
    if (reports.some(row => row.id !== existing?.id && row.date === date && row.status !== 'cancelled')) fail('A daily food report already exists for this date. Review that report instead.');
    if (hasOtherIssue(state, date)) fail('Food usage already exists for this date. Complete those entries first; do not submit a duplicate daily food report.');
    assertWorkDate(state, date);
    if (payload.roundPosho !== undefined && typeof payload.roundPosho !== 'boolean') fail('Select a valid posho rounding option.');
    if (payload.roundBeans !== undefined && typeof payload.roundBeans !== 'boolean') fail('Select a valid bean rounding option.');
    const estimate = calculateDailyFood(state, date, {posho: payload.roundPosho === true, beans: payload.roundBeans === true});
    if (!estimate.canPrefill) fail('Complete the pluckers’ morning attendance report before submitting the daily food report.');
    if (date === today && estimate.staffNotMarked) fail(`Mark attendance for the remaining ${estimate.staffNotMarked} staff member(s) before submitting the food report.`);
    // A returned report keeps its original submission history even if corrected later.
    const lateReason = existing ? existing.lateReason : date < today
      ? required(payload.lateReason, 'Reason for late submission', 12, 800) : undefined;
    const issuedKg = issueQuantities(payload.issuedKg);
    if (!estimate.totalPeople && FOOD_ITEMS.some(item => issuedKg[item] > 0)) {
      fail('Food may only be issued for staff or tea pluckers recorded present.');
    }
    const adjustmentReason = adjusted(issuedKg, estimate.quantities) ? required(payload.adjustmentReason, 'Explanation for changed food quantities', 12, 800) : optional(payload.adjustmentReason, 'Adjustment explanation', 800);
    const source = required(payload.source, 'Store issue or source-book reference', 3, 250);
    const report: FoodDailyReport = {
      id: existing?.id || `food_report_${newId()}`, date, weekStart: mondayOf(date), status: 'pending',
      staffPresent: estimate.staffPresent, pluckersPresent: estimate.pluckersPresent, totalPeople: estimate.totalPeople,
      lateReason, unmarkedStaff: estimate.staffNotMarked || undefined,
      roundPosho: estimate.roundPosho, roundBeans: estimate.roundBeans,
      recommendedKg: { ...estimate.quantities }, issuedKg, source, notes: optional(payload.notes, 'Report notes'), adjustmentReason,
      morningReportId: morningPluckerReport(state, date)?.id,
      noPluckingOverride: estimate.noPluckingOverride,
      version: `food_report_version_${newId()}`, recordedAt: existing?.recordedAt || now,
      recordedBy: existing?.recordedBy || actor.id, recordedByName: existing?.recordedByName || actor.name,
      submittedAt: now,
      ...(existing ? { updatedAt: now, updatedBy: actor.id, updatedByName: actor.name } : {}),
    };
    if (existing) reports[reports.indexOf(existing)] = report; else reports.push(report);
    return { before, after: report };
  }

  if (!existing) fail('Select a daily food report to review.');
  if (payload.expectedVersion !== existing.version) fail('The daily food report has changed. Reopen it before reviewing.');
  if (action.type === 'foodReport.cancel') {
    if (!canRecordFood(actor) || !['pending', 'returned'].includes(existing.status)) fail('Only the clerk can cancel an unapproved food report.');
    existing.status = 'cancelled'; existing.reviewNote = required(payload.reason, 'Cancellation reason', 5, 800);
    existing.cancelledAt = now; existing.cancelledBy = actor.id;
  } else if (action.type === 'foodReport.return') {
    if (!canApproveFoodDailyReport(actor, existing)) fail('Only an independent manager may return this pending report.');
    existing.status = 'returned'; existing.reviewNote = required(payload.reason, 'Correction reason', 5, 800);
    existing.reviewedAt = now; existing.reviewedBy = actor.id;
  } else if (action.type === 'foodReport.approve') {
    if (!canApproveFoodDailyReport(actor, existing)) fail('Only an independent manager may approve this pending report.');
    if (existing.date > today) fail('Future food reports cannot be approved.');
    assertWorkDate(state, existing.date);
    if (hasOtherIssue(state, existing.date, existing.id)) fail('Food usage for this date already exists. Refuse this report to prevent double deduction.');
    if (FOOD_ITEMS.some(item => (state.foodEntries || []).some(row => row.reportId === existing.id && row.item === item))) fail('This food report has already posted stock movements.');
    const entries = state.foodEntries ??= [];
    const created: FoodEntry[] = FOOD_ITEMS.filter(item => existing.issuedKg[item] > 0).map(item => ({
      id: `food_${newId()}`, reportId: existing.id, date: existing.date, item, kind: 'usage',
      quantityKg: existing.issuedKg[item], source: existing.source, recipient: 'Staff and tea pluckers', meal: 'Daily food issue report',
      peopleServed: existing.totalPeople, notes: existing.adjustmentReason || existing.notes,
      status: 'approved', version: `food_version_${newId()}`, recordedAt: existing.submittedAt,
      recordedBy: existing.recordedBy, recordedByName: existing.recordedByName,
      approvedAt: now, approvedBy: actor.id, approvedByName: actor.name,
    }));
    entries.push(...created);
    // Any missing opening balance, same-day competition or historical shortfall
    // rejects the entire state mutation. All issues are atomic.
    assertFoodStockTimelines(entries);
    existing.status = 'approved'; existing.approvedAt = now; existing.approvedBy = actor.id; existing.approvedByName = actor.name;
    existing.issuedEntryIds = created.map(entry => entry.id);
  } else fail('Unsupported daily food report action.');
  existing.version = `food_report_version_${newId()}`;
  return { before, after: existing };
}
