import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, emptyState } from '../lib/domain';
import { canApproveFood, canRecordFood, foodBalances, foodReport } from '../lib/food';
import type { Actor, EstateState, FoodEntry, FoodItem } from '../lib/types';

const NOW = new Date('2026-12-12T14:00:00+03:00');
const clerk: Actor = { id: 'food-clerk', name: 'Estate Clerk', email: 'clerk@horte.test', roles: ['clerk'], today: '2026-12-12' };
const otherClerk: Actor = { ...clerk, id: 'second-clerk', email: 'second@horte.test' };
const manager: Actor = { id: 'food-manager', name: 'Estate Manager', email: 'manager@horte.test', roles: ['manager'], today: '2026-12-12' };
const director: Actor = { ...manager, id: 'director', roles: ['director'] };
const supervisor: Actor = { ...manager, id: 'supervisor', roles: ['supervisor'], team: 'coffee' };

function act(state: EstateState, type: string, payload: Record<string, unknown>, actor = clerk, clock = NOW) {
  return applyAction(state, { type, payload }, actor, clock);
}
function save(state: EstateState, data: Partial<FoodEntry> & Record<string, unknown> = {}, actor = clerk) {
  return act(state, 'food.save', { item: 'beans', kind: 'restock', date: '2026-12-07', quantityKg: 50, source: 'Store book 1 / page 4', supplier: 'Supplier A', ...data }, actor);
}
// Earlier versions saved individual issues. Keep testing approval and correction of these drafts.
function legacyIssue(state: EstateState, data: Partial<FoodEntry>) {
  const next = structuredClone(state);
  const id = 'legacy-' + next.foodEntries!.length;
  next.foodEntries!.push({ id, version:id, recordedAt:NOW.toISOString(), recordedBy:clerk.id, recordedByName:clerk.name,
    kind:'usage', item:'beans', date:'2026-12-07', quantityKg:1, source:'Kitchen book', status:'pending', ...data });
  return next;
}
function last(state: EstateState) { return state.foodEntries![state.foodEntries!.length - 1]; }
function approve(state: EstateState, id = last(state).id, actor = manager) {
  const entry = state.foodEntries!.find(row => row.id === id)!;
  return act(state, 'food.approve', { id, expectedVersion: entry.version }, actor);
}
function approved(state = emptyState(), data: Partial<FoodEntry> & Record<string, unknown> = {}) {
  return approve(save(state, data));
}
function balance(state: EstateState, item: FoodItem = 'beans') { return foodBalances(state, '2026-12-12').find(row => row.item === item)!; }

test('food: duplicate receipts and kitchen issues fail on save and approval', () => {
  const receipt = {source:'Mill invoice 10',supplier:'Mill',quantityKg:2};
  const pending = save(emptyState(),receipt);
  assert.throws(()=>save(pending,{...receipt,source:'MILL  invoice 10',supplier:'mill'}), /Duplicate/);
  const received = approve(pending);
  assert.throws(()=>save(received,receipt), /Duplicate/);
  assert.doesNotThrow(()=>save(received,{...receipt,item:'salt'}));
  assert.doesNotThrow(()=>save(received,{...receipt,source:'Mill invoice 11'}));
  const lunch = {kind:'usage' as const,quantityKg:1,source:'Kitchen 13',meal:'Lunch',recipient:'Kitchen'};
  const issued = approve(legacyIssue(received,lunch));
  assert.throws(()=>save(issued,lunch), /consolidated/);
  assert.throws(()=>save(issued,{...lunch,meal:'Supper'}), /consolidated/);
  const old = legacyIssue(issued,{...lunch,source:'Another page'});
  last(old).source=lunch.source;
  assert.throws(()=>approve(old), /Duplicate/);
  assert.equal(balance(old).balanceKg,1);
  const cancelled=act(pending,'food.cancel',{id:last(pending).id,expectedVersion:last(pending).version,reason:'Wrong receipt'},clerk);
  assert.doesNotThrow(()=>save(cancelled,receipt));
  assert.throws(()=>approve(legacyIssue(issued,{...lunch,date:'2026-12-06'})), /Sunday/);
});

