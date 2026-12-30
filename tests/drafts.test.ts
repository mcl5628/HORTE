import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, availableRequisitionExpenses, calculateCash, calculatePayroll, canCancelPreviousRequisition, emptyState, expenseAwaitingRequisitionApproval, expenseDetailsLocked, getTeaSummary, getWeek, previewRequisition, REQUISITION_CANCELLATION_REASON_MAX } from '../lib/domain';
import { previousWeekDrafts } from '../lib/drafts';
import { readWeighingDraft, writeWeighingDraft } from '../lib/weighing-draft';
import { canCreateFoodOpening, foodBalances, foodReport } from '../lib/food';
import { currentWorkWeek, inWorkWeek, isPreviousWeek, workWeekOf } from '../lib/work-weeks';
import type { Actor, EstateState, Expense, FoodEntry, PayRequisition, Person } from '../lib/types';

const OLD = '2026-12-07', CURRENT = '2026-12-14';
const NOW = new Date('2026-12-18T09:00:00+03:00');
const clerk: Actor = { id: 'draft-clerk', name: 'Clerk', email: 'clerk@horte.test', roles: ['clerk'], today: '2026-12-18' };
const manager: Actor = { id: 'draft-manager', name: 'Manager', email: 'manager@horte.test', roles: ['manager'], today: '2026-12-18' };
const director: Actor = { id: 'draft-director', name: 'Director', email: 'director@horte.test', roles: ['director'], today: '2026-12-18' };
const supervisor: Actor = { id: 'draft-supervisor', name: 'Supervisor', email: 'supervisor@horte.test', roles: ['supervisor'], team: 'tea_pluckers' };
const instant = (date: string, time = '12:00:00') => new Date(`${date}T${time}+03:00`);
test('weighing drafts preserve zeros and the book reference per clerk, workday and environment', () => {
  const entries = new Map<string,string>();
  const localStorage = {
    getItem: (key:string) => entries.get(key),
    setItem: (key:string, value:string) => entries.set(key,value),
    removeItem: (key:string) => entries.delete(key),
  };
  const draft = {weights:{one:'12.25',two:'0'},source:'Page 9'};
  Object.defineProperty(globalThis,'window',{configurable:true,value:{localStorage}});
  try {
    assert.equal(writeWeighingDraft(clerk,CURRENT,draft),true);
    assert.deepEqual(readWeighingDraft(clerk,CURRENT),{draft,temporary:false});
    assert.equal(readWeighingDraft({...clerk,id:'other'},CURRENT),undefined);
    assert.equal(readWeighingDraft({...clerk,online:true},CURRENT),undefined);
    assert.equal(readWeighingDraft({...manager,id:clerk.id},CURRENT),undefined);
    assert.equal(readWeighingDraft(clerk,OLD),undefined);
    writeWeighingDraft(clerk,OLD,{source:'Yesterday',weights:{}});
    writeWeighingDraft(clerk,CURRENT,null);
    assert.equal(readWeighingDraft(clerk,CURRENT),undefined);
    assert.equal(readWeighingDraft(clerk,OLD)?.draft.source,'Yesterday');
    localStorage.setItem=()=>{throw Error('Storage full')};
    assert.equal(writeWeighingDraft(clerk,CURRENT,draft),false);
    assert.deepEqual(readWeighingDraft(clerk,CURRENT),{draft,temporary:true});
    writeWeighingDraft(clerk,CURRENT,null);
  } finally {
    Reflect.deleteProperty(globalThis,'window');
  }
});
const action = (state: EstateState, type: string, payload: Record<string, unknown>, actor = clerk, now = NOW) => applyAction(state, { type, payload }, actor, now);
const food = (changes: Partial<FoodEntry> = {}): FoodEntry => ({ id: 'old-food', item: 'beans', kind: 'restock', date: OLD, quantityKg: 20, source: 'Stores page 3', status: 'pending', version: 'food-v1', recordedAt: '2026-12-07T09:00:00Z', recordedBy: clerk.id, recordedByName: clerk.name, ...changes });
const expense = (changes: Partial<Expense> = {}): Expense => ({ id: 'old-expense', date: OLD, crop: 'shared', category: 'other', asset: '', supplier: 'Supplier', description: 'Original-week supplies', amount: 7000, paid: 0, reference: 'Voucher E1', recordedBy: clerk.id, recordedByName: clerk.name, version: 'expense-v1', ...changes });
const person = (changes: Partial<Person> = {}): Person => ({ id: 'worker', workerNo: 'CF-001', name: 'Worker', kind: 'casual', team: 'coffee', active: true, recruitmentWeek: CURRENT, recruitedOn: CURRENT, ...changes });
const request = (weekStart = OLD): PayRequisition => ({ id: `req-${weekStart}`, weekStart, days: [], leafEstimates: [], casualEstimates: [], expenses: [], staff: [], actualCasual: 0, actualLeaf: 0, estimatedLeaf: 0, estimatedCasual: 0, wages: 0, wageCashHeld: 0, wageRequest: 0, expenseTotal: 0, total: 0, submittedAt: `${weekStart}T09:00:00Z`, submittedBy: clerk.id, submittedByName: clerk.name });
function saveFood(state: EstateState, changes: Record<string, unknown> = {}) {
  return action(state, 'food.save', { item: 'beans', kind: 'restock', date: CURRENT, quantityKg: 10, source: 'Stores page 8', ...changes });
}
function approveFood(state: EstateState, id: string) {
  const entry = state.foodEntries!.find(row => row.id === id)!;
  return action(state, 'food.approve', { id, expectedVersion: entry.version }, manager);
}
function currentEstate(): EstateState {
  const state = emptyState();
  state.weeklyCasualStart = OLD; state.weeklyPluckerStart = OLD;
  state.people.push(person());
  state.rates.push({ id: 'coffee-rate', team: 'coffee', amount: 5000, effectiveFrom: OLD, reason: 'Work-date rate', createdAt: '2026-12-01T09:00:00Z', createdBy: manager.id });
  state.attendance.push({ id: 'current-attendance', personId: 'worker', date: CURRENT, team: 'coffee', status: 'present', source: 'Supervisor page 10' });
  return state;
}
function requestWithExpense(state: EstateState, weekStart: string, source: Expense, changes: Partial<PayRequisition> = {}) {
  const requested = source.amount - source.paid;
  const requisition: PayRequisition = { ...request(weekStart), expenses: [{ expense: structuredClone(source), requested }], expenseTotal: requested, total: requested, ...changes };
  state.weeks.push({ ...getWeek(state, weekStart), requisition });
  return requisition;
}
const approvedExpense = () => expense({ approvedAt: '2026-12-10T09:00:00Z', approvedBy: manager.id, approvedByName: manager.name });

