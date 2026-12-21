import test from 'node:test';
import assert from 'node:assert/strict';
import { requisitionPdf } from '../lib/requisition-pdf';
import { applyAction, payrollSupplement, transferRoom, emptyState, getWeek, calculatePayroll, requisitionWindow } from '../lib/domain';
import { calendarSchedule, closure } from '../lib/work-calendar';
import { reconcilePayroll } from '../lib/payroll-reconciliation';
import { mobileWages, requestTransfers, transferStatus } from '../lib/mobile-money';
import { directorDashboard } from '../lib/director-dashboard';
import { dailyAttendance } from '../lib/daily-attendance';
import { buildApprovedBalances, buildAttention } from '../lib/attention';
import { buildAnalytics } from '../lib/analytics';
import { overviewFunding, overviewLeaf } from '../lib/overview';
import { calculateDailyFood } from '../lib/food-calculator';
import { recruitmentOpen } from '../lib/casual-register';
import { pluckerFirstWorkDate } from '../lib/plucker-register';
import type { Actor, EstateState } from '../lib/types';

const weekStart = '2026-12-14', holiday = '2026-12-15', payday = '2026-12-16';
const days = ['work', 'holiday', 'work', 'closed', 'closed', 'closed'];
const clerk: Actor = { id: 'c', name: 'Clerk', email: 'c@test', roles: ['clerk'] };
const manager: Actor = { id: 'm', name: 'Manager', email: 'm@test', roles: ['manager'] };
const at = (date = weekStart, time = '07:00') => new Date(date + 'T' + time + ':00+03:00');
function act(state: EstateState, type: string, payload: Record<string, unknown>, actor = clerk, date = weekStart, time = '07:00') {
  return applyAction(state, { type, payload: { weekStart, ...payload } }, { ...actor, today: date }, at(date, time));
}
const base = () => ({ ...emptyState(), weeklyCasualStart: weekStart, weeklyPluckerStart: weekStart });
function roster() {
  const s = act(base(), 'calendar.save', { days }, manager);
  for (const team of ['coffee', 'tea_pluckers'] as const) {
    s.people.push({ id: team, name: team, workerNo: team, active: true, recruitmentWeek: weekStart, recruitedOn: weekStart, kind: 'casual', team });
    s.rates.push({ id: team, team, amount: team === 'coffee' ? 5000 : 300, effectiveFrom: weekStart, reason: 'Rate', createdAt: at().toISOString(), createdBy: 'm' });
  }
  s.people.push({ id: 'staff', name: 'Staff', workerNo: 'S', team: 'coffee', kind: 'staff', active: true });
  return s;
}
const plan = { paymentDate: payday, requestLeafKg: 10, paymentLeafKg: 20 };
const mark = (s: EstateState, date: string) => act(s, 'casual.mark', { personId: 'coffee', date, present: true }, clerk, date);
function release(s: EstateState, estimates = plan) {
  s = act(s, 'requisition.submit', estimates);
  const id = getWeek(s, weekStart).requisition!.id;
  s = act(s, 'requisition.approve', { id }, manager, weekStart, '09:00');
  return act(s, 'requisition.sendDirector', { id }, manager, weekStart, '11:59');
}
function approve(s: EstateState, morningKg: number, paydayKg: number) {
  for (const [date, kg] of [[weekStart, morningKg], [payday, paydayKg]] as const)
    s = act(s, 'plucker.createReport', { date, entries: [{ personId: 'tea_pluckers', kg }] }, clerk, date, '15:00');
  return act(s, 'payroll.approve', {}, manager, payday, '16:00');
}
test('calendar is manager-controlled, validates all six days, protects past weeks, work, requests and payroll', () => {
  assert.throws(() => act(base(), 'calendar.save', { days }), /role/);
  for (const invalid of [days.slice(1), [...days, 'work'], ['open', ...days.slice(1)]])
    assert.throws(() => act(base(), 'calendar.save', { days: invalid }, manager), /Monday/);
  assert.throws(() => act(base(), 'calendar.save', { days, weekStart: '2026-12-07' }, manager), /Past/);
  const s = mark(roster(), weekStart);
  assert.throws(() => act(s, 'calendar.save', { days: ['closed', ...days.slice(1)] }, manager), /already has/);
  const pending = act(s, 'requisition.submit', plan);
  assert.throws(() => act(pending, 'calendar.save', { days }, manager), /open requisition/);
  assert.throws(() => act(release(s), 'calendar.save', { days }, manager), /director/);
  assert.throws(() => act(approve(s, 1, 1), 'calendar.save', { days }, manager, payday), /payroll/);
});

