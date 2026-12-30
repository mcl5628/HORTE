import test from 'node:test';
import assert from 'node:assert/strict';
import { attentionFeatureCounts, attentionCountdown, attentionVisible, buildAttention, buildApprovedBalances, floatingAttention, notificationState, type AttentionItem } from '../lib/attention';
import { previousWeekDrafts } from '../lib/drafts';
import { emptyState, getWeek } from '../lib/domain';
import type { Actor, EstateState, FoodEntry, PayRequisition, PayrollRow } from '../lib/types';

const WEEK = '2026-12-07';
const clerk: Actor = { id: 'clerk', name: 'Clerk', email: 'clerk@horte.test', roles: ['clerk'] };
const manager: Actor = { id: 'manager', name: 'Manager', email: 'manager@horte.test', roles: ['manager'] };
const instant = (date: string, time: string) => new Date(`${date}T${time}+03:00`);
const alerts = (state: EstateState, actor = clerk, date = '2026-12-09', time = '12:00:00') => buildAttention(state, actor, instant(date, time));

test('profile notifications are read by section without clearing work or repeating unchanged alerts', () => {
  const item: AttentionItem = { id:'review', title:'Review', detail:'Pending', view:'expenses', actionLabel:'Open', count:2, severity:'info' };
  const groups = { current:[item], drafts:[{id:'draft1',status:'Pending'}], balances:[{...item,id:'balance'}] };
  const initial = notificationState(groups, {});
  assert.deepEqual([...initial.unread], ['current','drafts','balances']);
  const first = notificationState(groups, initial.seen, 'current');
  assert.deepEqual([...first.unread], ['drafts','balances']);
  const second = notificationState(groups, first.seen, 'drafts');
  const all = notificationState(groups, second.seen, 'balances');
  assert.equal(notificationState(groups, all.seen).unread.size, 0);
  assert.equal(item.count, 2);
  item.count = 1;
  const fewer = notificationState(groups, all.seen);
  assert.equal(fewer.unread.size, 0);
  item.count = 2;
  assert.deepEqual([...notificationState(groups, fewer.seen).unread], ['current']);
  const empty = notificationState({...groups,current:[]}, all.seen);
  assert.deepEqual([...notificationState(groups, empty.seen).unread], ['current']);
  item.expiresAt = '2026-12-21T00:00:00+03:00';
  assert.deepEqual([...notificationState(groups, all.seen).unread], ['current']);
  delete item.expiresAt;
  groups.drafts[0].status = 'Returned';
  assert.deepEqual([...notificationState(groups, all.seen).unread], ['drafts']);
});

function roster(): EstateState {
  const state = emptyState(); state.weeklyCasualStart = WEEK; state.weeklyPluckerStart = WEEK;
  state.people = [
    { id: 'coffee', workerNo: 'CF-001', name: 'Coffee Person', kind: 'casual', team: 'coffee', active: true, recruitmentWeek: WEEK, recruitedOn: WEEK },
    { id: 'future', workerNo: 'HAS-001', name: 'Later Recruit', kind: 'casual', team: 'hass', active: true, recruitmentWeek: WEEK, recruitedOn: '2026-12-10' },
  ];
  return state;
}
function food(overrides: Partial<FoodEntry> = {}): FoodEntry {
  return { id: 'food-1', item: 'beans', kind: 'restock', date: WEEK, quantityKg: 10, source: 'Store book / page 1', status: 'pending', version: 'v1', recordedAt: `${WEEK}T09:00:00Z`, recordedBy: clerk.id, recordedByName: clerk.name, ...overrides };
}
function requisition(): PayRequisition {
  return { id: 'request-1', weekStart: WEEK, days: [], leafEstimates: [], casualEstimates: [], expenses: [], staff: [], actualCasual: 0, actualLeaf: 0, estimatedLeaf: 0, estimatedCasual: 0, wages: 0, wageCashHeld: 0, wageRequest: 0, expenseTotal: 0, total: 0, submittedAt: '2026-12-11T06:00:00Z', submittedBy: clerk.id, submittedByName: clerk.name };
}