test('draft boundary is Monday midnight Uganda time, including Sunday and year changes', () => {
  assert.equal(currentWorkWeek(instant('2026-12-13', '23:59:59')), OLD);
  assert.equal(currentWorkWeek(new Date('2026-12-13T21:00:00Z')), CURRENT);
  assert.equal(isPreviousWeek('2026-12-13', instant('2026-12-13', '23:59:59')), false);
  assert.equal(isPreviousWeek('2026-12-13', instant(CURRENT, '00:00:00')), true);
  assert.equal(currentWorkWeek(instant('2027-01-01')), '2026-12-28');
  assert.equal(currentWorkWeek(instant('2027-01-04')), '2027-01-04');
  assert.equal(workWeekOf('2027-01-03'), '2026-12-28');
  assert.equal(inWorkWeek('2027-01-03', '2026-12-28'), true);
  assert.equal(inWorkWeek('2027-01-04', '2026-12-28'), false);
});

test('earlier food and expenses become read-only-indexed drafts with original dates and no mutations', () => {
  const state = emptyState();
  state.foodEntries = [food(), food({ id: 'returned', item: 'salt', status: 'returned', reviewNote: 'Confirm the source weight' }), food({ id: 'approved', status: 'approved', approvedAt: '2026-12-08T09:00:00Z' }), food({ id: 'cancelled', status: 'cancelled' }), food({ id: 'current', date: CURRENT })];
  state.expenses = [expense(), expense({ id: 'approved-expense', approvedAt: '2026-12-08T09:00:00Z' }), expense({ id: 'current-expense', date: CURRENT })];
  const before = structuredClone(state);
  assert.equal(previousWeekDrafts(state, clerk, instant('2026-12-13', '23:59:59')).length, 0);
  const drafts = previousWeekDrafts(state, manager, instant(CURRENT, '00:00:00'));
  assert.deepEqual(drafts.map(row => row.id).sort(), ['expense:old-expense', 'food:old-food', 'food:returned']);
  assert.ok(drafts.every(row => row.weekStart === OLD && row.target.weekStart === OLD && row.target.recordId === row.sourceId));
  assert.ok(drafts.filter(row => row.kind === 'food').every(row => row.view === 'inputs' && row.target.storeSection === 'foods'));
  assert.equal(drafts.find(row => row.id === 'food:returned')?.detail, 'Confirm the source weight');
  assert.deepEqual(previousWeekDrafts(state, supervisor, NOW), []);
  assert.equal(previousWeekDrafts(state, director, NOW).length, 3);
  assert.deepEqual(state, before);
});

