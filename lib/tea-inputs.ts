import { newId } from './id';
import { todayKampala } from './format';
import { assertWorkDate } from './work-calendar';
import { assertPreviousDraftWeek } from './work-weeks';
import { transactionKey } from './mobile-money';
import { CROP_LABELS } from './types';
import type { Action, Actor, EstateState, TeaInputEntry, Crop, CoffeeEntry, HassEntry } from './types';

export const TEA_INPUT_CATEGORIES = [
  'Chemical',
  'Fertilizer',
  'Organic manure',
  'Irrigation',
  'Seedlings',
  'Other',
] as const;
export const TEA_INPUT_UNITS = ['kg', 'litres', 'bags', 'pieces'] as const;
export const TEA_INPUT_KINDS = ['opening', 'restock', 'application', 'assignment'] as const;
const MAX_QUANTITY = 100_000_000;
function fail(message: string): never {
  throw new Error(message);
}

function asText(value: unknown, name: string, required = false, max = 240): string {
  if (typeof value !== 'string') fail(`${name} must be text.`);
  const cleaned = value.trim().replace(/\s+/g, ' ');
  if (required && !cleaned) fail(`${name} is required.`);
  if (cleaned.length > max) fail(`${name} is too long.`);
  return cleaned;
}
function asDate(value: unknown): string {
  const result = asText(value, 'Activity date', true, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(result)) fail('Enter a valid activity date.');
  const parsed = new Date(`${result}T12:00:00Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== result)
    fail('Enter a valid activity date.');
  return result;
}
function asQuantity(value: unknown, name: string, optional = false): number | undefined {
  if (optional && (value === undefined || value === null || value === '')) return undefined;
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    value < (optional ? 0 : 0.001) ||
    value > MAX_QUANTITY ||
    Math.abs(value * 1000 - Math.round(value * 1000)) > 0.000001
  )
    fail(`${name} must be ${optional ? 'non-negative' : 'positive'} and have at most 3 decimal places.`);
  return Math.round(value * 1000) / 1000;
}
const round = (value: number) => Math.round(value * 1000) / 1000;
/** Units are never silently converted: a bag and a kilogram are different stock items. */
export function teaStockKey(entry: Pick<TeaInputEntry, 'category' | 'product' | 'unit'>): string {
  return JSON.stringify([
    entry.category.toLowerCase(),
    entry.product.trim().replace(/\s+/g, ' ').toLowerCase(),
    entry.unit,
  ]);
}

type TeaApplication = Pick<TeaInputEntry, 'kind' | 'field' | 'date' | 'category' | 'product' | 'unit' | 'quantity' | 'block' | 'reference'>;
const normalized = (value: string) => value.trim().replace(/\s+/g, ' ').toLowerCase();

type ReceiptLine = Pick<TeaInputEntry, 'kind' | 'category' | 'product' | 'unit' | 'supplier' | 'reference' | 'productBatch'>;

// A receipt can cover several products or batches. Editing the quantity or date
// on an existing line must not turn the same invoice line into another delivery.
export function duplicateRestock(entries: TeaInputEntry[], line: ReceiptLine, excludeId?: string) {
  if (line.kind !== 'restock' || !line.product || !line.reference.trim()) return;
  const ref = transactionKey(line.reference);
  const supplier = normalized(line.supplier ?? '');
  const batch = normalized(line.productBatch ?? '');
  const key = teaStockKey(line);
  return entries.find(other =>
    other.kind === 'restock' && other.id !== excludeId && other.status !== 'cancelled' &&
    transactionKey(other.reference) === ref && normalized(other.supplier ?? '') === supplier &&
    normalized(other.productBatch ?? '') === batch && teaStockKey(other) === key
  );
}

function checkRestock(entries: TeaInputEntry[], entry: TeaInputEntry) {
  if (entry.kind !== 'restock') return;
  if (!transactionKey(entry.reference)) fail('Enter a stock receipt reference.');
  if (duplicateRestock(entries, entry, entry.id))
    fail('This product and batch are already recorded on this supplier receipt. Check the existing stock receipt.');
}

export function matchingTeaApplications(entries: TeaInputEntry[], candidate: TeaApplication, excludeId?: string) {
  if (candidate.kind !== 'application' || (candidate.field && candidate.field !== 'tea')) return [];
  const key = teaStockKey(candidate);
  return entries.filter(e =>
    e.id !== excludeId && e.kind === 'application' && e.status !== 'cancelled' &&
    e.date === candidate.date && e.quantity === candidate.quantity && teaStockKey(e) === key &&
    normalized(e.block) === normalized(candidate.block) && normalized(e.reference) === normalized(candidate.reference)
  );
}

// A documented repeat can be reviewed before the original. Only one matching entry
// may be the original, regardless of the order in which the manager approves them.
export function needsRepeatReason(matches: TeaInputEntry[], existing?: TeaInputEntry, candidate?: TeaApplication) {
  if (!matches.length) return false;
  if (!existing || existing.repeatReason || matches.some(e => !e.repeatReason)) return true;
  return !!candidate && !matchingTeaApplications([existing], candidate).length;
}

export const teaCanRecord = (actor: Actor) =>
  actor.roles.includes('clerk') && !actor.roles.includes('manager') && !actor.roles.includes('director');
export const teaCanApprove = (actor: Actor, entry: TeaInputEntry) =>
  actor.roles.includes('manager') &&
  !actor.roles.includes('director') &&
  entry.status === 'pending' &&
  actor.id !== entry.recordedBy &&
  actor.id !== entry.updatedBy;

export interface TeaStockBalance {
  key: string;
  category: TeaInputEntry['category'];
  product: string;
  unit: TeaInputEntry['unit'];
  fields: Crop[];
  purpose?: string;
  received: number;
  used: number;
  balance: number;
  reorderAt: number;
  lastMovement: string;
}

export const INPUT_FIELDS = ['tea', 'coffee', 'hass'] as const;

export function staffedInputFields(state: EstateState, date: string): Crop[] {
  // Attendance preserves the team worked on that date, including past work weeks.
  const present = new Map(state.attendance
    .filter(row => row.date === date && row.status === 'present')
    .map(row => [row.personId, row.team]));
  const fields = new Set<Crop>();
  for (const person of state.people) {
    const team = present.get(person.id);
    if (person.kind !== 'casual' || !team || team === 'tea_pluckers') continue;
    fields.add(team === 'tea_casuals' ? 'tea' : team);
  }
  return INPUT_FIELDS.filter(field => fields.has(field));
}

export function inputAttendanceIssue(state: EstateState, field: Crop, date: string) {
  if (!date) return 'Choose an application date.';
  if (staffedInputFields(state, date).includes(field)) return '';
  return `No ${field === 'tea' ? 'tea shamba' : CROP_LABELS[field]} casual worker is marked present on ${date}. Check the daily register before recording input use.`;
}

function readFields(value: unknown): Crop[] {
  if (!Array.isArray(value) || !value.length || value.some((x) => !INPUT_FIELDS.includes(x)))
    fail('Choose at least one valid field for this product.');
  return INPUT_FIELDS.filter((x) => value.includes(x));
}

// Project each linked crop application into the store exactly once. Historic free-text
// records have no link and are intentionally left in their original crop reports.
export function cropMovement(entry: CoffeeEntry | HassEntry, field: 'coffee' | 'hass'): TeaInputEntry {
  if (entry.kind !== 'input' || !entry.stockLinked || !TEA_INPUT_CATEGORIES.some((c) => c === entry.inputCategory))
    fail('Ask the clerk to edit this entry and select an approved product from Store first.');
  return {
    ...entry,
    field,
    kind: 'application',
    product: entry.item,
    category: entry.inputCategory as TeaInputEntry['category'],
    applicationMethod: (entry as CoffeeEntry).inputMethod ?? (entry as HassEntry).applicationMethod,
  };
}
export function inputLedger(state: EstateState): TeaInputEntry[] {
  const rows = (state.teaInputEntries || []).map((e) =>
    e.kind === 'application' ? { ...e, field: 'tea' as const } : e,
  );
  for (const field of ['coffee', 'hass'] as const) {
    for (const entry of (field === 'coffee' ? state.coffeeEntries : state.hassEntries) || []) {
      if (entry.kind === 'input' && entry.stockLinked) rows.push(cropMovement(entry, field));
    }
  }
  return rows;
}

function chronological(a: TeaInputEntry, b: TeaInputEntry) {
  const order = { opening: 0, restock: 1, assignment: 2, application: 3 };
  return (
    a.date.localeCompare(b.date) ||
    order[a.kind] - order[b.kind] ||
    (a.approvedAt || a.recordedAt).localeCompare(b.approvedAt || b.recordedAt) ||
    a.id.localeCompare(b.id)
  );
}
export const lowStock = (stock: TeaStockBalance) => stock.balance <= stock.reorderAt;

/** Approved physical movements through the selected date. Each unit has its own balance. */
export function teaStockBalances(entries: TeaInputEntry[], asOf: string): TeaStockBalance[] {
  const groups = new Map<string, TeaStockBalance>();
  for (const entry of entries.filter((e) => e.status === 'approved' && e.date <= asOf).sort(chronological)) {
    const key = teaStockKey(entry);
    let item = groups.get(key);
    if (!item) {
      item = {
        key,
        product: entry.product,
        category: entry.category,
        unit: entry.unit,
        fields: entry.fields ?? ['tea'],
        received: 0,
        used: 0,
        balance: 0,
        reorderAt: 0,
        lastMovement: entry.date,
      };
      groups.set(key, item);
    }
    if (entry.kind === 'application') item.used = round(item.used + entry.quantity);
    else {
      if (entry.fields) item.fields = entry.fields;
      if (entry.kind === 'opening' && entry.purpose) item.purpose = entry.purpose;
      item.received = round(item.received + entry.quantity);
      if (entry.reorderAt !== undefined) item.reorderAt = entry.reorderAt;
    }
    item.balance = round(item.received - item.used);
    item.lastMovement = entry.date;
  }
  return [...groups.values()].sort(
    (a, b) =>
      a.category.localeCompare(b.category) || a.product.localeCompare(b.product) || a.unit.localeCompare(b.unit),
  );
}

export function estateStock(state: EstateState, date: string) {
  return teaStockBalances(inputLedger(state), date);
}

// The most an application can use is the smallest remaining balance from its date
// onwards. A later delivery cannot make an earlier shortage disappear.
export function availableInputs(state: EstateState, field: Crop, date: string) {
  const ledger = inputLedger(state);
  const stock = teaStockBalances(ledger, date).filter((s) => s.fields.includes(field));
  const running = new Map(stock.map((s) => [s.key, { balance: s.balance, available: s.balance }]));
  for (const row of ledger.filter((r) => r.status === 'approved' && r.date > date).sort(chronological)) {
    const item = running.get(teaStockKey(row));
    if (!item) continue;
    item.balance = round(item.balance + (row.kind === 'application' ? -row.quantity : row.quantity));
    item.available = Math.min(item.available, item.balance);
  }
  return stock.map((s) => ({ ...s, available: running.get(s.key)!.available }));
}

export function assertInputUseAllowed(state: EstateState, candidate: TeaInputEntry) {
  const field = candidate.field || 'tea';
  const issue = inputAttendanceIssue(state, field, candidate.date);
  if (issue) fail(issue);
  const item = availableInputs(state, field, candidate.date).find((s) => s.key === teaStockKey(candidate));
  if (!item || item.available < candidate.quantity)
    fail(
      `Insufficient approved ${field} input stock for ${candidate.product} on ${candidate.date}. Check the field assignment and earlier receipts. Available: ${item?.available || 0} ${candidate.unit}.`,
    );
}

export function teaInputSummary(state: EstateState, from: string, to: string, field?: Crop) {
  const ledger = inputLedger(state);
  const approved = ledger.filter(
    (e) => e.status === 'approved' && e.date >= from && e.date <= to && (!field || e.field === field),
  );
  const stock = teaStockBalances(ledger, to).filter((s) => !field || s.fields.includes(field));
  const usage = new Map<
    string,
    { category: string; product: string; unit: TeaInputEntry['unit']; quantity: number; applications: number }
  >();
  const blocks = new Map<
    string,
    {
      field: Crop;
      block: string;
      applications: number;
      areaAcres: number;
      products: Map<string, { name: string; unit: string; quantity: number }>;
    }
  >();
  for (const entry of approved.filter((e) => e.kind === 'application')) {
    const key = teaStockKey(entry);
    const item = usage.get(key) || {
      category: entry.category,
      product: entry.product,
      unit: entry.unit,
      quantity: 0,
      applications: 0,
    };
    item.quantity = round(item.quantity + entry.quantity);
    item.applications++;
    usage.set(key, item);
    const field = entry.field || 'tea';
    const blockKey = JSON.stringify([field, normalized(entry.block)]);
    const block = blocks.get(blockKey) || {
      field,
      block: entry.block,
      applications: 0,
      areaAcres: 0,
      products: new Map<string, { name: string; unit: string; quantity: number }>(),
    };
    block.applications++;
    block.areaAcres = round(block.areaAcres + (entry.areaAcres || 0));
    const total = block.products.get(key) || { name: entry.product, unit: entry.unit, quantity: 0 };
    total.quantity = round(total.quantity + entry.quantity);
    block.products.set(key, total);
    blocks.set(blockKey, block);
  }
  return {
    rows: approved.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id)),
    openingCount: approved.filter((e) => e.kind === 'opening').length,
    restockCount: approved.filter((e) => e.kind === 'restock').length,
    applicationCount: approved.filter((e) => e.kind === 'application').length,
    stock,
    lowStock: stock.filter(lowStock),
    usage: [...usage.values()].sort((a, b) => b.quantity - a.quantity),
    blocks: [...blocks.values()]
      .map((b) => ({ ...b, products: [...b.products.values()] }))
      .sort((a, b) => b.applications - a.applications),
  };
}

export function applyTeaInputAction(
  state: EstateState,
  action: Action,
  actor: Actor,
  now = new Date(),
): { before: TeaInputEntry | null; after: TeaInputEntry } {
  const entries = (state.teaInputEntries ||= []);
  const payload = action.payload;
  const existing = typeof payload.id === 'string' ? entries.find((e) => e.id === payload.id) : undefined;
  if (action.type === 'teaInput.save') {
    if (!teaCanRecord(actor)) fail('Only the clerk can record inputs.');
    if (payload.id && !existing) fail('Input record not found.');
    if (existing && !['pending', 'returned'].includes(existing.status))
      fail('Approved or cancelled input records cannot be changed.');
    if (existing && existing.version !== payload.version)
      fail('This input entry has changed. Refresh before editing.');
    const kind = asText(payload.kind, 'Activity', true) as TeaInputEntry['kind'];
    if (!TEA_INPUT_KINDS.includes(kind)) fail('Choose an opening stock, restock or application activity.');
    if (existing && existing.kind !== kind) fail('The activity type cannot be changed after creation.');
    const category = asText(payload.category, 'Input category', true) as TeaInputEntry['category'];
    if (!TEA_INPUT_CATEGORIES.includes(category)) fail('Choose a valid tea input category.');
    const unit = asText(payload.unit, 'Input unit', true) as TeaInputEntry['unit'];
    if (!TEA_INPUT_UNITS.includes(unit)) fail('Choose a valid tea input unit.');
    const date = asDate(payload.date);
    if (date > (actor.today || todayKampala())) fail('Input activities cannot be recorded in the future.');
    if (existing) assertPreviousDraftWeek(existing.date, date, now, 'This crop input entry');
    if (kind === 'application') assertWorkDate(state, date);
    const product = asText(payload.product, 'Product name', true, 120);
    const block = kind === 'application' ? asText(payload.block, 'Tea block', true, 120) : '';
    if (
      kind === 'opening' &&
      entries.some(
        (entry) =>
          entry.id !== existing?.id &&
          entry.kind === 'opening' &&
          entry.status !== 'cancelled' &&
          teaStockKey(entry) === teaStockKey({ category, product, unit }),
      )
    ) {
      fail(
        'An opening balance already exists for this input and unit. Record additional stock as a restock instead.',
      );
    }
    let fields: Crop[] | undefined;
    if (kind === 'assignment') {
      fields = readFields(payload.fields);
      if (!estateStock(state, date).some((s) => s.key === teaStockKey({ category, product, unit })))
        fail('Choose an approved product first.');
    } else if (
      kind === 'opening' ||
      (kind === 'restock' &&
        !estateStock(state, date).some((s) => s.key === teaStockKey({ category, product, unit })))
    ) {
      fields = readFields(payload.fields ?? ['tea']);
    }
    const stored: TeaInputEntry = {
      fields,
      field: kind === 'application' ? 'tea' : undefined,
      id: existing?.id || `tea_input_${newId()}`,
      kind,
      date,
      category,
      unit,
      product,
      block,
      quantity: kind === 'assignment' ? 0 : asQuantity(payload.quantity, 'Input quantity')!,
      reference: asText(payload.reference, 'Source-book / voucher reference', true, 150),
      supplier: kind === 'application' ? '' : asText(payload.supplier ?? '', 'Supplier', false, 150),
      productBatch: asText(payload.productBatch ?? '', 'Product batch', false, 120),
      applicationMethod:
        kind === 'application' ? asText(payload.applicationMethod ?? '', 'Application method', false, 120) : '',
      purpose:
        kind === 'application' || kind === 'opening' ? asText(payload.purpose ?? '', 'Purpose', false, 240) : '',
      areaAcres: kind === 'application' ? asQuantity(payload.areaAcres, 'Area treated (acres)', true) : undefined,
      reorderAt:
        kind === 'application' || kind === 'assignment'
          ? undefined
          : asQuantity(payload.reorderAt, 'Low stock threshold', true),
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
    if (kind === 'application') {
      if (payload.field && payload.field !== 'tea') fail('Save this application through its own crop activity.');
      assertInputUseAllowed(state, stored);
      const matches = matchingTeaApplications(entries, stored, existing?.id);
      if (needsRepeatReason(matches, existing, stored)) {
        stored.repeatReason = asText(payload.repeatReason ?? '', 'Reason for repeating this tea application', true, 500);
      }
    }
    checkRestock(entries, stored);
    if (existing) entries[entries.indexOf(existing)] = stored;
    else entries.push(stored);
    return { before: existing || null, after: stored };
  }
  if (!existing) fail('Input record not found.');
  if (existing.version !== payload.version) fail('This input entry has changed. Refresh and review it.');
  if (action.type === 'teaInput.approve') {
    if (!teaCanApprove(actor, existing)) fail('Only a separate manager may approve a pending input entry.');
    checkRestock(entries, existing);
    let repeatConfirmed = false;
    if (existing.kind === 'application') {
      assertWorkDate(state, existing.date);
      assertInputUseAllowed(state, existing);
      const matches = matchingTeaApplications(entries, existing, existing.id);
      if (!existing.repeatReason && needsRepeatReason(matches, existing))
        fail('Matching tea applications need an explanation. Return one to the clerk for correction.');
      if (matches.length && payload.confirmRepeat !== true)
        fail('Check the matching tea applications and confirm they are separate before approving.');
      repeatConfirmed = matches.length > 0;
    }
    const after: TeaInputEntry = {
      ...existing,
      status: 'approved',
      version: newId(),
      approvedAt: now.toISOString(),
      approvedBy: actor.id,
      approvedByName: actor.name,
      ...(repeatConfirmed ? { repeatConfirmed } : {}),
    };
    if (after.fields) {
      const key = teaStockKey(after);
      const sameProduct = inputLedger(state).filter((e) => e.status === 'approved' && teaStockKey(e) === key);
      const timeline = [...sameProduct, after].sort(chronological);
      let fields: Crop[] = ['tea'];
      for (const e of timeline) {
        if (e.fields) fields = e.fields;
        if (e.kind === 'application' && !fields.includes(e.field || 'tea'))
          fail(
            `This assignment conflicts with approved ${e.field} use on ${e.date}. Choose a later date or keep that field selected.`,
          );
      }
    }
    entries[entries.indexOf(existing)] = after;
    return { before: existing, after };
  }
  if (action.type === 'teaInput.return') {
    if (!actor.roles.includes('manager') || actor.roles.includes('director') || existing.status !== 'pending')
      fail('Only the manager can return pending input entries.');
    const reason = asText(payload.reason, 'Return reason', true, 500);
    const after: TeaInputEntry = {
      ...existing,
      status: 'returned',
      version: newId(),
      reviewNote: reason,
      reviewedAt: now.toISOString(),
      reviewedBy: actor.id,
      reviewedByName: actor.name,
    };
    entries[entries.indexOf(existing)] = after;
    return { before: existing, after };
  }
  if (action.type === 'teaInput.cancel') {
    if (!teaCanRecord(actor) || !['pending', 'returned'].includes(existing.status))
      fail('Only the clerk can cancel an unapproved input entry.');
    const reason = asText(payload.reason, 'Cancellation reason', true, 500);
    const after: TeaInputEntry = {
      ...existing,
      status: 'cancelled',
      version: newId(),
      reviewNote: reason,
      cancelledAt: now.toISOString(),
      cancelledBy: actor.id,
    };
    entries[entries.indexOf(existing)] = after;
    return { before: existing, after };
  }
  fail('Unsupported tea input action.');
}
