import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateDailyFood } from '../lib/food-calculator';
import { emptyState } from '../lib/domain';
import type { EstateState, Person } from '../lib/types';

const DATE = '2026-12-12', WEEK = '2026-12-07';
function staff(id: string, active = true): Person { return { id, kind: 'staff', workerNo: `STF-${id}`, name: `Staff ${id}`, team: 'tea_pluckers', active }; }
function casual(id: string, team: Person['team'] = 'tea_casuals'): Person { return { id, kind: 'casual', workerNo: id, name: `Casual ${id}`, team, active: true, recruitmentWeek: WEEK, recruitedOn: WEEK }; }
function state(people: Person[] = []): EstateState { const s = emptyState(); s.weeklyPluckerStart = WEEK; s.people = people; return s; }
function markStaff(s: EstateState, id: string, status: 'present' | 'absent' | 'off' | 'official', date = DATE) {
  s.attendance.push({ id: `mark-${id}-${date}-${s.attendance.length}`, personId: id, date, status, source: 'Staff register', team: 'tea_pluckers' });
}
function morning(s: EstateState, present: string[], date = DATE) {
  const all = s.people.filter(p => p.team === 'tea_pluckers' && p.kind === 'casual' && p.recruitmentWeek === WEEK);
  s.morningPluckerReports!.push({ id: 'morning-'+date, date, weekStart: WEEK, rows: all.map(p => ({ workerId: p.id, workerNo: p.workerNo, name: p.name, present: present.includes(p.id) })), presentCount: present.length, source: 'Morning supervisor book', createdAt: date+'T06:00:00Z', createdBy: 'clerk', createdByName: 'Clerk', submittedAfterCutoff: false });
}
function leaf(s: EstateState, weights: { workerId: string; kg: number }[], date = DATE) {
  s.dailyPluckingReports!.push({ id: 'daily-report', date, weekStart: WEEK, deliveryId: 'd', totalKg: weights.reduce((n, w) => n + w.kg, 0), rows: weights.map(w => ({ ...w, workerNo: w.workerId, name: w.workerId })), source: 'Plucker book', createdAt: date+'T12:00:00Z', createdBy: 'clerk', createdByName: 'Clerk' });
}

test('food: beans and posho round independently, including half kilograms', () => {
  for (const [people, beans, rounded, roundedBeans] of [[1,0,0,0],[3,0,1,0],[4,0,1,1],[7,0,2,1],[8,1,2,1],[11,1,3,1],[12,1,3,2],[14,1,4,2],[15,1,4,2],[16,2,4,2],[23,2,6,3]]) {
    const s = state(Array.from({length:people}, (_,i) => staff(String(i))));
    for (const person of s.people) markStaff(s,person.id,'present');
    assert.deepEqual(calculateDailyFood(s,DATE).quantities,{beans,posho:people/4,salt:.5});
    assert.deepEqual(calculateDailyFood(s,DATE,{posho:true}).quantities,{beans,posho:rounded,salt:.5});
    assert.deepEqual(calculateDailyFood(s,DATE,{beans:true}).quantities,{beans:roundedBeans,posho:people/4,salt:.5});
    assert.deepEqual(calculateDailyFood(s,DATE,{beans:true,posho:true}).quantities,{beans:roundedBeans,posho:rounded,salt:.5});
  }
});

test('food: 1 staff + 3 checked-in pluckers = 1 kg posho, 0 kg beans, 0.5 kg salt, before weighing', () => {
  const s = state([staff('s1'), casual('p1','tea_pluckers'),casual('p2','tea_pluckers'),casual('p3','tea_pluckers'), casual('c1')]);
  markStaff(s,'s1','present');markStaff(s,'c1','present');morning(s,['p1','p2','p3']);
  const before = JSON.stringify(s), r = calculateDailyFood(s, DATE);
  assert.equal(r.staffPresent,1);assert.equal(r.pluckersPresent,3);assert.equal(r.totalPeople,4);
  assert.deepEqual(r.quantities, {posho:1, beans:0, salt:.5});
  assert.equal(r.morningStatus, 'final');assert.equal(r.reportStatus,'pending');assert.equal(r.canPrefill,true);
  assert.equal(JSON.stringify(s),before);
});

test('food: positive final leaf report never substitutes plucking weights for morning check-ins', () => {
  const s=state([staff('s'),casual('p1','tea_pluckers'),casual('p2','tea_pluckers')]);
  markStaff(s,'s','present');morning(s,['p1']);leaf(s,[{workerId:'p1',kg:0},{workerId:'p2',kg:28}]);
  const r=calculateDailyFood(s,DATE);
  assert.equal(r.pluckersPresent,1);assert.equal(r.totalPeople,2);
  assert.equal(r.reportStatus,'final-plucking'); assert.deepEqual(r.quantities,{posho:.5,beans:0,salt:.5});
});

