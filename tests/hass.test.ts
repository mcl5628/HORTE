import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, emptyState } from '../lib/domain';
import { hassCanApprove, hassCanRecord, hassSummary } from '../lib/hass';
import { previousWeekDrafts } from '../lib/drafts';
import { buildAttention } from '../lib/attention';
import type { Action, Actor, EstateState, HassEntry } from '../lib/types';

const NOW = new Date('2026-12-16T11:00:00+03:00');
const clerk: Actor = { id: 'hass-clerk', email: 'clerk@horte.test', name: 'Clerk', roles: ['clerk'], today: '2026-12-16' };
const manager: Actor = { id: 'hass-manager', email: 'manager@horte.test', name: 'Manager', roles: ['manager'], today: '2026-12-16' };
const director: Actor = { id: 'hass-director', email: 'director@horte.test', name: 'Director', roles: ['director'], today: '2026-12-16' };
const supervisor: Actor = { id: 'hass-supervisor', email: 'supervisor@horte.test', name: 'Supervisor', roles: ['supervisor'], team: 'hass' };
const act = (state: EstateState, type: string, payload: Record<string, unknown>, actor = clerk) => applyAction(state, { type, payload } satisfies Action, actor, NOW);
const inputPayload = { kind: 'input', date: '2026-12-15', block: 'Hass Block A', item: 'Fertilizer', quantity: 20, unit: 'kg', reference: 'HASS-BOOK-1', inputCategory: 'Fertilizer' };
const harvestPayload = { kind: 'harvest', date: '2026-12-15', block: 'Hass Block A', item: 'Hass avocados', quantity: 140.5, unit: 'kg', reference: 'HASS-BOOK-2', grade: 'Grade A', fruitCount: 420, crates: 16, destination: 'Packing shed', variety: 'Hass' };
function stock(state=emptyState(),product='Fertilizer',unit='kg') {
  state = act(state,'teaInput.save',{kind:'opening', date:'2026-12-01',category:'Fertilizer',product,unit,quantity:150,fields:['hass'],reference:'OPEN'});
  const {id,version}=state.teaInputEntries!.at(-1)!;
  return act(state,'teaInput.approve',{id,version},manager);
}
function save(state: EstateState, kind: HassEntry['kind'], extra: Record<string, unknown> = {}) {
  return act(state, 'hass.save', { ...(kind === 'input' ? inputPayload : harvestPayload), ...extra });
}
function approve(state: EstateState, index = 0) {
  const entry = state.hassEntries![index];
  return act(state, 'hass.approve', { id: entry.id, version: entry.version }, manager);
}

test('Hass input and harvest are separate saved records; only approved entries reach reports', () => {
  let state = save(stock(), 'input', { quantity: 22.5 });
  state = save(state, 'harvest');
  assert.equal(state.hassEntries?.length, 2);
  assert.ok(state.hassEntries?.every(e => e.status === 'pending' && e.id.startsWith('hass_')));
  let report = hassSummary(state, '2026-12-01', '2026-12-16');
  assert.equal(report.harvestedKg, 0);
  assert.equal(report.inputs, 0);
  state = approve(state);
  report = hassSummary(state, '2026-12-01', '2026-12-16');
  assert.equal(report.inputs, 1);
  assert.equal(report.inputTotals.kg, 22.5);
  assert.equal(report.harvestedKg, 0);
  state = approve(state, 1);
  report = hassSummary(state, '2026-12-01', '2026-12-16');
  assert.equal(report.harvestBatches, 1);
  assert.equal(report.harvestedKg, 140.5);
  assert.deepEqual({ fruits: report.fruits, crates: report.crates }, { fruits: 420, crates: 16 });
  assert.deepEqual(report.blocks, [{ block: 'Hass Block A', kg: 140.5, batches: 1, fruits: 420, crates: 16 }]);
});