function supplementRequest(s: EstateState, amount: number, actor = manager) {
  return act(s, 'requisition.supplement', { amount, payrollId: s.weeks[0].final?.id }, actor, payday, '17:00');
}
test('5,400 kg against 5,000 kg offsets UGX 40,000 in casual savings and keeps the manager request separate from earnings', () => {
  const initial = roster();
  initial.rates[0].amount = 40000;
  const released = release(mark(initial, weekStart), { paymentDate: payday, requestLeafKg: 2500, paymentLeafKg: 2500 });
  const original = released.weeks[0].requisition!;
  assert.equal(original.wages, 1580000);
  assert.throws(() => supplementRequest(released, 80000), /Approve actual/);
  const approved = approve(released, 2700, 2700);
  assert.ok(buildAttention(approved, manager, at(payday, '16:30')).some(i => i.id === 'payroll-supplement:' + weekStart));
  for (const other of [clerk, director]) assert.throws(() => supplementRequest(approved, 80000, other), /role/);
  assert.throws(() => supplementRequest(approved, 120000), /changed/);
  assert.throws(() => act(approved, 'requisition.supplement', { amount: 80000, payrollId: 'old' }, manager, payday, '17:00'), /changed/);
  const sent = supplementRequest(approved, 80000);
  const week = sent.weeks[0], request = week.requisition!, basis = request.payrollSupplement!;
  assert.equal(basis.originalId, original.id);
  assert.deepEqual(week.requisitions, [original]);
  assert.deepEqual(week.final, approved.weeks[0].final);
  assert.equal(basis.plannedKg, 5000);
  assert.equal(basis.actualKg, 5400);
  assert.equal(basis.actualLeaf - basis.plannedLeaf, 120000);
  assert.equal(request.total, 80000);
  assert.equal(request.wageRequest, 80000);
  assert.equal(request.directorSubmittedBy, manager.id);
  assert.equal(request.expenseTotal, 0);
  assert.equal(sent.cash.length, 0);
  assert.throws(() => supplementRequest(sent, 80000), /no additional/);
  assert.throws(() => act(sent, 'payroll.reopen', { reason: 'Change' }, manager, payday, '17:05'), /supplementary/);
  const report = reconcilePayroll(sent, weekStart)!;
  assert.equal(report.variance, 80000);
  assert.equal(report.planned, 1580000);
  assert.equal(report.wageRequest, 1660000);
  assert.equal(report.cashApplied, 0);
  assert.equal(report.detailed, true);
  assert.equal(report.supplement?.amount, 0);
  assert.equal(directorDashboard(sent, director, weekStart, at(payday))!.requests[0].payrollSupplement?.amount, 80000);
  assert.ok(buildAttention(sent, director, at(payday)).some(i => i.target?.recordId === request.id && i.title.includes('Supplementary')));
  assert.ok(!buildAttention(sent, manager, at(payday)).some(i => i.id.startsWith('payroll-supplement:')));
  const pdf = Buffer.from(requisitionPdf(request)).toString('latin1');
  const text = Array.from(pdf.matchAll(/<([0-9a-f]+)> Tj/g), m => Buffer.from(m[1], 'hex').toString('latin1')).join(' ');
  assert.ok(text.includes('Supplementary payroll requisition') && text.includes(original.id) && text.includes('80,000'));
  assert.match(text, /5,000 kg planned.*5,400 kg weighed.*\+8%/);
  assert.ok(!text.includes('No recorded wages'));
});

