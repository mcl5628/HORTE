import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyAction, calculateAmount, calculateCash, calculatePayroll, deliveryFieldKg, emptyState, unallocatedFieldKg,
  getTeaSummary, getWeek, rateFor, receiptFactoryShares, previewRequisition, requisitionWindow, availableRequisitionExpenses, paymentRegister,
} from '../lib/domain';
import { deliveryCsv, periodReceiptRows, receiptCsv } from '../lib/tea-deliveries';
import { expenseCsvRows, paymentHistoryNote, supplierPayments } from '../lib/expense-ledger';
import { addDays } from '../lib/format';
import { buildAnalytics } from '../lib/analytics';
import { receiptBook, salesDocument } from '../lib/sales-receipt';
import { cropStock } from '../lib/crop-stock';
import { pluckerRecruitmentWeek, pluckerRecruitmentOpen, pluckerFirstWorkDate, misplacedPluckers } from '../lib/plucker-register';
import type { Actor, EstateState, Person, Team } from '../lib/types';

const START = '2026-12-07';
const SATURDAY = '2026-12-12';
const clerk: Actor = { id: 'clerk-account', name: 'Estate Clerk', email: 'clerk@horte.test', roles: ['clerk'], today: SATURDAY };
const manager: Actor = { id: 'manager-account', name: 'Estate Manager', email: 'manager@horte.test', roles: ['manager'], today: SATURDAY };
const director: Actor = { id: 'director-account', name: 'Estate Director', email: 'director@horte.test', roles: ['director'], isOwner: true, today: SATURDAY };
const supervisor: Actor = { id: 'supervisor-account', name: 'Supervisor', email: 'supervisor@horte.test', roles: ['supervisor'], team: 'tea_pluckers', today: SATURDAY };

function base(): EstateState {
  const state = emptyState();
  state.people = [
    { id: 'manager', workerNo: 'S-001', name: 'Manager Person', kind: 'staff', team: 'tea_casuals', staffRole: 'manager', active: true },
    { id: 'staff', workerNo: 'S-002', name: 'Clerk Person', kind: 'staff', team: 'coffee', staffRole: 'clerk', active: true },
    { id: 'plucker', workerNo: '0001', name: 'Tea Worker', kind: 'casual', team: 'tea_pluckers', active: true },
    { id: 'casual', workerNo: '0002', name: 'Coffee Worker', kind: 'casual', team: 'coffee', active: true },
    { id: 'unused', workerNo: '0003', name: 'Occasional Worker', kind: 'casual', team: 'hass', active: true },
  ];
  return state;
}
function act(state: EstateState, type: string, payload: Record<string, unknown>, actor = clerk) {
  return applyAction(state, { type, payload }, actor);
}
function setRate(state: EstateState, team: Team, amount: number, effectiveFrom = START) {
  return act(state, 'rate.save', { team, amount, effectiveFrom, reason: 'Agreed work-date rate' }, manager);
}
function attendance(state: EstateState, personId: string, workDate: string, team: Team, status = 'present') {
  return act(state, 'attendance.save', { personId, date: workDate, team, status, source: 'Supervisor book 1 / page 4', notes: '' });
}
function weight(state: EstateState, kg: number, workDate = START, round = 'AM', workerId = 'plucker') {
  return act(state, 'weighing.save', { workerId, date: workDate, round, kg, block: 'T1', source: 'Plucker book / page 4' });
}
function completeWorker(state: EstateState, personId: string, team: Team, quantities: number[] = [1, 1, 1, 1, 1, 1]) {
  let next = state;
  for (let index = 0; index < quantities.length; index += 1) {
    const qty = quantities[index], day = addDays(START, index);
    next = attendance(next, personId, day, team, qty > 0 ? 'present' : 'no_work');
    if (team === 'tea_pluckers' && qty > 0) next = weight(next, qty, day, 'AM', personId);
  }
  return next;
}
function approvedTea(): EstateState {
  let state = setRate(base(), 'tea_pluckers', 300);
  state = completeWorker(state, 'plucker', 'tea_pluckers', [10, 10, 10, 10, 10, 10]);
  return act(state, 'payroll.approve', { weekStart: START }, manager);
}
function receiptCash(state: EstateState, amount: number, date = '2026-12-11', actor = clerk) {
  return act(state, 'cash.save', { weekStart: START, type: 'receipt', date, amount, managerId: 'manager', reference: 'Director cash handover C-1' }, actor);
}
function pay(state: EstateState, amount: number, date = SATURDAY, actor = clerk) {
  return act(state, 'payment.save', { weekStart: START, workerId: 'plucker', payrollId: getWeek(state, START).final?.id, confirmed: true, date, amount, managerId: 'manager', acknowledgement: 'Worker signed pay sheet 1' }, actor);
}
function historicalPartial(state: EstateState, amount: number) {
  const next = structuredClone(state);
  next.payments.push({id:'legacy-partial',weekStart:START,workerId:'plucker',date:SATURDAY,amount,managerId:'manager',acknowledgement:'Earlier signed pay sheet',recordedBy:clerk.id});
  return next;
}
function delivery(state: EstateState, code: string, kg: number, date = START, weighingId = state.weighings[0].id) {
  return act(state, 'delivery.save', { code, date, factory: 'Muzizi Tea Factory', transporter: 'Hired carrier', vehicle: 'Truck 1', allocations: [{ weighingId, kg }], notes: '' });
}
function factoryReceipt(state: EstateState, number: string, factoryKg: number, coverage: { deliveryId: string; fieldKg: number }[], date = START) {
  return act(state, 'receipt.save', { number, date, receivedDate: date, factoryKg, billableKg: null, coverage, notes: '' });
}

test('daily work-date rates and individual daily rounding determine wages', () => {
  let state = setRate(base(), 'tea_pluckers', 300);
  state = setRate(state, 'tea_pluckers', 350, '2026-12-10');
  state = setRate(state, 'coffee', 10_000);
  state = setRate(state, 'coffee', 12_000, '2026-12-10');
  state = completeWorker(state, 'plucker', 'tea_pluckers', [100, 0, 0, 100, 0, 0]);
  state = completeWorker(state, 'casual', 'coffee');
  const rows = calculatePayroll(state, START);
  assert.equal(rows.find(row => row.workerId === 'plucker')?.gross, 65_000);
  assert.equal(rows.find(row => row.workerId === 'casual')?.gross, 66_000);
  assert.deepEqual(rows.find(row => row.workerId === 'casual')?.daily.map(day => day.rate), [10_000, 10_000, 10_000, 12_000, 12_000, 12_000]);

  let rounding = setRate(base(), 'tea_pluckers', 100);
  rounding = completeWorker(rounding, 'plucker', 'tea_pluckers', [.005, .005, 0, 0, 0, 0]);
  assert.equal(calculatePayroll(rounding, START)[0].gross, 2, 'two half-shilling daily earnings each round up');
});

test('missing quantities, confirmed zero and missing rates remain distinct', () => {
  let state = completeWorker(base(), 'casual', 'coffee', [1, 0, 0, 0, 0, 0]);
  const row = calculatePayroll(state, START)[0];
  assert.equal(row.missingRates, 1); assert.equal(row.missingDays, 0);
  assert.equal(row.daily[0].amount, null); assert.equal(row.daily[1].amount, 0);
  assert.throws(() => act(state, 'payroll.approve', { weekStart: START }, manager), /missing work-date wage rates/);
  for (const amount of [0,0.001,0.499]) assert.throws(() => setRate(state,'coffee',amount), /at least UGX/);
  state = setRate(state, 'coffee', 5000);
  state.rates[0].amount = 0; // Legacy data must stay readable without authorising unpaid work.
  assert.equal(calculatePayroll(state, START)[0].missingRates, 1);
  assert.throws(() => act(state,'payroll.approve',{weekStart:START},manager), /missing work-date/);
  state = setRate(state,'coffee',5000);
  assert.equal(getWeek(act(state,'payroll.approve',{weekStart:START},manager),START).final?.total,5000);

  let blank = attendance(base(), 'plucker', START, 'tea_pluckers');
  assert.equal(calculatePayroll(blank, START)[0].missingDays, 6, 'present alone is not a plucker quantity');
  blank = weight(blank, 0);
  assert.equal(calculatePayroll(blank, START)[0].daily[0].quantity, 0);
  assert.equal(calculatePayroll(blank, START)[0].missingDays, 5);
  assert.throws(() => act(blank, 'payroll.approve', { weekStart: START }, manager), /all six/);
});

test('positive field weight rounding to zero cannot disappear from payroll', () => {
  const s=completeWorker(setRate(base(),'tea_pluckers',300),'plucker','tea_pluckers',[0.001,0,0,0,0,0]);
  const row=calculatePayroll(s,START)[0];
  assert.equal(row.missingRates,1);
  assert.equal(row.daily[0].amount,null);
  assert.equal(row.daily[0].status,'rate_needed');
  assert.equal(row.daily[1].amount,0);
  assert.throws(()=>act(s,'payroll.approve',{weekStart:START},manager),/round to zero/);
  const corrected=setRate(s,'tea_pluckers',500);
  assert.equal(getWeek(act(corrected,'payroll.approve',{weekStart:START},manager),START).final?.total,1);
});

test('turnout creates payroll rows; permanent staff attendance creates no casual wages', () => {
  let state = base();
  state = attendance(state, 'manager', SATURDAY, 'tea_casuals');
  state = attendance(state, 'staff', SATURDAY, 'coffee', 'present');
  assert.deepEqual(calculatePayroll(state, START), []);
  state = attendance(state, 'casual', START, 'coffee');
  assert.equal(calculatePayroll(state, START).length, 1);
  assert.equal(calculatePayroll(state, START)[0].workerNo, '0002');
  assert.throws(() => attendance(state, 'unused', START, 'hass', 'official'), /for estate staff/);
  assert.throws(() => weight(state, 10, START, 'PM', 'staff'), /casual workers/);
  let paidWeek = historicalPartial(receiptCash(approvedTea(), 18_000), 6_000);
  paidWeek = attendance(paidWeek, 'staff', SATURDAY, 'coffee', 'present');
  assert.equal(paidWeek.attendance.at(-1)?.status, 'present', 'staff attendance remains independent of closed casual payroll');
  assert.equal(getWeek(paidWeek, START).final?.total, 18_000);
});

test('team transfers pay actual days once and confirm zero on other team rows', () => {
  let state = setRate(base(), 'coffee', 10_000);
  state = setRate(state, 'tea_pluckers', 300);
  state = attendance(state, 'plucker', START, 'coffee');
  state = attendance(state, 'plucker', addDays(START, 1), 'tea_pluckers');
  state = weight(state, 20, addDays(START, 1));
  for (let i = 2; i < 6; i += 1) state = attendance(state, 'plucker', addDays(START, i), 'coffee', 'no_work');
  const rows = calculatePayroll(state, START);
  assert.equal(rows.length, 2);
  assert.equal(rows.reduce((sum, row) => sum + row.gross, 0), 16_000);
  assert.equal(rows.every(row => row.missingDays === 0), true);
  assert.equal(rows.find(row => row.team === 'tea_pluckers')?.daily[0].quantity, 0);
  assert.throws(() => weight(state, 5, START, 'PM'), /conflicts with/);
});

test('Monday–Saturday dates are enforced and future work is rejected', () => {
  assert.throws(() => attendance(base(), 'casual', '2026-12-13', 'coffee', 'present'), /future/);
  const sundayClerk = { ...clerk, today: '2026-12-13' };
  assert.throws(() => act(base(), 'attendance.save', { personId: 'casual', date: '2026-12-13', team: 'coffee', status: 'present', source: 'book' }, sundayClerk), /Sunday/);
  const off = act(base(), 'attendance.save', { personId: 'staff', date: '2026-12-13', team: 'coffee', status: 'off', source: 'register' }, sundayClerk);
  assert.equal(off.attendance[0].status, 'off');
  assert.throws(() => weight(base(), 2, '2026-02-30'), /calendar date/);
  assert.throws(() => getWeek(base(), '2026-12-08'), /Monday/);
  assert.throws(() => weight(base(), -.1), /zero or greater/);
  assert.throws(() => weight(base(), .0001), /decimal places/);
  assert.throws(() => weight(base(), NaN), /finite number/);
});

test('duplicate worker numbers, attendance and weighing rounds cannot double wages', () => {
  let state = base();
  assert.throws(() => act(state, 'person.save', { workerNo: 'S-001', name: 'Duplicate Person', kind: 'staff', staffRole: 'clerk', team: 'coffee', active: true }, director), /already recorded/);
  state = attendance(state, 'plucker', START, 'tea_pluckers');
  assert.throws(() => attendance(state, 'plucker', START, 'coffee'), /already exists/);
  state = weight(state, 10);
  assert.throws(() => weight(state, 10, START, 'am'), /already recorded/);
  state = weight(state, 5, START, 'PM');
  assert.equal(calculatePayroll(state, START)[0].daily[0].quantity, 15);
  const present = state.attendance[0];
  assert.throws(() => act(state, 'attendance.save', { ...present, status: 'no_work' }), /Positive plucked/);
});

test('retired funding actions cannot bypass the new requisition', () => {
  assert.throws(() => act(base(), 'forecast.save', {weekStart:START,quantities:{tea_pluckers:1,tea_casuals:1,coffee:1,hass:1}}), /retired/);
  assert.throws(() => act(base(), 'forecast.approve', {weekStart:START},manager), /retired/);
  assert.throws(() => act(base(), 'payroll.approve', {weekStart:START},{...manager,today:'2026-12-11'}), /Saturday/);
});

test('field reports and funding estimates remain frozen even after later work and changed rates',()=>{
 let s=recruitPluckers(pluckerBase(),['Leaf worker'],ROSTER_WEEK,'09:00');const p=s.people[0];
 for(let i=0;i<4;i++)s=createLeafReport(s,addDays(ROSTER_WEEK,i),[{personId:p.id,kg:10}]);
 const thursday=addDays(ROSTER_WEEK,3),friday=addDays(ROSTER_WEEK,4),saturday=addDays(ROSTER_WEEK,5);
 s=rosterAction(s,'requisition.submit',{weekStart:ROSTER_WEEK,paymentDate:saturday,requestLeafKg:12,paymentLeafKg:25},friday,'09:00');
 s=rosterAction(s,'requisition.approve',{weekStart:ROSTER_WEEK,id:s.weeks[0].requisition!.id},friday,'10:00',manager);
 s=rosterAction(s,'requisition.sendDirector',{weekStart:ROSTER_WEEK,id:s.weeks[0].requisition!.id},friday,'10:10',manager);
 const snapshot=structuredClone(s.weeks[0].requisition!);
 assert.equal(snapshot.actualLeaf,12000);assert.equal(snapshot.estimatedLeaf,11100);assert.equal(snapshot.total,23100);
 s=createLeafReport(s,friday,[{personId:p.id,kg:10}]);
 s=rosterAction(s,'rate.save',{team:'tea_pluckers',amount:350,effectiveFrom:saturday,reason:'New rate'},friday,'18:00',manager);
 s=createLeafReport(s,saturday,[{personId:p.id,kg:120}]);
 s=rosterAction(s,'payroll.approve',{weekStart:ROSTER_WEEK},saturday,'18:00',manager);
 assert.equal(s.weeks[0].final?.total,57000);assert.deepEqual(s.weeks[0].requisition,snapshot);
});