test('attendance reminder respects Uganda 08:00 boundary, eligible recruits and recorded absences', () => {
  const state = roster();
  let reminder = alerts(state, clerk, WEEK, '07:59:59').find(item => item.id.startsWith('attendance:'));
  assert.equal(reminder?.count, 1);
  assert.equal(reminder?.dueAt, '2026-12-07T05:00:00.000Z');
  assert.equal(reminder?.target?.registerSection, 'coffee');
  assert.equal(alerts(state, clerk, WEEK, '08:00:00').some(item => item.id.startsWith('attendance:')), false);
  assert.equal(attentionVisible(reminder!, instant(WEEK, '08:00:00').getTime()), false);
  state.attendance.push({ id: 'mark', personId: 'coffee', date: WEEK, team: 'coffee', status: 'no_work', source: 'Supervisor book' });
  reminder = alerts(state, clerk, WEEK, '07:59:59').find(item => item.id.startsWith('attendance:'));
  assert.equal(reminder, undefined);
});

test('Sunday has no staff/casual attendance deadline, and final weeks do not request further attendance', () => {
  const state = roster();
  state.people.push({ id: 'staff', workerNo: 'S-1', name: 'Staff Person', kind: 'staff', team: 'coffee', active: true });
  assert.equal(alerts(state, clerk, '2026-12-13', '07:00:00').some(item => item.id.includes('attendance:')), false);
  state.weeks.push({ ...getWeek(state, WEEK), final: { id: 'final', approvedAt: '2026-12-12T12:00:00Z', approvedBy: manager.id, rows: [], total: 0 } });
  assert.equal(alerts(state, clerk, WEEK, '07:00:00').some(item => item.id.includes('attendance:')), false);
});

test('casual recruitment reminder follows Sunday18 to Tuesday18 and does not impose a plucker deadline', () => {
  const state = roster();
  assert.equal(alerts(state, clerk, '2026-12-13', '17:59:59').some(item => item.id.startsWith('recruitment:')), false);
  const opened = alerts(state, clerk, '2026-12-13', '18:00:00').find(item => item.id.startsWith('recruitment:'))!;
  assert.equal(opened.target?.weekStart, '2026-12-14');
  assert.equal(opened.dueAt, '2026-12-15T15:00:00.000Z');
  assert.match(opened.detail, /Plucker recruitment stays open/);
  assert.ok(alerts(state, clerk, '2026-12-08', '17:59:59').some(item => item.id.startsWith('recruitment:')));
  assert.equal(alerts(state, clerk, '2026-12-08', '18:00:00').some(item => item.id.startsWith('recruitment:')), false);
});

test('flexible funding notification has no Friday countdown and separates manager approval from release', () => {
  const state = roster();
  state.attendance.push({ id:'a1',personId:'coffee',date:WEEK,team:'coffee',status:'present',source:'Clerk book' });
  const task = alerts(state,clerk,'2026-12-11','09:59:59').find(item=>item.id===`requisition:${WEEK}`)!;
  assert.ok(task); assert.equal(task.dueAt,undefined); assert.equal(task.target?.payrollTab,'forecast');
  assert.ok(alerts(state,clerk,'2026-12-11','10:30:00').some(item=>item.id===task.id));
  state.weeks.push({...getWeek(state,WEEK),requisition:requisition()});
  assert.equal(alerts(state,clerk,'2026-12-11','11:00:00').some(item=>item.id===task.id),false);
  let review=alerts(state,manager,'2026-12-11','12:00:00').find(item=>item.id==='requisition-approval:request-1')!;
  assert.ok(review); assert.equal(review.dueAt,undefined); assert.match(review.title,/awaiting manager approval/);
  state.weeks[0].requisition!.approvedAt='2026-12-11T10:00:00Z';
  review=alerts(state,manager,'2026-12-11','13:00:00').find(item=>item.id==='requisition-approval:request-1')!;
  assert.match(review.title,/awaiting director submission/);
  state.weeks[0].requisition!.directorSubmittedAt='2026-12-11T10:30:00Z';
  assert.equal(alerts(state,manager,'2026-12-11','14:00:00').some(item=>item.id===review.id),false);
});

test('leaf report reminder begins on the recruit work date and disappears after the final report', () => {
  const state = emptyState(); state.weeklyPluckerStart = WEEK;
  state.people.push({ id: 'plucker', workerNo: 'PLC-001', name: 'Plucker', kind: 'casual', team: 'tea_pluckers', active: true, recruitmentWeek: WEEK, recruitedOn: '2026-12-09' });
  assert.equal(alerts(state, clerk, '2026-12-08').some(item => item.id.startsWith('leaf-report:')), false);
  const pending = alerts(state).filter(item => item.id.startsWith('leaf-report:'));
  assert.deepEqual(pending.map(item => item.id), ['leaf-report:2026-12-09']);
  assert.equal(pending[0].dueAt, undefined);
  assert.equal(pending[0].target?.registerSection, 'tea_pluckers');
  state.dailyPluckingReports!.push({ id: 'report', date: '2026-12-09', weekStart: WEEK, deliveryId: 'load', totalKg: 0, rows: [{ workerId: 'plucker', workerNo: 'PLC-001', name: 'Plucker', kg: 0 }], source: 'Book', createdAt: '2026-12-09T12:00:00Z', createdBy: clerk.id, createdByName: clerk.name });
  assert.equal(alerts(state).some(item => item.id.startsWith('leaf-report:')), false);
});