test('wage shortfall reserves open, disputed and pending requests and never uses supplier money or counts withdrawals twice', () => {
  const approved = (s: EstateState) => approve(mark(s, payday), 10, 30);
  const extra = (s: EstateState) => payrollSupplement(s, s.weeks[0])!;
  const original = fundedWeek();
  const pending = send(original);
  const confirmed = respond(pending, 24000);
  const partialCash = approved(withdraw(confirmed, 9000));
  for (const s of [approved(original), approved(pending), approved(respond(pending, 20000, 'Short by 4000')),
    approved(confirmed), partialCash]) assert.equal(extra(s).amount, 3000);
  assert.equal(extra(partialCash).mobile, 10000);
  assert.equal(extra(partialCash).cash, 9000);
  assert.equal(extra(approved(pending)).pending, 19000);
  const sent = supplementRequest(partialCash, 3000);
  const request = sent.weeks[0].requisition!;
  const fund = (s: EstateState, amount: number, wages = amount) => act(s, 'transfer.send',
    { requestId: request.id, amount, wages, network: 'MTN', phone: '0777777777', reference: 'SUP-1',
      sentAt: payday + 'T17:15', note: 'Wages' }, director, payday, '17:16');
  assert.throws(() => fund(sent, 3000, 2000), /expense/);
  const funded = fund(sent, 3000);
  assert.equal(extra(funded).amount, 0);
  assert.equal(extra(funded).pending, 3000);
  assert.equal(extra(funded).mobile, 10000);
  const transferId = funded.weeks[0].transfers![1].id;
  const received = act(funded, 'transfer.acknowledge', { transferId, amount: 3000 }, manager, payday, '17:20');
  assert.equal(extra(received).mobile, 13000);
  const withdrawn = act(received, 'transfer.withdraw', { transferId, amount: 3000, date: payday, managerId: 'staff-manager', reference: 'SUP-W1' }, clerk, payday, '17:30');
  assert.equal(extra(withdrawn).cash, 12000);
  assert.equal(extra(withdrawn).amount, 0);
  assert.equal(reconcilePayroll(withdrawn, weekStart)?.variance, 3000);
  assert.equal(reconcilePayroll(withdrawn, weekStart)?.expenses, 5000);
  const addCash = (s: EstateState) => act(s, 'cash.save', { type: 'receipt', amount: 1000, date: payday,
    managerId: 'staff-manager', reference: 'OTHER', separateReceipt: true }, clerk, payday, '17:10');
  assert.equal(extra(addCash(partialCash)).amount, 2000);
  const late = addCash(sent);
  assert.equal(transferRoom(late, late.weeks[0], request).remaining, 2000);
  assert.throws(() => fund(late, 3000), /unfunded/);
  assert.equal(extra(fund(late, 2000)).amount, 0);
  // A separate receipt was returned after the first request. A later receipt
  // can cover only one of the two distinct shortfalls.
  const first = act(addCash(partialCash), 'requisition.supplement', { amount: 2000,
    payrollId: partialCash.weeks[0].final!.id }, manager, payday, '17:10');
  const returned = act(first, 'cash.save', { type: 'return', amount: 1000, date: payday,
    managerId: 'staff-manager', reference: 'RETURN' }, clerk, payday, '17:11');
  const second = act(returned, 'requisition.supplement', { amount: 1000, payrollId: returned.weeks[0].final!.id }, manager, payday, '17:12');
  const covered = act(second, 'cash.save', { type: 'receipt', amount: 1000, date: payday,
    managerId: 'staff-manager', reference: 'LATER', separateReceipt: true }, clerk, payday, '17:13');
  assert.equal(transferRoom(covered, covered.weeks[0], first.weeks[0].requisition!).remaining, 1000);
  assert.equal(transferRoom(covered, covered.weeks[0], second.weeks[0].requisition!).remaining, 1000);
  for (const kg of [15, 20]) {
    const settled = approve(mark(confirmed, payday), 10, kg);
    assert.throws(() => supplementRequest(settled, 1), /no additional/);
  }
});

function fundedWeek() {
  const s = mark(roster(), weekStart);
  s.people.push({ id: 'staff-manager', name: 'Manager', kind: 'staff', staffRole: 'manager', team: 'coffee', active: true, workerNo: 'M' });
  s.expenses.push({ id: 'transport', date: weekStart, crop: 'tea', category: 'fuel', asset: 'Truck', supplier: 'Transporter',
    description: 'Tea transport', reference: 'T', amount: 5000, paid: 0, approvedAt: at().toISOString(), approvedBy: 'm' });
  return release(s);
}
const send = (s: EstateState, changes: Record<string, unknown> = {}, actor = director) =>
  act(s, 'transfer.send', { requestId: s.weeks[0].requisition!.id, amount: 24000, wages: 19000,
    network: 'Airtel', phone: '+256 750 123 444', reference: 'TX-111', sentAt: weekStart + 'T12:00', ...changes }, actor, weekStart, '12:05');
const transfer = (s: EstateState) => s.weeks[0].transfers![0];
const respond = (s: EstateState, amount: number, note?: string, actor = manager) =>
  act(s, 'transfer.acknowledge', { amount, transferId: transfer(s).id, note }, actor, weekStart, '12:15');
const accept = (s: EstateState, wages: number, note = 'Checked against Mobile Money statement') =>
  act(s, 'transfer.resolve', { transferId: transfer(s).id, wages, note }, director, weekStart, '12:30');
const withdraw = (s: EstateState, amount: number, reference = 'W1') =>
  act(s, 'transfer.withdraw', { transferId: transfer(s).id, date: weekStart, amount, reference, managerId: 'staff-manager' }, clerk, weekStart, '13:00');
