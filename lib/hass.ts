import { assertInputUseAllowed, cropMovement } from './tea-inputs';
import { newId } from './id';
import { todayKampala } from './format';
import { assertPreviousDraftWeek } from './work-weeks';
import { assertWorkDate } from './work-calendar';
import type { Action, Actor, EstateState, HassEntry } from './types';

export const HASS_INPUT_CATEGORIES = [
  'Fertilizer',
  'Chemical',
  'Organic manure',
  'Irrigation',
  'Seedlings',
  'Other',
] as const;
export const HASS_INPUT_UNITS = ['kg', 'litres', 'pieces', 'bags'] as const;
export const HASS_GRADES = ['Mixed / ungraded', 'Grade A', 'Grade B', 'Grade C', 'Rejected'] as const;
const MAX_QUANTITY = 100_000_000;
function fail(message: string): never {
  throw new Error(message);
}

function asText(value: unknown, label: string, required = false, maxLength = 250): string {
  if (typeof value !== 'string') fail(`${label} must be text.`);
  const result = value.trim();
  if (required && !result) fail(`${label} is required.`);
  if (result.length > maxLength) fail(`${label} is too long.`);
  return result;
}
function asDate(value: unknown): string {
  const result = asText(value, 'Activity date', true, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(result)) fail('Enter a valid activity date.');
  const parsed = new Date(`${result}T12:00:00Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== result)
    fail('Enter a valid activity date.');
  return result;
}
function asQuantity(value: unknown, label: string, optional = false): number | undefined {
  if (optional && (value === undefined || value === null || value === '')) return undefined;
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    value < (optional ? 0 : 0.001) ||
    value > MAX_QUANTITY ||
    Math.abs(value * 1000 - Math.round(value * 1000)) > 0.000001
  ) {
    fail(`${label} must be ${optional ? 'zero or a positive' : 'a positive'} number with up to 3 decimal places.`);
  }
  return Math.round(value * 1000) / 1000;
}
function asWholeNumber(value: unknown, label: string): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > MAX_QUANTITY)
    fail(`${label} must be a non-negative whole number.`);
  return value;
}
function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/** Directors may read the records but cannot change Hass operations. */
export const hassCanRecord = (actor: Actor): boolean =>
  actor.roles.includes('clerk') && !actor.roles.includes('manager') && !actor.roles.includes('director');
/** Approval and input must be performed using distinct accounts. */
export const hassCanApprove = (actor: Actor, record: HassEntry): boolean =>
  actor.roles.includes('manager') &&
  !actor.roles.includes('director') &&
  record.status === 'pending' &&
  record.recordedBy !== actor.id &&
  record.updatedBy !== actor.id;

const cleanName = (value: string) => value.trim().replace(/\s+/g, ' ');
const normalized = (value = '') => cleanName(value).toLowerCase();

// One book page can cover different blocks, grades and product lots.
// Recheck on approval as well, including pending records saved before this rule.
function assertDistinctHassEntry(rows: HassEntry[], entry: HassEntry) {
  const duplicate = rows.some(row => {
    if (row.id === entry.id || row.status === 'cancelled' || row.kind !== entry.kind ||
        row.date !== entry.date || (entry.kind==='input' && row.quantity !== entry.quantity) ||
        normalized(row.reference) !== normalized(entry.reference) ||
        normalized(row.block) !== normalized(entry.block)) return false;
    if (entry.kind === 'harvest') return normalized(row.grade) === normalized(entry.grade);
    return row.unit === entry.unit && normalized(row.item) === normalized(entry.item) &&
      normalized(row.inputCategory) === normalized(entry.inputCategory) &&
      normalized(row.productBatch) === normalized(entry.productBatch);
  });
  if (duplicate) {
    const activity = entry.kind === 'input' ? 'application' : 'harvest';
    fail(`Duplicate Hass ${activity}. Check the existing entry or use the separate book line for a different ${activity}.`);
  }
}

export function hassSummary(state: EstateState, from: string, to: string) {
  const rows = (state.hassEntries || []).filter((e) => e.status === 'approved' && e.date >= from && e.date <= to);
  const inputs = rows.filter((e) => e.kind === 'input');
  const harvests = rows.filter((e) => e.kind === 'harvest');
  const inputTotals = { kg: 0, litres: 0, pieces: 0, bags: 0 };
  inputs.forEach((e) => {
    inputTotals[e.unit] += e.quantity;
  });
  for (const key of HASS_INPUT_UNITS) inputTotals[key] = round(inputTotals[key]);
  const blocks = new Map<string, { block: string; kg: number; batches: number; fruits: number; crates: number }>();
  for (const entry of harvests) {
    const key = normalized(entry.block);
    const block = blocks.get(key) || { block: cleanName(entry.block), kg: 0, batches: 0, fruits: 0, crates: 0 };
    block.kg = round(block.kg + entry.quantity);
    block.batches += 1;
    block.fruits += entry.fruitCount || 0;
    block.crates += entry.crates || 0;
    blocks.set(key, block);
  }
  return {
    rows,
    inputs: inputs.length,
    harvestBatches: harvests.length,
    rejectedKg: round(harvests.reduce((sum,item)=>sum+(normalized(item.grade)==='rejected'?item.quantity:0),0)),
    harvestedKg: round(harvests.reduce((sum, item) => sum + item.quantity, 0)),
    fruits: harvests.reduce((sum, item) => sum + (item.fruitCount || 0), 0),
    crates: harvests.reduce((sum, item) => sum + (item.crates || 0), 0),
    inputTotals,
    blocks: [...blocks.values()].sort((a, b) => b.kg - a.kg || a.block.localeCompare(b.block)),
  };
}

export function applyHassAction(
  state: EstateState,
  action: Action,
  actor: Actor,
  now = new Date(),
): { before: HassEntry | null; after: HassEntry } {
  const rows = (state.hassEntries ||= []);
  const payload = action.payload;
  const existing = typeof payload.id === 'string' ? rows.find((e) => e.id === payload.id) : undefined;

  if (action.type === 'hass.save') {
    if (!hassCanRecord(actor)) fail('Only the clerk can record or edit Hass entries.');
    if (payload.id && !existing) fail('Hass record not found.');
    if (existing && !['pending', 'returned'].includes(existing.status))
      fail('Approved or cancelled Hass records cannot be changed.');
    if (existing && existing.version !== payload.version)
      fail('This Hass record has changed. Refresh before editing.');
    const kind = asText(payload.kind, 'Hass activity', true) as HassEntry['kind'];
    if (kind !== 'input' && kind !== 'harvest') fail('Choose an input or harvest activity.');
    if (existing && existing.kind !== kind)
      fail('Changing the activity type of an existing record is not allowed.');
    const workDate = asDate(payload.date);
    if (workDate > (actor.today || todayKampala())) fail('Hass activities cannot be dated in the future.');
    assertWorkDate(state, workDate);
    if (existing) assertPreviousDraftWeek(existing.date, workDate, now, 'This Hass draft');
    const unit = asText(payload.unit, 'Unit', true) as HassEntry['unit'];
    if (kind === 'input' ? !HASS_INPUT_UNITS.includes(unit) : unit !== 'kg')
      fail(kind === 'input' ? 'Choose a valid input unit.' : 'Hass harvests must be recorded in kilograms.');
    const inputCategory = kind === 'input' ? asText(payload.inputCategory, 'Input category', true, 60) : undefined;
    if (inputCategory && !(HASS_INPUT_CATEGORIES as readonly string[]).includes(inputCategory))
      fail('Choose a valid input category.');
    const grade = kind === 'harvest' ? asText(payload.grade, 'Harvest grade', true, 60) : undefined;
    if (grade && !(HASS_GRADES as readonly string[]).includes(grade)) fail('Choose a valid harvest grade.');
    const stored: HassEntry = {
      id: existing?.id || `hass_${newId()}`,
      kind,
      date: workDate,
      block: cleanName(asText(payload.block, 'Hass block', true, 120)),
      item: asText(payload.item, kind === 'input' ? 'Input name' : 'Harvest product', true, 120),
      quantity: asQuantity(payload.quantity, 'Hass quantity')!,
      unit,
      reference: asText(payload.reference, 'Source-book reference', true, 150),
      inputCategory,
      supplier: kind === 'input' ? asText(payload.supplier ?? '', 'Supplier', false, 150) : undefined,
      productBatch: kind === 'input' ? asText(payload.productBatch ?? '', 'Product batch', false, 120) : undefined,
      applicationMethod:
        kind === 'input' ? asText(payload.applicationMethod ?? '', 'Application method', false, 120) : undefined,
      areaAcres: kind === 'input' ? asQuantity(payload.areaAcres, 'Area treated (acres)', true) : undefined,
      grade,
      variety: kind === 'harvest' ? asText(payload.variety ?? 'Hass', 'Variety', false, 80) : undefined,
      fruitCount: kind === 'harvest' ? asWholeNumber(payload.fruitCount, 'Fruit count') : undefined,
      crates: kind === 'harvest' ? asWholeNumber(payload.crates, 'Crates') : undefined,
      destination:
        kind === 'harvest' ? asText(payload.destination ?? '', 'Harvest destination', false, 150) : undefined,
      notes: asText(payload.notes ?? '', 'Notes', false, 2000),
      status: 'pending',
      version: newId(),
      recordedAt: existing?.recordedAt || now.toISOString(),
      recordedBy: existing?.recordedBy || actor.id,
      recordedByName: existing?.recordedByName || actor.name,
      updatedAt: now.toISOString(),
      updatedBy: actor.id,
      updatedByName: actor.name,
    };
    if (kind === 'input') {
      stored.stockLinked = true;
      assertInputUseAllowed(state, cropMovement(stored, 'hass'));
    }
    assertDistinctHassEntry(rows, stored);
    if (existing) rows[rows.indexOf(existing)] = stored;
    else rows.push(stored);
    return { before: existing || null, after: stored };
  }

  if (!existing) fail('Hass record not found.');
  if (existing.version !== payload.version) fail('This Hass record has changed. Refresh and review it.');
  if (action.type === 'hass.approve') {
    if (!hassCanApprove(actor, existing)) fail('Only a separate manager may approve a pending Hass entry.');
    assertWorkDate(state, existing.date);
    if (existing.kind === 'input') assertInputUseAllowed(state, cropMovement(existing, 'hass'));
    assertDistinctHassEntry(rows, existing);
    const after: HassEntry = {
      ...existing,
      status: 'approved',
      version: newId(),
      approvedAt: now.toISOString(),
      approvedBy: actor.id,
      approvedByName: actor.name,
    };
    rows[rows.indexOf(existing)] = after;
    return { before: existing, after };
  }
  if (action.type === 'hass.return') {
    if (!actor.roles.includes('manager') || actor.roles.includes('director') || existing.status !== 'pending')
      fail('Only the manager can return pending Hass entries.');
    const reason = asText(payload.reason, 'Reason for return', true, 500);
    const after: HassEntry = {
      ...existing,
      status: 'returned',
      version: newId(),
      reviewNote: reason,
      reviewedAt: now.toISOString(),
      reviewedBy: actor.id,
    };
    rows[rows.indexOf(existing)] = after;
    return { before: existing, after };
  }
  if (action.type === 'hass.cancel') {
    if (!hassCanRecord(actor) || !['pending', 'returned'].includes(existing.status))
      fail('Only the clerk can cancel unapproved Hass entries.');
    const reason = asText(payload.reason, 'Cancellation reason', true, 500);
    const after: HassEntry = {
      ...existing,
      status: 'cancelled',
      version: newId(),
      reviewNote: reason,
      cancelledAt: now.toISOString(),
      cancelledBy: actor.id,
    };
    rows[rows.indexOf(existing)] = after;
    return { before: existing, after };
  }
  fail('Unsupported Hass action.');
}