test('a closed requisition never requests manager approval or reopens Friday submission', () => {
  const state = roster();
  state.weeks = [{ ...getWeek(state, WEEK), requisition: { ...requisition(), cancelledAt: '2026-12-14T06:00:00Z', cancelledBy: manager.id, cancelledByName: manager.name, cancellationReason: 'Earlier request superseded; retain for the audit record.' } }];
  assert.equal(alerts(state, manager, '2026-12-11', '09:30:00').some(item => item.id.startsWith('requisition-approval:')), false);
  assert.equal(alerts(state, clerk, '2026-12-11', '09:30:00').some(item => item.id.startsWith('requisition:')), false);
  assert.equal(buildAttention(state, manager, instant('2026-12-14', '09:30:00')).some(item => item.id.startsWith('requisition-approval:')), false);
  assert.equal(previousWeekDrafts(state, manager, instant('2026-12-14', '09:30:00')).some(item => item.kind === 'requisition'), false);
});

test('factory receipt becomes actionable next calendar day including Sunday, with no invented deadline', () => {
  const state = emptyState();
  state.deliveries.push({ id: 'load', code: 'DL-1', date: '2026-12-12', factory: 'Muzizi', transporter: 'Truck', vehicle: 'T-1', allocations: [{ weighingId: 'weighing', kg: 12.125 }] });
  state.deliveries.push({ id: 'zero', code: 'DL-0', date: '2026-12-12', factory: 'Muzizi', transporter: '', vehicle: '', allocations: [] });
  assert.equal(alerts(state, clerk, '2026-12-12', '23:59:59').some(item => item.id === 'factory-receipts'), false);
  const reminder = alerts(state, clerk, '2026-12-13', '00:00:00').find(item => item.id === 'factory-receipts')!;
  assert.equal(reminder.count, 1); assert.equal(reminder.dueAt, undefined);
  assert.equal(reminder.target?.date, '2026-12-12');
  state.receipts.push({ id: 'receipt', number: 'R-1', date: '2026-12-12', receivedDate: '2026-12-13', factoryKg: 12, billableKg: null, coverage: [{ deliveryId: 'load', fieldKg: 12.125 }] });
  assert.equal(alerts(state, clerk, '2026-12-13', '08:00:00').some(item => item.id === 'factory-receipts'), false);
});

test('grouped alerts flag new invoices even when the number awaiting approval stays the same', () => {
  const state = emptyState();
  const pending = (...ids: string[]) => {
    state.expenses = ids.map(id => ({ id, date: WEEK, crop: 'shared', category: 'other', asset: '', supplier: 'Supplier', description: 'Expense', amount: 10, paid: 0, reference: id, recordedBy: clerk.id }));
    const current = alerts(state, manager).filter(item => item.id === 'expense-approval');
    assert.equal(current[0]?.count, ids.length);
    return { current, drafts: [], balances: [] };
  };
  const first = notificationState(pending('A', 'B'), {}, 'current');
  assert.equal(notificationState(pending('B', 'A'), first.seen).unread.size, 0);
  assert.equal(notificationState(pending('B'), first.seen).unread.size, 0);
  const replacement = pending('B', 'C');
  const next = notificationState(replacement, first.seen);
  assert.deepEqual([...next.unread], ['current']);
  assert.deepEqual([...notificationState(replacement, next.seen, 'drafts').unread], ['current']);
  const reviewed = notificationState(replacement, next.seen, 'current');
  assert.equal(notificationState(replacement, reviewed.seen).unread.size, 0);
  assert.deepEqual([...notificationState(pending('A', 'C'), reviewed.seen).unread], ['current']);
});