test('only the director records transfers against a released request and pending instalments reserve both portions', () => {
  const s = fundedWeek();
  assert.throws(() => send(s, {}, clerk), /role/);
  assert.throws(() => send(s, { requestId: 'absent' }), /approved requisition/);
  const unreleased = structuredClone(s);
  delete unreleased.weeks[0].requisition!.directorSubmittedAt;
  assert.throws(() => send(unreleased), /approved requisition/);
  for (const bad of [{ amount: 24001 }, { wages: 18000 }, { wages: 20000 }, { amount: 10000, wages: 10000 },
    { phone: 'abc' }, { network: 'invalid' }, { sentAt: weekStart + 'T12:30' }, { sentAt: weekStart + 'T08:00' }])
    assert.throws(() => send(s, bad));
  const first = send(s, { amount: 10000, wages: 8000, note: 'First instalment' });
  assert.equal(transfer(first).phone, '0750123444');
  assert.equal(transferStatus(transfer(first)), 'Awaiting manager');
  assert.throws(() => send(first, { reference: 'tx111', amount: 14000, wages: 11000 }), /already recorded/);
  assert.throws(() => send(first, { reference: 'tx222', amount: 14000, wages: 12000 }), /remaining wage/);
  const second = send(first, { reference: 'tx222', amount: 14000, wages: 11000 });
  assert.throws(() => send(second), /unfunded/);
  assert.equal(requestTransfers(second.weeks[0], second.weeks[0].requisition!).pending, 24000);
  assert.deepEqual(second.weeks[0].requisition, s.weeks[0].requisition);
});
test('acknowledging the full transfer keeps supplier funds and undrawn wages outside physical payroll cash', () => {
  const s = send(fundedWeek());
  assert.ok(buildAttention(s, manager, at(weekStart,'12:06')).some(i => i.id === 'ack:' + transfer(s).id));
  assert.throws(() => respond(s, 24000, '', { ...manager, id: 'other' }), /Only the manager/);
  assert.throws(() => withdraw(s, 1), /confirmed wage/);
  const confirmed = respond(s, 24000);
  assert.throws(() => respond(confirmed, 24000), /final/);
  assert.equal(transfer(confirmed).confirmation?.wages, 19000);
  assert.equal(confirmed.cash.length, 0);
  assert.equal(confirmed.expenses[0].paid, 0);
  assert.equal(directorDashboard(confirmed, director, weekStart, at())?.planUncovered, 0);
  assert.equal(reconcilePayroll(confirmed, weekStart)?.mobile.expenses, 5000);
  assert.throws(() => withdraw(confirmed, 20000), /confirmed wage/);
  assert.throws(() => withdraw(confirmed, 19000, 'TX111'), /already recorded/);
  const partial = withdraw(confirmed, 7000);
  assert.equal(mobileWages(partial, partial.weeks[0]).balance, 12000);
  assert.equal(directorDashboard(partial, director, weekStart, at())?.planUncovered, 0);
  assert.throws(() => withdraw(partial, 12000), /already recorded/);
  assert.throws(() => withdraw(partial, 12001, 'W2'), /confirmed wage/);
  const done = withdraw(partial, 12000, 'W2');
  assert.equal(reconcilePayroll(done, weekStart)?.cash.received, 19000);
  assert.equal(mobileWages(done, done.weeks[0]).balance, 0);
  const manual = { type: 'receipt', amount: 19000, managerId: 'staff-manager', date: weekStart };
  assert.throws(() => act(done, 'cash.save', { ...manual, reference: 'W2', separateReceipt: true }), /already recorded/);
  assert.throws(() => act(done, 'cash.save', { ...manual, reference: 'Other' }), /separate physical/);
});
test('disputed or missing amounts are held until review, preserving the original record and restoring only the shortfall', () => {
  const s = send(fundedWeek());
  assert.throws(() => respond(s, 0), /explanation/);
  const disputed = respond(s, 15000, 'Only part arrived');
  assert.equal(transferStatus(transfer(disputed)), 'Disputed');
  assert.equal(mobileWages(disputed, disputed.weeks[0]).balance, 0);
  assert.ok(buildAttention(disputed, director, at()).some(i => i.id === 'dispute:' + transfer(s).id));
  assert.throws(() => accept(disputed, 9000), /exceeds/);
  const fixed = accept(disputed, 12000);
  assert.equal(transfer(fixed).amount, 24000);
  assert.equal(transfer(fixed).confirmation?.amount, 15000);
  assert.equal(transfer(fixed).confirmation?.by, manager.id);
  assert.equal(transfer(fixed).resolution?.by, director.id);
  assert.equal(requestTransfers(fixed.weeks[0], fixed.weeks[0].requisition!).remaining, 9000);
  const missing = respond(s, 0, 'No credit received');
  const failed = accept(missing, 0);
  assert.equal(transferStatus(transfer(failed)), 'Not received');
  assert.equal(requestTransfers(failed.weeks[0], failed.weeks[0].requisition!).remaining, 24000);
  assert.equal(transfer(respond(missing, 24000, 'Full transfer arrived')).confirmation?.amount, 24000);
});

const director: Actor = { id: 'd', name: 'Director', email: 'd@test', roles: ['director'] };

const remaining = (s: EstateState) => transferRoom(s, s.weeks[0], s.weeks[0].requisition!);
const payTransport = (s: EstateState, amount: number, reference: string) =>
  act(s, 'expense.pay', { id: 'transport', amount, date: weekStart, reference }, clerk, weekStart, '12:40');
const cashReceipt = (s: EstateState, amount: number, reference: string) =>
  act(s, 'cash.save', { type: 'receipt', date: weekStart, managerId: 'staff-manager', amount, reference, separateReceipt: true }, clerk, weekStart, '12:10');