test('approved payroll is immutable; unpaid reopening retains its earlier version', () => {
  let state = approvedTea();
  const original = structuredClone(getWeek(state, START).final);
  state = setRate(state, 'tea_pluckers', 400);
  assert.equal(rateFor(state, 'tea_pluckers', START)?.amount, 400);
  assert.deepEqual(getWeek(state, START).final, original);
  assert.equal(calculatePayroll(state, START)[0].gross, 18_000);
  const calculated = calculatePayroll(state, START); calculated[0].gross = 0;
  assert.equal(getWeek(state, START).final?.total, 18_000);
  assert.throws(() => act(state, 'weighing.save', { ...state.weighings[0], kg: 11 }), /final payroll approval/);
  state = act(state, 'payroll.reopen', { weekStart: START, reason: 'Correct unpaid rate before payout' }, manager);
  assert.equal(getWeek(state, START).final, null);
  assert.deepEqual(getWeek(state, START).finalHistory[0], original);
  assert.equal(calculatePayroll(state, START)[0].gross, 24_000);
  state = act(state, 'payroll.approve', { weekStart: START }, manager);
  assert.equal(getWeek(state, START).final?.total, 24_000);
  assert.equal(getWeek(state, START).finalHistory[0].total, 18_000);
});

test('same-date rate corrections retain old rates and future rates do not apply early', () => {
  let state = setRate(base(), 'tea_pluckers', 300);
  state = setRate(state, 'tea_pluckers', 350, '2027-01-01');
  state = setRate(state, 'tea_pluckers', 325);
  assert.equal(state.rates.length, 3);
  assert.equal(state.rates[0].amount, 300);
  assert.throws(()=>setRate(state,'tea_pluckers',325),/already set/);
  assert.throws(()=>setRate(state,'tea_pluckers',350,'2027-01-01'),/already set/);
  assert.equal(state.rates[2].createdByName,manager.name);
  assert.equal(state.rates[2].createdBy,manager.id);
  assert.equal(rateFor(state, 'tea_pluckers', START)?.amount, 325);
  assert.equal(rateFor(state, 'tea_pluckers', '2027-01-01')?.amount, 350);
  assert.equal(rateFor(state, 'tea_pluckers', '2026-12-06'), null);
});

test('cash receipt, historical partial payout and unclaimed wages stay distinct', () => {
  let state = receiptCash(approvedTea(), 18_000);
  assert.equal(state.cash[0].managerId, 'manager'); assert.equal(state.cash[0].recordedBy, clerk.id);
  assert.throws(() => pay(state, 6_000), /full remaining approved wages/);
  state = historicalPartial(state, 6_000);
  const cash = calculateCash(state, START);
  assert.deepEqual([cash.received, cash.paid, cash.expected, cash.owed, cash.reserved, cash.free], [18_000, 6_000, 12_000, 12_000, 12_000, 0]);
  assert.equal(state.payments[0].managerId, 'manager'); assert.equal(state.payments[0].recordedBy, clerk.id);
  assert.throws(() => act(state, 'payroll.reopen', { weekStart: START, reason: 'Attempt paid revision' }, manager), /cash payments/);
  assert.throws(() => pay(state, 12_001), /remaining approved wages/);
  state = pay(state, 12_000);
  assert.equal(calculateCash(state, START).owed, 0); assert.equal(calculateCash(state, START).expected, 0);
  assert.throws(() => pay(state, 1), /remaining approved wages/);
});

test('payment requires approval, sufficient dated cash and the actual manager person', () => {
  let draft = completeWorker(setRate(base(), 'tea_pluckers', 300), 'plucker', 'tea_pluckers', [10, 10, 10, 10, 10, 10]);
  draft = receiptCash(draft, 18_000);
  assert.throws(() => pay(draft, 100), /approve final actual payroll/);
  let state = receiptCash(approvedTea(), 5_000);
  assert.throws(() => pay(state, 18_000), /not enough recorded payroll cash/);
  assert.throws(() => act(state, 'cash.save', { weekStart: START, type: 'receipt', date: START, amount: 100, managerId: 'staff', reference: 'bad recipient' }), /whose role is manager/);
  assert.throws(() => receiptCash(state, .5), /decimal places/);
  assert.throws(() => pay(state, 100, '2026-12-11'), /Saturday work/);
  const mondayClerk = { ...clerk, today: '2026-12-14' };
  state = receiptCash(approvedTea(), 18_000, '2026-12-14', mondayClerk);
  assert.throws(() => pay(state, 18_000, SATURDAY, mondayClerk), /not enough recorded payroll cash/);
});

test('cash returns never cancel wage liabilities or consume more cash than held', () => {
  let state = receiptCash(approvedTea(), 20_000);
  assert.equal(calculateCash(state, START).free, 2_000);
  const entry = {weekStart:START,type:'return',date:SATURDAY,amount:20_000,managerId:'manager',reference:'Returned pending unclaimed wages'};
  assert.throws(() => act(state,'cash.save',entry),/reserved/);
  state = act(state,'cash.save',{...entry,requestReview:true,reason:'Director holding unclaimed wages'});
  assert.equal(calculateCash(state,START).expected,20_000);
  const review = {weekStart:START,id:getWeek(state,START).returnRequests![0].movement.id,decision:'approve',note:'Signed handover, director to release at collection'};
  assert.throws(() => act(state,'cash.reviewReturn',review));
  state = act(state,'cash.reviewReturn',review,manager);
  assert.throws(() => act(state,'cash.reviewReturn',review,manager));
  assert.equal(calculateCash(state, START).expected, 0);
  assert.equal(calculateCash(state, START).owed, 18_000);
  assert.throws(() => act(state, 'cash.save', { weekStart: START, type: 'return', date: SATURDAY, amount: 1, managerId: 'manager', reference: 'Too much' }), /exceeds the cash held/);
  assert.equal(calculateCash(state, '2026-12-14').received, 0, 'no implicit cross-week cash movement');
});

test('backdated outflows cannot make a later existing payout unfunded', () => {
  let state = historicalPartial(receiptCash(approvedTea(), 18_000), 6_000);
  const before = JSON.stringify(state);
  assert.throws(() => act(state, 'cash.save', { weekStart: START, type: 'return', date: '2026-12-11', amount: 18_000, managerId: 'manager', reference: 'Backdated return' }), /Cash outflows exceed/);
  assert.equal(JSON.stringify(state), before, 'a rejected action leaves the input unchanged');
});

test('physical counts preserve observed discrepancies without changing wage or cash ledgers', () => {
  let state = historicalPartial(receiptCash(approvedTea(), 18_000), 6_000);
  const payload = { weekStart: START, date: SATURDAY, amount: 11_500, managerId: 'manager', notes: 'Recount required' };
  assert.throws(() => act(state, 'count.save', payload), /role does not permit/);
  state = act(state, 'count.save', payload, manager);
  const cash = calculateCash(state, START);
  assert.deepEqual([cash.latestCount?.expected, cash.latestCount?.difference, cash.expected, cash.owed], [12_000, -500, 12_000, 12_000]);
});

test('payroll dates, advance explanations and count differences are validated on the server', () => {
  const state=receiptCash(approvedTea(),20000);
  const count={weekStart:START,managerId:'manager',date:SATURDAY,amount:1};
  assert.throws(()=>act(state,'count.save',count,manager), /difference/);
  assert.throws(()=>act(state,'count.save',{...count,date:'2021-02-14',notes:'Old'},manager), /precede/);
  assert.equal(act(state,'count.save',{...count,amount:20000},manager).counts[0].difference,0);
  const advance={...count,type:'receipt',date:'2026-12-06',amount:1000,reference:'Advance'};
  assert.throws(()=>act(state,'cash.save',advance),/Explanation/);
  assert.equal(act(state,'cash.save',{...advance,reason:'Sunday advance'}).cash.at(-1)?.reason,'Sunday advance');
  const free=act(state,'cash.save',{...count,type:'return',amount:2000,reference:'Free cash'});
  assert.equal(calculateCash(free,START).free,0);
  const pending=act(free,'cash.save',{...count,type:'return',amount:1000,reference:'Review',requestReview:true,reason:'Review handover'});
  const review={weekStart:START,id:getWeek(pending,START).returnRequests![0].movement.id,decision:'reject',note:'Keep it for wages'};
  const rejected=act(pending,'cash.reviewReturn',review,manager);
  assert.equal(calculateCash(rejected,START).expected,18000);
  assert.throws(()=>act(rejected,'cash.reviewReturn',{...review,decision:'approve'},manager));
});

test('multi-team wages have one per-worker payout ceiling', () => {
  let state = setRate(setRate(base(), 'coffee', 10_000), 'tea_pluckers', 300);
  state = attendance(state, 'plucker', START, 'coffee');
  state = attendance(state, 'plucker', '2026-12-08', 'tea_pluckers');
  state = weight(state, 20, '2026-12-08');
  for (let i = 2; i < 6; i += 1) state = attendance(state, 'plucker', addDays(START, i), 'coffee', 'no_work');
  state = act(state, 'payroll.approve', { weekStart: START }, manager);
  state = receiptCash(state, 16_000); state = pay(state, 16_000);
  assert.equal(calculateCash(state, START).owed, 0);
  assert.throws(() => pay(state, 1), /remaining approved wages/);
});

test('unmatched factory receipts stay pending; reconciliation never adjusts plucker wages', () => {
  let state = setRate(base(), 'tea_pluckers', 300); state = weight(state, 750);
  state = delivery(state, 'L-1', 250); state = delivery(state, 'L-2', 300); state = delivery(state, 'L-3', 200);
  state = factoryReceipt(state, 'F-1', 242.5, [{ deliveryId: state.deliveries[0].id, fieldKg: 250 }]);
  state = factoryReceipt(state, 'F-2', 306, [{ deliveryId: state.deliveries[1].id, fieldKg: 300 }]);
  const summary = getTeaSummary(state, '2026-12');
  assert.deepEqual([summary.fieldKg, summary.matchedFieldKg, summary.factoryKg, summary.pendingKg, summary.gainKg, summary.lossKg, summary.varianceKg], [750, 550, 548.5, 200, 6, 7.5, -1.5]);
  assert.ok(Math.abs(summary.variancePct! - (-1.5 / 550 * 100)) < 1e-10);
  assert.equal(calculatePayroll(state, START)[0].gross, 225_000);
  const pending = getTeaSummary(delivery(weight(base(), 10), 'Pending', 10));
  assert.equal(pending.pendingKg, 10); assert.equal(pending.variancePct, null);
});

test('receipt factory zero is an observed loss, not a pending receipt', () => {
  let state = delivery(weight(base(), 10), 'L-zero', 10);
  state = factoryReceipt(state, 'F-zero', 0, [{ deliveryId: state.deliveries[0].id, fieldKg: 10 }]);
  assert.equal(getTeaSummary(state).lossKg, 10);
  assert.equal(getTeaSummary(state).pendingKg, 0);
});

test('dispatch quantities cannot exceed weighings, duplicate allocations or move before work', () => {
  let state = weight(base(), 100); const weighingId = state.weighings[0].id;
  state = delivery(state, 'L-1', 60);
  assert.throws(() => delivery(state, 'L-2', 41), /undispatched kilograms/);
  assert.throws(() => delivery(state, 'l-1', 10), /already recorded/);
  assert.throws(() => delivery(state, 'Early', 10, '2026-12-06'), /before the leaf/);
  assert.throws(() => act(state, 'delivery.save', { code: 'Repeated', date: START, factory: 'Muzizi', allocations: [{ weighingId, kg: 10 }, { weighingId, kg: 10 }] }), /repeat the same/);
  assert.throws(() => act(state, 'weighing.save', { ...state.weighings[0], kg: 50 }), /already dispatched/);
  assert.throws(() => act(state, 'weighing.delete', { id: weighingId, reason: 'Correction' }), /dispatched kilograms/);
  assert.equal(deliveryFieldKg(state.deliveries[0]), 60);
});

test('receipt matching prevents duplicate coverage and preserves remaining pending kilograms', () => {
  let state = delivery(weight(base(), 100), 'L-1', 100); const deliveryId = state.deliveries[0].id;
  state = factoryReceipt(state, 'F-1', 58, [{ deliveryId, fieldKg: 60 }]);
  assert.equal(getTeaSummary(state).pendingKg, 40);
  assert.throws(() => factoryReceipt(state, 'F-2', 41, [{ deliveryId, fieldKg: 41 }]), /unmatched field kilograms/);
  assert.throws(() => factoryReceipt(state, 'f-1', 10, [{ deliveryId, fieldKg: 10 }]), /already recorded/);
  assert.throws(() => factoryReceipt(state, 'F-repeat', 10, [{ deliveryId, fieldKg: 5 }, { deliveryId, fieldKg: 5 }]), /repeat the same delivery/);
  assert.throws(() => factoryReceipt(state, 'F-early', 10, [{ deliveryId, fieldKg: 10 }], '2026-12-06'), /predate its delivery/);
  assert.throws(() => act(state, 'receipt.save', { number: 'Billable', date: START, receivedDate: START, factoryKg: 10, billableKg: 11, coverage: [{ deliveryId, fieldKg: 10 }] }), /Billable kilograms/);
  assert.throws(() => act(state, 'delivery.save', { ...state.deliveries[0], allocations: [{ weighingId: state.weighings[0].id, kg: 50 }] }), /already matched/);
});

test('multi-load factory figures allocate exactly and reconcile by dispatch month and day', () => {
  let state = weight(base(), 300, '2026-11-30');
  state = delivery(state, 'November', 100, '2026-11-30');
  state = delivery(state, 'December', 200, '2026-12-01');
  state = factoryReceipt(state, 'Combined', 297, [{ deliveryId: state.deliveries[0].id, fieldKg: 100 }, { deliveryId: state.deliveries[1].id, fieldKg: 200 }], '2026-12-02');
  assert.deepEqual(receiptFactoryShares(state.receipts[0]).map(share => share.factoryKg), [99, 198]);
  assert.equal(getTeaSummary(state, '2026-11').factoryKg, 99);
  assert.equal(getTeaSummary(state, '2026-12').factoryKg, 198);
  assert.equal(getTeaSummary(state, undefined, '2026-12-01').varianceKg, -2);
  assert.equal(getTeaSummary(state, '2026-12', '2026-11-30').fieldKg, 0);
  const rounding = { ...state.receipts[0], factoryKg: 1, coverage: ['a', 'b', 'c'].map(deliveryId => ({ deliveryId, fieldKg: 1 })) };
  assert.deepEqual(receiptFactoryShares(rounding).map(share => share.factoryKg), [.334, .333, .333]);
});