test('food alerts open Store at Foods and contribute to the Store notification count', () => {
  const state = emptyState();
  state.foodEntries = [food({status:'approved', quantityKg:0,kind:'opening'}),food({id:'review'})];
  const items = alerts(state, manager).filter(item => item.id.startsWith('food-'));
  assert.ok(items.some(item => item.id === 'food-empty:beans'));
  assert.ok(items.some(item => item.id === 'food-approval'));
  assert.ok(items.every(item => item.view === 'inputs' && item.target?.storeSection === 'foods'));
  const counts = attentionFeatureCounts(items,0,[],instant('2026-12-09','12:00:00').getTime()).counts;
  assert.deepEqual(counts,{inputs:items.reduce((total,item)=>total+item.count,0)});
});

test('food and expense reminders require the right role and independent approval identity', () => {
  const state = emptyState();
  state.foodEntries = [food(), food({ id: 'self', recordedBy: manager.id }), food({ id: 'edited', updatedBy: manager.id }), food({ id: 'returned', status: 'returned' })];
  state.expenses.push({ id: 'expense', date: WEEK, crop: 'shared', category: 'other', asset: '', supplier: 'Supplier', description: 'Expense', amount: 10, paid: 0, reference: 'E1', recordedBy: clerk.id });
  assert.equal(alerts(state, manager).find(item => item.id === 'food-approval')?.count, 1);
  assert.equal(alerts(state, manager).find(item => item.id === 'expense-approval')?.count, 1);
  assert.equal(alerts(state, clerk).some(item => item.id === 'food-approval' || item.id === 'expense-approval'), false);
  assert.equal(alerts(state, clerk).find(item => item.id === 'food-returned')?.count, 1);
  assert.equal(alerts(state, manager).some(item => item.id === 'food-returned'), false);
  const mixed: Actor = { ...manager, roles: ['manager', 'clerk'] };
  assert.equal(alerts(state, mixed).some(item => item.id === 'food-returned'), false);
  state.foodEntries[0].status = 'approved'; state.expenses[0].approvedAt = '2026-12-09T12:00:00Z';
  assert.equal(alerts(state, manager).some(item => item.id === 'food-approval' || item.id === 'expense-approval'), false);
  assert.deepEqual(alerts(state, { ...clerk, roles: ['director'] }), []);
  assert.deepEqual(alerts(state, { ...clerk, roles: ['supervisor'], team: 'tea_pluckers' }), []);
});

test('empty-stock reminders use approved history and clear after approved restocking', () => {
  const state = emptyState();
  assert.equal(alerts(state).some(item => item.id.startsWith('food-empty:')), false);
  state.foodEntries = [food({ status: 'approved' }), food({ id: 'usage', kind: 'usage', status: 'approved' })];
  assert.equal(alerts(state).find(item => item.id === 'food-empty:beans')?.count, 1);
  state.foodEntries.push(food({ id: 'restock-new', status: 'pending' }));
  assert.match(alerts(state).find(item => item.id === 'food-empty:beans')!.detail, /still awaits approval/);
  state.foodEntries[2].status = 'approved';
  assert.equal(alerts(state).some(item => item.id === 'food-empty:beans'), false);
});

test('unpaid worker alerts point to the original approved week and clear when paid', () => {
  const state = emptyState();
  const row: PayrollRow = { workerId: 'worker', workerNo: 'CF-001', name: 'Worker', team: 'coffee', unit: 'day', daily: [], quantity: 1, gross: 5000, missingRates: 0, missingDays: 0 };
  state.weeks.push({ ...getWeek(state, WEEK), final: { id: 'final', approvedAt: '2026-12-12T12:00:00Z', approvedBy: manager.id, rows: [row, { ...row, workerId: 'zero', gross: 0 }], total: 5000 } });
  assert.equal(alerts(state, clerk, '2026-12-11').some(item => item.id.startsWith('payments:')), false);
  assert.equal(alerts(state, clerk, '2026-12-14').some(item => item.id.startsWith('payments:')), false);
  const reminder = buildApprovedBalances(state, clerk, instant('2026-12-14', '12:00:00')).find(item => item.id.startsWith('approved-payments:'))!;
  assert.equal(reminder.count, 1);
  assert.deepEqual(reminder.target, { weekStart: WEEK, payrollTab: 'payments' });
  assert.equal(alerts(state, manager, '2026-12-14').some(item => item.id.startsWith('payments:')), false);
  state.payments.push({ id: 'paid', weekStart: WEEK, workerId: 'worker', date: '2026-12-12', amount: 5000, managerId: 'manager-person', acknowledgement: 'Signed sheet', recordedBy: clerk.id });
  assert.equal(buildApprovedBalances(state, clerk, instant('2026-12-14', '12:00:00')).length, 0);
});

