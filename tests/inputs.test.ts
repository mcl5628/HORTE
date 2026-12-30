import test from 'node:test';
import { withFieldWorkers } from './input-attendance';
import assert from 'node:assert/strict';
import { applyAction, emptyState } from '../lib/domain';
import { buildAttention } from '../lib/attention';
import { teaInputSummary, estateStock, availableInputs } from '../lib/tea-inputs';
import type { Actor, EstateState, Crop } from '../lib/types';

const day = '2026-12-16',
  now = new Date(day + 'T10:00:00Z');
const clerk: Actor = { id: 'clerk', name: 'Clerk', email: 'clerk@example.test', roles: ['clerk'], today: day };
const manager: Actor = {
  id: 'manager',
  name: 'Manager',
  email: 'manager@example.test',
  roles: ['manager'],
  today: day,
};
const opening = {
  kind: 'opening',
  date: '2026-12-10',
  product: 'Plant food',
  category: 'Fertilizer',
  unit: 'kg',
  quantity: 50,
  reference: 'OP',
  reorderAt: 10,
  fields: ['coffee', 'tea', 'hass'],
};
const use = {
  kind: 'input',
  date: '2026-12-12',
  item: opening.product,
  inputCategory: opening.category,
  unit: 'kg',
  quantity: 15,
  reference: 'C1',
  block: 'North',
};
const act = (s: EstateState, type: string, payload: Record<string, unknown>, actor = clerk) =>
  applyAction(s, { type, payload }, actor, now);
const approve = (s: EstateState, src = 'teaInput', idx = -1) => {
  const { id, version } = (
    src === 'teaInput' ? s.teaInputEntries : src === 'coffee' ? s.coffeeEntries : s.hassEntries
  )!.at(idx)!;
  return act(s, src + '.approve', { id, version }, manager);
};
const store = (fields: Crop[] = ['coffee', 'tea', 'hass']) => {
  const state = approve(act(emptyState(), 'teaInput.save', { ...opening, fields }));
  for (const team of ['coffee', 'tea_casuals', 'hass'] as const)
    withFieldWorkers(state, team, use.date, '2026-12-11');
  return state;
};
const left = (s: EstateState) => estateStock(s, day)[0].balance;

for (const team of ['tea_casuals', 'coffee', 'hass'] as const) {
  test(`${team} input use needs a present casual on the work date at save and approval`, () => {
    const src = team === 'tea_casuals' ? 'teaInput' : team;
    const payload = src === 'teaInput'
      ? { ...opening, kind: 'application', date: use.date, block: use.block, quantity: use.quantity }
      : use;
    const state = store();
    const mark = state.attendance.find(a => a.date === use.date && a.team === team)!;
    const worker = state.people.find(p => p.id === mark.personId)!;
    mark.status = 'no_work';
    // Other fields and the same worker on a different date cannot qualify.
    assert.throws(() => act(state, src + '.save', payload), /casual worker/);
    mark.status = 'present';
    worker.kind = 'staff';
    assert.throws(() => act(state, src + '.save', payload), /casual worker/);
    worker.kind = 'casual';
    mark.team = 'tea_pluckers';
    assert.throws(() => act(state, src + '.save', payload), /casual worker/);
    mark.team = team;
    const pending = act(state, src + '.save', payload);
    const { id, version } = pending[`${src}Entries` as const]!.at(-1)!;
    pending.attendance = [];
    assert.throws(() => act(pending, src + '.save', { ...payload, id, version }), /casual worker/);
    assert.throws(() => approve(pending, src), /casual worker/);
    assert.equal(left(pending), 50);
    assert.doesNotThrow(() => act(pending, src + '.return', { id, version, reason: 'Check register' }, manager));
    pending.attendance.push(mark);
    assert.equal(left(approve(pending, src)), 35);
  });
}