test('unallocated leaf follows each weighing across dispatch days, weeks and months', () => {
  let state = weight(base(), 60, '2026-11-28');
  state = weight(state, 10, '2026-12-01');
  const remaining = (month: string) => unallocatedFieldKg(state.weighings.filter(w => w.date.startsWith(month)), state.deliveries);
  state = delivery(state, 'Part A', 23.125, '2026-12-01');
  assert.equal(remaining('2026-11'), 36.875);
  assert.equal(remaining('2026-12'), 10);
  state = delivery(state, 'Part B', 36.875, '2026-12-02');
  assert.equal(remaining('2026-11'), 0);
  assert.equal(remaining('2026-12'), 10);
  assert.equal(getTeaSummary(state, '2026-11').fieldKg, 0);
  assert.equal(getTeaSummary(state, '2026-12').fieldKg, 60);
});

test('shared receipt rows and exports allocate only the selected loads while preserving the original slip', () => {
  let state = weight(base(), 85, '2026-11-30');
  state = delivery(state, 'NOV', 25, '2026-11-30');
  state = delivery(state, 'DEC', 60, '2026-12-01');
  const [nov, dec] = state.deliveries;
  state = factoryReceipt(state, 'Shared', 58.001, [
    { deliveryId: nov.id, fieldKg: 25 }, { deliveryId: dec.id, fieldKg: 35 },
  ], '2026-12-02');
  const rows = (loads: typeof state.deliveries) => periodReceiptRows(state.receipts, loads, '');
  for (const [load, month, field, factory] of [[nov, '2026-11', 25, 24.167], [dec, '2026-12', 35, 33.834]] as const) {
    const [headers, row] = receiptCsv(rows([load]), month);
    const read = (name: string) => row[headers.indexOf(name)];
    assert.equal(read('Loads in period'), load.code);
    assert.equal(read('Period field kg'), field);
    assert.equal(read('Period factory kg'), factory);
    assert.equal(read('Original measured factory kg (reference only)'), 58.001);
    assert.equal(read('Original field kg (reference only)'), 60);
    assert.equal(read('Dispatch period'), month);
    assert.equal(read('Covers other periods'), 'Yes');
    assert.equal(getTeaSummary(state, month).factoryKg, factory);
  }
  const [week] = rows([nov, dec]);
  assert.equal(week.split, false);
  assert.equal(week.share.factoryKg, 58.001);
  assert.equal(week.share.fieldKg, 60);
  assert.equal(rows([]).length, 0);
  assert.equal(getTeaSummary(state).pendingKg, 25);
});

test('delivery export distinguishes missing receipts, zero leaf, partial receipts and a measured zero', () => {
  let state = delivery(weight(base(), 10), 'Load', 10);
  const load = state.deliveries[0];
  function fields(d = load) {
    const [headers, row] = deliveryCsv(state, [d]);
    return ['Status', 'Factory allocation method', 'Factory kg for matched portion', 'Variance kg', 'Pending field kg']
      .map(name => row[headers.indexOf(name)]);
  }
  assert.deepEqual(fields(), ['Awaiting receipt', 'Awaiting receipt', null, null, 10]);
  assert.deepEqual(fields({ ...load, id: 'zero', allocations: [] }), ['No leaf', 'No leaf', null, null, 0]);
  state = factoryReceipt(state, 'Partial', 0, [{ deliveryId: load.id, fieldKg: 6 }]);
  assert.deepEqual(fields(), ['Partial receipt', 'Receipt measurement', 0, -6, 4]);
  state = factoryReceipt(state, 'Final', 0, [{ deliveryId: load.id, fieldKg: 4 }]);
  assert.deepEqual(fields(), ['Matched', 'Receipt measurement', 0, -10, 0]);
});

test('unallocated weighing correction is audited and cannot touch approved work', () => {
  let state = weight(base(), 20);
  const weighingId = state.weighings[0].id;
  assert.throws(() => act(state, 'weighing.delete', { id: weighingId, reason: '' }), /reason is required/);
  state = act(state, 'weighing.delete', { id: weighingId, reason: 'Accidental duplicate book transcription' });
  assert.equal(state.weighings.length, 0);
  const audit = JSON.parse(state.audit.at(-1)!.detail);
  assert.equal(audit.before.kg, 20); assert.equal(audit.after, null);
  assert.match(audit.context.reason, /duplicate book/);
});

test('a duplicate supplier invoice cannot obtain a fresh funding claim under another ID', () => {
  const invoice = { date: START, crop: 'shared', category: 'fuel', asset: 'Tractor', supplier: 'Fuel shop',
    description: 'Fuel purchase', amount: 100_000, reference: 'Invoice F-20' };
  const s = act(base(), 'expense.save', invoice);
  assert.throws(() => act(s, 'expense.save', { ...invoice, reference: 'INVOICE F20', supplier: 'Fuel SHOP' }), /already exists/);
  for (const fields of [{amount: 88_000}, {date: SATURDAY}, {supplier: ' FUEL   shop '}])
    assert.throws(() => act(s, 'expense.save', { ...invoice, ...fields }), /already exists/);
  for (const reference of ['', '  ', '---', '...'])
    assert.throws(() => act(s, 'expense.save', { ...invoice, reference }), /reference/);
  const second = act(s, 'expense.save', { ...invoice, reference: 'Invoice F-21' }).expenses.find(e => e.reference.endsWith('21'))!;
  const both = { ...s, expenses: [...s.expenses, second] };
  assert.throws(() => act(both, 'expense.save', { ...invoice, id: second.id, expectedVersion: second.version, amount: 50_000 }), /already exists/);
  const edited = act(s, 'expense.save', { ...invoice, id: s.expenses[0].id, expectedVersion: s.expenses[0].version });
  assert.equal(edited.expenses.length, 1);
  assert.equal(act(s, 'expense.save', { ...invoice, supplier: 'Other shop' }).expenses.length, 2);
  assert.equal(act(s, 'expense.save', { ...invoice, reference: 'Invoice F-21' }).expenses.length, 2);
});

test('expense settlements cannot fabricate paid amounts, overpay or overwrite invoice reference', () => {
  let state = act(base(), 'expense.save', { date: START, crop: 'shared', category: 'fuel', asset: 'Tractor', supplier: 'Fuel shop', description: 'Fuel purchase', amount: 100_000, reference: 'Invoice F-20' });
  const expense = state.expenses[0];
  assert.equal(expense.paid, 0);
  assert.throws(() => act(state, 'expense.save', { ...expense, expectedVersion: expense.version, paid: 5_000 }), /payment action/);
  state = act(state, 'expense.approve', {id: expense.id, expectedVersion:expense.version}, manager);
  state = act(state, 'expense.pay', { id: expense.id, amount: 40_000, reference: 'Cash voucher P-1' });
  assert.equal(state.expenses[0].paid, 40_000); assert.equal(state.expenses[0].reference, 'Invoice F-20');
  assert.throws(() => act(state, 'expense.pay', { id: expense.id, amount: 60_001, reference: 'Too much' }), /unpaid expense balance/);
  assert.throws(() => act(state, 'expense.save', { ...state.expenses[0], amount: 39_999 }), /locked/);
  assert.equal(calculateCash(state, START).paid, 0, 'supplier payment is not a wage payout');
});

test('supplier payment history and CSV preserve late entries, separate instalments and legacy balances', () => {
  let s = act(base(), 'expense.save', { date: START, crop: 'tea', category: 'transport', supplier: 'Hill Transport',
    description: 'Transport', amount: 120_000, reference: 'HT-77' });
  const { id, version } = s.expenses[0];
  s = act(s, 'expense.approve', { id, expectedVersion: version }, manager);
  const now = new Date('2026-12-14T06:00:00Z');
  for (const [reference, amount, date] of [['PAY-TXN123', 80_000, START], ['PAY-002', 40_000, SATURDAY]]) {
    s = applyAction(s, {type:'expense.pay', payload:{id, date, reference, amount}}, {...clerk,today:'2026-12-14'}, now);
  }
  const invoice = s.expenses[0];
  const last = s.audit.at(-1)!;
  const payments = supplierPayments([...s.audit, last, {...last,id:'old',detail:'legacy'}]).get(id)!;
  assert.equal(payments.length, 2);
  assert.equal(paymentHistoryNote(invoice, payments), '');
  assert.match(paymentHistoryNote(invoice, []), /incomplete/);
  const rows = expenseCsvRows(invoice, 'Transport', 'tea', payments);
  assert.deepEqual(rows[0].slice(14,20), ['HT-77', START, 'PAY-TXN123', 80_000, clerk.name, now.toISOString()]);
  assert.deepEqual(rows[1].slice(14,18), ['HT-77', SATURDAY, 'PAY-002', 40_000]);
  for (const column of [7,12,17]) assert.equal(rows.reduce((sum,row)=>sum+Number(row[column]),0),120_000);
  const old = supplierPayments([{...last, detail:JSON.stringify({after:{id},context:{reference:'Legacy'}})}]).get(id)!;
  assert.equal(old[0].date, undefined);
  assert.equal(old[0].reference, 'Legacy');
  assert.match(paymentHistoryNote(invoice, old), /incomplete/);
});

const cherry = { date: START, crop: 'coffee', block: 'C1', grade: 'Cherry', quantity: 20, unit: 'kg' };
function harvested(state = base()) {
  return act(state, 'production.save', cherry);
}

const cherryInvoice = { date: START, crop: 'coffee', buyer: 'Alpha Coffee', product: 'Cherry', quantity: 10, unit: 'kg', price: 4000, reference: 'C-10' };
test('new numbering ignores archived sales and spans both livestock and crops without accepting client numbers', () => {
  let s = act(act(base(),'production.save',{...cherry,quantity:40}),'sale.save',cherryInvoice);
  delete s.sales[0].receiptSerial;
  const old = salesDocument(s,s.sales[0]).reference;
  s = act(s,'sale.save',{...cherryInvoice,id:s.sales[0].id,receiptSerial:88});
  assert.equal(s.sales[0].receiptSerial,undefined);
  assert.equal(salesDocument(s,s.sales[0]).reference,old);
  s = act(s,'sale.save',{...cherryInvoice,reference:undefined,receiptSerial:997});
  assert.equal(s.sales[1].receiptSerial,1);
  assert.equal(s.sales[1].reference,'Book 1 / 00001');
  assert.equal(receiptBook(s,'archive').length,1);
  assert.equal(receiptBook(s,'numbered').length,1);
  s = act(s,'livestock.record',{kind:'opening',product:'milk',quantity:10,date:START});
  s = act(s,'livestock.review',{id:s.livestockEntries![0].id,decision:'approve'},manager);
  s = act(s,'livestock.price',{product:'milk',effectiveFrom:START,unitPrice:1000},manager);
  s = act(s,'livestock.record',{kind:'sale',product:'milk',quantity:1,date:START,buyer:'Shop',buyerPhone:'0700000001',buyerAddress:'Town'});
  assert.equal(s.livestockEntries!.at(-1)?.receiptSerial,2);
  s = act(s,'sale.save',{...cherryInvoice,reference:'C-11'});
  assert.equal(s.sales[2].receiptSerial,3);
  assert.deepEqual(receiptBook(s,'numbered').map(p=>p.receiptSerial),[3,2,1]);
});
test('crop sales require positive values and a unique buyer invoice even on edits', () => {
  const s = act(harvested(), 'sale.save', cherryInvoice);
  for (const changes of [{}, {buyer:' ALPHA   coffee ',reference:'c 10',price:4200,date:SATURDAY}])
    assert.throws(() => act(s,'sale.save',{...cherryInvoice,...changes}), /already exists/);
  for (const changes of [{price:0},{price:0.001},{reference:''},{reference:'--'}])
    assert.throws(() => act(harvested(),'sale.save',{...cherryInvoice,...changes}), /UGX 1|reference/);
  const repeated = act(s,'sale.save',{...cherryInvoice,reference:'C-11'});
  assert.throws(() => act(repeated,'sale.save',{...cherryInvoice,id:repeated.sales[1].id}), /already exists/);
  assert.equal(act(s,'sale.save',{...cherryInvoice,buyer:'Other buyer'}).sales.length, 2);
});

test('sale numbers survive date corrections and buyer collections reject repeated references', () => {
  let s = act(harvested(), 'sale.save', cherryInvoice);
  const id = s.sales[0].id;
  const ref = salesDocument(s,s.sales[0]).reference;
  delete s.sales[0].originalDate; // an invoice created before originalDate was stored
  for (const date of ['2026-12-08',SATURDAY]) {
    s = act(s,'sale.save',{...cherryInvoice,id,date,originalDate:'2000-01-01'});
    assert.equal(salesDocument(s,s.sales[0]).reference,ref);
  }
  const pay = {id,amount:20000,reference:'MOMO-01'};
  s = act(s,'sale.collect',pay);
  for (const reference of ['MOMO-01',' momo 01 ','---'])
    assert.throws(()=>act(s,'sale.collect',{...pay,reference}),/reference/);
  assert.equal(salesDocument(s,s.sales[0]).balance,20000);
  s = act(s,'sale.collect',{...pay,reference:'MOMO-02'});
  const receipt = salesDocument(s,s.sales[0]);
  assert.equal(receipt.reference,ref);
  assert.equal(receipt.payments.length,2);
  assert.equal(receipt.balance,0);
});

test('production and sales protect quantities by date, unit and grade on new entries and corrections', () => {
  const farm = harvested();
  for (const changes of [{block:''},{quantity:0},{unit:'kilos'},{block:' c1 ',grade:' CHERRY '},{crop:'tea'}])
    assert.throws(()=>act(farm,'production.save',{...cherry,...changes}),/block|quantity|unit|plucking/i);
  for (const changes of [{date:'2026-12-06'},{unit:'bags'},{product:'Other'},{quantity:20.001}])
    assert.throws(()=>act(farm,'sale.save',{...cherryInvoice,...changes}),/Insufficient stock/);
  const sold = act(farm,'sale.save',{...cherryInvoice,date:SATURDAY,quantity:18.125});
  assert.equal(cropStock(sold,START)[0].available,1.875);
  assert.throws(()=>act(sold,'sale.save',{...cherryInvoice,quantity:1.876,reference:'Second'}),/Insufficient stock/);
  const edited = act(sold,'sale.save',{...cherryInvoice,id:sold.sales[0].id,quantity:20});
  assert.equal(cropStock(edited,SATURDAY)[0].available,0);
  for (const changes of [{date:SATURDAY},{quantity:19},{grade:'New grade'},{unit:'bags'}])
    assert.throws(()=>act(edited,'production.save',{...cherry,id:farm.production[0].id,...changes}),/Insufficient stock/);
  const hass = act(edited,'production.save',{...cherry,crop:'hass',grade:'Grade 1',unit:'crates',quantity:3});
  const sale = {...cherryInvoice,crop:'hass',product:'Grade 1',unit:'crates',quantity:4,reference:'H-01'};
  assert.throws(()=>act(hass,'sale.save',sale),/Insufficient stock/);
  assert.equal(act(hass,'sale.save',{...sale,quantity:3}).sales.length,2);
});

