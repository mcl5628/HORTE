import { assertInputUseAllowed, cropMovement, TEA_INPUT_UNITS } from './tea-inputs';
import { newId } from './id';
import type { Actor, CoffeeEntry, EstateState, Action } from './types';
import { todayKampala } from './format';
import { assertPreviousDraftWeek } from './work-weeks';
import { assertWorkDate } from './work-calendar';

function fail(message: string): never {
  throw new Error(message);
}
const text = (v: unknown, label: string, required = false, max = 250) => {
  if (typeof v !== 'string') fail(`${label} must be text.`);
  const result = v.trim();
  if (required && !result) fail(`${label} is required.`);
  if (result.length > max) fail(`${label} is too long.`);
  return result;
};
const date = (v: unknown) => {
  const result = text(v, 'Date', true, 10);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(result) ||
    Number.isNaN(Date.parse(`${result}T12:00:00Z`)) ||
    new Date(`${result}T12:00:00Z`).toISOString().slice(0, 10) !== result
  )
    fail('Enter a valid date.');
  return result;
};
const quantity = (v: unknown, label: string, positive = true) => {
  if (
    typeof v !== 'number' ||
    !Number.isFinite(v) ||
    v < 0 ||
    ((positive || v > 0) && Math.round(v * 1000) === 0) ||
    v > 100000000 ||
    Math.abs(v * 1000 - Math.round(v * 1000)) > 0.00001
  )
    fail(`${label} must be a positive quantity with up to 3 decimal places.`);
  return Math.round(v * 1000) / 1000;
};
export const COFFEE_KINDS = ['input', 'harvest', 'drying'] as const;
export const coffeeCanRecord = (actor: Actor) =>
  actor.roles.includes('clerk') && !actor.roles.includes('director') && !actor.roles.includes('manager');
export const coffeeCanApprove = (actor: Actor, record: CoffeeEntry) =>
  actor.roles.includes('manager') &&
  !actor.roles.includes('director') &&
  record.status === 'pending' &&
  record.recordedBy !== actor.id &&
  record.updatedBy !== actor.id;
export const coffeeBatchBalance = (entries: CoffeeEntry[], batchId: string) => {
  const harvest = entries.find((e) => e.id === batchId && e.kind === 'harvest' && e.status === 'approved');
  const drying = entries.find((e) => e.batchId === batchId && e.kind === 'drying' && e.status === 'approved');
  return { harvest, drying, wetKg: harvest?.quantity ?? 0, dryKg: drying?.quantity ?? 0 };
};
export function coffeeSummary(state: EstateState, from: string, to: string) {
  const rows = (state.coffeeEntries || []).filter(
    (e) => e.status === 'approved' && e.date >= from && e.date <= to,
  );
  const sum = (kind: CoffeeEntry['kind']) =>
    Math.round(
      rows.filter((e) => e.kind === kind).reduce((a, e) => a + (kind === 'input' ? 0 : e.quantity), 0) * 1000,
    ) / 1000;
  const inputs = rows.filter((e) => e.kind === 'input');
  const inputTotals = TEA_INPUT_UNITS.map((unit) => ({
    unit,
    quantity:
      Math.round(inputs.filter((e) => e.unit === unit).reduce((sum, e) => sum + e.quantity, 0) * 1000) / 1000,
  })).filter((s) => s.quantity > 0);
  return {
    inputTotals,
    inputs: inputs.length,
    inputKg: Math.round(inputs.filter((e) => e.unit === 'kg').reduce((a, e) => a + e.quantity, 0) * 1000) / 1000,
    inputLitres:
      Math.round(inputs.filter((e) => e.unit === 'litres').reduce((a, e) => a + e.quantity, 0) * 1000) / 1000,
    harvestedKg: sum('harvest'),
    driedKg: sum('drying'),
    rows,
  };
}
const normalized = (value = '') => value.trim().replace(/\s+/g, ' ').toLowerCase();