test('old pending stock cannot reserve a new week opening or create a second approved opening', () => {
  let state = saveFood(emptyState(), { kind: 'opening', date: OLD, quantityKg: 100 });
  const old = state.foodEntries![0];
  assert.equal(canCreateFoodOpening(state, 'beans', CURRENT), true);
  state = saveFood(state, { kind: 'opening', date: CURRENT, quantityKg: 20 });
  const current = state.foodEntries![1];
  assert.equal(canCreateFoodOpening(state, 'beans', '2026-12-15'), false);
  assert.throws(() => saveFood(state, { kind: 'opening', date: '2026-12-15' }), /already has an opening/);
  state = approveFood(state, current.id);
  assert.equal(foodBalances(state, '2026-12-18')[0].balanceKg, 20);
  assert.equal(state.foodEntries![0].status, 'pending');
  assert.equal(canCreateFoodOpening(state, 'beans', '2026-12-21'), false, 'approved opening is never repeated in a later week');
  assert.throws(() => approveFood(state, old.id), /already has an opening/);
  assert.equal(previousWeekDrafts(state, manager, NOW).find(row => row.sourceId === old.id)?.weekStart, OLD);
  const cancel = action(state, 'food.cancel', { id: old.id, expectedVersion: old.version, reason: 'Earlier count superseded before approval' });
  assert.equal(previousWeekDrafts(cancel, manager, NOW).some(row => row.sourceId === old.id), false);
  assert.equal(foodBalances(cancel, '2026-12-18')[0].balanceKg, 20);
});

test('old unapproved food can be corrected within its source week but cannot move into another week', () => {
  let state = saveFood(emptyState(), { date: OLD });
  const original = state.foodEntries![0];
  state = saveFood(state, { ...original, expectedVersion: original.version, date: '2026-12-09', quantityKg: 12 });
  const revised = state.foodEntries![0];
  assert.equal(revised.date, '2026-12-09');
  assert.throws(() => saveFood(state, { ...revised, expectedVersion: revised.version, date: CURRENT }), /original week/);
  assert.throws(() => saveFood(state, { ...revised, expectedVersion: revised.version, date: '2026-11-30' }), /original week/);
  state = approveFood(state, revised.id);
  assert.equal(state.foodEntries![0].date, '2026-12-09');
  assert.equal(previousWeekDrafts(state, manager, NOW).length, 0);
  assert.equal(foodBalances(state, '2026-12-18')[0].balanceKg, 12, 'approved historical stock legitimately carries forward');
  assert.equal(foodReport(state, CURRENT, '2026-12-18').rows[0].restockedKg, 0);
  assert.equal(foodReport(state, CURRENT, '2026-12-18').rows[0].openingKg, 12);
});

test('old unapproved expense keeps its source week through correction and approval', () => {
  let state = emptyState(); state.expenses = [expense()];
  const old = state.expenses[0];
  state = action(state, 'expense.save', { ...old, expectedVersion: old.version, date: '2026-12-10', amount: 8000 });
  const revised = state.expenses[0];
  assert.throws(() => action(state, 'expense.save', { ...revised, expectedVersion: revised.version, date: CURRENT }), /original week/);
  assert.equal(availableRequisitionExpenses(state, CURRENT).length, 0);
  state = action(state, 'expense.approve', { id: revised.id, expectedVersion: revised.version }, manager);
  assert.equal(state.expenses[0].date, '2026-12-10');
  assert.equal(previousWeekDrafts(state, manager, NOW).length, 0);
  assert.equal(availableRequisitionExpenses(state, CURRENT)[0].id, old.id, 'an explicitly approved outstanding invoice remains a real obligation');
});