test('sales use exact quantities and prices; collections do not create payroll funding', () => {
  let state = act(harvested(), 'sale.save', { date: START, crop: 'coffee', buyer: 'Coffee Buyer', buyerPhone:'0700 000 002',
    buyerAddress:'Market Road', product: 'Cherry', quantity: 12.5, unit: 'kg', price: 1_000, reference: 'Sale C-1' });
  assert.equal(state.sales[0].total, 12_500); assert.equal(state.sales[0].received, 0);
  const saleId = state.sales[0].id;
  const invoice = salesDocument(state, state.sales[0]);
  assert.equal(invoice.documentType, 'Sales invoice');
  state = act(state, 'sale.collect', { id: saleId, amount: 5_000, reference: 'Collection C-2' });
  const receipt = salesDocument(state, state.sales[0]);
  assert.equal(receipt.reference, invoice.reference);
  assert.equal(receipt.buyerPhone,'0700 000 002');
  assert.equal(receipt.buyerAddress,'Market Road');
  assert.equal(receipt.documentType, 'Sales receipt');
  assert.equal(receipt.balance, 7500);
  assert.equal(receipt.payments[0].reference, 'Collection C-2');
  assert.equal(state.sales[0].received, 5_000); assert.equal(state.sales[0].reference, 'Sale C-1');
  assert.equal(calculateCash(state, START).received, 0);
  assert.throws(() => act(state, 'sale.collect', { id: saleId, amount: 7_501, reference: 'Overpayment' }), /buyer’s remaining balance/);
  assert.throws(() => act(state, 'sale.save', { ...state.sales[0], received: 6_000 }), /collections separately/);
  assert.throws(() => act(state, 'sale.save', { ...state.sales[0], buyer: 'Another buyer' }), /cannot be edited/);
  assert.throws(() => act(state, 'sale.save', { ...state.sales[0], quantity: 25 }), /cannot be edited/);
});

test('shared amount previews round decimal boundaries exactly like saved amounts', () => {
  assert.equal(calculateAmount(1.005, 100), 101);
  assert.equal(calculateAmount(0, 0), 0);
  assert.equal(calculateAmount(.005, 100), 1);
  assert.throws(() => calculateAmount(NaN, 100), /finite number/);
  assert.throws(() => calculateAmount(1.0001, 100), /decimal places/);
  const sale = act(harvested(), 'sale.save', { date: START, crop: 'coffee', buyer: 'Coffee Buyer', product: 'Cherry', quantity: 1.005, unit: 'kg', price: 100, reference: 'Rounding example' });
  assert.equal(sale.sales[0].total, calculateAmount(1.005, 100));
});

test('a linked tea sale uses its receipt once and preserves known billable kilograms', () => {
  let state = delivery(weight(base(), 100), 'Sale load', 100);
  state = factoryReceipt(state, 'Sale receipt', 95, [{ deliveryId: state.deliveries[0].id, fieldKg: 100 }]);
  state = act(state, 'receipt.save', { ...state.receipts[0], billableKg: 90 });
  const receiptId = state.receipts[0].id;
  const sale = { date: START, crop: 'tea', buyer: 'Muzizi', product: 'Green leaf', quantity: 90, unit: 'kg', price: 1_000, reference: 'Factory statement S-1', receiptId };
  assert.throws(() => act(state, 'sale.save', { ...sale, quantity: 95 }), /billable kilograms/);
  assert.throws(() => act(state, 'sale.save', { ...sale, unit: 'bags' }), /kilograms/);
  assert.throws(() => act(state, 'sale.save', { ...sale, date:'2026-12-06' }), /before the factory receipt/);
  const unconfirmed = act(state, 'receipt.save', {...state.receipts[0],billableKg:null});
  assert.throws(() => act(unconfirmed,'sale.save',{...sale,quantity:120}), /Confirm the billable/);
  state = act(state, 'sale.save', sale);
  assert.throws(() => act(state,'receipt.save',{...state.receipts[0],billableKg:null}), /confirmed billable/);
  assert.throws(() => act(state,'receipt.save',{...state.receipts[0],date:SATURDAY,receivedDate:SATURDAY}), /after the linked sale/);
  assert.throws(() => act(state,'sale.save',{...state.sales[0],receiptId:undefined}), /Keep a factory receipt/);
  assert.throws(() => act(state, 'sale.save', { ...sale, reference: 'Duplicate invoice' }), /already has a recorded sale/);
  assert.throws(() => act(state, 'receipt.save', { ...state.receipts[0], billableKg: 85 }), /conflict with the linked sale/);
  state = act(state, 'sale.save', { ...state.sales[0], price: 1_100 });
  assert.equal(state.sales.length, 1, 'editing the same sale does not create a second receipt sale');
  assert.throws(() => act(state, 'sale.save', { ...sale, receiptId: undefined, reference: '' }), /Sale reference is required/);
  state = act(state, 'sale.save', { ...sale, receiptId: undefined, quantity: 5, reference: 'Separately documented adjustment S-2' });
  assert.equal(state.sales.length, 2);
  assert.equal(state.sales[1].receiptId, undefined);
});

test('settlements retain their actual dates and cannot predate invoices or be future-dated', () => {
  let state = act(base(), 'expense.save', { date: START, crop: 'shared', category: 'fuel', asset: 'Tractor', supplier: 'Supplier', description: 'Fuel', amount: 10_000, reference: 'Expense E-1' });
  state = act(harvested(state), 'sale.save', { date: START, crop: 'coffee', buyer: 'Buyer', product: 'Cherry', quantity: 10, unit: 'kg', price: 1_000, reference: 'Sale S-1' });
  const expenseId = state.expenses[0].id, saleId = state.sales[0].id;
  state = act(state, 'expense.approve', {id: expenseId, expectedVersion:state.expenses[0].version}, manager);
  for (const [type, recordId] of [['expense.pay', expenseId], ['sale.collect', saleId]]) {
    assert.throws(() => act(state, type, { id: recordId, amount: 100, reference: 'Early', date: '2026-12-06' }), /before the/);
    assert.throws(() => act(state, type, { id: recordId, amount: 100, reference: 'Future', date: '2026-12-13' }), /future/);
    state = act(state, type, { id: recordId, amount: 100, reference: 'Actual dated settlement', date: '2026-12-09' });
    assert.equal(JSON.parse(state.audit.at(-1)!.detail).context.date, '2026-12-09');
  }
  state = act(state, 'sale.collect', { id: saleId, amount: 100, reference: 'Default current date' });
  assert.equal(JSON.parse(state.audit.at(-1)!.detail).context.date, SATURDAY);
});

test('server-side roles reject combined director or owner accounts', () => {
  const ratePayload = { team: 'coffee', amount: 10_000, effectiveFrom: START, reason: 'Rate' };
  assert.throws(() => act(base(), 'rate.save', ratePayload), /role does not permit/);
  assert.throws(() => act(base(), 'rate.save', ratePayload, director), /role does not permit/);
  assert.throws(() => act(base(), 'attendance.save', { personId: 'casual', date: START, team: 'coffee', status: 'present', source: 'book' }, supervisor), /role does not permit/);
  assert.throws(() => receiptCash(base(), 100, START, manager), /role does not permit/);
  assert.throws(() => act(base(), '__proto__', {}, director), /not supported/);
  const combined = { ...director, roles: ['director', 'manager', 'clerk'] as Actor['roles'] };
  assert.throws(() => act(base(), 'rate.save', ratePayload, combined), /director|role does not permit/i);
});

test('only the owner assigns one manager and one clerk and can replace suspended staff', () => {
  let state = base();
  const save = (email:string,roles:string[], active=true, who=director) => act(state,'member.save',{email,name:'Staff',roles,active},who);
  assert.throws(() => save('a@test.com',['clerk'],true,manager), /role does not permit/);
  assert.throws(() => save('a@test.com',['clerk'],true,{...director,isOwner:false}), /owner/);
  for (const roles of [['director'],['manager','clerk'],['supervisor'],[]])
    assert.throws(() => save('a@test.com',roles), /one account role/);
  assert.throws(() => save(director.email,['clerk'],false), /owner must retain/);
  state = save('a@test.com',['clerk']);
  assert.throws(() => save('b@test.com',['clerk']),/already exists/);
  state = save('m@test.com',['manager']);
  assert.throws(() => save('a@test.com',['manager']), /Suspend/);
  state = save('a@test.com',['clerk'],false);
  state = save('b@test.com',['clerk']);
  assert.equal(state.members.find(m=>m.email==='a@test.com')?.active,false);
});

test('successful mutations preserve the input and audit who changed which data', () => {
  const state = base(); const before = structuredClone(state);
  const next = act(state, 'person.save', { workerNo: 'S-004', name: 'New Staff', kind: 'staff', staffRole: 'supervisor', team: 'hass', active: true }, director);
  assert.deepEqual(state, before);
  assert.equal(next.people.length, state.people.length + 1);
  assert.equal(next.audit.length, 1);
  assert.equal(next.audit[0].actorId, director.id); assert.equal(next.audit[0].action, 'person.save');
  assert.equal(JSON.parse(next.audit[0].detail).after.workerNo, 'S-004');
  const withWork = attendance(base(), 'casual', START, 'coffee');
  assert.throws(() => act(withWork, 'person.save', { ...withWork.people.find(person => person.id === 'casual') as Person, kind: 'staff', staffRole: 'clerk' }, director), /Only the director can create or edit estate staff/);
  const originalWeeks = state.weeks.length; getWeek(state, START); assert.equal(state.weeks.length, originalWeeks);
});