test('Hass input units remain separate and approved harvests are grouped by block', () => {
  let state = emptyState();
  for (const [unit, quantity] of [['kg', 4.25], ['litres', 1.5], ['pieces', 125], ['bags', 2]] as const) {
    state = stock(state,`Input ${unit}`,unit);
    state = save(state, 'input', { unit, quantity, item: `Input ${unit}`, reference: `REF-${unit}` });
    state = approve(state, state.hassEntries!.length - 1);
  }
  state = save(state, 'harvest', { date: '2026-12-14', quantity: 100, block: 'Block B', fruitCount: 700, crates: 12 });
  state = approve(state, state.hassEntries!.length - 1);
  state = save(state, 'harvest', { date: '2026-12-15', quantity: 12.375, block: 'Block B', fruitCount: 200, crates: 3 });
  state = approve(state, state.hassEntries!.length - 1);
  const report = hassSummary(state, '2026-12-14', '2026-12-15');
  assert.deepEqual(report.inputTotals, { kg: 4.25, litres: 1.5, pieces: 125, bags: 2 });
  assert.equal(report.harvestedKg, 112.375);
  assert.deepEqual(report.blocks, [{ block: 'Block B', kg: 112.375, batches: 2, fruits: 900, crates: 15 }]);
  assert.equal(hassSummary(state, '2026-12-14', '2026-12-14').harvestedKg, 100);
  assert.equal(hassSummary(state, '2026-12-16', '2026-12-16').harvestBatches, 0);
});

test('Hass approval is manager-only, independent of record entry, and locks the record', () => {
  let state = save(emptyState(), 'harvest');
  const entry = state.hassEntries![0];
  assert.equal(hassCanRecord(clerk), true);
  assert.equal(hassCanRecord(manager), false);
  assert.equal(hassCanApprove(manager, entry), true);
  assert.equal(hassCanApprove({ ...manager, id: clerk.id }, entry), false);
  assert.throws(() => act(state, 'hass.approve', { id: entry.id, version: entry.version }, clerk), /role/);
  assert.throws(() => act(state, 'hass.approve', { id: entry.id, version: entry.version }, director), /role/);
  assert.throws(() => act(state, 'hass.save', harvestPayload, manager), /role/);
  assert.throws(() => act(state, 'hass.save', harvestPayload, director), /role/);
  assert.throws(() => act(state, 'hass.save', harvestPayload, supervisor), /role/);
  state = approve(state);
  const approved = state.hassEntries![0];
  assert.equal(approved.status, 'approved');
  assert.equal(approved.approvedBy, manager.id);
  assert.throws(() => act(state, 'hass.save', { ...harvestPayload, id: entry.id, version: approved.version }), /Approved or cancelled/);
  assert.throws(() => act(state, 'hass.cancel', { id: entry.id, version: approved.version, reason: 'Undo' }), /cancel/);
  assert.throws(() => act(state, 'hass.approve', { id: entry.id, version: approved.version }, manager), /separate manager/);
});

test('Hass validates work date, units, quantity, grade, fruit counts, references and input category', () => {
  const state = emptyState();
  const invalid = (kind: HassEntry['kind'], payload: Record<string, unknown>, expected: RegExp) =>
    assert.throws(() => save(state, kind, payload), expected);
  invalid('harvest', { date: '2026-12-17' }, /future/);
  invalid('harvest', { date: '2026-02-30' }, /valid activity date/);
  invalid('harvest', { quantity: -1 }, /positive/);
  invalid('harvest', { quantity: 0 }, /positive/);
  invalid('harvest', { quantity: Number.NaN }, /positive/);
  invalid('harvest', { quantity: 1.0001 }, /3 decimal/);
  invalid('harvest', { unit: 'crates' }, /kilograms/);
  invalid('harvest', { fruitCount: 2.3 }, /whole number/);
  invalid('harvest', { crates: -1 }, /whole number/);
  invalid('harvest', { grade: 'Best' }, /valid harvest grade/);
  invalid('harvest', { block: '' }, /required/);
  invalid('harvest', { reference: '' }, /required/);
  invalid('input', { unit: 'gallons' }, /valid input unit/);
  invalid('input', { inputCategory: 'Made-up' }, /valid input category/);
  invalid('input', { areaAcres: -2 }, /zero or a positive/);
  invalid('input', { supplier: 'x'.repeat(151) }, /too long/);
});