test('food: approved movements alone determine balances; pending records remain visible separately', () => {
  let state = save(emptyState(), { kind: 'opening', quantityKg: 20 });
  assert.equal(balance(state).balanceKg, 0);
  assert.equal(balance(state).pendingInKg, 20);
  state = approve(state);
  state = save(state, { kind: 'restock', date: '2026-12-08', quantityKg: 10 });
  state = legacyIssue(state, { kind: 'usage', date: '2026-12-08', quantityKg: 7, recipient: 'Kitchen', meal: 'Lunch', peopleServed: 18 });
  assert.equal(balance(state).balanceKg, 20);
  assert.equal(balance(state).pendingCount, 2);
  assert.equal(balance(state).pendingUsageKg, 7);
  state = approve(state);
  assert.equal(balance(state).balanceKg, 13);
  assert.equal(balance(state).usedKg, 7);
  assert.equal(balance(state).restockedKg, 0);
});

test('food: separate clerk and manager roles are enforced beyond button visibility', () => {
  const dual: Actor = { ...clerk, roles: ['clerk', 'manager'] };
  assert.equal(canRecordFood(dual), false);
  for (const actor of [manager, director, supervisor, dual]) assert.throws(() => save(emptyState(), {}, actor), /role|clerk account/);
  let state = save(emptyState());
  assert.throws(() => approve(state, last(state).id, clerk), /role/);
  assert.throws(() => approve(state, last(state).id, { ...clerk, roles: ['manager'] }), /different manager/);
  state = save(state, { ...last(state), expectedVersion: last(state).version, quantityKg: 25 }, otherClerk);
  assert.throws(() => approve(state, last(state).id, { ...otherClerk, roles: ['manager'] }), /different manager/);
  assert.equal(canApproveFood(manager, last(state)), true);
  assert.equal(canApproveFood({ ...otherClerk, roles: ['manager'] }, last(state)), false);
  assert.equal(approve(state).foodEntries![0].status, 'approved');
});

test('food: a combined clerk-manager account cannot bypass independent approval', () => {
  const combined: Actor = { ...clerk, roles: ['clerk', 'manager'] };
  assert.equal(canRecordFood(combined), false);
  assert.throws(() => save(emptyState(), {}, combined), /clerk account|role/);
});

test('food: quantities, costs, dates and source references are validated', () => {
  for (const quantityKg of [-1, 0, .0001, 1.00001, 1e-12, Number.MIN_VALUE, NaN, Infinity, '12']) assert.throws(() => save(emptyState(), { quantityKg } as never), /quantity/);
  assert.throws(() => save(emptyState(), { totalCost: 1200.5 }), /0 decimal/);
  assert.throws(() => save(legacyIssue(emptyState(), {}), { id:'legacy-0', expectedVersion:'legacy-0', kind: 'usage', peopleServed: 2.5 }), /0 decimal/);
  assert.throws(() => save(emptyState(), { source: '   ' }), /reference is required/);
  assert.throws(() => save(emptyState(), { date: '2026-02-30' }), /calendar/);
  assert.throws(() => save(emptyState(), { date: '2026-12-13' }), /future/);
  assert.throws(() => save(emptyState(), { item: 'rice' } as never), /beans, posho or salt/);
  assert.throws(() => save(emptyState(), { kind: 'adjustment' } as never), /opening stock, restock or daily usage/);
  const zero = save(emptyState(), { kind: 'opening', quantityKg: 0 });
  assert.equal(balance(approve(zero)).balanceKg, 0, 'a counted empty store can be approved as opening stock');
});

test('food: authority dates come from the server clock, including Uganda midnight', () => {
  const spoof: Actor = { ...clerk, today: '2099-12-31' };
  assert.throws(() => save(emptyState(), { date: '2026-12-13' }, spoof), /future/);
  const justAfterMidnight = new Date('2026-12-12T21:00:00Z');
  const state = act(emptyState(), 'food.save', { item: 'salt', kind: 'opening', date: '2026-12-13', quantityKg: 1, source: 'Sunday store count' }, clerk, justAfterMidnight);
  assert.equal(last(state).date, '2026-12-13');
});