// Weekly casual recruitment: use explicit UTC instants for Uganda cutoff tests.
const ROSTER_WEEK = '2026-12-14';
const localInstant = (date: string, time: string) => new Date(`${date}T${time}:00+03:00`);
function rosterBase() {
  const state = emptyState(); state.weeklyCasualStart = ROSTER_WEEK;
  for (const team of ['tea_casuals','coffee','hass'] as const) state.rates.push({id:`base-${team}`,team,amount:5000,effectiveFrom:ROSTER_WEEK,reason:'Initial daily wage',createdAt:'2026-12-11T00:00:00Z',createdBy:'HORTE setup'});
  return state;
}
function rosterAction(state: EstateState,type: string,payload: Record<string,unknown>, day: string,time: string, actor = clerk) {
  return applyAction(state,{type,payload},{...actor,today:day},localInstant(day,time));
}
function recruit(state: EstateState,team: Team, names: string[], day: string, time: string, week = ROSTER_WEEK) {
  return rosterAction(state,'casual.recruit',{weekStart:week,team,names},day,time);
}
function mark(state: EstateState,person: Person, day: string,time: string,present: boolean) {return rosterAction(state,'casual.mark',{personId:person.id,date:day,present},day,time);}
test('weekly roster creates independent sequences and retains previous worker identity',()=>{
  let s=rosterBase();
  assert.throws(()=>recruit(s,'tea_casuals',['Early'],'2026-12-13','17:59'),/Recruitment is closed/);
  s=recruit(s,'tea_casuals',['One','Two'],'2026-12-13','18:00');
  s=recruit(s,'coffee',['Coffee One'],'2026-12-14','07:15');
  s=recruit(s,'hass',['Hass One'],'2026-12-14','07:15');
  assert.deepEqual(s.people.map(p=>p.workerNo),['TEA-001','TEA-002','CF-001','HAS-001']);
  const first=s.people[0];
  s=recruit(s,'tea_casuals',['Three'],'2026-12-15','17:59');
  assert.equal(s.people.at(-1)?.workerNo,'TEA-003');
  assert.throws(()=>recruit(s,'tea_casuals',['Late'],'2026-12-15','18:00'),/Recruitment is closed/);
  assert.throws(()=>recruit(s,'tea_casuals',['Late'],'2026-12-16','07:00'),/Recruitment is closed/);
  s=recruit(s,'tea_casuals',['New week'],'2026-12-20','18:00','2026-12-21');
  assert.equal(s.people.at(-1)?.workerNo,'TEA-001');
  assert.notEqual(s.people.at(-1)?.id,first.id);
  assert.equal(s.people[0].name,'One');
  assert.equal(s.people[0].recruitmentWeek,ROSTER_WEEK);
});
test('8 AM cutoff permits unchecking but not rechecking; other days are locked',()=>{
  let s=recruit(rosterBase(),'coffee',['Coffee One','Coffee Two'],'2026-12-14','07:00');
  const [a,b]=s.people;
  s=mark(s,a,ROSTER_WEEK,'07:59',true);
  assert.throws(()=>mark(s,b,ROSTER_WEEK,'08:00',true),/08:00 AM/);
  s=mark(s,a,ROSTER_WEEK,'10:30',false);
  assert.equal(s.attendance[0].status,'no_work');
  assert.throws(()=>mark(s,a,ROSTER_WEEK,'10:31',true),/08:00 AM/);
  assert.throws(()=>rosterAction(s,'casual.mark',{personId:a.id,date:ROSTER_WEEK,present:true},'2026-12-15','07:00'),/current working day/);
  assert.throws(()=>rosterAction(s,'casual.mark',{personId:a.id,date:'2026-12-16',present:true},'2026-12-15','07:00'),/current working day/);
  s=mark(s,a,'2026-12-15','07:59',true);
  assert.equal(s.attendance.filter(a=>a.status==='present').length,1);
});
test('casual estimate includes all registered workers while payroll pays only confirmed days',()=>{
 let s=recruit(rosterBase(),'tea_casuals',['Worker A','Worker B'],ROSTER_WEEK,'07:00');const [a,b]=s.people;
 for(let i=0;i<5;i++)if(i!==2)s=mark(s,a,addDays(ROSTER_WEEK,i),'07:30',true);
 s=mark(s,b,ROSTER_WEEK,'07:40',true);s=mark(s,b,ROSTER_WEEK,'09:40',false);
 const friday='2026-12-18';s=rosterAction(s,'requisition.submit',{weekStart:ROSTER_WEEK,paymentDate:addDays(friday,1),expenseIds:[],reasons:{}},friday,'09:00');
 s=rosterAction(s,'requisition.approve',{weekStart:ROSTER_WEEK,id:s.weeks[0].requisition!.id},friday,'11:00',manager);
 s=rosterAction(s,'requisition.sendDirector',{weekStart:ROSTER_WEEK,id:s.weeks[0].requisition!.id},friday,'11:05',manager);
 assert.equal(s.weeks[0].requisition!.actualCasual,20000);assert.equal(s.weeks[0].requisition!.estimatedCasual,10000);
 s=mark(s,a,'2026-12-19','07:30',true);
 assert.throws(()=>rosterAction(s,'payroll.approve',{weekStart:ROSTER_WEEK},'2026-12-19','07:59',manager),/08:00/);
 s=rosterAction(s,'payroll.approve',{weekStart:ROSTER_WEEK},'2026-12-19','16:00',manager);
 assert.equal(s.weeks[0].final?.total,25000);
 assert.equal(s.weeks[0].final?.rows.find(r=>r.workerId===a.id)?.quantity,5);
 assert.equal(s.weeks[0].final?.rows.find(r=>r.workerId===b.id)?.quantity,0);
 assert.throws(()=>mark(s,a,'2026-12-19','17:00',false),/approval|approved|locked/i);
});
test('short holiday week pays on Wednesday from actual work only after manager release and payroll approval', () => {
  const mon = ROSTER_WEEK, tue = addDays(mon, 1), wed = addDays(mon, 2);
  let s = recruit(pluckerBase(), 'coffee', ['Worker A', 'Worker B'], mon, '06:00');
  s = recruitPluckers(s, ['Leaf worker'], mon, '07:00');
  const [a,b,p] = s.people;
  s.people.push({ id:'mgr', workerNo:'M', name:'Manager', kind:'staff', staffRole:'manager', team:'coffee', active:true });
  s = mark(s,a,mon,'07:05',true);
  s = createLeafReport(s,mon,[{personId:p.id,kg:10}]);
  s = mark(s,b,tue,'06:45',true);
  s = rosterAction(s,'requisition.submit',{weekStart:mon,paymentDate:wed,requestLeafKg:11,paymentLeafKg:16},tue,'07:00');
  const review = {weekStart:mon,id:getWeek(s,mon).requisition!.id};
  const r = getWeek(s,mon).requisition!;
  assert.equal(r.wages,31100);
  s = rosterAction(s,'requisition.approve',review,tue,'09:15',manager);
  assert.throws(()=>rosterAction(s,'payroll.approve',{weekStart:mon},wed,'16:00',manager),/Saturday/);
  s = rosterAction(s,'requisition.sendDirector',review,tue,'09:25',manager);
  s = createLeafReport(s,tue,[{personId:p.id,kg:12}]);
  s = mark(s,a,wed,'07:30',true);
  assert.throws(()=>rosterAction(s,'payroll.approve',{weekStart:mon},wed,'07:59',manager),/08:00/);
  assert.throws(()=>rosterAction(s,'payroll.approve',{weekStart:mon},wed,'10:00',manager),/Confirm all/);
  s = createLeafReport(s,wed,[{personId:p.id,kg:8}]);
  s = rosterAction(s,'payroll.approve',{weekStart:mon},wed,'17:00',manager);
  const final = getWeek(s,mon).final!;
  assert.equal(final.paymentDate,wed);
  assert.equal(final.total,24000);
  assert.equal(final.rows.find(row=>row.workerId===b.id)?.gross,5000);
  assert.equal(getWeek(s,mon).requisition!.wages,31100);
  s = rosterAction(s,'cash.save',{weekStart:mon,date:wed,type:'receipt',amount:31100,managerId:'mgr',reference:'Received'},wed,'17:10');
  const pay = {weekStart:mon,date:wed,payrollId:final.id,workerId:b.id,amount:5000,confirmed:true,managerId:'mgr',acknowledgement:'Signed'};
  assert.throws(()=>rosterAction(s,'payment.save',{...pay,date:tue},wed,'17:20'),/payment day/);
  s = rosterAction(s,'payment.save',pay,wed,'17:20');
  assert.equal(s.payments[0].amount,5000);
  assert.equal(calculateCash(s,mon).free,7100);
  const analytics = buildAnalytics(s,mon,addDays(mon,5),localInstant(addDays(mon,5),'18:00'));
  assert.equal(analytics.workforce.absentDays,3);
  assert.equal(analytics.pending.reports,0);
  assert.equal(analytics.payroll.wagesEarned,24000);
  assert.equal(buildAnalytics(s,tue,tue,localInstant(wed,'10:00')).payroll.requisitionsApproved,1);
});
test('generic worker and attendance paths cannot bypass weekly recruitment or check-in restrictions',()=>{
  let s=recruit(rosterBase(),'hass',['Worker'],ROSTER_WEEK,'07:00');const p=s.people[0];
  assert.throws(()=>rosterAction(s,'person.save',{workerNo:'X',name:'Late',kind:'casual',team:'hass'},'2026-12-16','07:00'),/role does not permit/);
  assert.throws(()=>rosterAction(s,'person.save',{...p,name:'New name'},ROSTER_WEEK,'07:00'),/role does not permit/);
  assert.throws(()=>rosterAction(s,'attendance.save',{personId:p.id,date:ROSTER_WEEK,team:'hass',status:'present',source:'book'},ROSTER_WEEK,'10:00'),/weekly casual register/);
  assert.throws(()=>rosterAction(s,'weighing.save',{workerId:p.id,date:ROSTER_WEEK,kg:10,round:'AM',source:'book'},ROSTER_WEEK,'07:00'),/cannot be used/);
  assert.throws(()=>rosterAction(s,'casual.mark',{personId:p.id,date:ROSTER_WEEK,present:true},ROSTER_WEEK,'07:00',manager),/role does not permit/);
  assert.throws(()=>rosterAction(s,'casual.rename',{personId:p.id,name:'Corrected Name'},ROSTER_WEEK,'10:00'),/locked after creation/);assert.equal(s.people[0].name,'Worker');
  assert.throws(()=>rosterAction(s,'casual.rename',{personId:p.id,name:'Too late'},'2026-12-16','07:00'),/locked after creation/);
});

// Weekly pluckers recruit 24/7, independently of the casual cutoff.
function pluckerBase() {
  const state=rosterBase(); state.weeklyPluckerStart=ROSTER_WEEK;
  state.rates.push({id:'plucker-rate',team:'tea_pluckers',amount:300,effectiveFrom:ROSTER_WEEK,reason:'Test wage rate',createdAt:'2026-12-11T00:00:00Z',createdBy:'Manager'});
  return state;
}
function recruitPluckers(state:EstateState,names:string[],day:string,time='15:00',week=ROSTER_WEEK,recruitedOn?:string) {
  return rosterAction(state,'plucker.recruit',{weekStart:week,names,recruitedOn},day,time);
}
function savePluckerDay(state:EstateState,workDate:string,entries:{personId:string;kg:number}[],day=workDate,time='17:30',week=ROSTER_WEEK) {
  return rosterAction(state,'plucker.saveDay',{weekStart:week,date:workDate,entries,source:'Field book page 5'},day,time);
}
test('PLC IDs are independent, available every day, and restart next week',()=>{
  let s=recruitPluckers(pluckerBase(),['First','Second'],ROSTER_WEEK,'14:00');
  const first=s.people[0];
  s=recruitPluckers(s,['Wednesday worker'],'2026-12-16','20:00');
  s=recruitPluckers(s,['Saturday worker'],'2026-12-19','17:00');
  assert.deepEqual(s.people.map(p=>p.workerNo),['PLC-001','PLC-002','PLC-003','PLC-004']);
  assert.equal(s.people[2].recruitedOn,'2026-12-16');
  s=recruitPluckers(s,['Sunday morning worker'],'2026-12-20','00:01','2026-12-21');
  s=recruitPluckers(s,['Sunday evening worker'],'2026-12-20','23:59','2026-12-21');
  assert.equal(s.people[4].recruitedOn,'2026-12-21');
  assert.throws(()=>recruitPluckers(s,['Wrong week'],'2026-12-21','07:00'),/eligible plucker recruitment week/);
  s=recruitPluckers(s,['New week'],'2026-12-21','07:00','2026-12-21');
  assert.equal(s.people[4].workerNo,'PLC-001'); assert.notEqual(s.people[4].id,first.id);
  assert.equal(s.people[5].workerNo,'PLC-002'); assert.equal(s.people[6].workerNo,'PLC-003');
  assert.equal(s.people.length,7);
});
test('daily kilograms create linked work records, retain explicit zero and never charge before recruitment',()=>{
  let s=recruitPluckers(pluckerBase(),['Midweek worker'],'2026-12-16');const p=s.people[0];
  assert.throws(()=>savePluckerDay(s,ROSTER_WEEK,[{personId:p.id,kg:12}],'2026-12-16'),/cannot have quantities/);
  assert.throws(()=>savePluckerDay(s,'2026-12-17',[{personId:p.id,kg:12}],'2026-12-16'),/future/);
  s=savePluckerDay(s,'2026-12-16',[{personId:p.id,kg:40.125}]);
  const id=s.weighings[0].id;
  s=savePluckerDay(s,'2026-12-16',[{personId:p.id,kg:41.25}]);
  assert.equal(s.weighings.length,1); assert.equal(s.weighings[0].id,id);assert.equal(s.attendance.length,1);
  assert.equal(s.attendance[0].status,'present');
  s=savePluckerDay(s,'2026-12-17',[{personId:p.id,kg:0}]);
  const row=calculatePayroll(s,ROSTER_WEEK)[0];
  assert.deepEqual(row.daily.map(d=>d.quantity),[0,0,41.25,0,null,null]);
  assert.equal(row.daily[0].status,'not_recruited'); assert.equal(row.gross,12375);assert.equal(row.missingDays,2);
  assert.equal(s.attendance[1].status,'no_work');
});
test('daily batch rejects invalid or duplicate entries atomically and cannot use a different week or role',()=>{
  const s=recruitPluckers(pluckerBase(),['One','Two'],ROSTER_WEEK);
  const [a,b]=s.people;
  assert.throws(()=>savePluckerDay(s,ROSTER_WEEK,[{personId:a.id,kg:20},{personId:b.id,kg:-1}]),/zero or greater/);
  assert.equal(s.weighings.length,0);
  assert.throws(()=>savePluckerDay(s,ROSTER_WEEK,[{personId:a.id,kg:20},{personId:a.id,kg:30}]),/one daily total/);
  assert.throws(()=>savePluckerDay(s,ROSTER_WEEK,[{personId:a.id,kg:20.0001}]),/decimal places/);
  assert.throws(()=>rosterAction(s,'plucker.saveDay',{weekStart:ROSTER_WEEK,date:ROSTER_WEEK,entries:[{personId:a.id,kg:3}]},ROSTER_WEEK,'11:00',manager),/role does not permit/);
  assert.throws(()=>rosterAction(s,'plucker.recruit',{weekStart:ROSTER_WEEK,names:['Manager recruit']},ROSTER_WEEK,'07:00',manager),/role does not permit/);
  assert.throws(()=>rosterAction(s,'weighing.save',{workerId:a.id,date:ROSTER_WEEK,kg:20,round:'AM',source:'book'},ROSTER_WEEK,'14:00'),/weekly plucker register/);
  assert.throws(()=>rosterAction(s,'attendance.save',{personId:a.id,date:ROSTER_WEEK,team:'tea_pluckers',status:'present',source:'book'},ROSTER_WEEK,'14:00'),/weekly plucker register/);
  assert.throws(()=>rosterAction(s,'person.save',{workerNo:'PLC-003',name:'Bypass',kind:'casual',team:'tea_pluckers'},ROSTER_WEEK,'14:00'),/role does not permit/);
});
test('midweek plucker requisition is based on final field weights, independent of factory receipts',()=>{
 let s=recruitPluckers(pluckerBase(),['Late plucker'],'2026-12-16');const p=s.people[0];
 s=createLeafReport(s,'2026-12-16',[{personId:p.id,kg:30}]);
 assert.throws(()=>savePluckerDay(s,'2026-12-16',[{personId:p.id,kg:29}]),/final and locked/);
 s=rosterAction(s,'receipt.save',{number:'PLC-RCPT',date:'2026-12-16',receivedDate:'2026-12-17',factoryKg:28,billableKg:28,coverage:[{deliveryId:s.deliveries[0].id,fieldKg:30}]},'2026-12-17','15:00');
 assert.equal(getTeaSummary(s,'2026-12').varianceKg,-2);
 s=createLeafReport(s,'2026-12-17',[{personId:p.id,kg:20}]);
 s=rosterAction(s,'requisition.submit',{weekStart:ROSTER_WEEK,paymentDate:'2026-12-19',requestLeafKg:35,paymentLeafKg:22},'2026-12-18','05:30');
 const r=s.weeks[0].requisition!;assert.equal(r.actualLeaf,15000);assert.equal(r.estimatedLeaf,17100);
 s=rosterAction(s,'requisition.approve',{weekStart:ROSTER_WEEK,id:r.id},'2026-12-18','05:40',manager);
 s=rosterAction(s,'requisition.sendDirector',{weekStart:ROSTER_WEEK,id:r.id},'2026-12-18','05:50',manager);
 s=rosterAction(s,'rate.save',{team:'tea_pluckers',amount:350,effectiveFrom:'2026-12-18',reason:'New rate'},'2026-12-18','06:00',manager);
 s=createLeafReport(s,'2026-12-18',[{personId:p.id,kg:40}]);
 s=recruitPluckers(s,['Saturday plucker'],'2026-12-19');const q=s.people[1];
 s=createLeafReport(s,'2026-12-19',[{personId:p.id,kg:25},{personId:q.id,kg:10}]);
 assert.deepEqual(r.leafEstimates.map(e => e.kg), [35,22]);
 s=rosterAction(s,'payroll.approve',{weekStart:ROSTER_WEEK},'2026-12-19','18:00',manager);
 assert.equal(s.weeks[0].final?.total,41250);
 assert.throws(()=>savePluckerDay(s,'2026-12-19',[{personId:p.id,kg:1}]),/approved|approval|locked/);
 assert.equal(s.weeks[0].requisition!.actualLeaf,15000);
});


test('central recruitment locks identities and server dates while retaining distinct weekly sequences',()=>{
  let s=pluckerBase();
  s=rosterAction(s,'casual.recruit',{weekStart:ROSTER_WEEK,team:'tea_casuals',names:['Tea worker']},'2026-12-13','18:00');
  assert.equal(s.people[0].recruitedOn,ROSTER_WEEK);
  s=rosterAction(s,'casual.recruit',{weekStart:ROSTER_WEEK,team:'coffee',names:['Coffee worker']},ROSTER_WEEK,'07:10');
  s=rosterAction(s,'casual.recruit',{weekStart:ROSTER_WEEK,team:'hass',names:['Hass worker']},ROSTER_WEEK,'07:10');
  s=rosterAction(s,'plucker.recruit',{weekStart:ROSTER_WEEK,names:['Plucker worker']},'2026-12-16','14:00');
  assert.deepEqual(s.people.map(p=>p.workerNo),['TEA-001','CF-001','HAS-001','PLC-001']);
  assert.equal(s.people[3].recruitedOn,'2026-12-16');
  assert.equal(s.attendance.length,0);assert.equal(s.weighings.length,0);
  assert.throws(()=>rosterAction(s,'plucker.recruit',{weekStart:ROSTER_WEEK,names:['Backdated'],recruitedOn:ROSTER_WEEK},'2026-12-16','14:00'),/Backdating/);
  assert.throws(()=>rosterAction(s,'plucker.rename',{personId:s.people[3].id,name:'Changed'},'2026-12-16','14:00'),/locked after creation/);
  assert.throws(()=>rosterAction(s,'person.save',{...s.people[0],team:'coffee'},ROSTER_WEEK,'07:20'),/role does not permit/);
  assert.throws(()=>rosterAction(s,'person.save',{workerNo:'CF-999',name:'Bypass',kind:'casual',team:'coffee'},ROSTER_WEEK,'07:20'),/role does not permit/);
  assert.throws(()=>rosterAction(s,'casual.recruit',{weekStart:ROSTER_WEEK,team:'hass',names:['Unauthorised']},ROSTER_WEEK,'07:00',manager),/role does not permit/);
  assert.equal(s.audit.filter(a=>a.action.endsWith('.recruit')).length,4);
});