test('returned Hass entries can be edited and resubmitted; stale versions and invalid cancellations are rejected', () => {
  let state = save(stock(), 'input');
  const first = state.hassEntries![0];
  assert.throws(() => act(state, 'hass.return', { id: first.id, version: first.version, reason: '' }, manager), /required/);
  state = act(state, 'hass.return', { id: first.id, version: first.version, reason: 'Verify input supplier' }, manager);
  const returned = state.hassEntries![0];
  assert.equal(returned.status, 'returned');
  assert.throws(() => act(state, 'hass.approve', { id: first.id, version: first.version }, manager), /changed/);
  assert.throws(() => act(state, 'hass.save', { ...inputPayload, id: first.id, version: first.version }), /changed/);
  state = save(state, 'input', { id: first.id, version: returned.version, supplier: 'Approved supplier' });
  assert.equal(state.hassEntries![0].status, 'pending');
  assert.equal(state.hassEntries![0].supplier, 'Approved supplier');
  assert.equal(state.hassEntries![0].recordedBy, first.recordedBy);
  const pending = state.hassEntries![0];
  assert.throws(() => act(state, 'hass.cancel', { id: pending.id, version: pending.version, reason: '' }), /required/);
  state = act(state, 'hass.cancel', { id: pending.id, version: pending.version, reason: 'Duplicate supervisor entry' });
  assert.equal(state.hassEntries![0].status, 'cancelled');
  assert.equal(hassSummary(state, '2026-12-01', '2026-12-16').inputs, 0);
});

test('Hass drafts preserve old dates and attention alerts use the assigned role only', () => {
  let state = save(stock(), 'input', { date: '2026-12-08' });
  const first = state.hassEntries![0];
  state = save(state, 'harvest', { date: '2026-12-15' });
  const current = state.hassEntries![1];
  const futureWeek = new Date('2026-12-16T12:00:00+03:00');
  const previous = previousWeekDrafts(state, clerk, futureWeek);
  const draft = previous.find(x => x.sourceId === first.id)!;
  assert.equal(draft.kind, 'hass');
  assert.equal(draft.target.recordId, first.id);
  assert.equal(draft.weekStart, '2026-12-07');
  assert.equal(draft.view, 'hass');
  assert.equal(previous.some(x => x.sourceId === current.id), false);
  assert.equal(buildAttention(state, manager, futureWeek).find(x => x.id === 'hass-approval')?.count, 1);
  assert.equal(buildAttention(state, director, futureWeek).some(x => x.id === 'hass-approval'), false);
  state = act(state, 'hass.return', { id: current.id, version: current.version, reason: 'Please confirm batch weight' }, manager);
  assert.equal(buildAttention(state, clerk, futureWeek).find(x => x.id === 'hass-returned')?.count, 1);
  assert.equal(buildAttention(state, manager, futureWeek).some(x => x.id === 'hass-returned'), false);
});

test('Hass actions emit auditable before/after changes without touching generic production or payroll', () => {
  const initial = emptyState();
  let state = save(initial, 'harvest');
  assert.equal(initial.hassEntries?.length, 0);
  assert.deepEqual(state.production, []);
  assert.equal(state.audit.at(-1)?.action, 'hass.save');
  assert.equal(state.audit.length, 1);
  state = approve(state);
  assert.equal(state.audit.length, 2);
  assert.equal(state.audit.at(-1)?.action, 'hass.approve');
  assert.deepEqual(state.sales, []);
  assert.deepEqual(state.weeks, []);
});