test('current wages, cash and requisition are unchanged by earlier unapproved work', () => {
  const before = currentEstate(), after = structuredClone(before);
  after.people.push(person({ id: 'old-plucker', workerNo: 'PLC-001', team: 'tea_pluckers', recruitmentWeek: OLD, recruitedOn: OLD }));
  after.weighings.push({ id: 'old-draft-weight', workerId: 'old-plucker', date: OLD, round: 'Daily', kg: 200, block: '', source: 'Old plucker book' });
  after.expenses.push(expense()); after.foodEntries = [food({ kind: 'usage', quantityKg: 999 })];
  after.weeks.push({ ...getWeek(after, OLD), requisition: request() });
  after.cash.push({ id: 'old-cash', weekStart: OLD, type: 'receipt', date: '2026-12-11', amount: 80000, managerId: 'old-manager', reference: 'Original funding', recordedBy: clerk.id });
  assert.deepEqual(calculatePayroll(after, CURRENT), calculatePayroll(before, CURRENT));
  assert.deepEqual(calculateCash(after, CURRENT), calculateCash(before, CURRENT));
  assert.deepEqual(previewRequisition(after, CURRENT, CURRENT, [], {}, NOW), previewRequisition(before, CURRENT, CURRENT, [], {}, NOW));
  const submitted = action(after, 'requisition.submit', { weekStart: CURRENT, paymentDate: '2026-12-19', expenseIds: [], reasons: {} });
  assert.ok(submitted.weeks.find(week => week.weekStart === CURRENT)?.requisition);
  assert.equal(submitted.weeks.find(week => week.weekStart === OLD)?.requisition?.id, `req-${OLD}`);
  const payroll = action(after, 'payroll.approve', { weekStart: CURRENT }, { ...manager, today: '2026-12-19' }, instant('2026-12-19', '16:00:00'));
  assert.equal(payroll.weeks.find(week => week.weekStart === CURRENT)?.final?.total, 5000);
  assert.equal(payroll.weeks.find(week => week.weekStart === OLD)?.final, null);
});

test('weekly payroll drafts come from actual records or recruits, not empty stored weeks or staff-only attendance', () => {
  const state = emptyState();
  state.weeks = [getWeek(state, '2026-11-30'), getWeek(state, OLD)];
  state.people = [person({ id: 'old-casual', recruitmentWeek: OLD, recruitedOn: OLD }), person({ id: 'staff', kind: 'staff', recruitmentWeek: undefined, staffRole: 'clerk' })];
  state.attendance = [{ id: 'staff-only', personId: 'staff', date: '2026-11-23', team: 'coffee', status: 'present', source: 'Staff book' }];
  const drafts = previousWeekDrafts(state, clerk, NOW);
  assert.deepEqual(drafts.map(row => row.id), [`payroll:${OLD}`]);
  assert.match(drafts[0].detail, /Review the original week/);
  assert.equal(drafts[0].target.payrollTab, 'weekly');
  state.weeks[1].final = { id: 'approved-pay', approvedAt: NOW.toISOString(), approvedBy: manager.id, rows: [], total: 0 };
  assert.equal(previousWeekDrafts(state, clerk, NOW).length, 0, 'approved but unpaid payroll is not relabelled as a draft');
});

test('draft index catches errors inside a historical payroll without breaking current work', () => {
  const state = currentEstate();
  state.people.push(person({ id: 'old', recruitmentWeek: OLD, recruitedOn: OLD }));
  state.attendance.push({ id: 'a', personId: 'old', date: OLD, team: 'coffee', status: 'present', source: 'A' }, { id: 'b', personId: 'old', date: OLD, team: 'coffee', status: 'present', source: 'B' });
  const draft = previousWeekDrafts(state, manager, NOW).find(row => row.kind === 'payroll')!;
  assert.match(draft.detail, /Duplicate attendance/);
  assert.equal(draft.amount, undefined);
  assert.equal(calculatePayroll(state, CURRENT)[0].gross, 5000);
});