test('legacy casual records cannot be edited through old entry APIs after weekly recruitment starts',()=>{
  const s=pluckerBase();
  s.people.push({id:'legacy',workerNo:'OLD-001',name:'Original',kind:'casual',team:'tea_pluckers',active:true});
  s.weighings.push({id:'legacy-kg',workerId:'legacy',date:'2026-12-07',kg:20,round:'Daily',block:'A',source:'Book'});
  assert.throws(()=>rosterAction(s,'person.save',{...s.people[0],name:'Changed'},ROSTER_WEEK,'07:00'),/role does not permit/);
  assert.throws(()=>rosterAction(s,'attendance.save',{personId:'legacy',date:'2026-12-07',team:'tea_pluckers',status:'present',source:'Book'},ROSTER_WEEK,'07:00'),/Historical casual attendance/);
  assert.throws(()=>rosterAction(s,'weighing.save',{...s.weighings[0],kg:40},ROSTER_WEEK,'07:00'),/Historical plucker records/);
  assert.throws(()=>rosterAction(s,'weighing.delete',{id:'legacy-kg',reason:'delete'},ROSTER_WEEK,'07:00'),/Historical plucker records/);
  assert.equal(s.weighings[0].kg,20);
});


test('plucker recruitment is available at every hour of all seven days without relaxing other sector restrictions',()=>{
  let s=pluckerBase();
  for(let day=0;day<7;day++) for(const time of ['00:00','07:59','08:00','17:59','18:00','23:59']) {
    const date=addDays(ROSTER_WEEK,day), now=localInstant(date,time), week=day===6?addDays(ROSTER_WEEK,7):ROSTER_WEEK;
    assert.equal(pluckerRecruitmentWeek(s,now),week);
    assert.equal(pluckerRecruitmentOpen(s,week,now),true);
    assert.equal(pluckerFirstWorkDate(s,now),day===6?week:date);
    s=recruitPluckers(s,[`Worker ${day} ${time}`],date,time,week);
    assert.equal(s.people.at(-1)?.recruitedOn,day===6?week:date);
  }
  assert.equal(s.people.length,42);assert.equal(s.attendance.length,0);assert.equal(s.weighings.length,0);
  assert.equal(s.people[36].workerNo,'PLC-001');
  for(const team of ['tea_casuals','coffee','hass'] as const) {
    assert.throws(()=>recruit(s,team,['Closed'],'2026-12-16','09:00'),/Recruitment is closed/);
    assert.throws(()=>recruit(s,team,['Too early'],'2026-12-20','17:59','2026-12-21'),/Recruitment is closed/);
  }
});

test('a deferred PLC migration boundary cannot send a working-day recruit to next week',()=>{
  const base=pluckerBase();base.weeklyPluckerStart='2026-12-21';
  base.people.push({id:'legacy',workerNo:'TP-01',name:'Legacy worker',team:'tea_pluckers',kind:'casual',active:true});
  base.weighings.push({id:'legacy-weight',workerId:'legacy',date:ROSTER_WEEK,kg:12,round:'AM',block:'Tea',source:'Book'});
  const now=localInstant('2026-12-16','12:00');
  assert.equal(pluckerRecruitmentWeek(base,now),ROSTER_WEEK);
  assert.equal(pluckerRecruitmentOpen(base,ROSTER_WEEK,now),true);
  assert.throws(()=>recruitPluckers(base,['Wrong week'],'2026-12-16','12:00','2026-12-21'),/eligible plucker recruitment week/);
  let s=recruitPluckers(base,['Current recruit'],'2026-12-16','12:00');
  const p=s.people[1];assert.equal(p.workerNo,'PLC-001');assert.equal(p.recruitedOn,'2026-12-16');assert.equal(p.recruitmentWeek,ROSTER_WEEK);
  s=savePluckerDay(s,'2026-12-16',[{personId:p.id,kg:36.5}]);
  const rows=calculatePayroll(s,ROSTER_WEEK);
  assert.equal(rows.find(r=>r.workerId===p.id)?.quantity,36.5);
  assert.equal(rows.find(r=>r.workerId===p.id)?.gross,10950);
  assert.equal(rows.find(r=>r.workerId==='legacy')?.quantity,12);
  assert.deepEqual(s.weighings[0],base.weighings[0]);
  assert.throws(()=>recruitPluckers(base,['False date'],'2026-12-16','12:00',ROSTER_WEEK,ROSTER_WEEK),/Backdating/);
});

function oldForwardedPlucker(s:EstateState, originalDate='2026-12-16') {
  const worker:Person={id:'wrong-week-plucker',workerNo:'PLC-001',name:'Forwarded Worker',kind:'casual',team:'tea_pluckers',active:true,recruitmentWeek:'2026-12-21',recruitmentSequence:1,recruitedOn:'2026-12-21'};
  s.people.push(worker);
  s.audit.push({id:'original-recruitment',at:localInstant(originalDate,'11:00').toISOString(),actor:clerk.name,actorId:clerk.id,action:'plucker.recruit',detail:JSON.stringify({before:null,after:[worker],context:{weekStart:worker.recruitmentWeek,recruitmentDate:originalDate}})});
  return worker;
}
test('manager can correct a mistakenly forwarded unused recruit with preserved identity and audit date',()=>{
  let s=recruitPluckers(pluckerBase(),['Already here'],'2026-12-15');
  const old=oldForwardedPlucker(s), day='2026-12-18', now=localInstant(day,'15:00');
  assert.deepEqual(misplacedPluckers(s,now),[{person:old,firstWork:'2026-12-16'}]);
  const payload={personId:old.id,reason:'Correct earlier auto-forwarding bug'};
  assert.throws(()=>rosterAction(s,'plucker.correctWeek',payload,day,'15:00',clerk),/role does not permit/);
  assert.throws(()=>rosterAction(s,'plucker.correctWeek',{...payload,reason:''},day,'15:00',manager),/reason is required/);
  s=rosterAction(s,'plucker.correctWeek',payload,day,'15:00',manager);
  const p=s.people.find(p=>p.id===old.id)!;
  assert.equal(p.workerNo,'PLC-002');assert.equal(p.recruitmentWeek,ROSTER_WEEK);assert.equal(p.recruitedOn,'2026-12-16');assert.equal(p.name,old.name);
  assert.equal(s.attendance.length,0);assert.equal(s.weighings.length,0);assert.equal(s.payments.length,0);
  assert.equal(misplacedPluckers(s,now).length,0);
  const change=JSON.parse(s.audit.at(-1)!.detail);assert.deepEqual(change.before,old);assert.equal(change.context.reason,payload.reason);
  assert.throws(()=>rosterAction(s,'plucker.correctWeek',payload,day,'15:00',manager),/Only an unused plucker/);
  s=savePluckerDay(s,day,[{personId:p.id,kg:25}]);assert.equal(calculatePayroll(s,ROSTER_WEEK).find(r=>r.workerId===p.id)?.gross,7500);
});
test('correction never moves a legitimate Sunday recruit or a recruit with work, payments or approvals',()=>{
  const now=localInstant('2026-12-18','15:00');
  const sunday=pluckerBase();oldForwardedPlucker(sunday,'2026-12-20');assert.equal(misplacedPluckers(sunday,now).length,0);
  const linked=pluckerBase();const p=oldForwardedPlucker(linked);linked.weighings.push({id:'linked',workerId:p.id,date:'2026-12-21',kg:10,round:'Daily field total',block:'',source:'Book'});assert.equal(misplacedPluckers(linked,now).length,0);
  const locked=pluckerBase();oldForwardedPlucker(locked);locked.weeks.push({...getWeek(locked,ROSTER_WEEK),final:{id:'approved',approvedAt:now.toISOString(),approvedBy:manager.id,rows:[],total:0}});assert.equal(misplacedPluckers(locked,now).length,0);
  assert.throws(()=>rosterAction(locked,'plucker.correctWeek',{personId:'wrong-week-plucker',reason:'Try bypass'},'2026-12-18','15:00',manager),/approved|Approved/);
  const nextApproved=pluckerBase();oldForwardedPlucker(nextApproved);nextApproved.weeks.push({...getWeek(nextApproved,'2026-12-21'),final:{id:'approved',approvedAt:now.toISOString(),approvedBy:manager.id,rows:[],total:0}});assert.equal(misplacedPluckers(nextApproved,now).length,0);
  const noAudit=pluckerBase();oldForwardedPlucker(noAudit);noAudit.audit=[];assert.equal(misplacedPluckers(noAudit,now).length,0);
});


function createLeafReport(state:EstateState,workDate:string,entries:{personId:string;kg:number}[],day=workDate,time='17:30',week=ROSTER_WEEK,actor=clerk) {
  return rosterAction(state,'plucker.createReport',{weekStart:week,date:workDate,entries,source:'Final supervisor book page 5'},day,time,actor);
}
test('final report requires the entire eligible roster, locks weights, and generates exactly one dated delivery',()=>{
  const base=recruitPluckers(pluckerBase(),['One','Two'],ROSTER_WEEK,'09:00');const [a,b]=base.people;
  assert.throws(()=>createLeafReport(base,ROSTER_WEEK,[{personId:a.id,kg:10}]),/every eligible plucker/);
  assert.throws(()=>createLeafReport(base,ROSTER_WEEK,[{personId:a.id,kg:10},{personId:a.id,kg:0}]),/one daily total/);
  assert.throws(()=>createLeafReport(base,ROSTER_WEEK,[{personId:a.id,kg:10},{personId:b.id,kg:0}],ROSTER_WEEK,'17:00',ROSTER_WEEK,manager),/role does not permit/);
  assert.equal(base.weighings.length,0);assert.equal(base.deliveries.length,0);
  const s=createLeafReport(base,ROSTER_WEEK,[{personId:a.id,kg:123.456},{personId:b.id,kg:0}]);
  const report=s.dailyPluckingReports![0],d=s.deliveries[0];assert.equal(report.totalKg,123.456);assert.equal(report.rows.length,2);assert.equal(report.rows[1].kg,0);assert.equal(report.deliveryId,d.id);assert.equal(d.date,ROSTER_WEEK);assert.equal(deliveryFieldKg(d),123.456);assert.equal(getTeaSummary(s,'2026-12').pendingKg,123.456);assert.equal(getTeaSummary(s,'2026-12').varianceKg,0);
  assert.throws(()=>savePluckerDay(s,ROSTER_WEEK,[{personId:a.id,kg:130}]),/final and locked/);
  assert.throws(()=>createLeafReport(s,ROSTER_WEEK,[{personId:a.id,kg:130},{personId:b.id,kg:0}]),/final and locked/);
  assert.throws(()=>rosterAction(s,'delivery.save',{...d},ROSTER_WEEK,'18:00'),/locked/);
  assert.throws(()=>rosterAction(s,'delivery.save',{...d,id:undefined,code:'extra'},ROSTER_WEEK,'18:00'),/Manual dispatch/);
  const tomorrow=recruitPluckers(s,['After report'],ROSTER_WEEK,'20:00');assert.equal(tomorrow.people[2].recruitedOn,addDays(ROSTER_WEEK,1));assert.equal(tomorrow.people[2].workerNo,'PLC-003');assert.equal(tomorrow.dailyPluckingReports![0].rows.length,2);
});
test('next-day factory receipt is locked to the full original daily field figure; no impact on plucker wages',()=>{
  let s=recruitPluckers(pluckerBase(),['One'],ROSTER_WEEK,'09:00');const p=s.people[0];s=createLeafReport(s,ROSTER_WEEK,[{personId:p.id,kg:100}]);const delivery=s.deliveries[0];const tomorrow=addDays(ROSTER_WEEK,1);
  const data={number:'MZ-test',date:ROSTER_WEEK,receivedDate:tomorrow,factoryKg:98.5,billableKg:98.5,coverage:[{deliveryId:delivery.id,fieldKg:100}]};
  assert.throws(()=>rosterAction(s,'receipt.save',{...data,receivedDate:ROSTER_WEEK},ROSTER_WEEK,'18:00'),/following day/);
  assert.throws(()=>rosterAction(s,'receipt.save',{...data,coverage:[{deliveryId:delivery.id,fieldKg:50}]},tomorrow,'10:00'),/complete original daily field figure/);
  assert.throws(()=>rosterAction(s,'receipt.save',data,tomorrow,'10:00',manager),/role does not permit/);
  const gross=calculatePayroll(s,ROSTER_WEEK)[0].gross;s=rosterAction(s,'receipt.save',data,tomorrow,'10:00');
  const summary=getTeaSummary(s,undefined,ROSTER_WEEK);assert.equal(summary.fieldKg,100);assert.equal(summary.factoryKg,98.5);assert.equal(summary.varianceKg,-1.5);assert.equal(summary.pendingKg,0);assert.equal(calculatePayroll(s,ROSTER_WEEK)[0].gross,gross);
  assert.throws(()=>rosterAction(s,'receipt.save',{...data,id:s.receipts[0].id,factoryKg:99,billableKg:99},tomorrow,'11:00'),/locked/);
  assert.throws(()=>rosterAction(s,'receipt.save',{...data,number:'MZ-duplicate'},tomorrow,'11:00'),/exceeds/);
});
test('zero-only report closes the day without an expected receipt',()=>{
  let s=recruitPluckers(pluckerBase(),['No work'],ROSTER_WEEK,'09:00');s=createLeafReport(s,ROSTER_WEEK,[{personId:s.people[0].id,kg:0}]);assert.equal(s.dailyPluckingReports![0].totalKg,0);assert.equal(deliveryFieldKg(s.deliveries[0]),0);assert.equal(getTeaSummary(s,'2026-12').pendingKg,0);
});
test('Friday morning needs Thursday’s final report but no Friday or Saturday weights',()=>{
 const thursday=addDays(ROSTER_WEEK,3),friday=addDays(ROSTER_WEEK,4);
 let s=recruitPluckers(pluckerBase(),['Thursday worker'],thursday,'09:00');s=savePluckerDay(s,thursday,[{personId:s.people[0].id,kg:10}]);
 const input={weekStart:ROSTER_WEEK,paymentDate:addDays(friday,1),requestLeafKg:0,paymentLeafKg:0};
 assert.throws(()=>rosterAction(s,'requisition.submit',input,friday,'07:00'),/final daily leaf report/);
 s=createLeafReport(s,thursday,[{personId:s.people[0].id,kg:10}]);
 s=rosterAction(s,'requisition.submit',input,friday,'07:00');
 assert.equal(s.weeks[0].requisition!.actualLeaf,3000);assert.equal(s.weeks[0].requisition!.estimatedLeaf,0);
 assert.equal(s.weeks[0].requisition!.days.find(d=>d.date===friday && d.team==='tea_pluckers')?.status,'estimate_day');
});