test('food: approval and identity fields cannot be forged while saving a source record', () => {
  const state = save(emptyState(), { status: 'approved', version: 'fake', recordedBy: manager.id, recordedByName: 'Forged manager', approvedAt: NOW.toISOString(), approvedBy: manager.id, reviewedBy: manager.id, cancelledBy: manager.id });
  const entry = last(state);
  assert.equal(entry.status, 'pending');
  assert.equal(entry.recordedBy, clerk.id);
  assert.equal(entry.recordedByName, clerk.name);
  assert.equal(entry.approvedAt, undefined);
  assert.equal(entry.approvedBy, undefined);
  assert.equal(entry.reviewedBy, undefined);
  assert.equal(entry.cancelledBy, undefined);
  assert.notEqual(entry.version, 'fake');
  assert.equal(balance(state).balanceKg, 0);
});

test('food: stale edit and review versions are refused, including after another clerk edits', () => {
  let state = save(emptyState());
  const first = structuredClone(last(state));
  state = save(state, { ...first, expectedVersion: first.version, quantityKg: 30 }, otherClerk);
  assert.equal(last(state).recordedBy, clerk.id);
  assert.equal(last(state).updatedBy, otherClerk.id);
  assert.throws(() => save(state, { ...first, expectedVersion: first.version }), /changed since editing/);
  for (const type of ['food.approve', 'food.return']) assert.throws(() => act(state, type, { id: first.id, expectedVersion: first.version, reason: 'Review stale data' }, manager), /changed since review/);
  assert.throws(() => act(state, 'food.cancel', { id: first.id, expectedVersion: first.version, reason: 'Duplicate' }), /changed since review/);
  assert.throws(() => save(state, { ...last(state), expectedVersion: undefined }), /changed since editing/);
});

test('food: manager can return an entry with a reason; only clerk changes it and resubmits', () => {
  let state = save(emptyState());
  assert.throws(() => act(state, 'food.return', { id: last(state).id, expectedVersion: last(state).version, reason: '' }, manager), /reason.*required/i);
  state = act(state, 'food.return', { id: last(state).id, expectedVersion: last(state).version, reason: 'Check the quantity against the store book.' }, manager);
  assert.equal(last(state).status, 'returned');
  assert.equal(balance(state).pendingCount, 0);
  assert.equal(balance(state).returnedCount, 1);
  assert.equal(canApproveFood(manager, last(state)), false);
  assert.throws(() => approve(state), /pending food entry/);
  assert.throws(() => save(state, { ...last(state), expectedVersion: last(state).version }, manager), /role/);
  state = save(state, { ...last(state), expectedVersion: last(state).version, quantityKg: 40 });
  assert.equal(last(state).status, 'pending');
  assert.equal(last(state).reviewNote, 'Check the quantity against the store book.');
  assert.equal(balance(approve(state)).balanceKg, 40);
});

test('food: approved records are immutable and approval preserves exactly the reviewed details', () => {
  const pending = save(emptyState(), { totalCost: 190000, notes: 'Original receipt details' });
  const before = structuredClone(last(pending)), state = approve(pending);
  const entry = last(state);
  assert.equal(entry.quantityKg, before.quantityKg);
  assert.equal(entry.totalCost, before.totalCost);
  assert.equal(entry.notes, before.notes);
  assert.equal(entry.approvedBy, manager.id);
  assert.equal(entry.approvedAt, NOW.toISOString());
  assert.throws(() => save(state, { ...entry, expectedVersion: entry.version, quantityKg: 500 }), /locked/);
  for (const type of ['food.approve', 'food.return', 'food.cancel']) assert.throws(() => act(state, type, { id: entry.id, expectedVersion: entry.version, reason: 'Change' }, type === 'food.cancel' ? clerk : manager), /locked/);
  assert.equal(last(pending).status, 'pending', 'applyAction leaves caller state untouched');
});