test('old leaf reports and unmatched receipts are separate original-date drafts and clear on completion', () => {
  const state = emptyState(); state.weeklyPluckerStart = OLD;
  state.people.push(person({ id: 'p', workerNo: 'PLC-001', team: 'tea_pluckers', recruitmentWeek: OLD, recruitedOn: '2026-12-11' }));
  state.deliveries.push({ id: 'load', code: 'D1', date: '2026-12-11', factory: 'Muzizi', transporter: '', vehicle: '', allocations: [{ weighingId: 'w1', kg: 20 }] });
  state.deliveries.push({ id: 'empty-load', code: 'D0', date: '2026-12-10', factory: 'Muzizi', transporter: '', vehicle: '', allocations: [] });
  state.receipts.push({ id: 'partial', number: 'F1', date: '2026-12-11', receivedDate: '2026-12-12', factoryKg: 8, billableKg: null, coverage: [{ deliveryId: 'load', fieldKg: 8 }] });
  let drafts = previousWeekDrafts(state, clerk, NOW);
  assert.deepEqual(drafts.filter(row => row.kind === 'leaf').map(row => row.date), ['2026-12-12']);
  assert.equal(drafts.find(row => row.kind === 'receipt')?.quantityKg, 12);
  assert.equal(drafts.find(row => row.kind === 'leaf')?.target.registerSection, 'tea_pluckers');
  state.dailyPluckingReports!.push({ id: 'report', date: '2026-12-12', weekStart: OLD, deliveryId: 'new-load', totalKg: 0, rows: [], source: 'Book', createdAt: NOW.toISOString(), createdBy: clerk.id, createdByName: clerk.name });
  state.receipts.push({ id: 'balance', number: 'F2', date: '2026-12-11', receivedDate: '2026-12-12', factoryKg: 12, billableKg: null, coverage: [{ deliveryId: 'load', fieldKg: 12 }] });
  drafts = previousWeekDrafts(state, clerk, NOW);
  assert.equal(drafts.some(row => row.kind === 'leaf' || row.kind === 'receipt'), false);
});

test('submitted historical requisition remains reviewable in its week; no late submission is fabricated', () => {
  const state = emptyState(); state.weeks.push({ ...getWeek(state, OLD), requisition: request() });
  const indexed = previousWeekDrafts(state, manager, NOW);
  assert.equal(indexed.length, 1); assert.equal(indexed[0].target.payrollTab, 'forecast');
  const approved = action(state, 'requisition.approve', { weekStart: OLD, id: request().id }, manager);
  assert.equal(previousWeekDrafts(approved, manager, NOW).length, 1, 'manager approval is still private');
  const released=action(approved, 'requisition.sendDirector', { weekStart: OLD, id: request().id }, manager);
  assert.equal(previousWeekDrafts(released, manager, NOW).length, 0);
  assert.equal(released.weeks[0].requisition!.weekStart, OLD);
  assert.throws(() => action(emptyState(), 'requisition.submit', { weekStart: OLD, cutoffDate: OLD, expenseIds: [], reasons: {} }), /current working week/);
});