// Daily attendance is a projection of the current weekly roster and saved
// attendance, never an alternative write path.
import { dailyAttendance } from '../lib/daily-attendance';
test('daily attendance groups current weekly recruits and saved check-ins by sector',()=>{
  let s=recruit(rosterBase(),'tea_casuals',['Tea one','Tea two'],ROSTER_WEEK,'06:00');
  s=recruit(s,'coffee',['Coffee one','Coffee two'],ROSTER_WEEK,'06:05');
  s=recruit(s,'hass',['Hass one'],ROSTER_WEEK,'06:10');
  const [a,,c,d]=s.people;
  s=mark(s,a,ROSTER_WEEK,'07:00',true);s=mark(s,c,ROSTER_WEEK,'07:05',true);s=mark(s,d,ROSTER_WEEK,'07:10',true);
  s.people.push({...a,id:'old-tea',recruitmentWeek:addDays(ROSTER_WEEK,-7),recruitedOn:addDays(ROSTER_WEEK,-7)}, {...a,id:'future-tea',recruitmentWeek:addDays(ROSTER_WEEK,7),recruitedOn:addDays(ROSTER_WEEK,7)});
  const before=JSON.stringify(s);
  let v=dailyAttendance(s,manager,localInstant(ROSTER_WEEK,'07:59'));
  assert.equal(v.checkInOpen,true);assert.equal(v.registered,5);assert.equal(v.present,3);assert.equal(v.absent,2);
  assert.deepEqual(v.sectors.map(t=>[t.team,t.registered,t.present.length,t.absent.length]),[['tea_casuals',2,1,1],['coffee',2,2,0],['hass',1,0,1]]);
  assert.equal(JSON.stringify(s),before);
  v=dailyAttendance(s,manager,localInstant(ROSTER_WEEK,'08:00'));assert.equal(v.checkInOpen,false);
  s=mark(s,c,ROSTER_WEEK,'10:00',false);v=dailyAttendance(s,manager,localInstant(ROSTER_WEEK,'10:01'));assert.equal(v.present,2);assert.equal(v.absent,3);
  v=dailyAttendance(s,manager,localInstant(addDays(ROSTER_WEEK,1),'07:00'));assert.equal(v.present,0);assert.equal(v.absent,5);
});
test('daily attendance excludes pre-recruitment days and does not invent Sunday absences',()=>{
  let s=recruit(rosterBase(),'hass',['Hass one'],addDays(ROSTER_WEEK,1),'06:00');
  let v=dailyAttendance(s,manager,localInstant(ROSTER_WEEK,'10:00'));
  assert.equal(v.registered,1);assert.equal(v.notStarted,1);assert.equal(v.present,0);assert.equal(v.absent,0);
  const sunday=addDays(ROSTER_WEEK,6);s=recruit(s,'hass',['Next week'],sunday,'18:00',addDays(ROSTER_WEEK,7));
  v=dailyAttendance(s,manager,localInstant(sunday,'18:30'));assert.equal(v.offDuty,true);assert.equal(v.week,ROSTER_WEEK);assert.equal(v.registered,1);assert.equal(v.present,0);assert.equal(v.absent,0);
});
test('plucker weights appear only from the final report and stay distinct from morning check-ins',()=>{
  let s=recruitPluckers(pluckerBase(),['Present','Zero kg'],ROSTER_WEEK,'06:00');const [a,b]=s.people;
  s=savePluckerDay(s,ROSTER_WEEK,[{personId:a.id,kg:23.5},{personId:b.id,kg:0}]);
  const instant=localInstant(ROSTER_WEEK,'18:00');let v=dailyAttendance(s,manager,instant);
  assert.equal(v.pluckers?.report,null);assert.deepEqual(v.pluckers?.weighed,[]);assert.deepEqual(v.pluckers?.zero,[]);
  s=createLeafReport(s,ROSTER_WEEK,[{personId:a.id,kg:23.5},{personId:b.id,kg:0}]);
  s=recruitPluckers(s,['Tomorrow recruit'],ROSTER_WEEK,'18:30');
  v=dailyAttendance(s,manager,localInstant(ROSTER_WEEK,'19:00'));assert.equal(v.pluckers?.report?.totalKg,23.5);assert.equal(v.pluckers?.weighed[0].workerId,a.id);assert.equal(v.pluckers?.zero[0].workerId,b.id);assert.equal(v.pluckers?.report?.rows.length,2);
  v=dailyAttendance(s,manager,localInstant(addDays(ROSTER_WEEK,1),'06:00'));assert.equal(v.pluckers?.report,null);
});
test('staff marks are correctable until midnight in Uganda and then even blank days lock', () => {
  const mon = ROSTER_WEEK, tue = addDays(mon,1);
  const s = rosterBase();
  s.people.push({id:'staff1',workerNo:'S1',name:'Staff One',kind:'staff',team:'coffee',active:true},
    {id:'staff2',workerNo:'S2',name:'Staff Two',kind:'staff',team:'hass',active:true});
  const mark = {personId:'staff1',date:mon,team:'hass',status:'present',source:'HORTE staff register',notes:'Field duty'};
  const present = rosterAction(s,'attendance.save',mark,mon,'09:00');
  const correction = {...mark,id:present.attendance[0].id,status:'absent'};
  const absent = rosterAction(present,'attendance.save',correction,mon,'23:59');
  assert.equal(absent.attendance.length,1);
  assert.equal(absent.attendance[0].status,'absent');
  assert.equal(absent.attendance[0].notes,mark.notes);
  assert.throws(()=>rosterAction(absent,'attendance.save',{...correction,status:'present'},tue,'00:00'),/locked/);
  assert.throws(()=>rosterAction(absent,'attendance.save',{...mark,personId:'staff2'},tue,'00:00'),/locked/);
  assert.equal(rosterAction(absent,'attendance.save',{...mark,date:tue},tue,'00:01').attendance.length,2);
});

test('inactive staff cannot receive new attendance or have earlier marks changed', () => {
  let s = rosterBase();
  const original: Person = {id:'s1',workerNo:'S-01',name:'Former staff',kind:'staff',team:'coffee',staffRole:'clerk',active:true};
  s.people.push(original, {...original,id:'s2',workerNo:'S-02',name:'Other staff'});
  const mon = ROSTER_WEEK, tue = addDays(mon,1);
  const mark = {personId:original.id,team:'hass',date:mon,status:'present',source:'Staff book'};
  s = rosterAction(s,'attendance.save',mark,mon,'09:00');
  s = rosterAction(s,'person.save',{...original,active:false},tue,'07:00',director);
  const old = s.attendance[0];
  const record = (changes: Record<string,unknown>) =>
    rosterAction(s,'attendance.save',{...mark,...changes},tue,'10:00');
  assert.throws(()=>record({date:tue}),/inactive/);
  assert.throws(()=>record({id:old.id,date:tue}),/original person and date/);
  assert.throws(()=>record({id:old.id,personId:'s2'}),/original person and date/);
  assert.equal(dailyAttendance(s,clerk,localInstant(tue,'10:00')).staff.length,1);
  assert.equal(dailyAttendance(s,clerk,localInstant(mon,'10:00')).staff[0].status,'present');
  assert.throws(()=>record({id:old.id,status:'absent'}),/locked/);
  assert.equal(s.attendance.length,1);
  assert.equal(s.attendance[0].status,'present');
  assert.equal(s.attendance[0].date,mon);
  s = rosterAction(s,'person.save',{...original},tue,'10:15',director);
  assert.equal(record({date:tue}).attendance.length,2);
});

test('morning attendance and leaf output compare frozen worker IDs only after both reports are final', () => {
  const date = ROSTER_WEEK, now = localInstant(date,'18:00');
  let s = recruitPluckers(pluckerBase(),['First','Second','Third','Fourth'],date,'06:00');
  const [a,b,c,d] = s.people;
  for (const person of [a,b]) {
    s = rosterAction(s,'plucker.morningMark',{weekStart:date,date,personId:person.id,present:true},date,'09:30');
  }
  const view = () => dailyAttendance(s,manager,now).pluckers!;
  assert.deepEqual(view().rows,[]);
  s = rosterAction(s,'plucker.morningReport',{weekStart:date,date},date,'10:05');
  assert.equal(view().morningReport?.presentCount,2);
  assert.equal(view().rows.filter(r=>r.checkedIn).length,2);
  assert.equal(view().reviewCount,0);
  assert.ok(view().rows.every(r=>r.kg===undefined));
  s = createLeafReport(s,date,[{personId:c.id,kg:11.25},{personId:a.id,kg:0},{personId:d.id,kg:0},{personId:b.id,kg:6}]);
  const before = structuredClone(s);
  assert.equal(view().report?.totalKg,17.25);
  assert.equal(view().reviewCount,2);
  assert.deepEqual(view().rows.filter(r=>r.issue).map(r=>r.workerId),[a.id,c.id]);
  assert.equal(view().rows.find(r=>r.workerId===c.id)?.checkedIn,false);
  assert.deepEqual(s,before);
  s.morningPluckerReports=[];
  assert.equal(view().reviewCount,0);
  assert.ok(view().rows.every(r=>r.checkedIn===undefined));
  assert.equal(view().weighed.length,2);
});

test('staff unmarked is distinct from absence and supervisor sees only assigned sector',()=>{
  let s=recruit(rosterBase(),'coffee',['Coffee worker'],ROSTER_WEEK,'06:00');s=recruit(s,'hass',['Hass worker'],ROSTER_WEEK,'06:00');
  s.people.push({id:'staff-coffee',workerNo:'S-1',name:'Coffee staff',kind:'staff',team:'coffee',active:true},{id:'staff-hass',workerNo:'S-2',name:'Hass staff',kind:'staff',team:'hass',active:true});
  s=rosterAction(s,'attendance.save',{personId:'staff-hass',date:ROSTER_WEEK,team:'hass',status:'absent',source:'Staff book'},ROSTER_WEEK,'10:00');
  const time=localInstant(ROSTER_WEEK,'10:00');const v=dailyAttendance(s,manager,time);
  assert.deepEqual(v.staff.map(r=>r.status),['unmarked','absent']);
  const scoped=dailyAttendance(s,{...supervisor,team:'coffee'},time);assert.deepEqual(scoped.sectors.map(t=>t.team),['coffee']);assert.equal(scoped.registered,1);assert.equal(scoped.pluckers,null);assert.deepEqual(scoped.staff.map(r=>r.person.id),['staff-coffee']);
});

// Friday morning requisition is a distinct, immutable funding document.
test('requisitions must target tomorrow in the same working week before noon',()=>{
 const f=addDays(ROSTER_WEEK,4),wed=addDays(ROSTER_WEEK,2);
 for(const [d,t] of [[f,'07:59'],[f,'11:59'],[wed,'09:00']] as const)assert.equal(requisitionWindow(ROSTER_WEEK,localInstant(d,t)),true);
 for(const [d,t] of [[f,'12:00'],[addDays(f,1),'09:00'],[addDays(f,2),'09:00'],[addDays(f,3),'08:00']] as const)
   assert.equal(requisitionWindow(ROSTER_WEEK,localInstant(d,t)),false);
 const s=rosterBase(),input={weekStart:ROSTER_WEEK,paymentDate:addDays(wed,1)};
 assert.throws(()=>rosterAction(s,'requisition.submit',input,wed,'10:00',manager),/role does not permit/);
 assert.throws(()=>rosterAction(s,'requisition.submit',{...input,paymentDate:f},wed,'10:00'),/tomorrow/);
 assert.throws(()=>rosterAction(s,'requisition.submit',input,f,'10:00'),/tomorrow/);
 assert.throws(()=>rosterAction(s,'requisition.submit',input,wed,'12:00'),/noon/);
 assert.throws(()=>rosterAction(s,'requisition.submit',{weekStart:ROSTER_WEEK,cutoffDate:wed},wed,'10:00'),/Payment date/);
});
test('approved expenses and actual casual wages require independent manager approval and director submission',()=>{
 const wed=addDays(ROSTER_WEEK,2);
 let s=recruit(rosterBase(),'tea_casuals',['Tea A','Tea B'],ROSTER_WEEK,'07:00');
 s=mark(s,s.people[0],ROSTER_WEEK,'07:10',true);
 s=rosterAction(s,'expense.save',{date:wed,crop:'tea',category:'fuel',asset:'Tractor',supplier:'Fuel vendor',description:'Diesel for tractor',amount:50000,reference:'F-01'},wed,'08:30');
 const expense=s.expenses[0];s=rosterAction(s,'expense.approve',{id:expense.id,expectedVersion:expense.version},wed,'08:35',manager);
 s=rosterAction(s,'expense.pay',{id:expense.id,amount:10000,date:wed,reference:'Partial payment'},wed,'08:40');
 const input={weekStart:ROSTER_WEEK,paymentDate:addDays(wed,1),expenseIds:[],reasons:{}};
 assert.throws(()=>rosterAction(s,'requisition.submit',{...input,expenseIds:[expense.id,expense.id]},wed,'09:00'),/twice/);
 s=rosterAction(s,'requisition.submit',input,wed,'09:00');const r=structuredClone(s.weeks[0].requisition!);
 assert.deepEqual([r.actualCasual,r.estimatedCasual,r.expenseTotal,r.total],[5000,10000,40000,55000]);
 assert.equal(r.expenses[0].expense.description,'Diesel for tractor');
 assert.throws(()=>rosterAction(s,'expense.save',{...expense,amount:70000},wed,'09:02'),/locked/);
 assert.throws(()=>rosterAction(s,'expense.pay',{id:expense.id,amount:1,date:wed,reference:'Attempt'},wed,'09:02'),/awaiting manager/);
 const approval={weekStart:ROSTER_WEEK,id:r.id};
 assert.throws(()=>rosterAction(s,'requisition.approve',approval,wed,'09:03',clerk),/role does not permit/);
 assert.throws(()=>rosterAction(s,'requisition.approve',approval,wed,'09:03',{...clerk,roles:['clerk','manager']}),/independent manager/);
 s=rosterAction(s,'requisition.approve',approval,wed,'11:00',manager);
 assert.equal(s.weeks[0].requisition!.approvedBy,manager.id);assert.equal(s.weeks[0].requisition!.directorSubmittedAt,undefined);
 s=rosterAction(s,'requisition.sendDirector',approval,wed,'11:05',manager);
 assert.ok(s.weeks[0].requisition!.directorSubmittedAt);
});