// Recheck at approval so a pending record created before these checks cannot double-post.
function validateCoffeeRecord(state: EstateState, entry: CoffeeEntry) {
  const rows = state.coffeeEntries || [];
  quantity(entry.quantity, 'Coffee quantity');
  const other = (row: CoffeeEntry) =>
    row.id !== entry.id && row.status !== 'cancelled' && row.kind === entry.kind;
  if (entry.kind === 'drying') {
    const harvest = rows.find(row => row.id === entry.batchId && row.kind === 'harvest' && row.status === 'approved');
    if (!harvest) fail('Choose an approved harvest batch before recording drying.');
    if (entry.date < harvest.date) fail('Drying date cannot precede its harvest date.');
    if (entry.quantity > harvest.quantity) fail('Dried coffee cannot exceed the batch harvest weight.');
    if (normalized(entry.block) !== normalized(harvest.block))
      fail('The drying block must match the harvest block. Select the correct harvest batch.');
    if (rows.some(row => other(row) && row.batchId === entry.batchId))
      fail('This harvest batch already has a drying entry. Review the existing drying record.');
    return;
  }

  if (entry.kind === 'input') assertInputUseAllowed(state, cropMovement(entry, 'coffee'));
  const duplicate = rows.some(row =>
    other(row) && row.date === entry.date && normalized(row.block) === normalized(entry.block) &&
    normalized(row.reference) === normalized(entry.reference) && row.quantity === entry.quantity &&
    (entry.kind === 'harvest' || (
      normalized(row.item) === normalized(entry.item) && row.unit === entry.unit &&
      normalized(row.inputCategory) === normalized(entry.inputCategory) &&
      normalized(row.productBatch) === normalized(entry.productBatch)
    )));
  if (duplicate)
    fail('Duplicate coffee ' + (entry.kind === 'input' ? 'application' : 'harvest') +
      '. Review the existing record or enter the distinct book line for a separate activity.');
}