test('inactive previous-week requisitions do not reserve current funding or supplier payment', () => {
  const base = currentEstate(); base.expenses.push(approvedExpense());
  const state = structuredClone(base), source = state.expenses[0];
  const old = requestWithExpense(state, OLD, source);
  assert.deepEqual(availableRequisitionExpenses(state, CURRENT), availableRequisitionExpenses(base, CURRENT));
  assert.deepEqual(previewRequisition(state, CURRENT, CURRENT, [source.id], {[source.id]:'Unpaid from the previous funding cycle.'}, NOW), previewRequisition(base, CURRENT, CURRENT, [source.id], {[source.id]:'Unpaid from the previous funding cycle.'}, NOW));
  assert.equal(expenseAwaitingRequisitionApproval(state, source.id, NOW), false);
  assert.equal(expenseAwaitingRequisitionApproval(state, source.id, instant('2026-12-13', '23:59:59')), true);
  assert.equal(expenseAwaitingRequisitionApproval(state, source.id, instant(CURRENT, '00:00:00')), false);
  const submitted = action(state, 'requisition.submit', { weekStart: CURRENT, paymentDate: '2026-12-19', expenseIds: [source.id], reasons: {[source.id]:'Previous-week invoice not funded in earlier cycle.'} });
  assert.equal(getWeek(submitted, CURRENT).requisition?.expenses[0].requested, 7000);
  assert.deepEqual(getWeek(submitted, OLD).requisition, old);
  assert.equal(expenseAwaitingRequisitionApproval(submitted, source.id, NOW), true);
  assert.deepEqual(availableRequisitionExpenses(submitted, CURRENT, undefined, NOW), []);
  assert.equal(availableRequisitionExpenses(submitted, CURRENT, undefined, instant('2026-12-18', '12:00:00'))[0].id, source.id);
  assert.throws(() => action(submitted, 'expense.pay', { id: source.id, amount: 7000, date: OLD, reference: 'Paid voucher' }, { ...clerk, today: '2026-12-11' }), /awaiting manager requisition approval/, 'server clock, not actor.today, decides the active reservation');
  const paid = action(state, 'expense.pay', { id: source.id, amount: 7000, date: OLD, reference: 'Paid voucher' }, { ...clerk, today: '2026-12-11' });
  assert.equal(paid.expenses[0].paid, 7000);
  assert.equal(getWeek(paid, OLD).requisition?.expenses[0].expense.paid, 0, 'frozen original snapshot is preserved');
  assert.throws(() => action(paid, 'requisition.approve', { weekStart: OLD, id: old.id }, manager), /changed after preparation|changed after submission/);
});

test('late requisition approval cannot supersede a current claim or fund an expense twice', () => {
  let state = currentEstate(); state.expenses.push(approvedExpense());
  const old = requestWithExpense(state, OLD, state.expenses[0]);
  state = action(state, 'requisition.submit', { weekStart: CURRENT, paymentDate: '2026-12-19', expenseIds: [state.expenses[0].id], reasons: {[state.expenses[0].id]:'Earlier-week expense not funded by last week.'} });
  const current = getWeek(state, CURRENT).requisition!;
  assert.throws(() => action(state, 'requisition.approve', { weekStart: OLD, id: old.id }, manager), /another active or approved requisition/);
  state = action(state, 'requisition.approve', { weekStart: CURRENT, id: current.id }, manager);
  assert.equal(getWeek(state, CURRENT).requisition?.approvedBy, manager.id, 'inactive old request cannot block current approval');
  assert.throws(() => action(state, 'requisition.approve', { weekStart: OLD, id: old.id }, manager), /another active or approved requisition/);
  state = action(state, 'requisition.sendDirector', { weekStart: CURRENT, id: current.id }, manager);
  assert.throws(() => action(state, 'requisition.approve', { weekStart: OLD, id: old.id }, manager, instant('2026-12-21')), /another active or approved requisition/, 'released requests continue to protect against duplicate funding after rollover');
  assert.equal(availableRequisitionExpenses(state, '2026-12-21').length, 0);
  const historical = emptyState(); historical.expenses.push(approvedExpense());
  requestWithExpense(historical, OLD, historical.expenses[0], { approvedAt: NOW.toISOString(), approvedBy: manager.id });
  requestWithExpense(historical, CURRENT, historical.expenses[0]);
  assert.throws(() => action(historical, 'requisition.approve', { weekStart: CURRENT, id: `req-${CURRENT}` }, manager), /another active or approved requisition/);
});