test('one shared balance, identical block names remain distinct by crop, matching normalized product and unit', () => {
  let s = store();
  s = act(s, 'coffee.save', { ...use, item: 'PLANT   food' });
  s = act(s, 'hass.save', { ...use, quantity: 23.125 });
  s = act(s, 'teaInput.save', {
    ...opening,
    kind: 'application',
    date: use.date,
    block: use.block,
    quantity: 2.875,
  });
  assert.equal(left(s), 50);
  s = approve(s, 'coffee');
  s = approve(s, 'hass');
  s = approve(s);
  assert.equal(left(s), 9);
  assert.equal(teaInputSummary(s, use.date, day).usage[0].quantity, 41);
  assert.equal(teaInputSummary(s, use.date, day).blocks.length, 3);
  assert.equal(teaInputSummary(s, use.date, day, 'tea').applicationCount, 1);
  assert.equal(
    buildAttention(s, manager, now).filter((i) => i.view === 'inputs' && i.id.startsWith('tea-low:')).length,
    1,
  );
  assert.equal(s.teaInputEntries!.length, 2);
  assert.equal(s.expenses.length, 0);
  assert.throws(() => approve(s, 'coffee'), /separate/);
});
test('field reassignment affects selection only after approval, without creating stock', () => {
  let s = store(['coffee']);
  assert.throws(() => act(s, 'hass.save', use), /assignment/);
  assert.throws(() => act(s, 'teaInput.save', { ...opening, kind: 'assignment', fields: [] }), /field/);
  assert.throws(() => act(s, 'teaInput.save', { ...opening, kind: 'assignment', fields: ['invalid'] }), /field/);
  assert.throws(() => act(s, 'coffee.save', { ...use, unit: 'bags' }), /Insufficient/);
  s = act(s, 'teaInput.save', { ...opening, kind: 'assignment', date: '2026-12-11', fields: ['hass'] });
  assert.deepEqual(availableInputs(s, 'hass', day), []);
  s = approve(s);
  assert.equal(left(s), 50);
  assert.equal(availableInputs(s, 'hass', day).length, 1);
  assert.equal(availableInputs(s, 'coffee', day).length, 0);
  assert.equal(availableInputs(s, 'coffee', opening.date).length, 1);
  s = approve(act(s, 'hass.save', use), 'hass');
  s = act(s, 'teaInput.save', { ...opening, kind: 'assignment', date: use.date, fields: ['tea'] });
  assert.throws(() => approve(s), /conflicts/);
});
test('competing pending issues cannot overdraw, including backdated use before a later restock', () => {
  let s = act(store(), 'coffee.save', { ...use, quantity: 45 });
  s = act(s, 'hass.save', use);
  s = approve(s, 'coffee');
  assert.throws(() => approve(s, 'hass'), /Insufficient/);
  s = approve(act(s, 'teaInput.save', { ...opening, date: day, kind: 'restock', quantity: 80 }));
  assert.equal(left(s), 85);
  assert.throws(() => approve(s, 'hass'), /Insufficient/);
  assert.throws(() => act(s, 'coffee.save', { ...use, date: '2026-12-11' }), /Insufficient/);
  const { id, version } = s.hassEntries![0];
  s = act(s, 'hass.cancel', { id, version, reason: 'Check source book' });
  assert.equal(left(s), 85);
});
test('old tea stocks stay tea-only and legacy approved free-text entries do not cause retroactive deductions', () => {
  let s = store();
  delete s.teaInputEntries![0].fields;
  s.coffeeEntries = [
    {
      ...use,
      unit: 'kg',
      kind: 'input',
      id: 'old',
      status: 'approved',
      recordedAt: day,
      recordedBy: 'c',
      recordedByName: 'Clerk',
      version: '0',
    },
  ];
  assert.deepEqual(estateStock(s, day)[0].fields, ['tea']);
  assert.equal(left(s), 50);
  s.coffeeEntries[0].status = 'pending';
  assert.throws(() => approve(s, 'coffee'), /edit this entry/);
  assert.throws(() => act(s, 'coffee.save', { ...use, stockLinked: false }), /Insufficient/);
});