test('the full released amount is transferable after lower payroll and the difference stays in wages', () => {
  const initial = fundedWeek();
  const final = approve(initial, 10, 20);
  const req = final.weeks[0].requisition!;
  const report = directorDashboard(final, director, weekStart, at(payday, '16:01'))!;
  assert.deepEqual(req, initial.weeks[0].requisition);
  assert.deepEqual([report.requested, report.remaining, report.wagesToSend, report.expensesToSend], [24000,24000,19000,5000]);
  const fund = (amount: number, wages: number) => act(final, 'transfer.send', { requestId: req.id,
    amount, wages, network: 'MTN', phone: '0777777777', reference: 'FIN-1', sentAt: payday+'T16:01' }, director, payday, '16:02');
  assert.throws(() => fund(24001, 19000), /unfunded/);
  assert.throws(() => fund(24000, 20000), /wage and expense/);
  assert.equal(remaining(fund(24000, 19000)).remaining, 0);
  const over = approve(respond(send(initial), 24000), 10, 20);
  assert.equal(remaining(over).weekWageExcess, 0);
  assert.equal(over.weeks[0].final!.total, 14000);
  assert.equal(payrollSupplement(over, over.weeks[0])!.amount, 0);
});

test('fixed supplier amounts are separate from full payment confirmations and wage advances', () => {
  const s = cashReceipt(fundedWeek(), 19000, 'HO-1');
  assert.throws(() => send(s), /unfunded/);
  assert.equal(remaining(s).wageRoom, 0);
  assert.equal(remaining(s).expenseRoom, 5000);
  assert.throws(() => payTransport(s, 3000, 'P1'), /full outstanding/);
  const paid = payTransport(s, 5000, 'P1');
  assert.equal(remaining(paid).expenseRoom, 5000);
  assert.throws(() => payTransport(paid, 5000, 'P2'), /exceeds/);
  const partial = send(fundedWeek(), {amount:10000, wages:8000, note:'First instalment'});
  const late = cashReceipt(partial, 3000, 'Late');
  assert.equal(remaining(late).wageRoom, 8000);
  assert.equal(remaining(respond(late, 0, 'Waiting for payment')).wageRoom, 8000);
  assert.equal(remaining(late).expenseRoom, 3000);
  assert.equal(remaining(payTransport(late, 5000, 'P-1')).expenseRoom, 3000);
});

test('previous supplier payments renew weekly and a late entry keeps both dates', () => {
  const funded = respond(send(fundedWeek()), 24000);
  const next = '2026-12-21', later = '2026-12-28';
  const alerts = (s: EstateState, date: string, actor = clerk) =>
    buildApprovedBalances(s, actor, at(date)).filter(item => item.view === 'expenses');
  assert.equal(alerts(funded, payday).length, 0);
  assert.equal(alerts(funded, next, director).length, 0);
  const item = alerts(funded, next)[0];
  assert.equal(item.target?.recordId, 'transport');
  assert.equal(item.target?.weekStart, weekStart);
  assert.notEqual(item.id, alerts(funded, later)[0].id);
  const paid = act(funded, 'expense.pay', {id:'transport',reference:'Voucher 10',date:payday,amount:5000},clerk,later);
  assert.equal(alerts(paid, later).length, 0);
  assert.equal(paid.expenses[0].date, weekStart);
  const event = paid.audit.at(-1)!;
  assert.equal(JSON.parse(event.detail).context.date, payday);
  assert.equal(event.at, at(later).toISOString());
  assert.equal(remaining(paid).remaining, 0);
  assert.deepEqual(paid.weeks[0].requisition, funded.weeks[0].requisition);
});

test('separate submissions cannot duplicate manual cash references', () => {
  const s = cashReceipt(fundedWeek(), 10000, 'CASH-001');
  assert.throws(() => cashReceipt(s, 10000, 'cash 001'), /already recorded/);
  assert.equal(cashReceipt(s, 10000, 'CASH-002').cash.length, 2);
});

test('direct funding requires a note and assigned manager, reserves wages and never creates a request', () => {
  const initial = mark(roster(),weekStart);
  initial.members.push({active:true, roles:['manager'], email:manager.email, name:manager.name});
  const post = (s:EstateState, changes:Record<string,unknown>={}, actor=director) => act(s,'transfer.send',{
    direct:true, managerEmail:manager.email, amount:8000, wages:3000, network:'MTN',phone:'0777777777',
    note:'Advance for transport and wages',reference:'DIRECT-1',sentAt:weekStart+'T07:00',...changes},actor,weekStart,'07:01');
  assert.throws(()=>post(initial,{note:'  '}),/note/);
  assert.throws(()=>post(initial,{managerEmail:clerk.email}),/active receiving/);
  assert.throws(()=>post(initial,{},clerk),/role/);
  assert.throws(()=>post(initial,{requestId:'other'}),/either/);
  const sent=post(initial);
  assert.equal(sent.weeks[0].requisition,undefined);
  assert.throws(()=>post(sent),/already recorded/);
  assert.equal(buildAttention(sent,manager,at()).find(a=>a.id.startsWith('ack:'))?.target?.recordId,'direct');
  assert.throws(()=>respond(sent,8000,undefined,{...manager,id:'other',email:'other@test'}),/receiving manager/);
  const received=act(sent,'transfer.acknowledge',{transferId:transfer(sent).id,amount:8000},manager,weekStart,'07:02');
  assert.equal(mobileWages(received,received.weeks[0]).balance,3000);
  const req=release(received);
  assert.equal(req.weeks[0].requisition!.wageRequest,16000);
  assert.equal(remaining(req).wageRoom,16000);
  const disputed=respond(sent,7000,'Short by 1000');
  assert.equal(transfer(accept(disputed,3000)).confirmation?.amount,7000);
});