test('food: final 0 kg overrides a positive morning roster and counts staff only', () => {
  const s=state([staff('s1'),staff('s2'),staff('s3'),casual('p1','tea_pluckers'),casual('p2','tea_pluckers')]);
  markStaff(s,'s1','present');markStaff(s,'s2','present');markStaff(s,'s3','absent');
  morning(s,['p1','p2']);leaf(s,[{workerId:'p1',kg:0},{workerId:'p2',kg:0}]);
  const r=calculateDailyFood(s,DATE);
  assert.equal(r.reportStatus,'final-zero');assert.equal(r.noPluckingOverride,true);
  assert.equal(r.staffPresent,2);assert.equal(r.pluckersPresent,0);assert.equal(r.totalPeople,2);
  assert.deepEqual(r.quantities,{posho:.5,beans:0,salt:.5});
});

test('food: positive afternoon leaf without morning report does not invent morning presence', () => {
  const s=state([staff('s1'),casual('p1','tea_pluckers')]);markStaff(s,'s1','present');leaf(s,[{workerId:'p1',kg:38}]);
  const r=calculateDailyFood(s,DATE);
  assert.equal(r.pluckersPresent,0);assert.equal(r.totalPeople,1);
  assert.equal(r.morningStatus,'pending');assert.equal(r.canPrefill,false);
});

test('food: draft morning marks require a final morning attendance report before prefill', () => {
  const s=state([staff('s1'),casual('p1','tea_pluckers')]);markStaff(s,'s1','present');
  s.morningPluckerMarks!.push({id:'m',personId:'p1',date:DATE,weekStart:WEEK,present:true,markedAt:DATE+'T06:00:00Z',markedBy:'clerk'});
  s.weighings.push({id:'w',workerId:'p1',date:DATE,round:'Daily field total',kg:20,block:'',source:'Book'});
  const r=calculateDailyFood(s,DATE);
  assert.equal(r.morningStatus,'pending');assert.equal(r.pluckersPresent,0);
  assert.equal(r.canPrefill,false);assert.equal(r.totalPeople,1);
});

test('food: final 0 kg with missing morning report still establishes no plucking', () => {
  const s=state([staff('s'),casual('p1','tea_pluckers')]);markStaff(s,'s','present');leaf(s,[{workerId:'p1',kg:0}]);
  const r=calculateDailyFood(s,DATE);
  assert.equal(r.canPrefill,true);assert.equal(r.pluckersPresent,0);assert.equal(r.totalPeople,1);
});

test('food: when no pluckers are recruited, staff-only can be planned in the morning', () => {
  const s=state([staff('s')]);markStaff(s,'s','present');const r=calculateDailyFood(s,DATE);
  assert.equal(r.morningStatus,'no-pluckers');assert.equal(r.canPrefill,true);
});

test('food: repeated plucker rows are never double counted', () => {
  const s=state([casual('p1','tea_pluckers')]);morning(s,['p1']);s.morningPluckerReports![0].rows.push({...s.morningPluckerReports![0].rows[0]});
  assert.equal(calculateDailyFood(s,DATE).pluckersPresent,1);
});

test('food: absent, official-duty, inactive and unmarked staff are excluded', () => {
  const s=state([staff('s1'),staff('s2'),staff('s3'),staff('s4'),staff('s5')]);
  markStaff(s,'s1','present');markStaff(s,'s2','absent');markStaff(s,'s3','official');markStaff(s,'s4','off');
  const r=calculateDailyFood(s,DATE);
  assert.equal(r.staffPresent,1);assert.equal(r.staffNotMarked,1);assert.deepEqual(r.quantities,{posho:.25,beans:0,salt:.5});
});

test('food: legacy inactive staff with historical presence still count, duplicates do not double count', () => {
  const s=state([staff('s1',false),staff('s2')]);markStaff(s,'s1','present');markStaff(s,'s1','present');markStaff(s,'s2','present');
  const r=calculateDailyFood(s,DATE);assert.equal(r.staffPresent,2);assert.equal(r.totalPeople,2);
});

test('food: zero eligible people gives zero issue for every item', () => {
  const s=state([staff('s1'),casual('p1','tea_pluckers')]);markStaff(s,'s1','absent');
  morning(s,[]);const r=calculateDailyFood(s,DATE);
  assert.deepEqual(r.quantities,{posho:0,beans:0,salt:0});
});

test('food: Sunday is staff-only when explicitly marked Present', () => {
  const s=state([staff('s1')]);markStaff(s,'s1','present','2026-12-13');
  const r=calculateDailyFood(s,'2026-12-13');assert.equal(r.morningStatus,'off-duty');assert.equal(r.canPrefill,true);
  assert.equal(r.pluckersPresent,0);assert.equal(r.staffPresent,1);assert.equal(r.quantities.salt,.5);
});

test('food: historic date never borrows a morning report from a different day', () => {
  const s=state([staff('s1'),casual('p1','tea_pluckers')]);markStaff(s,'s1','present','2026-12-11');morning(s,['p1'],'2026-12-11');
  const r=calculateDailyFood(s,DATE);assert.equal(r.totalPeople,0);assert.equal(r.morningStatus,'pending');
});

test('food: rejects invalid calendar dates', () => {
  for(const d of ['wrong','2026-02-30','2026-12-1','1899-12-31']) assert.throws(()=>calculateDailyFood(state(),d),/valid food calculation date/);
});