test('cash previously received for this week reduces the new request; older-week cash is excluded',()=>{
 const f=addDays(ROSTER_WEEK,4);let s=recruit(rosterBase(),'tea_casuals',['Tea A'],ROSTER_WEEK,'07:00');
 s=mark(s,s.people[0],ROSTER_WEEK,'07:10',true);
 s.cash.push({id:'old',weekStart:addDays(ROSTER_WEEK,-7),type:'receipt',date:addDays(f,-7),amount:9999,managerId:'manager',reference:'Older wages',recordedBy:'clerk'}, {id:'current',weekStart:ROSTER_WEEK,type:'receipt',date:f,amount:3000,managerId:'manager',reference:'Early funding',recordedBy:'clerk'});
 const {snapshot,issues}=previewRequisition(s,ROSTER_WEEK,f,[],{},localInstant(f,'09:00'));
 assert.deepEqual(issues,[]);assert.deepEqual([snapshot.wages,snapshot.wageCashHeld,snapshot.wageRequest,snapshot.total],[5000,3000,2000,2000]);
});

test('expense approval separates clerk recording, versioned editing, manager review and payment',()=>{
 const f=addDays(ROSTER_WEEK,4),payload={date:f,crop:'tea',category:'fuel',asset:'Tractor',supplier:'Fuel vendor',description:'Diesel',amount:50000,reference:'INV-01'};
 const mixed={...clerk,roles:['clerk','manager'] as Actor['roles']};
 let s=rosterBase();
 for(const actor of [manager,director,supervisor,mixed])assert.throws(()=>rosterAction(s,'expense.save',payload,f,'08:00',actor),/role does not permit|without the manager role/);
 s=rosterAction(s,'expense.save',{...payload,approvedAt:'forged',approvedBy:manager.id,recordedBy:manager.id,version:'forged'},f,'08:10');
 const first=structuredClone(s.expenses[0]);assert.equal(first.approvedAt,undefined);assert.equal(first.recordedBy,clerk.id);assert.notEqual(first.version,'forged');
 assert.equal(availableRequisitionExpenses(s,ROSTER_WEEK).length,0);
 assert.throws(()=>rosterAction(s,'requisition.submit',{weekStart:ROSTER_WEEK,paymentDate:addDays(f,1),expenseIds:[first.id],reasons:{}},f,'09:00'),/no longer eligible/);
 assert.throws(()=>rosterAction(s,'expense.pay',{id:first.id,amount:1,reference:'Attempt'},f,'08:15'),/manager must approve/);
 const edit={...payload,id:first.id,expectedVersion:first.version,amount:60000,description:'Corrected diesel',attachmentId:'receipt-2'};
 for(const actor of [manager,director,supervisor,mixed])assert.throws(()=>rosterAction(s,'expense.save',edit,f,'08:20',actor),/role does not permit|without the manager role/);
 s=rosterAction(s,'expense.save',edit,f,'08:20');const updated=structuredClone(s.expenses[0]);assert.equal(updated.amount,60000);assert.notEqual(updated.version,first.version);assert.equal(updated.recordedAt,first.recordedAt);assert.equal(updated.recordedBy,clerk.id);
 assert.throws(()=>rosterAction(s,'expense.save',edit,f,'08:21'),/changed since editing/);
 assert.throws(()=>rosterAction(s,'expense.approve',{id:first.id,expectedVersion:first.version},f,'08:22',manager),/changed since review/);
 const approval={id:first.id,expectedVersion:updated.version};
 for(const actor of [clerk,director,supervisor,mixed])assert.throws(()=>rosterAction(s,'expense.approve',approval,f,'08:23',actor),/role does not permit|different manager/);
 s=rosterAction(s,'expense.approve',{...approval,amount:1,approvedBy:'forged'},f,'08:24',manager);
 assert.equal(s.expenses[0].amount,60000);assert.equal(s.expenses[0].approvedBy,manager.id);assert.equal(s.expenses[0].approvedByName,manager.name);assert.equal(s.expenses[0].attachmentId,'receipt-2');assert.ok(s.expenses[0].approvedAt);assert.equal(availableRequisitionExpenses(s,ROSTER_WEEK).length,1);
 const audit=JSON.parse(s.audit.at(-1)!.detail);assert.equal(audit.before.approvedAt,undefined);assert.equal(audit.after.approvedBy,manager.id);
 assert.throws(()=>rosterAction(s,'expense.approve',approval,f,'08:25',manager),/already been approved/);
 assert.throws(()=>rosterAction(s,'expense.save',{...edit,expectedVersion:updated.version,amount:1},f,'08:26'),/locked/);
 assert.throws(()=>rosterAction(s,'expense.delete',{id:first.id},f,'08:26'),/not supported/);
 s=rosterAction(s,'expense.pay',{id:first.id,amount:10000,reference:'Receipt P-1'},f,'08:27');assert.equal(s.expenses[0].paid,10000);assert.equal(s.expenses[0].amount,60000);assert.equal(s.expenses[0].approvedBy,manager.id);
});

test('earlier expenses are not silently approved and frozen requisition snapshots can still be reviewed',()=>{
 const f=addDays(ROSTER_WEEK,4);let s=rosterBase();
 const legacy={id:'legacy-expense',date:f,crop:'tea' as const,category:'transport' as const,asset:'Hired truck',supplier:'Transporter',description:'Delivery transport',amount:50000,paid:10000,reference:'TR-1'};
 s.expenses.push(legacy);assert.equal(availableRequisitionExpenses(s,ROSTER_WEEK).length,0);
 assert.throws(()=>rosterAction(s,'expense.save',{...legacy,expectedVersion:null,amount:60000},f,'08:20'),/locked/);
 const snapshot=previewRequisition(s,ROSTER_WEEK,f,[],{},new Date(`${f}T06:00:00Z`)).snapshot;
 const req={...snapshot,id:'legacy-req',submittedAt:`${f}T06:00:00Z`,submittedBy:clerk.id,submittedByName:clerk.name,expenses:[{expense:structuredClone(legacy),requested:40000}],expenseTotal:40000,total:snapshot.total+40000};
 s.weeks.push({...getWeek(s,ROSTER_WEEK),requisition:req});const approval={weekStart:ROSTER_WEEK,id:req.id};
 assert.throws(()=>rosterAction(s,'requisition.approve',approval,f,'09:01',manager),/Approve each selected expense/);
 s=rosterAction(s,'expense.approve',{id:legacy.id,expectedVersion:null},f,'09:02',manager);
 assert.equal(s.expenses[0].paid,10000);assert.equal(s.expenses[0].amount,50000);assert.equal(s.expenses[0].recordedBy,undefined);assert.equal(s.weeks[0].requisition!.expenses[0].expense.approvedAt,undefined);
 assert.equal(availableRequisitionExpenses(s,addDays(ROSTER_WEEK,7),undefined,localInstant(f,'09:02')).length,0);
 s=rosterAction(s,'requisition.approve',approval,f,'09:03',manager);assert.equal(s.weeks[0].requisition!.approvedBy,manager.id);
});

test('payment register contains all recruited workers across four sectors, preserves six days and excludes staff',()=>{
 const s=rosterBase();
 const teams:Team[]=['tea_casuals','coffee','hass','tea_pluckers'];
 for (const [i,team] of teams.entries()) s.people.push({id:`weekly-${i}`,workerNo:['TEA-001','CF-001','HAS-001','PLC-001'][i],name:`Worker ${i}`,kind:'casual',team,active:true,recruitmentWeek:ROSTER_WEEK,recruitmentSequence:1,recruitedOn:ROSTER_WEEK});
 s.people.push({id:'staff-view',workerNo:'S-099',name:'Staff',kind:'staff',team:'coffee',active:true});
 s.people.push({id:'other-week',workerNo:'TEA-001',name:'Different week',kind:'casual',team:'tea_casuals',active:true,recruitmentWeek:addDays(ROSTER_WEEK,7),recruitmentSequence:1,recruitedOn:addDays(ROSTER_WEEK,7)});
 const list=paymentRegister(s,ROSTER_WEEK);
 assert.equal(list.length,4); assert.deepEqual(new Set(list.map(w=>w.rows[0].team)),new Set(teams));
 assert.ok(list.every(w=>w.status==='not_final'&&w.rows[0].daily.length===6));
 assert.equal(list.find(w=>w.workerId==='weekly-3')?.rows[0].unit,'kg');
});

test('confirmed worker payment is full, immutable, requires reviewed approval and real acknowledgement',()=>{
 const initial=receiptCash(approvedTea(),18000), final=getWeek(initial,START).final!;
 const payload={weekStart:START,workerId:'plucker',payrollId:final.id,confirmed:true,date:SATURDAY,amount:18000,managerId:'manager',acknowledgement:'Signed sheet 1'};
 for (const [changes,message] of [[{payrollId:'old-approval'},/current approved payroll/],[{confirmed:false},/actually received/],[{acknowledgement:''},/acknowledgement is required/],[{amount:6000},/full remaining approved wages/],[{amount:18001},/remaining approved wages/],[{workerId:'staff'},/casual worker/]] as const) assert.throws(()=>act(initial,'payment.save',{...payload,...changes}),message);
 assert.throws(()=>act(initial,'payment.save',payload,manager),/role does not permit/);
 assert.throws(()=>act(initial,'payment.save',payload,{...clerk,roles:['manager','clerk']}),/without the manager role/);
 assert.throws(()=>act(initial,'payment.save',payload,supervisor),/role does not permit/);
 const before=paymentRegister(initial,START)[0]; assert.equal(before.status,'unpaid'); assert.equal(before.balance,18000);
 const paid=act(initial,'payment.save',payload), after=paymentRegister(paid,START)[0];
 assert.equal(after.status,'paid');assert.equal(after.paid,18000);assert.equal(after.balance,0);assert.deepEqual(after.rows,before.rows);
 assert.equal(calculateCash(paid,START).expected,0);assert.equal(paid.payments.length,1);assert.equal(paid.payments[0].recordedBy,clerk.id);
 assert.throws(()=>act(paid,'payment.save',payload),/remaining approved wages/);
 assert.equal(initial.payments.length,0);
});

test('historical part-paid worker can settle only the remaining balance; zero wages are not labelled paid',()=>{
 let s=historicalPartial(receiptCash(approvedTea(),18000),6000);
 const zeroRow={...getWeek(s,START).final!.rows[0],workerId:'unused',workerNo:'0003',name:'Occasional Worker',team:'hass' as const,unit:'day' as const,gross:0,quantity:0,daily:getWeek(s,START).final!.rows[0].daily.map(d=>({...d,team:'hass' as const,quantity:0,amount:0,status:'no_work'}))};
 s.weeks[0].final!.rows.push(zeroRow);
 let rows=paymentRegister(s,START);assert.equal(rows.find(w=>w.workerId==='plucker')?.status,'part_paid');assert.equal(rows.find(w=>w.workerId==='unused')?.status,'no_wages');
 assert.throws(()=>pay(s,6000),/full remaining approved wages/);
 s=pay(s,12000);rows=paymentRegister(s,START);assert.equal(rows.find(w=>w.workerId==='plucker')?.status,'paid');assert.equal(rows.find(w=>w.workerId==='unused')?.status,'no_wages');
});

test('historical multi-sector rows share a single combined payment register balance',()=>{
 let s=setRate(setRate(base(),'coffee',10000),'tea_pluckers',300);
 s=attendance(s,'plucker',START,'coffee');s=attendance(s,'plucker',addDays(START,1),'tea_pluckers');s=weight(s,20,addDays(START,1));
 for(let i=2;i<6;i++)s=attendance(s,'plucker',addDays(START,i),'coffee','no_work');
 s=act(s,'payroll.approve',{weekStart:START},manager);s=receiptCash(s,16000);
 const list=paymentRegister(s,START);assert.equal(list.length,1);assert.equal(list[0].rows.length,2);assert.equal(list[0].balance,16000);
 s=pay(s,16000);assert.equal(paymentRegister(s,START)[0].status,'paid');assert.equal(s.payments.length,1);
});

test('workers recruited on Tuesday have no Monday absence or wage in the payment register',()=>{
 const tuesday=addDays(ROSTER_WEEK,1);
 const s=recruit(rosterBase(),'coffee',['Tuesday worker'],tuesday,'06:00');
 const row=paymentRegister(s,ROSTER_WEEK)[0].rows[0];
 assert.equal(row.daily[0].status,'not_recruited');assert.equal(row.daily[0].quantity,0);assert.equal(row.daily[0].amount,0);
});

// Director oversight and staff duties remain separated, even for legacy combined roles.
test('director alone maintains staff identities; clerk alone records staff presence', () => {
  let s = base();
  const staffInput = {workerNo:'S-010',name:'New Staff',kind:'staff',staffRole:'supervisor',team:'coffee',active:true};
  assert.throws(() => act(s,'person.save',staffInput,clerk), /role does not permit/);
  assert.throws(() => act(s,'person.save',{workerNo:'C-10',name:'Casual',kind:'casual',team:'coffee',active:true},director), /Only the director/);
  s=act(s,'person.save',staffInput,director);
  const newPerson=s.people.find(p=>p.workerNo==='S-010')!;
  assert.equal(newPerson.name,'New Staff');
  assert.throws(() => act(s,'person.save',{...newPerson,name:'Changed'},manager), /role does not permit/);
  assert.throws(() => act(s,'attendance.save',{personId:newPerson.id,date:START,team:'coffee',status:'present',source:'Book'},director), /role does not permit/);
  assert.throws(() => act(s,'attendance.save',{personId:newPerson.id,date:START,team:'coffee',status:'present',source:'Book'},manager), /role does not permit/);
  assert.throws(() => act(s,'attendance.save',{personId:newPerson.id,date:SATURDAY,team:'coffee',status:'leave',source:'Book'},clerk), /Present or Absent/);
  const present=act(s,'attendance.save',{personId:newPerson.id,date:SATURDAY,team:'coffee',status:'present',source:'Book'},clerk);
  assert.equal(present.attendance.find(a=>a.personId===newPerson.id)?.status,'present');
  assert.equal(s.attendance.length,0);
  const combined={...director,roles:['director','manager','clerk'] as Actor['roles']};
  assert.throws(() => act(s,'attendance.save',{personId:newPerson.id,date:START,team:'coffee',status:'absent',source:'Book'},combined), /Director access is read-only/);
  assert.throws(() => act(s,'rate.save',{team:'coffee',amount:5000,effectiveFrom:START,reason:'Test'},combined), /Director access is read-only/);
  const edited=act(s,'person.save',{...newPerson,name:'Corrected Staff'},combined);
  assert.equal(edited.people.find(p=>p.id===newPerson.id)?.name,'Corrected Staff');
});