test('only the additional plucker wages can generate a top-up', () => {
  const s=approve(mark(release(mark(roster(),weekStart)),payday),10,20);
  const final=s.weeks[0].final!;
  const casual=final.rows.find(row=>row.team==='coffee')!;
  casual.gross+=5000;
  final.total+=5000;
  assert.equal(payrollSupplement(s,s.weeks[0])!.amount,0);
  assert.throws(()=>supplementRequest(s,5000),/no additional/);
  final.rows.find(row=>row.team==='tea_pluckers')!.gross+=3000;
  final.total+=3000;
  assert.equal(payrollSupplement(s,s.weeks[0])!.amount,3000);
});

test('a late cash receipt reduces a supplement before the original balance, once across the week', () => {
  const original = approve(mark(fundedWeek(), payday), 10, 30);
  const sent = supplementRequest(original, 3000);
  const late = act(sent,'cash.save',{ type:'receipt', date:payday, managerId:'staff-manager', amount:5000,
    reference:'LATE-CASH' },clerk,payday,'17:10');
  const report = directorDashboard(late, director, weekStart, at(payday,'17:11'))!;
  assert.deepEqual(report.requests.map(r => r.funding.wageRoom), [0, 17000]);
  assert.equal(report.remaining, 22000);
  assert.equal(payrollSupplement(late, late.weeks[0])!.outstanding, 17000);
});

test('director counts weekly recruits by sector once regardless of attendance, excluding staff and other weeks', () => {
  const s = mark(mark(roster(), weekStart), payday);
  const next = '2026-12-21';
  for (const team of ['tea_casuals', 'hass', 'coffee'] as const) {
    s.people.push({ ...s.people[0], id: team + '2', workerNo: team + '2', team });
  }
  s.people.push({ ...s.people[0], id: 'next', recruitmentWeek: next, recruitedOn: next });
  const current = directorDashboard(s, director, weekStart, at(payday))!;
  assert.equal(current.workerTotal, 5);
  assert.deepEqual(current.workerSectors, [
    { team: 'tea_pluckers', count: 1 }, { team: 'tea_casuals', count: 1 },
    { team: 'coffee', count: 2 }, { team: 'hass', count: 1 },
  ]);
  const later = directorDashboard(s, director, next, at(next))!;
  assert.equal(later.workerTotal, 1);
  assert.deepEqual(later.workerSectors.map(s => s.count), [0, 0, 1, 0]);
  assert.equal(directorDashboard(s, director, '2026-12-28', at(next))!.workerTotal, 0);
});