test('a closed-by-final unapproved requisition holds no invoice and remains historical', () => {
  const state = emptyState(); state.expenses.push(approvedExpense());
  const current = requestWithExpense(state, CURRENT, state.expenses[0]);
  state.weeks[0].final = { id: 'final-payroll', approvedAt: NOW.toISOString(), approvedBy: manager.id, rows: [], total: 0 };
  assert.equal(expenseAwaitingRequisitionApproval(state, state.expenses[0].id, NOW), false);
  assert.equal(availableRequisitionExpenses(state, CURRENT)[0].id, state.expenses[0].id);
  assert.equal(action(state, 'expense.pay', { id: state.expenses[0].id, amount: 7000, date: CURRENT, reference: 'Closed payroll invoice' }).expenses[0].paid, 7000);
  const later = instant('2026-12-21');
  assert.equal(canCancelPreviousRequisition(state, CURRENT, manager, later), true);
  assert.equal(previousWeekDrafts(state, manager, later).some(item => item.kind === 'requisition'), true);
  assert.ok(action(state, 'requisition.cancel', { weekStart: CURRENT, id: current.id, reason: 'Final payroll closed without funding this request' }, manager, later).weeks[0].requisition?.cancelledAt);
  assert.throws(() => action(state, 'requisition.approve', { weekStart: CURRENT, id: current.id }, manager, later), /Final payroll has closed new funding approval/);
});

test('closing an old requisition retains its frozen report, removes its draft and audits the reason', () => {
  const state = currentEstate(); state.expenses.push(approvedExpense());
  const req = requestWithExpense(state, OLD, state.expenses[0]);
  state.cash.push({ id: 'old-money', weekStart: OLD, type: 'receipt', date: '2026-12-11', amount: 20000, managerId: manager.id, reference: 'Original cash', recordedBy: clerk.id });
  const before = structuredClone(state), oldCash = calculateCash(state, OLD), currentCash = calculateCash(state, CURRENT);
  assert.equal(canCancelPreviousRequisition(state, OLD, manager, NOW), true);
  const closed = action(state, 'requisition.cancel', { weekStart: OLD, id: req.id, reason: ' Funding included in the current approved request. ' }, manager);
  const saved = getWeek(closed, OLD).requisition!;
  const { cancelledAt, cancelledBy, cancelledByName, cancellationReason, ...frozen } = saved;
  assert.deepEqual(frozen, req);
  assert.equal(cancelledAt, NOW.toISOString()); assert.equal(cancelledBy, manager.id); assert.equal(cancelledByName, manager.name);
  assert.equal(cancellationReason, 'Funding included in the current approved request.');
  assert.deepEqual(closed.expenses, before.expenses); assert.deepEqual(closed.cash, before.cash); assert.deepEqual(closed.payments, before.payments);
  assert.deepEqual(calculateCash(closed, OLD), oldCash); assert.deepEqual(calculateCash(closed, CURRENT), currentCash);
  assert.deepEqual(calculatePayroll(closed, CURRENT), calculatePayroll(before, CURRENT));
  assert.equal(closed.audit.at(-1)?.action, 'requisition.cancel');
  assert.match(JSON.stringify(closed.audit.at(-1)), /Funding included in the current approved request/);
  assert.equal(previousWeekDrafts(closed, manager, NOW).some(item => item.kind === 'requisition'), false);
  assert.equal(expenseDetailsLocked(closed, closed.expenses[0]), true, 'approved invoices remain locked after request cancellation');
  assert.equal(availableRequisitionExpenses(closed, OLD)[0].id, state.expenses[0].id);
  assert.throws(() => action(closed, 'requisition.approve', { weekStart: OLD, id: req.id }, manager), /closed or returned/);
  assert.throws(() => action(closed, 'requisition.cancel', { weekStart: OLD, id: req.id, reason: 'Again' }, manager), /closed or returned/);
  assert.deepEqual(state, before, 'failed or successful actions never mutate the supplied state');
});