test('floating warnings start within an hour, snooze without deleting tasks and never revive expired gates', () => {
  const state = roster();
  const items = alerts(state, clerk, WEEK, '06:59:59');
  assert.equal(floatingAttention(items, instant(WEEK, '06:59:59').getTime(), {}), undefined);
  const reminder = floatingAttention(items, instant(WEEK, '07:00:00').getTime(), {})!;
  assert.equal(reminder.id, `attendance:${WEEK}`);
  const snooze = { [reminder.id]: instant(WEEK, '07:10:00').getTime() };
  assert.equal(floatingAttention(items, instant(WEEK, '07:09:59').getTime(), snooze), undefined);
  assert.equal(items.some(item => item.id === reminder.id), true);
  assert.equal(floatingAttention(items, instant(WEEK, '07:10:00').getTime(), snooze)?.id, reminder.id);
  assert.equal(floatingAttention(items, instant(WEEK, '08:00:00').getTime(), {}), undefined);
  assert.equal(attentionCountdown(reminder.dueAt!, instant(WEEK, '07:00:00').getTime()), '01:00:00 remaining');
  assert.equal(attentionCountdown(reminder.dueAt!, instant(WEEK, '08:00:00').getTime()), 'Deadline reached');
  assert.equal(attentionCountdown(reminder.dueAt!, instant(WEEK, '08:00:01').getTime()), 'Deadline passed 00:00:01 ago');
});

test('building alerts is read-only and stable across repeated polls', () => {
  const state = roster(); state.foodEntries = [food()];
  const original = structuredClone(state);
  const first = alerts(state, clerk, '2026-12-11', '09:15:00');
  const second = alerts(state, clerk, '2026-12-11', '09:15:30');
  assert.deepEqual(state, original);
  assert.deepEqual(first.map(item => item.id), second.map(item => item.id));
});


test('earlier unapproved food, expenses and requisitions do not add current-week approval tasks', () => {
  const priorWeek = '2026-11-30';
  const state = emptyState();
  state.foodEntries = [food({ id: 'current-food' }), food({ id: 'old-food', date: priorWeek })];
  state.expenses = [
    { id: 'current-expense', date: WEEK, crop: 'shared', category: 'other', asset: '', supplier: 'Supplier', description: 'Current cost', amount: 50, paid: 0, reference: 'E1', recordedBy: clerk.id },
    { id: 'old-expense', date: priorWeek, crop: 'shared', category: 'other', asset: '', supplier: 'Supplier', description: 'Earlier cost', amount: 90, paid: 0, reference: 'E0', recordedBy: clerk.id },
  ];
  state.weeks = [
    { ...getWeek(state, WEEK), requisition: requisition() },
    { ...getWeek(state, priorWeek), requisition: { ...requisition(), id: 'old-request', weekStart: priorWeek } },
  ];
  const now = instant('2026-12-09', '12:00:00'), current = buildAttention(state, manager, now);
  assert.equal(current.find(item => item.id === 'food-approval')?.count, 1);
  assert.equal(current.find(item => item.id === 'expense-approval')?.count, 1);
  assert.equal(current.filter(item => item.id.startsWith('requisition-approval:')).length, 1);
  assert.equal(current.some(item => item.id === 'requisition-approval:old-request'), false);
  const earlier = previousWeekDrafts(state, manager, now);
  assert.ok(earlier.some(item => item.kind === 'food' && item.sourceId === 'old-food'));
  assert.ok(earlier.some(item => item.kind === 'expense' && item.sourceId === 'old-expense'));
  assert.ok(earlier.some(item => item.kind === 'requisition' && item.sourceId === 'old-request'));
  assert.equal(earlier.some(item => item.sourceId === 'current-food'), false);
});