export function applyCoffeeAction(
  state: EstateState,
  action: Action,
  actor: Actor,
  now = new Date(),
): { before: CoffeeEntry | null; after: CoffeeEntry } {
  const records = (state.coffeeEntries ||= []);
  const payload = action.payload;
  const currentDay = actor.today || todayKampala();
  const existing = typeof payload.id === 'string' ? records.find((e) => e.id === payload.id) : undefined;
  if (action.type === 'coffee.save') {
    if (!coffeeCanRecord(actor)) fail('Only the clerk can record or edit coffee entries.');
    if (payload.id && !existing) fail('Coffee record not found.');
    if (existing && !['pending', 'returned'].includes(existing.status))
      fail('Approved or cancelled coffee records cannot be changed.');
    if (existing && payload.version !== existing.version)
      fail('This coffee record was changed. Refresh before editing.');
    const kind = text(payload.kind, 'Coffee activity', true) as CoffeeEntry['kind'];
    if (!COFFEE_KINDS.includes(kind)) fail('Choose a coffee activity.');
    if (existing && existing.kind !== kind) fail('Changing an existing coffee activity type is not allowed.');
    const workDate = date(payload.date);
    if (workDate > currentDay) fail('A coffee activity cannot be dated in the future.');
    assertWorkDate(state, workDate);
    if (existing) assertPreviousDraftWeek(existing.date, workDate, now, 'This coffee draft');
    const item = text(payload.item, 'Input or product', true, 120);
    const block = text(payload.block, 'Coffee block', true, 120);
    const unit = text(payload.unit, 'Unit', true) as CoffeeEntry['unit'];
    if (kind === 'input' && !TEA_INPUT_UNITS.includes(unit)) fail('Choose a valid input unit.');
    if (kind !== 'input' && unit !== 'kg') fail('Harvest and drying quantities must use kilograms.');
    const qty = quantity(payload.quantity, 'Coffee quantity');
    const batchId = kind === 'drying' ? text(payload.batchId, 'Harvest batch', true) : undefined;
    if (
      kind === 'harvest' &&
      existing &&
      records.some((e) => e.kind === 'drying' && e.batchId === existing.id && e.status !== 'cancelled')
    )
      fail('A harvest batch with linked drying cannot be changed.');
    const stored: CoffeeEntry = {
      id: existing?.id || `coffee_${newId()}`,
      kind,
      date: workDate,
      item,
      block,
      quantity: qty,
      unit,
      reference: text(payload.reference, 'Source reference', true, 150),
      supplier: text(payload.supplier ?? '', 'Supplier', false, 150),
      batchId,
      inputMethod: text(payload.inputMethod ?? '', 'Application method', false, 120),
      inputCategory: text(payload.inputCategory ?? '', 'Input type', false, 60),
      productBatch: text(payload.productBatch ?? '', 'Product batch or lot', false, 120),
      harvestForm: text(payload.harvestForm ?? '', 'Harvest form', false, 120),
      dryingMethod: text(payload.dryingMethod ?? '', 'Drying method', false, 120),
      areaAcres:
        payload.areaAcres === '' || payload.areaAcres == null
          ? undefined
          : quantity(payload.areaAcres, 'Area', false),
      bags: payload.bags === '' || payload.bags == null ? undefined : quantity(payload.bags, 'Bags', false),
      moisturePct:
        payload.moisturePct === '' || payload.moisturePct == null
          ? undefined
          : quantity(payload.moisturePct, 'Moisture', false),
      storage: text(payload.storage ?? '', 'Storage location', false, 120),
      notes: text(payload.notes ?? '', 'Notes', false, 2000),
      status: 'pending',
      version: newId(),
      recordedAt: existing?.recordedAt || now.toISOString(),
      recordedBy: existing?.recordedBy || actor.id,
      recordedByName: existing?.recordedByName || actor.name,
      updatedAt: now.toISOString(),
      updatedBy: actor.id,
      updatedByName: actor.name,
    };
    if (stored.moisturePct !== undefined && stored.moisturePct > 100) fail('Moisture must be between 0 and 100%.');
    if (kind === 'input') stored.stockLinked = true;
    validateCoffeeRecord(state, stored);
    if (existing) records[records.indexOf(existing)] = stored;
    else records.push(stored);
    return { before: existing || null, after: stored };
  }
  if (!existing) fail('Coffee record not found.');
  if (payload.version !== existing.version) fail('The coffee entry has changed. Refresh and review it.');
  if (action.type === 'coffee.approve') {
    if (!coffeeCanApprove(actor, existing)) fail('Only a separate manager may approve a pending coffee entry.');
    if (date(existing.date) > currentDay) fail('A coffee activity cannot be approved before its date.');
    assertWorkDate(state, existing.date);
    validateCoffeeRecord(state, existing);
    const updated = {
      ...existing,
      status: 'approved' as const,
      version: newId(),
      approvedAt: now.toISOString(),
      approvedBy: actor.id,
      approvedByName: actor.name,
    };
    records[records.indexOf(existing)] = updated;
    return { before: existing, after: updated };
  }
  if (action.type === 'coffee.return') {
    if (!actor.roles.includes('manager') || actor.roles.includes('director') || existing.status !== 'pending')
      fail('Only the manager can return pending coffee entries.');
    const reason = text(payload.reason, 'Correction reason', true, 500);
    const updated = {
      ...existing,
      status: 'returned' as const,
      version: newId(),
      reviewNote: reason,
      reviewedAt: now.toISOString(),
      reviewedBy: actor.id,
    };
    records[records.indexOf(existing)] = updated;
    return { before: existing, after: updated };
  }
  if (action.type === 'coffee.cancel') {
    if (!coffeeCanRecord(actor) || !['pending', 'returned'].includes(existing.status))
      fail('Only the clerk can cancel unapproved entries.');
    const reason = text(payload.reason, 'Cancellation reason', true, 500);
    const updated = { ...existing, status: 'cancelled' as const, version: newId(), reviewNote: reason };
    records[records.indexOf(existing)] = updated;
    return { before: existing, after: updated };
  }
  fail('Unsupported coffee action.');
}