test('director dashboard exposes only released funding and never substitutes a request for cash or wages', () => {
  const initial = mark(roster(), weekStart);
  const dashboard = (s: EstateState) => directorDashboard(s, director, weekStart, at())!;
  assert.equal(directorDashboard(initial, clerk, weekStart, at()), null);
  assert.equal(directorDashboard(initial, manager, weekStart, at()), null);
  const submitted = act(initial, 'requisition.submit', plan);
  const id = submitted.weeks[0].requisition!.id;
  const signed = act(submitted, 'requisition.approve', { id }, manager, weekStart, '09:00');
  assert.deepEqual(dashboard(submitted), dashboard(initial));
  assert.deepEqual(dashboard(signed), dashboard(initial));
  const released = release(initial);
  const r = dashboard(released);
  assert.equal(r.requests.length, 1);
  assert.equal(r.requests[0].id, released.weeks[0].requisition!.id);
  assert.equal(r.requests[0].sentBy, manager.name);
  assert.equal(r.requested, 19000);
  assert.equal(r.cash.received, 0);
  assert.equal(r.wages, 5000);
  assert.equal(r.wageBalance, null);
  assert.equal(r.planUncovered, 19000);
  assert.equal(r.payday, payday);
  assert.deepEqual(r.dayRows.map(d => d.date), [weekStart, payday]);
  assert.deepEqual(r.dayRows.map(d => d.kg), [null, null]);
  assert.equal(r.dayRows[0].attendance, 1);
  const final = approve(released, 8, 22);
  final.cash.push({ id: 'a', weekStart, type: 'receipt', date: payday, amount: 13000, managerId: 'm', recordedBy: 'c', reference: 'Receipt' });
  const result = directorDashboard(final, director, weekStart, at(payday, '18:00'))!;
  assert.equal(result.wages, 14000);
  assert.equal(result.wageBalance, -1000);
  assert.equal(result.planUncovered, null);
  assert.equal(result.reconciliation?.variance, -5000);
  assert.equal(result.tea.pendingKg, 30);
  assert.equal(result.tea.varianceKg, 0);
  assert.equal(result.pendingReceipts, 2);
  final.receipts.push({ id: 'receipt', date: holiday, number: 'R1', receivedDate: holiday, factoryKg: 7.5, billableKg: 7.5,
    coverage: [{ deliveryId: final.deliveries[0].id, fieldKg: 8 }] });
  const matched = directorDashboard(final, director, weekStart, at(payday, '18:00'))!;
  assert.equal(matched.tea.pendingKg, 22);
  assert.equal(matched.tea.varianceKg, -0.5);
  assert.equal(matched.pendingReceipts, 1);
});
test('director separates earlier unpaid balances, Sunday invoices, pending expenses and selected-week settlements', () => {
  const s = approve(release(mark(roster(), weekStart)), 8, 22);
  const next = '2026-12-21';
  s.payments.push({ id: 'pay', date: next, workerId: 'coffee', weekStart, amount: 5000, recordedBy: 'c', acknowledgement: 'Signed', managerId: 'm' });
  s.sales.push({ id: 'sale', date: '2026-12-20', crop: 'coffee', buyer: 'Buyer', product: 'Coffee', quantity: 10, price: 3000,
    unit: 'kg', total: 30000, received: 12000, reference: 'sale' });
  const expense = { id: 'x', date: holiday, crop: 'tea' as const, category: 'fuel' as const, asset: 'Truck', supplier: 'Vendor',
    description: 'Fuel', reference: 'x', amount: 7000, paid: 0 };
  s.expenses.push(expense, { ...expense, id: 'y', paid: 2500, approvedAt: at().toISOString(), approvedBy: 'm' });
  const before = structuredClone(s);
  const later = directorDashboard(s, director, next, at(next))!;
  assert.deepEqual(later.earlier, [{ start: weekStart, owed: 9000 }]);
  assert.equal(later.cash.paid, 0);
  assert.equal(later.sales.recordedTotal, 0);
  assert.equal(later.requested, 0);
  const prior = directorDashboard(s, director, weekStart, at(next))!;
  assert.equal(prior.sales.outstandingTotal, 18000);
  assert.equal(prior.expenses.unpaidAmount, 4500);
  assert.equal(prior.expenses.awaitingCount, 1);
  assert.equal(prior.cash.paid, 5000);
  assert.deepEqual(prior.stock, []);
  assert.deepEqual(s, before);
});
test('holiday skips attendance, food, payroll, alerts, analytics, field reports and all work entry paths', () => {
  const s = roster();
  const now = at(holiday);
  assert.equal(closure(s, holiday), 'Public holiday');
  assert.equal(dailyAttendance(s, clerk, now).offDuty, true);
  assert.equal(dailyAttendance(s, clerk, now).absent, 0);
  assert.equal(calculateDailyFood(s, holiday).staffNotMarked, 0);
  assert.equal(calculateDailyFood(s, holiday).morningStatus, 'off-duty');
  assert.equal(pluckerFirstWorkDate(s, now), payday);
  assert.ok(buildAttention(s, clerk, now).every(item => item.target?.date !== holiday));
  const analytics = buildAnalytics(s, holiday, holiday, now);
  assert.equal(analytics.workforce.staffUnmarkedDays, 0);
  assert.equal(analytics.workforce.absentDays, 0);
  assert.equal(calculatePayroll(s, weekStart)[0].daily[1].status, 'outside_week');
  assert.deepEqual(overviewLeaf(s, weekStart).series.map(day => day.day), ['Mon', 'Wed']);
  for (const type of ['casual.mark','attendance.save','weighing.save','delivery.save','foodReport.submit',
    'plucker.saveDay','plucker.morningMark','plucker.morningReport','plucker.createReport'])
    assert.throws(() => act(s, type, { date: holiday }, clerk, holiday), /Public holiday/);
});
test('closed and one-day weeks do not invent a funding window and recruits start on open days', () => {
  const s = act(base(), 'calendar.save', { days: Array(6).fill('closed') }, manager);
  assert.equal(recruitmentOpen(s, weekStart, at()), false);
  assert.equal(pluckerFirstWorkDate(s, at()), '2026-12-21');
  assert.equal(overviewFunding(s, clerk, weekStart, at())?.status, 'Estate closed');
  assert.throws(() => act(s, 'payroll.approve', {}, manager), /no working days/);
  const one = act(s, 'calendar.save', { days: ['closed', ...days.slice(1)] }, manager);
  assert.equal(requisitionWindow(weekStart, at(), one.weeks[0].calendar), false);
  const hired = act(one, 'casual.recruit', { team: 'coffee', names: ['Worker'] });
  assert.equal(hired.people[0].recruitedOn, payday);
});
test('the deadline skips a holiday and uses the Uganda noon cutoff for a short week', () => {
  const s = roster();
  const calendar = s.weeks[0].calendar;
  assert.equal(calendarSchedule(weekStart, calendar).requestDate, weekStart);
  assert.equal(requisitionWindow(weekStart, at(), calendar), true);
  assert.equal(overviewFunding(s, clerk, weekStart, at())?.action, 'Prepare request');
  assert.throws(() => act(s, 'requisition.submit', { ...plan, paymentDate: holiday }), /calendar/);
  assert.throws(() => act(s, 'requisition.submit', plan, clerk, weekStart, '12:00'), /noon/);
  assert.throws(() => act(s, 'requisition.submit', plan, clerk, holiday), /previous working/);
  assert.equal(getWeek(release(s), weekStart).requisition!.paymentDate, payday);
});
test('wage comparison excludes expenses and existing cash deductions, tracks final variance independently of cash', () => {
  let s = mark(roster(), weekStart);
  s.cash.push({ id: 'advance', weekStart, type: 'receipt', date: weekStart, amount: 3000, managerId: 'm', recordedBy: 'c', reference: 'Receipt' });
  s.expenses.push({ id: 'expense', date: weekStart, crop: 'tea', category: 'fuel', asset: 'Tractor', supplier: 'Vendor',
    description: 'Fuel', reference: 'X', amount: 7000, paid: 1000, approvedAt: at().toISOString(), approvedBy: 'm' });
  assert.equal(reconcilePayroll(s, weekStart), null);
  const pending = act(s, 'requisition.submit', plan);
  assert.equal(reconcilePayroll(pending, weekStart), null);
  s = release(s);
  const draft = reconcilePayroll(s, weekStart)!;
  assert.equal(draft.variance, null);
  assert.equal(draft.cashBalance, null);
  assert.equal(draft.planned, 19000);
  assert.equal(draft.wageRequest, 16000);
  assert.equal(draft.cashApplied, 3000);
  assert.equal(directorDashboard(s, director, weekStart, at())?.planUncovered, 16000);
  assert.equal(draft.expenses, 6000);
  s = approve(s, 8, 22);
  const r = reconcilePayroll(s, weekStart)!;
  assert.equal(r.recorded, 14000);
  assert.equal(r.variance, -5000);
  assert.equal(r.cashBalance, -11000);
  assert.deepEqual(r.teams.map(t => [t.plannedQuantity, t.recordedQuantity]), [[30,30],[2,1]]);
  assert.deepEqual(r.days.filter(d => d.team === 'tea_pluckers').map(d => d.recorded - d.planned), [-600,600]);
  assert.equal(r.days.some(d => d.date === holiday), false);
  s.rates[0].amount = 19000;
  s.cash.push({ ...s.cash[0], id: 'paid-in', amount: 16000 }, { ...s.cash[0], id: 'change', type: 'return', amount: 1000 });
  s.payments.push({ id: 'payment', weekStart, workerId: 'coffee', date: payday, amount: 5000, managerId: 'm', acknowledgement: 'Signed', recordedBy: 'c' });
  const paid = reconcilePayroll(s, weekStart)!;
  assert.equal(paid.cash.owed, 9000);
  assert.equal(paid.cashBalance, 4000);
  assert.equal(paid.variance, -5000);
});
test('historical expense-only requests still reconcile after same-week additions are closed', () => {
  let s = release(mark(roster(), weekStart));
  s.expenses.push({ id: 'extra', date: weekStart, crop: 'tea', category: 'fuel', asset: 'Tractor', supplier: 'Vendor',
    description: 'Fuel', reference: 'X', amount: 3000, paid: 0, approvedAt: at().toISOString(), approvedBy: 'm' });
  assert.throws(() => release(s), /already has a funding request/);
  const original = s.weeks[0].requisition!;
  s.weeks[0].requisitions = [original];
  s.weeks[0].requisition = { ...original, id:'legacy-extra', kind:'supplementary', wageLines:[], days:[],
    casualEstimates:[], leafEstimates:[], actualLeaf:0, actualCasual:0, estimatedLeaf:0, estimatedCasual:0,
    expenses:[{expense:s.expenses[0], requested:3000}], expenseTotal:3000, wages:0, wageRequest:0, total:3000 };
  s = mark(s, payday);
  const over = reconcilePayroll(approve(s, 10, 22), weekStart)!;
  assert.equal(over.variance, 600);
  assert.equal(over.planned, 19000);
  assert.equal(over.expenses, 3000);
  assert.equal(over.count, 2);
  const exact = approve(s, 10, 20);
  assert.equal(reconcilePayroll(exact, weekStart)?.variance, 0);
  const w = getWeek(exact, weekStart);
  w.requisition!.cancelledAt = 'cancelled';
  w.requisitions![0].wageLines = undefined;
  const historical = reconcilePayroll(exact, weekStart)!;
  assert.equal(historical.detailed, false);
  assert.equal(historical.expenses, 0);
  w.requisitions![0].returnedAt = 'returned';
  assert.equal(reconcilePayroll(exact, weekStart), null);
});