test('previous-week returned food and unmatched factory receipts stay in earlier drafts', () => {
  const state = emptyState();
  state.foodEntries = [food({ id: 'old-return', date: '2026-12-05', status: 'returned' }), food({ id: 'current-return', date: WEEK, status: 'returned' })];
  state.deliveries = [
    { id: 'old-load', code: 'OLD', date: '2026-12-05', factory: 'Muzizi', transporter: 'Truck', vehicle: 'T1', allocations: [{ weighingId: 'old-kg', kg: 8 }] },
    { id: 'current-load', code: 'NEW', date: '2026-12-08', factory: 'Muzizi', transporter: 'Truck', vehicle: 'T1', allocations: [{ weighingId: 'new-kg', kg: 12 }] },
  ];
  const now = instant('2026-12-09', '12:00:00');
  const current = buildAttention(state, clerk, now);
  assert.equal(current.find(item => item.id === 'food-returned')?.count, 1);
  assert.equal(current.find(item => item.id === 'factory-receipts')?.count, 1);
  assert.equal(current.find(item => item.id === 'factory-receipts')?.target?.date, '2026-12-08');
  const earlier = previousWeekDrafts(state, clerk, now);
  assert.ok(earlier.some(item => item.kind === 'food' && item.sourceId === 'old-return'));
  assert.ok(earlier.some(item => item.kind === 'receipt' && item.sourceId === 'old-load'));
  assert.equal(earlier.some(item => item.sourceId === 'current-load'), false);
});

test('Monday midnight in Uganda moves pending approvals out of the current bell without mutating them', () => {
  const state = emptyState(); state.foodEntries = [food()];
  const original = structuredClone(state);
  const before = instant('2026-12-13', '23:59:59'), after = instant('2026-12-14', '00:00:00');
  const pending = buildAttention(state, manager, before).find(item => item.id === 'food-approval')!;
  assert.equal(pending.count, 1);
  assert.equal(pending.expiresAt, '2026-12-13T21:00:00.000Z');
  assert.equal(attentionVisible(pending, before.getTime()), true);
  assert.equal(attentionVisible(pending, after.getTime()), false);
  assert.equal(buildAttention(state, manager, after).some(item => item.id === 'food-approval'), false);
  assert.equal(previousWeekDrafts(state, manager, before).length, 0);
  assert.equal(previousWeekDrafts(state, manager, after).filter(item => item.kind === 'food').length, 1);
  assert.deepEqual(state, original);
});

test('weekly isolation follows calendar dates across a year boundary and ignores old pending stock in current wording', () => {
  const state = emptyState();
  state.foodEntries = [
    food({ id: 'december-draft', date: '2026-12-31' }),
    food({ id: 'january-current', date: '2027-01-04', item: 'salt' }),
    food({ id: 'stock-open', date: '2026-12-28', kind: 'opening', quantityKg: 0, status: 'approved' }),
  ];
  const now = instant('2027-01-04', '00:00:00');
  const managerItems = buildAttention(state, manager, now);
  assert.equal(managerItems.find(item => item.id === 'food-approval')?.count, 1);
  assert.equal(managerItems.find(item => item.id === 'food-empty:beans')?.detail.includes('still awaits approval'), false);
  assert.equal(previousWeekDrafts(state, manager, now).find(item => item.sourceId === 'december-draft')?.weekStart, '2026-12-28');
  state.foodEntries[0].status = 'approved';
  assert.equal(previousWeekDrafts(state, manager, now).some(item => item.sourceId === 'december-draft'), false);
  assert.equal(buildAttention(state, manager, now).some(item => item.id === 'food-empty:beans'), false, 'approved historic stock remains available');
});

test('earlier approved wage liabilities remain visible separately and never become drafts or floating warnings', () => {
  const state = emptyState();
  const row: PayrollRow = { workerId: 'worker', workerNo: 'CF-001', name: 'Worker', team: 'coffee', unit: 'day', daily: [], quantity: 1, gross: 5000, missingRates: 0, missingDays: 0 };
  state.weeks = [{ ...getWeek(state, WEEK), final: { id: 'approved-payroll', approvedAt: '2026-12-12T12:00:00Z', approvedBy: manager.id, rows: [row], total: 5000 } }];
  const now = instant('2026-12-14', '12:00:00');
  const earlier = buildApprovedBalances(state, manager, now);
  assert.equal(earlier.length, 1); assert.equal(earlier[0].count, 1);
  assert.deepEqual(earlier[0].target, { weekStart: WEEK, payrollTab: 'payments' });
  assert.equal(earlier[0].dueAt, undefined); assert.equal(earlier[0].floating, undefined);
  assert.equal(floatingAttention(earlier, now.getTime(), {}), undefined);
  assert.equal(previousWeekDrafts(state, manager, now).some(item => item.kind === 'payroll'), false);
  assert.equal(buildAttention(state, clerk, now).some(item => item.id.includes('payments:')), false);
  assert.deepEqual(buildApprovedBalances(state, { ...manager, roles: ['supervisor'] }, now), []);
});
