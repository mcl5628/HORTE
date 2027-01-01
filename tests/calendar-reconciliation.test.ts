import test from 'node:test';
import { withFieldWorkers } from './input-attendance';
import assert from 'node:assert/strict';
import { requisitionPdf } from '../lib/requisition-pdf';
import { applyAction, payrollSupplement, transferRoom, emptyState, getWeek, calculatePayroll, calculateCash, requisitionWindow } from '../lib/domain';
import { calendarSchedule, closure } from '../lib/work-calendar';
import { estateSchedule, suspensionWarnings } from '../lib/estate-settings';
import { reconcilePayroll } from '../lib/payroll-reconciliation';
import { mobileWages, requestTransfers, transferStatus, withdrawalQuote, totalSent, totalReceived } from '../lib/mobile-money';
import { directorDashboard } from '../lib/director-dashboard';
import { dailyAttendance, monthlyAttendanceCsv } from '../lib/daily-attendance';
import { buildApprovedBalances, buildAttention } from '../lib/attention';
import { buildAnalytics } from '../lib/analytics';
import { overviewFunding, overviewLeaf, overviewWages } from '../lib/overview';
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
test('estate settings follow the operational week including holidays, a single workday and full closure', () => {
  const schedule = (s: EstateState) => {
    const week = estateSchedule(s,holiday);
    return [week.requestDate, week.paymentDate, week.working.length];
  };
  assert.deepEqual(schedule(base()),['2026-12-18','2026-12-19',6]);
  assert.deepEqual(schedule(roster()),[weekStart,payday,2]);
  const closed = Array(6).fill('closed');
  assert.deepEqual(schedule(act(base(),'calendar.save',{days:closed},manager)),[undefined,undefined,0]);
  closed[2]='work';
  assert.deepEqual(schedule(act(base(),'calendar.save',{days:closed},manager)),[undefined,payday,1]);
  const issued = fundedWeek();
  assert.equal(estateSchedule(issued,holiday).released,true);
  assert.deepEqual(schedule(issued),[weekStart,payday,2]);
});
test('attendance CSV applies the Uganda cutoff only to eligible day-paid workers on open days', () => {
  const state = roster();
  state.people.push({...state.people[0], id:'late', workerNo:'late', team:'hass', recruitedOn:payday},
    {...state.people[0], id:'inactive', workerNo:'inactive', active:false});
  const csv = (date: string, time: string) => monthlyAttendanceCsv(state,'2026-12',at(date,time)).slice(1);
  assert.deepEqual(csv(weekStart,'07:59'), []);
  assert.deepEqual(csv(weekStart,'08:00').map(row => row.slice(0,2)), [[weekStart,'coffee']]);
  assert.deepEqual(csv('2026-12-20','18:00').map(row => [row[0],row[1],row[5]]),
    [[weekStart,'coffee','no_work'],[payday,'coffee','no_work'],[payday,'late','no_work']]);
  assert.equal(monthlyAttendanceCsv(state,'2027-01',at('2027-02-01')).length,1);
});