test('food: clerk cancellation preserves the record and audit trail without altering stock', () => {
  let state = save(emptyState(), { kind: 'opening', quantityKg: 30 });
  const entry = last(state);
  assert.throws(() => act(state, 'food.cancel', { id: entry.id, expectedVersion: entry.version, reason: 'Duplicate' }, manager), /role/);
  assert.throws(() => act(state, 'food.cancel', { id: entry.id, expectedVersion: entry.version, reason: '' }), /reason.*required/i);
  state = act(state, 'food.cancel', { id: entry.id, expectedVersion: entry.version, reason: 'Wrong count, replaced with the supervisor book figure.' });
  assert.equal(state.foodEntries!.length, 1);
  assert.equal(last(state).status, 'cancelled');
  assert.equal(last(state).cancelledBy, clerk.id);
  assert.equal(balance(state).balanceKg, 0);
  assert.throws(() => save(state, { ...last(state), expectedVersion: last(state).version }), /locked/);
  state = save(state, { kind: 'opening', quantityKg: 25 });
  assert.equal(balance(approve(state)).balanceKg, 25, 'cancelled opening does not block the corrected count');
});

test('food: usage approval cannot consume an unapproved restock and failed approval is atomic', () => {
  let state = save(emptyState(), { quantityKg: 20 });
  const restockId = last(state).id;
  state = legacyIssue(state, { kind: 'usage', quantityKg: 5 });
  const usageId = last(state).id, snapshot = JSON.stringify(state);
  assert.throws(() => approve(state, usageId), /exceeds approved stock/);
  assert.equal(JSON.stringify(state), snapshot, 'rejected approval changed neither inventory nor audit');
  state = approve(state, restockId);
  assert.equal(balance(approve(state, usageId)).balanceKg, 15);
});

test('food: backdated usage cannot create an earlier negative balance even when current stock is sufficient', () => {
  let state = approved(emptyState(), { date: '2026-12-10', quantityKg: 100 });
  state = legacyIssue(state, { kind: 'usage', date: '2026-12-09', quantityKg: 1 });
  assert.equal(balance(state).balanceKg, 100);
  assert.throws(() => approve(state), /exceeds approved stock on 2026-12-09/);
});

test('food: approving another backdated usage cannot invalidate an already approved later day', () => {
  let state = approved(emptyState(), { date: '2026-12-07', quantityKg: 10 });
  state = approve(legacyIssue(state, { kind: 'usage', date: '2026-12-09', quantityKg: 8 }));
  state = approved(state, { date: '2026-12-10', quantityKg: 100 });
  state = legacyIssue(state, { kind: 'usage', date: '2026-12-08', quantityKg: 3 });
  assert.throws(() => approve(state), /exceeds approved stock on 2026-12-09/);
  assert.equal(balance(state).balanceKg, 102);
});

test('food: opening stock is unique per item and must precede the approved ledger', () => {
  let state = save(emptyState(), { kind: 'opening' });
  assert.throws(() => save(state, { kind: 'opening', date: '2026-12-08' }), /already has an opening/);
  state = approve(state);
  assert.throws(() => save(state, { kind: 'opening' }), /already has an opening/);
  state = save(state, { date: '2026-12-06' });
  assert.throws(() => approve(state), /no later than the first approved/);
  const restocked = approved(emptyState(), { date: '2026-12-07' });
  assert.throws(() => save(restocked, { kind: 'opening', date: '2026-12-08' }), /no later than the first approved/);
  assert.doesNotThrow(() => save(restocked, { kind: 'opening', date: '2026-12-07' }));
});