test('previous-week requisition cancellation enforces role, independence, period and reason', () => {
  const state = emptyState(); const req = request(); state.weeks.push({ ...getWeek(state, OLD), requisition: req });
  const input = { weekStart: OLD, id: req.id, reason: 'No longer required' };
  for (const actor of [clerk, director, supervisor]) {
    assert.equal(canCancelPreviousRequisition(state, OLD, actor, NOW), false);
    assert.throws(() => action(state, 'requisition.cancel', input, actor), /role does not permit/);
  }
  const self = { ...clerk, roles: ['clerk', 'manager'] as Actor['roles'] };
  assert.equal(canCancelPreviousRequisition(state, OLD, self, NOW), false);
  assert.throws(() => action(state, 'requisition.cancel', input, self), /independent manager/);
  assert.equal(canCancelPreviousRequisition(state, OLD, self, NOW), false);
  assert.throws(() => action(state, 'requisition.cancel', { ...input, reason: ' ' }, manager), /Cancellation reason is required/);
  assert.throws(() => action(state, 'requisition.cancel', { ...input, reason: 'x'.repeat(REQUISITION_CANCELLATION_REASON_MAX + 1) }, manager), /maximum 1000/);
  assert.throws(() => action(state, 'requisition.cancel', { ...input, id: 'outdated' }, manager), /does not exist|Select an existing requisition/);
  assert.equal(canCancelPreviousRequisition(state, OLD, manager, instant('2026-12-13', '23:59:59')), false);
  assert.throws(() => action(state, 'requisition.cancel', input, manager, instant('2026-12-13', '23:59:59')), /earlier-week/);
  assert.equal(canCancelPreviousRequisition(state, OLD, manager, instant(CURRENT, '00:00:00')), true);
  const approved = action(state, 'requisition.approve', { weekStart: OLD, id: req.id }, manager);
  assert.equal(canCancelPreviousRequisition(approved, OLD, manager, NOW), false);
  assert.throws(() => action(approved, 'requisition.cancel', input, manager), /approved requisition cannot be closed/);
});

test('cancelling a legacy request releases editable unapproved source details without changing the report', () => {
  const state = emptyState(); state.expenses.push(expense());
  const req = requestWithExpense(state, OLD, state.expenses[0]);
  assert.equal(expenseDetailsLocked(state, state.expenses[0]), true);
  let closed = action(state, 'requisition.cancel', { weekStart: OLD, id: req.id, reason: 'Source invoice needs correction before any funding request' }, manager);
  assert.equal(expenseDetailsLocked(closed, closed.expenses[0]), false);
  closed = action(closed, 'expense.save', { ...closed.expenses[0], expectedVersion: closed.expenses[0].version, amount: 8000 });
  assert.equal(closed.expenses[0].amount, 8000);
  assert.equal(getWeek(closed, OLD).requisition?.expenses[0].expense.amount, 7000);
  assert.equal(getWeek(closed, OLD).requisition?.total, 7000);
});

test('weekly tea totals isolate older pending loads and allocate a cross-week receipt accurately', () => {
  const state = emptyState();
  state.deliveries.push(
    { id: 'old-load', code: 'OLD', date: OLD, factory: 'Muzizi', transporter: '', vehicle: '', allocations: [{ weighingId: 'old-kg', kg: 100 }] },
    { id: 'current-load', code: 'CURRENT', date: CURRENT, factory: 'Muzizi', transporter: '', vehicle: '', allocations: [{ weighingId: 'current-kg', kg: 200 }] },
    { id: 'old-pending', code: 'PENDING', date: '2026-12-12', factory: 'Muzizi', transporter: '', vehicle: '', allocations: [{ weighingId: 'pending-kg', kg: 50 }] },
  );
  state.receipts.push({ id: 'shared-receipt', number: 'F-CROSS', date: '2026-12-15', receivedDate: '2026-12-15', factoryKg: 297, billableKg: null, coverage: [{ deliveryId: 'old-load', fieldKg: 100 }, { deliveryId: 'current-load', fieldKg: 200 }] });
  assert.deepEqual(getTeaSummary(state, undefined, undefined, CURRENT), { fieldKg: 200, matchedFieldKg: 200, factoryKg: 198, pendingKg: 0, gainKg: 0, lossKg: 2, varianceKg: -2, variancePct: -1 });
  assert.deepEqual(getTeaSummary(state, undefined, undefined, OLD), { fieldKg: 150, matchedFieldKg: 100, factoryKg: 99, pendingKg: 50, gainKg: 0, lossKg: 1, varianceKg: -1, variancePct: -1 });
  assert.equal(getTeaSummary(state, '2026-12').fieldKg, 350, 'monthly figures continue to include original delivery dates');
  assert.equal(getTeaSummary(state, undefined, CURRENT).factoryKg, 198);
  assert.throws(() => getTeaSummary(state, undefined, undefined, '2026-12-15'), /must start on Monday/);
});