test('attendance CSV keeps morning check-ins and final kg independent with one row per worker and date', () => {
  const personId = 'tea_pluckers';
  const draft = act(roster(),'plucker.morningMark',{ personId, date:weekStart, present:true },clerk,weekStart,'09:00');
  const submitted = act(draft,'plucker.morningReport',{ date:weekStart, source:'Book 1' },clerk,weekStart,'09:30');
  const weigh = (s: EstateState, kg: number) => act(s,'plucker.createReport',
    { date:weekStart, entries:[{ personId, kg }] },clerk,weekStart,'15:00');
  function plucker(s: EstateState) {
    const snapshot = structuredClone(s);
    const [header,...rows] = monthlyAttendanceCsv(s,'2026-12',at(weekStart,'16:00'));
    assert.deepEqual(s,snapshot);
    assert.ok(rows.every(row => row.length === header.length));
    const matches = rows.filter(row => row[1] === personId);
    assert.equal(matches.length,1);
    return matches[0];
  }
  assert.equal(plucker(draft)[6],'Draft morning register');
  assert.equal(plucker(submitted)[11],undefined);
  const final = weigh(submitted,10);
  assert.deepEqual(plucker(final).slice(9,12),['present','Book 1',10]);
  assert.equal(plucker(final)[5],'present');
  const zero = plucker(weigh(submitted,0));
  assert.deepEqual(zero.slice(9,12),['present','Book 1',0]);
  const weightOnly = weigh(roster(),10);
  const recorded = plucker(weightOnly);
  assert.equal(recorded[5],'present','the weighing recorded work');
  assert.equal(recorded[9],'unconfirmed','the morning roll was never submitted');
  assert.equal(plucker({...weightOnly,attendance:[]})[5],'unconfirmed');
});
test('staff working in another sector are counted once without changing their home sector or wages', () => {
  const state = act(roster(), 'attendance.save', { personId:'staff', team:'hass', date:weekStart, status:'present', source:'Book' });
  const now = at(weekStart,'16:30');
  const [row] = dailyAttendance(state, clerk, now).staff;
  assert.equal(row.person.team, 'coffee');
  assert.equal(row.actualTeam, 'hass');
  assert.equal(row.status, 'present');
  assert.equal(calculatePayroll(state,weekStart).some(r=>r.workerId==='staff'), false);
  for (const active of [true,false]) {
    state.people.find(p=>p.id==='staff')!.active = active;
    const stats = buildAnalytics(state,weekStart,weekStart,now).workforce;
    assert.equal(stats.staffPresentDays,1);
    assert.equal(stats.staffUnmarkedDays,0);
  }
});
const mark = (s: EstateState, date: string) => act(s, 'casual.mark', { personId: 'coffee', date, present: true }, clerk, date);
function release(s: EstateState, estimates = plan) {
  if (!s.members.length) s = {...s,members:[{...manager,authUserId:manager.id,active:true}]};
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

const harvest = { kind: 'harvest', block: 'North', quantity: 100, unit: 'kg', reference: 'FIELD-1' };
const input = { product: 'Weed Control', category: 'Chemical', unit: 'litres', reference: 'STORE-1' };
const application = { ...input, kind: 'application', quantity: 3.75, block: 'North', reference: 'FIELD-2',
  applicationMethod: 'Sprayer', purpose: 'Field maintenance', areaAcres: 2 };
const cropActions = [
  ['coffee', { ...harvest, item: 'Coffee' }],
  ['hass', { ...harvest, item: 'Hass avocados', grade: 'Grade A', fruitCount: 400, crates: 10, destination: 'Packing shed' }],
  ['teaInput', application],
] as const;

test('holidays, closures and Sundays block crop work by activity date, including production and drying', () => {
  const s = act(base(), 'calendar.save', { days }, manager);
  const use = { kind: 'input', item: input.product, inputCategory: input.category, unit: input.unit, quantity: 1, block: 'North', reference: 'USE-1' };
  const actions = [...cropActions, ['coffee', use], ['hass', use], ['coffee', { ...harvest, kind: 'drying' }],
    ['production', { crop: 'coffee', quantity: 60, unit: 'kg' }]] as const;
  for (const [date, reason] of [[holiday, /Public holiday/], ['2026-12-17', /Estate closed/], ['2026-12-20', /Sunday off duty/]] as const) {
    for (const [source, data] of actions)
      assert.throws(() => act(s, source + '.save', { ...data, date }, clerk, '2026-12-21'), reason);
  }
});

test('crop entries protect work dates through review, allow cancellation and recheck stored dates at approval', () => {
  // Store receipts and reviews are still allowed on a holiday.
  const initial = act(base(), 'calendar.save', { days }, manager);
  const store = act(initial, 'teaInput.save', { ...input, date: holiday, kind: 'opening', quantity: 20, reorderAt: 5 }, clerk, holiday);
  const stock = store.teaInputEntries![0];
  const stocked = act(store, 'teaInput.approve', { id: stock.id, version: stock.version }, manager, holiday);
  const closed = { days: Array(6).fill('closed') };
  act(stocked, 'calendar.save', closed, manager, holiday);
  for (const [source, data] of cropActions) {
    const ready = source === 'teaInput' ? withFieldWorkers(structuredClone(stocked), 'tea_casuals', payday) : stocked;
    const saved = act(ready, source + '.save', { ...data, date: payday }, clerk, payday);
    const key = `${source}Entries` as const;
    const { id, version } = saved[key]!.at(-1)!;
    const edit = { id, version };
    assert.throws(() => act(saved, source + '.save', { ...data, ...edit, date: holiday }, clerk, payday), /Public holiday/);
    assert.throws(() => act(saved, 'calendar.save', closed, manager, payday), /Keep 2026-12-16 open/);
    const approved = act(saved, source + '.approve', edit, manager, '2026-12-17');
    assert.throws(() => act(approved, 'calendar.save', closed, manager, '2026-12-17'), /Keep 2026-12-16 open/);
    const returned = act(saved, source + '.return', { ...edit, reason: 'Wrong date' }, manager, payday);
    assert.throws(() => act(returned, 'calendar.save', closed, manager, payday), /Keep 2026-12-16 open/);
    const cancelled = act(returned, source + '.cancel', { id, version: returned[key]!.at(-1)!.version, reason: 'Duplicate' }, clerk, payday);
    if (source === 'teaInput') cancelled.attendance = [];
    act(cancelled, 'calendar.save', closed, manager, payday);
    // An old pending entry may predate the calendar checks.
    saved.weeks[0].calendar!.days[2] = 'holiday';
    assert.throws(() => act(saved, source + '.approve', { ...edit, date: weekStart }, manager, payday), /Public holiday/);
    act(saved, source + '.return', { ...edit, reason: 'Correct the work date' }, manager, payday);
  }
});

test('production protects its own date while other days can still close', () => {
  const s = base();
  s.production.push({id:'earlier',crop:'coffee',date:weekStart,block:'C1',quantity:60,unit:'kg',grade:'Cherry',notes:''});
  act(s, 'calendar.save', { days }, manager);
  assert.throws(() => act(s, 'calendar.save', { days: ['holiday', ...days.slice(1)] }, manager), /coffee production/);
});

test('analytics owes wages only during the approved payroll window in Uganda time', () => {
  const s = approve(release(mark(roster(), weekStart)),8,22);
  const later = '2026-12-17';
  const earned = buildAnalytics(s,weekStart,weekStart,at(later)).payroll;
  assert.equal(earned.wagesEarned,7400);
  assert.deepEqual([earned.approvedWeeks, earned.approvedWeekWages, earned.wagesOwedAllWeeks],[0,0,0]);
  const due = buildAnalytics(s,weekStart,payday,at(later)).payroll;
  assert.deepEqual([due.approvedWeeks, due.approvedWeekWages, due.wagesOwedAllWeeks],[1,14000,14000]);
  const opened = act(s,'payroll.reopen',{ reason:'Correct the ledger' },manager,later,'00:15');
  assert.equal(buildAnalytics(opened,weekStart,payday,at(later)).payroll.wagesOwedAllWeeks,14000);
  assert.equal(buildAnalytics(opened,weekStart,later,at(later)).payroll.wagesOwedAllWeeks,0);
});

test('day-paid recruitment at the attendance cutoff skips holidays and never invents an absence', () => {
  const open = act(base(), 'calendar.save', {days}, manager);
  for (const team of ['tea_casuals','coffee','hass']) {
    const payload = {team, names:['New worker']};
    for (const [day,time,start] of [['2026-12-13','18:00',weekStart],[weekStart,'07:59',weekStart],
      [weekStart,'08:00',payday],[weekStart,'09:30',payday],[holiday,'17:59',payday]]) {
      const hired = act(open,'casual.recruit',payload,clerk,day,time);
      assert.equal(hired.people[0].recruitedOn,start);
      assert.equal(hired.attendance.length,0);
      assert.equal(JSON.parse(hired.audit.at(-1)!.detail).context.recruitmentDate,day);
    }
    assert.throws(()=>act(open,'casual.recruit',{...payload,recruitedOn:weekStart},clerk,weekStart,'08:00'),/first work day/);
    assert.throws(()=>act(open,'casual.recruit',payload,clerk,holiday,'18:00'),/Recruitment is closed/);
    const hired = act(open,'casual.recruit',payload,clerk,weekStart,'09:30');
    const attendance = {personId:hired.people[0].id,date:weekStart,present:true};
    assert.throws(()=>act(hired,'casual.mark',attendance,clerk,weekStart,'09:31'),/starts on/);
    assert.equal(dailyAttendance(hired,clerk,at(weekStart,'09:31')).absent,0);
    assert.equal(calculatePayroll(hired,weekStart)[0].daily[0].status,'not_recruited');
    const marked=act(hired,'casual.mark',{...attendance,date:payday},clerk,payday,'07:30');
    assert.equal(buildAnalytics(marked,weekStart,payday,at(payday,'08:00')).workforce.attendanceRate,100);
  }
  const single = act(base(),'calendar.save',{days:['work',...Array(5).fill('closed')]},manager);
  assert.equal(recruitmentOpen(single,weekStart,at(weekStart,'08:00')),false);
  assert.throws(()=>act(single,'casual.recruit',{team:'coffee',names:['Late']},clerk,weekStart,'08:00'),/No working day/);
});

test('same-name recruits require explicit confirmation in a batch and across sectors', () => {
  for (const type of ['casual.recruit','plucker.recruit']) {
    const payload = {team:'hass',names:['Alex Test',' ALEX   test ']};
    assert.throws(()=>act(base(),type,payload),/Possible duplicate/);
    assert.throws(()=>act(base(),type,{...payload,confirmedDistinct:'true'}),/Possible duplicate/);
    const distinct=act(base(),type,{...payload,confirmedDistinct:true});
    assert.notEqual(distinct.people[0].id,distinct.people[1].id);
    assert.notEqual(distinct.people[0].workerNo,distinct.people[1].workerNo);
    assert.deepEqual(JSON.parse(distinct.audit.at(-1)!.detail).context.repeatedNames,['alex test']);
    const next={team:'coffee',names:['Alex test']};
    assert.throws(()=>act(distinct,'casual.recruit',next),/Possible duplicate/);
    assert.throws(()=>act(distinct,'plucker.recruit',next),/Possible duplicate/);
    const confirmed=act(distinct,'casual.recruit',{...next,confirmedDistinct:true});
    assert.deepEqual(JSON.parse(confirmed.audit.at(-1)!.detail).context.matchedWorkerIds,distinct.people.map(p=>p.id));
    const later=act(confirmed,'casual.recruit',{...next,weekStart:'2026-12-21'},clerk,'2026-12-20','18:00');
    assert.equal(later.people.at(-1)?.workerNo,'CF-001');
  }
});

test('manager spelling correction keeps the identity, attendance, wages and frozen field reports', () => {
  const original = act(mark(roster(),weekStart),'plucker.createReport',
    {date:weekStart,entries:[{personId:'tea_pluckers',kg:12}]},clerk,weekStart,'15:00');
  for (const [personId,type] of [['coffee','casual.rename'],['tea_pluckers','plucker.rename']]) {
    const payload={personId,originalName:personId,name:'Corrected spelling',reason:'Checked the register'};
    assert.throws(()=>act(original,type,payload,clerk),/locked/);
    assert.throws(()=>act(original,type,payload,director),/locked|role|Director/);
    assert.throws(()=>act(original,type,{...payload,reason:' '},manager),/reason is required/);
    assert.throws(()=>act(original,type,{...payload,name:personId==='coffee'?'tea_pluckers':'coffee'},manager),/duplicate/);
    const changed=act(original,type,{...payload,team:'hass',workerNo:'OTHER'},manager);
    assert.deepEqual(changed.people.find(p=>p.id===personId),{...original.people.find(p=>p.id===personId),name:payload.name});
    assert.deepEqual(changed.attendance,original.attendance);
    assert.deepEqual(changed.weighings,original.weighings);
    assert.deepEqual(changed.dailyPluckingReports,original.dailyPluckingReports);
    assert.equal(calculatePayroll(changed,weekStart).find(p=>p.workerId===personId)?.gross,personId==='coffee'?5000:3600);
    const audit=JSON.parse(changed.audit.at(-1)!.detail);
    assert.deepEqual([audit.before.name,audit.after.name,audit.context.reason],[personId,payload.name,payload.reason]);
    assert.throws(()=>act(changed,type,payload,manager),/name has changed/);
    const locked=approve(release(mark(roster(),weekStart)),8,22);
    assert.throws(()=>act(locked,type,payload,manager,payday),/approved payroll/);
  }
});

test('reopening a working day cannot misclassify an intentional next-week plucker as a legacy error', () => {
  const short=act(base(),'calendar.save',{days:['work',...Array(5).fill('closed')]},manager);
  const hired=act(short,'plucker.recruit',{weekStart:'2026-12-21',names:['Next Monday']},clerk,holiday,'10:00');
  const changed=act(hired,'calendar.save',{days:['work','work','work','closed','closed','closed']},manager,holiday,'10:10');
  const payload={personId:hired.people[0].id,reason:'Incorrect week'};
  assert.throws(()=>act(changed,'plucker.correctWeek',payload,manager,holiday,'10:15'),/Only an unused/);
  assert.equal(changed.people[0].recruitedOn,'2026-12-21');
  // A pre-calendar record without explicit date metadata is ambiguous after an edit, too.
  changed.audit.find(e=>e.action==='plucker.recruit')!.detail=JSON.stringify({before:null,after:hired.people});
  assert.throws(()=>act(changed,'plucker.correctWeek',payload,manager,holiday,'10:15'),/Only an unused/);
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
  const proposed = act(first, 'cash.save', { type: 'return', amount: 1000, date: payday,
    managerId: 'staff-manager', reference: 'RETURN', requestReview:true, reason:'Duplicate advance' }, clerk, payday, '17:11');
  const returned = act(proposed, 'cash.reviewReturn', {id:proposed.weeks[0].returnRequests![0].movement.id,
    decision:'approve',note:'Verified return of duplicate advance'}, manager,payday,'17:12');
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
test('suspension preview tracks released requests, pending transfers, wallet withdrawals and physical cash separately', () => {
  const initial = fundedWeek();
  const member = initial.members[0];
  const messages = (s: EstateState) => suspensionWarnings(s,member).map(w=>w.detail).join(' ');
  assert.match(messages(initial),/awaiting funding.*24,000/);
  const pending = send(initial);
  const snapshot = structuredClone(pending);
  assert.match(messages(pending),/awaiting acknowledgement.*24,000.*TX-111/);
  assert.doesNotMatch(messages(pending),/awaiting funding/);
  assert.deepEqual(suspensionWarnings(pending,{...member,roles:['clerk']}),[]);
  assert.deepEqual(pending,snapshot);
  assert.match(messages(respond(pending,15000,'Statement mismatch')),/Disputed transfer/);
  const confirmed = respond(pending,24000);
  assert.match(messages(confirmed),/awaiting withdrawal.*19,000/);
  const withdrawn = withdraw(confirmed,19000);
  assert.doesNotMatch(messages(withdrawn),/awaiting withdrawal/);
  assert.match(messages(withdrawn),/payroll cash.*19,000/);
});

test('both transfer paths apply the wallet limit even without a withdrawal plan', () => {
  const s = fundedWeek();
  const request = s.weeks[0].requisition!;
  request.total = request.wages = request.wageRequest = 7000000;
  request.expenseTotal = 0;
  const big = {amount:7000000,wages:7000000};
  assert.throws(() => send(s,big), /5,000,000/);
  const direct = {direct:true,requestId:undefined,managerEmail:manager.email,note:'Advance'};
  assert.throws(() => send(s,{...direct,...big}), /5,000,000/);
  assert.throws(() => send(s,{...direct,amount:499,wages:0,network:'MTN'}), /500/);
  assert.equal(totalSent(transfer(send(s,{...direct,amount:500,wages:500,network:'MTN'}))),500);
});

test('same mailbox replacement cannot take over the previous manager’s transfer', () => {
  const s = send(fundedWeek());
  const original = {...s.members[0],assignedAt:weekStart,authUserId:manager.id,active:false};
  s.members[0]=original;
  assert.ok(suspensionWarnings(s,original).some(w=>w.detail.includes('TX-111')));
  const replacement={...manager,managed:true,id:'new-appointment'};
  s.members[0]={...original,active:true,authUserId:replacement.id};
  assert.throws(()=>respond(s,24000,undefined,replacement),/Only/);
  assert.ok(!suspensionWarnings(s,s.members[0]).some(w=>w.detail.includes('TX-111')));
  transfer(s).managerId=manager.email;
  transfer(s).managerEmail=manager.email;
  assert.throws(()=>respond(s,24000,undefined,replacement),/Only/);
});
test('inactive recipient needs evidence before funding or reassignment and the replacement confirms independently', () => {
  const s = fundedWeek();
  const waiting = respond(send(s),15000,'Statement mismatch');
  const replacement = {...manager,id:'m2',email:'new@test',name:'Replacement'};
  for (const state of [s,waiting]) {
    state.members[0].active=false;
    state.members.push({...replacement,active:true});
  }
  assert.throws(() => send(s),/replacement/);
  assert.throws(() => send(s,{managerEmail:replacement.email}),/evidence/);
  const sent = send(s,{managerEmail:replacement.email,note:'Director checked signed handover'});
  assert.equal(transfer(sent).managerEmail,replacement.email);
  assert.equal(sent.weeks[0].requisition!.directorSubmittedBy,manager.id);
  const transferId=transfer(waiting).id;
  assert.ok(buildAttention(waiting,director,at()).some(i=>i.id==='transfer-custody:'+transferId));
  const assign=(state:EstateState,note:string)=>act(state,'transfer.reassign',
    {transferId,managerEmail:replacement.email,note},director,weekStart,'12:40');
  assert.throws(()=>assign(waiting,' '),/custody/);
  const reassigned=assign(waiting,'Signed handover to replacement');
  assert.equal(transfer(reassigned).previousReports?.[0].amount,15000);
  assert.equal(transfer(reassigned).assignments?.[0].previousId,manager.id);
  assert.equal(transfer(reassigned).confirmation,undefined);
  assert.equal(transfer(reassigned).report,undefined);
  assert.equal(mobileWages(reassigned,reassigned.weeks[0]).balance,0);
  assert.throws(()=>respond(reassigned,24000),/Only/);
  assert.throws(()=>assign(reassigned,'Duplicate'));
  const approved=respond(reassigned,24000,'',replacement);
  assert.equal(transfer(approved).confirmation?.by,replacement.id);
  assert.throws(()=>assign(approved,'Duplicate'),/final/);
});

test('mistaken discrepancies keep prior reports and verified excess never funds wages or supplier claims', () => {
  const s=send(fundedWeek(),{requestId:undefined,direct:true,managerEmail:manager.email,
    amount:50000,wages:50000,note:'Advance'});
  const high=respond(s,55000,'Wrong statement');
  assert.throws(()=>respond(high,45000,' '),/explanation/);
  const corrected=respond(high,45000,'Corrected from agent statement');
  assert.equal(transfer(corrected).previousReports?.[0].amount,55000);
  assert.equal(transfer(corrected).report?.amount,45000);
  assert.equal(transfer(corrected).confirmation,undefined);
  const fixed=accept(corrected,45000);
  assert.equal(mobileWages(fixed,fixed.weeks[0]).balance,45000);
  assert.throws(()=>accept(high,50000),/evidence/i);
  const settle=(returnReference:string)=>act(high,'transfer.resolve',
    {transferId:transfer(high).id,wages:50000,note:'Verified return',returnReference},director,weekStart,'12:30');
  assert.throws(()=>settle('tx111'),/unique/);
  const done=settle('X-1000');
  assert.equal(transfer(done).excessReturn?.amount,5000);
  assert.equal(mobileWages(done,done.weeks[0]).balance,50000);
  assert.throws(()=>withdraw(done,50001),/confirmed/);
  assert.throws(()=>withdraw(done,1000,'X1000'),/already/);
});

test('withdrawals and livestock mobile receipts cannot reuse a transaction ID in either order', () => {
  let s=respond(send(fundedWeek()),24000);
  s=act(s,'livestock.price',{product:'milk',effectiveFrom:weekStart,unitPrice:1000},manager);
  s=act(s,'livestock.record',{kind:'opening',product:'milk',quantity:2,date:weekStart});
  s=act(s,'livestock.review',{id:s.livestockEntries![0].id,decision:'approve'},manager);
  const sale=(state:EstateState)=>act(state,'livestock.record',{kind:'sale',buyer:'Buyer',product:'milk',
    buyerPhone:'0700000001',buyerAddress:'Market Road, Fort Portal',
    quantity:1,amount:1000,method:'mobile',reference:'wdr1234',managerEmail:manager.email,date:weekStart});
  assert.throws(()=>sale(withdraw(s,1000,'WDR-1234')), /unique/);
  assert.throws(()=>withdraw(sale(s),1000,'WDR-1234'), /already/);
});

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

test('agent withdrawal brackets, per-withdrawal tax and the gross transaction limit', () => {
  for (const network of ['MTN','Airtel'] as const) {
    const fee = (amount:number) => withdrawalQuote(network, amount, [amount]).withdrawal.fee;
    const limits = [2500,5000,15000,30000,45000,60000,125000,250000,500000,1000000,2000000,4000000];
    const amounts = [330,440,700,880,1210,1500,1925,3575,7000,12500,15000,18000,network === 'MTN' ? 20000 : 18000];
    limits.forEach((n,i) => {assert.equal(fee(n),amounts[i]);assert.equal(fee(n+1),amounts[i+1]);});
    assert.equal(withdrawalQuote(network,100000,[100000]).total,102425);
    assert.equal(withdrawalQuote(network,100000,[50000,50000]).total,103500);
    assert.equal(withdrawalQuote(network,100000,[50000]).total,101750);
    assert.equal(withdrawalQuote(network,100000,[]).total,100000);
    assert.equal(withdrawalQuote(network,500,[500]).withdrawal.tax,3);
    for (const cash of [[0],[-500],[500.5],[800,800]]) assert.throws(()=>withdrawalQuote(network,1000,cash));
    assert.throws(()=>withdrawalQuote(network,5000000,[5000000]),/separate/);
  }
  assert.throws(()=>withdrawalQuote('MTN',800,[499]));
});

test('withdrawal allowance is outside the requisition, confirmed credit and payroll cash reconcile separately', () => {
  const s=fundedWeek();
  const plan={ withdrawals:[19000], totalSent:24975 };
  assert.throws(()=>send(s,{...plan,totalSent:24000}),/total including/);
  assert.throws(()=>send(s,{...plan,amount:24975}),/exceeds/);
  const sent=send(s,plan);
  assert.equal(totalSent(transfer(sent)),24975);
  assert.equal(transferRoom(sent,sent.weeks[0],sent.weeks[0].requisition!).remaining,0);
  assert.equal(overviewWages(sent,weekStart,calculateCash(sent,weekStart)).pending,19000);
  assert.throws(()=>respond(sent,24000),/explanation/);
  const confirmed=respond(sent,24975);
  assert.equal(totalReceived(transfer(confirmed).confirmation!),24975);
  const room=requestTransfers(confirmed.weeks[0],confirmed.weeks[0].requisition!);
  assert.deepEqual([room.remaining,room.wages,room.expenses,room.confirmedCharges],[0,19000,5000,975]);
  assert.deepEqual(overviewWages(confirmed,weekStart,calculateCash(confirmed,weekStart)),
    {wallet:19000,pending:0,toWithdraw:5000,unfunded:0});
  assert.throws(()=>withdraw(confirmed,19001),/confirmed wage/);
  const cash=withdraw(confirmed,19000);
  assert.equal(calculateCash(cash,weekStart).expected,19000);
  assert.equal(mobileWages(cash,cash.weeks[0]).balance,0);
  assert.equal(overviewWages(cash,weekStart,calculateCash(cash,weekStart)).unfunded,0);
  assert.throws(()=>send(confirmed,{reference:'SECOND'}),/exceeds/);
  assert.equal(totalSent(transfer(send(s))),24000);
});

test('a disputed credit reopens just the missing principal after the fee allocation is confirmed', () => {
  const sent=send(fundedWeek(),{withdrawals:[19000],totalSent:24975});
  const disputed=respond(sent,20975,'Only part arrived');
  const resolve=(withdrawalCharge:number)=>act(disputed,'transfer.resolve',{transferId:transfer(sent).id,
    withdrawalCharge,wages:15000,note:'Checked statement'},director,weekStart,'12:30');
  assert.throws(()=>resolve(976),/allowance/);
  const resolved=resolve(975);
  assert.equal(totalReceived(transfer(resolved).confirmation!),20975);
  assert.equal(requestTransfers(resolved.weeks[0],resolved.weeks[0].requisition!).remaining,4000);
  assert.equal(mobileWages(resolved,resolved.weeks[0]).balance,15000);
});

test('director sees direct transfers until confirmed, including a disputed gross credit',()=>{
  const s=roster();
  s.members.push({active:true,roles:['manager'],email:manager.email,name:manager.name});
  const sent=act(s,'transfer.send',{direct:true,managerEmail:manager.email,amount:50000,wages:50000,
    withdrawals:[50000],totalSent:51750,network:'MTN',phone:'0777777777',note:'Advance',reference:'DIR1',
    sentAt:weekStart+'T07:00'},director,weekStart,'07:01');
  const pending=(state:EstateState)=>directorDashboard(state,director,weekStart,at())!.directPending;
  assert.equal(pending(sent).length,1);
  const disputed=respond(sent,31750,'Amount differs');
  const t=pending(disputed)[0];
  assert.equal(totalSent(t)-t.report!.amount,20000);
  assert.equal(pending(respond(disputed,51750,'Full credit arrived')).length,0);
  assert.equal(pending(act(disputed,'transfer.resolve',{transferId:t.id,withdrawalCharge:1750,
    wages:30000,note:'Verified shortfall'},director,weekStart,'12:30')).length,0);
});

test('director wage chart distinguishes missing, confirmed zero and partial work',()=>{
  const s=roster();
  const row=(state:EstateState)=>directorDashboard(state,director,weekStart,at(weekStart,'07:30'))!.dayRows[0];
  assert.equal(row(s).wages,null);
  const marked=row(mark(s,weekStart));
  assert.equal(marked.wages,5000);
  assert.equal(marked.incomplete,true);
  const zero=approve(release(mark(s,weekStart)),8,0);
  const day=directorDashboard(zero,director,weekStart,at(payday,'18:00'))!.dayRows[1];
  assert.equal(day.wages,0);
  assert.equal(day.incomplete,false);
});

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