test('food: same-day incoming stock is available for that day and decimal salt is exact', () => {
  let state = approved(emptyState(), { item: 'salt', quantityKg: .1 });
  state = approved(state, { item: 'salt', quantityKg: .2 });
  state = approve(legacyIssue(state, { item: 'salt', kind: 'usage', quantityKg: .3 }));
  assert.equal(balance(state, 'salt').balanceKg, 0);
  assert.equal(balance(state, 'salt').restockedKg, .3);
  assert.equal(balance(state, 'beans').balanceKg, 0, 'one item cannot cover another item');
  state = legacyIssue(state, { kind: 'usage', quantityKg: .001 });
  assert.throws(() => approve(state), /Beans usage exceeds/);
});

test('food: inclusive date-range report reconciles starting stock, receipts, usage and closing stock', () => {
  let state = approved(emptyState(), { kind: 'opening', date: '2026-12-06', quantityKg: 20 });
  state = approved(state, { date: '2026-12-07', quantityKg: 15, totalCost: 50000 });
  state = approve(legacyIssue(state, { kind: 'usage', date: '2026-12-07', quantityKg: 5 }));
  state = approve(legacyIssue(state, { kind: 'usage', date: '2026-12-08', quantityKg: 8 }));
  state = approved(state, { item: 'posho', kind: 'opening', date: '2026-12-07', quantityKg: 30 });
  state = approve(legacyIssue(state, { item: 'posho', kind: 'usage', date: '2026-12-08', quantityKg: 10 }));
  state = approve(legacyIssue(state, { kind: 'usage', date: '2026-12-09', quantityKg: 2 }));
  state = legacyIssue(state, { kind: 'usage', date: '2026-12-08', quantityKg: 4 });
  const report = foodReport(state, '2026-12-07', '2026-12-08');
  assert.deepEqual(report.rows[0], { item: 'beans', label: 'Beans', openingKg: 20, openingAddedKg: 0, restockedKg: 15, usedKg: 13, closingKg: 22, restockCost: 50000, approvedEntries: 3, pendingCount: 1 });
  assert.equal(report.rows[1].openingKg, 0);
  assert.equal(report.rows[1].openingAddedKg, 30);
  assert.equal(report.rows[1].closingKg, 20);
  assert.equal(report.pendingCount, 1);
  assert.equal(report.totalUsageKg, 23);
  assert.deepEqual(report.daily, [{ date: '2026-12-07', beans: 5, posho: 0, salt: 0, totalKg: 5 }, { date: '2026-12-08', beans: 8, posho: 10, salt: 0, totalKg: 18 }]);
  assert.ok(report.entries.every(entry => entry.status === 'approved' && entry.date >= report.from && entry.date <= report.to));
  assert.equal(foodBalances(state, '2026-12-08')[0].balanceKg, 22);
});

test('food: report safely supports a legacy estate without food data and rejects invalid ranges', () => {
  const legacy = emptyState(); delete legacy.foodEntries;
  assert.deepEqual(foodBalances(legacy).map(row => row.balanceKg), [0, 0, 0]);
  assert.equal(foodReport(legacy, '2026-12-07', '2026-12-12').entries.length, 0);
  assert.throws(() => foodReport(legacy, '2026-12-12', '2026-12-07'), /on or before/);
  assert.throws(() => foodReport(legacy, '2026-02-30', '2026-12-12'), /calendar/);
  assert.equal(save(legacy).foodEntries!.length, 1);
});

test('food: every transition records exact before and after data without changing payroll cash', () => {
  let state = save(emptyState(), { totalCost: 200000 });
  const created = structuredClone(last(state));
  assert.equal(state.audit.at(-1)?.action, 'food.save');
  assert.equal(JSON.parse(state.audit.at(-1)!.detail).before, null);
  state = approve(state);
  const audit = state.audit.at(-1)!;
  assert.equal(audit.action, 'food.approve');
  assert.equal(audit.actorId, manager.id);
  assert.deepEqual(JSON.parse(audit.detail).before, JSON.parse(JSON.stringify(created)));
  assert.equal(JSON.parse(audit.detail).after.approvedBy, manager.id);
  assert.deepEqual(state.cash, []);
  assert.deepEqual(state.expenses, []);
  assert.deepEqual(state.payments, []);
});
