import test from 'node:test';
import assert from 'node:assert/strict';
import { activityLabel, auditBrief, auditRows, filterAudit, monthlyAuditCsv } from '../lib/audit';
import { emptyState } from '../lib/domain';
import type { AuditEvent } from '../lib/types';

function event(action: string, after: unknown, overrides: Partial<AuditEvent> = {}): AuditEvent {
  return { id: action, action, at: '2026-12-16T14:40:00Z', actor: 'Clerk', actorId: 'c',
    detail: JSON.stringify({before: null, after}), ...overrides };
}

test('audit distinguishes reserved returns from posted receipts, returns and decisions in both views', () => {
  const state = emptyState();
  state.people.push({id:'m', name:'Jane', workerNo:'M1', active:true, team:'coffee', kind:'staff'});
  const movement = { type:'return', managerId:'m', reference:'RET-416', amount:1000, date:'2026-12-16', reason:'Duplicate advance' };
  for (const [decision, expected] of [['','awaiting approval'],['approve','approved'],['reject','rejected']]) {
    const review = decision ? {decision, note:'Review evidence'} : undefined;
    state.audit = [event(decision ? 'cash.reviewReturn' : 'cash.save', {movement, review})];
    const snapshot = structuredClone(state);
    const [row] = auditRows(state);
    assert.match(row.summary, new RegExp(expected + ' · UGX 1,000 · Jane · RET-416'));
    assert.ok(row.summary.includes(review?.note ?? movement.reason));
    assert.ok(row.label.includes(decision ? expected : 'requested'));
    assert.deepEqual(monthlyAuditCsv(state,'2026-12')[1].slice(2,5),[row.label,row.summary,state.audit[0].detail]);
    assert.deepEqual(state,snapshot);
  }
  assert.match(auditBrief(event('cash.save',movement),state),/^Cash returned · UGX 1,000/);
  assert.match(auditBrief(event('cash.save',{...movement,type:'receipt'}),state),/^Cash received · UGX 1,000/);
});

test('audit filters use Kampala dates and exact actor IDs even with duplicate names or references', () => {
  const state = emptyState();
  state.audit = [
    event('payment.save',{amount:5000,acknowledgement:'PAY-777'}, {at:'2026-11-30T20:59:59Z'}),
    event('payment.save',{amount:5000,acknowledgement:'PAY-777'}, {at:'2026-11-30T21:00:00Z',actorId:'other'}),
    event('plucker.morningReport',{date:'2026-12-16',presentCount:1,rows:[{}],source:'MOR-48'}),
  ];
  const rows = auditRows(state);
  assert.equal(filterAudit(rows,{search:' 16 dec '}).length,1);
  assert.equal(filterAudit(rows,{search:'plucker.morningReport'})[0].event.actorId,'c');
  assert.equal(filterAudit(rows,{search:'2026-12-01'})[0].event.actorId,'other');
  assert.equal(filterAudit(rows,{search:'pAy-777',actorId:'c',from:'2026-12-01'}).length,0);
  const [midnight] = filterAudit(rows,{actorId:'other',from:'2026-12-01',to:'2026-12-01'});
  assert.match(midnight.when,/1 Dec 2026.*00:00/);
  assert.equal(monthlyAuditCsv(state,'2026-11').length,2);
  assert.equal(monthlyAuditCsv(state,'2026-12').length,3);
  assert.equal(filterAudit(rows,{from:'2026-12-02',to:'2026-12-01'}).length,0);
});

test('operational entries have meaningful labels, quantities, reasons and references', () => {
  const state = emptyState();
  const examples: [string,unknown,RegExp][] = [
    ['plucker.morningMark',{present:true},/Checked in/],
    ['plucker.morningReport',{presentCount:1,rows:[{},{}]},/1 of 2/],
    ['plucker.saveDay',[{weighing:{kg:3}},{weighing:{kg:7}}],/10 kg/],
    ['livestock.record',{kind:'production',product:'eggs',quantity:32},/1 tray.*2 loose/],
    ['livestock.price',{product:'eggs',priceUnit:'tray',unitPrice:12000,effectiveFrom:'2026-12-16'},/12,000 per tray/],
    ['livestock.receive',{kind:'handover',status:'approved',amount:5000},/approved.*5,000/],
    ['requisition.return',{total:6500,returnReason:'Revise estimate'},/Revise estimate/],
    ['transfer.reassign',{managerName:'Jane',reference:'TX-222'},/TX-222.*Jane/],
  ];
  for (const verb of ['save','return','approve','cancel']) {
    for (const group of ['coffee','hass','teaInput']) {
      examples.push([group+'.'+verb,{quantity:12,unit:'kg',reference:'STORE-52'},/12 kg.*STORE-52/]);
    }
    examples.push(['feed.'+verb,{lines:[{product:'Mash',kg:25}]},/Mash.*25 kg/]);
    examples.push(['foodReport.'+(verb === 'save' ? 'submit' : verb),{totalPeople:16,issuedKg:{beans:2}},/16 people.*beans 2 kg/]);
  }
  for (const [action,after,expected] of examples) {
    assert.notEqual(activityLabel(action),'Estate record updated',action);
    assert.match(auditBrief(event(action,after),state),expected,action);
  }
});
