import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, emptyState } from '../lib/domain';
import { livestockSummary } from '../lib/livestock';
import { animalRegister, unassigned } from '../lib/animals';
import { curveData, trend } from '../lib/animal-production';
import { buildAttention } from '../lib/attention';
import { transferReferenceUsed } from '../lib/mobile-money';
import type { Actor, Role } from '../lib/types';

const today = '2026-12-20';
function account(role: Role, id: string = role): Actor {
  return { id, email: id + '@example.test', name: id, today, roles: [role] };
}
const clerk = account('clerk'), manager = account('manager'), other = account('manager','other'), director = account('director');
const cash = { method: 'cash', managerEmail: manager.email, reference: 'RC-12' };
function farm() {
  let state = emptyState();
  state.members = [manager,other].map(a => ({ ...a, authUserId: a.id, active: true }));
  function act(actor: Actor, type: string, payload: Record<string, unknown>) {
    state = applyAction(state, { type: 'livestock.' + type, payload: { date: today, ...payload } }, actor);
    return state.livestockEntries!.at(-1)!.id;
  }
  const record = (payload: Record<string, unknown>) => act(clerk, 'record', payload);
  const approve = (id: string, actor = manager) => act(actor, 'review', { id, decision: 'approve' });
  const reject = (id: string) => act(manager, 'review', { id, decision: 'reject', reason: 'Correction needed' });
  const summary = () => livestockSummary(state.livestockEntries);
  const alerts = (a: Actor) => buildAttention(state,a).filter(item => item.view === 'livestock');
  return { act, record, approve, reject, summary, alerts, read: () => state };
}
const production = { kind: 'production', product: 'milk', quantity: 4.125 };
const cow = { kind: 'register', product: 'cattle', code: 'UG-001', name: 'Bella', stage: 'milking', count: 1, source: 'opening' };
const batch = { kind: 'register', product: 'birds', code: 'P-01', stage: 'layer', count: 6, source: 'existing' };
function morning(f: ReturnType<typeof farm>) {
  const animalId = f.record(cow);
  f.approve(animalId);
  f.approve(f.record({ ...production, animalId, session:'morning' }));
}
const sale = { kind: 'sale', product: 'milk', quantity: 3.125, unitPrice: 2000, buyer: 'Shop', amount: 4000, ...cash };

test('only the named manager can acknowledge sales and buyer payments, including on Sunday', () => {
  const f = farm();
  morning(f);
  const id = f.record(sale);
  assert.equal(f.summary().held, 0);
  assert.equal(f.summary().awaiting, 4000);
  assert.equal(f.alerts(manager).length, 1);
  assert.equal(f.alerts(other).length, 0);
  assert.throws(() => f.approve(id,other));
  assert.throws(() => f.approve(id,director));
  assert.throws(() => f.approve(id,clerk));
  f.approve(id);
  assert.throws(() => f.approve(id), /no longer/);
  assert.equal(f.summary().stock.milk, 1);
  assert.equal(f.summary().sold, 6250);
  assert.equal(f.summary().due, 2250);
  assert.equal(f.summary().held, 4000);
  const pay = { ...cash, kind: 'payment', saleId: id, amount: 2250, method: 'mobile' };
  assert.throws(() => f.record({ ...pay, reference: 'rc 12' }), /unique/);
  assert.throws(() => f.record({ ...pay, amount: 2251, reference: 'M2' }), /exceeds/);
  assert.throws(() => f.record({ ...pay, reference: 'M2', date: '2026-12-19' }), /precede/);
  const receipt = f.record({ ...pay, reference: 'M2' });
  assert.ok(transferReferenceUsed(f.read(), 'm-2'));
  assert.equal(f.summary().due, 0);
  assert.equal(f.summary().awaiting, 2250);
  assert.throws(() => f.record({ ...pay, reference: 'M3' }), /exceeds/);
  f.reject(receipt);
  assert.equal(f.summary().due, 2250);
  f.approve(f.record({ ...pay, reference: 'M2' }));
  assert.equal(f.summary().held, 6250);
  assert.equal(f.summary().stock.milk, 1);
  assert.equal(f.summary().awaiting, 0);
  assert.deepEqual(f.read().cash, []);
  assert.deepEqual(f.read().weeks, []);
  assert.deepEqual(f.read().sales, []);
});

test('handover reserves only the recording manager’s confirmed proceeds until director acknowledgement', () => {
  const f = farm();
  morning(f);
  const id = f.record(sale);
  const transfer = { amount: 3000, method: 'cash', reference: 'H1' };
  assert.throws(() => f.act(manager,'handover',transfer), /exceeds/);
  f.approve(id);
  assert.throws(() => f.act(other,'handover',transfer), /exceeds/);
  assert.throws(() => f.act(manager,'handover',{ ...transfer, date: '2026-12-19' }), /exceeds/);
  const handover = f.act(manager,'handover',transfer);
  assert.throws(() => f.act(manager,'handover',{ ...transfer, reference: 'H2' }), /exceeds/);
  assert.equal(f.alerts(director).length, 1);
  assert.equal(f.summary().held, 4000);
  assert.equal(f.summary().holders.get(manager.id)?.pending, 3000);
  assert.throws(() => f.approve(handover, other));
  f.act(director,'receive',{ id: handover, decision: 'reject', reason: 'Not received' });
  assert.equal(f.summary().pendingHandover, 0);
  const second = f.act(manager,'handover',transfer);
  f.act(director,'receive',{ id: second, decision: 'approve' });
  assert.equal(f.alerts(director).length, 0);
  assert.equal(f.summary().held, 1000);
  assert.equal(f.summary().handedOver, 3000);
  assert.equal(f.summary().due, 2250);
});

test('approvals reserve stock, reject fractional animals and protect past daily balances', () => {
  const f = farm();
  const birds = { kind: 'opening', product: 'birds', quantity: 4, date: '2026-12-18' };
  assert.throws(() => f.record({ ...birds, quantity: 1.5 }));
  assert.throws(() => f.record({ ...birds, kind: 'production' }));
  assert.throws(() => f.act(manager, 'record', birds));
  assert.throws(() => f.act(clerk, 'record', { kind: 'handover' }));
  const first = f.record(birds);
  assert.throws(() => f.approve(first, { ...clerk, roles: ['clerk','manager'] }));
  assert.throws(() => f.record(birds));
  f.approve(first);
  const sell = { ...birds, kind: 'sale', date: '2026-12-19', buyer: 'Buyer', unitPrice: 12000 };
  const pending = f.record(sell);
  assert.throws(() => f.record(sell), /stock/);
  f.reject(pending);
  f.approve(f.record(sell));
  assert.equal(f.summary().stock.birds, 0);
  assert.equal(f.summary().due, 48000);
  f.approve(f.record({ kind: 'addition', product: 'birds', quantity: 6, note: 'New chicks' }));
  assert.throws(() => f.record({ ...birds, kind: 'loss', quantity: 1, note: 'Death' }), /stock/);
  const animalId = f.record(batch);
  f.approve(animalId);
  f.approve(f.record({ kind: 'production', product: 'eggs', quantity: 42, animalId }));
  f.approve(f.record({ kind: 'use', product: 'eggs', quantity: 6, note: 'Staff meals' }));
  assert.equal(f.summary().stock.eggs, 36);
  assert.throws(() => f.record({ ...production, date: '2026-12-21' }), /future/);
});

test('existing opening stock can be tagged exactly once without double counting', () => {
  const f = farm();
  f.approve(f.record({kind:'opening',product:'cattle',quantity:2}));
  const id = f.record({...cow,source:'existing'});
  assert.throws(() => f.record({...cow,code:' ug-001 '}), /already/);
  assert.throws(() => f.record({...cow,code:''}));
  assert.throws(() => f.record({...cow,code:'UG-2',count:2}));
  assert.throws(() => f.record({...cow,code:'UG-2',sex:'Male'}));
  assert.throws(() => f.record({...production,animalId:id,session:'morning'}));
  f.approve(id);
  const second = f.record({...cow,name:'',code:'UG-2',stage:'maleCalf',source:'existing'});
  assert.equal(unassigned(f.read().livestockEntries!, 'cattle'),0);
  assert.throws(() => f.record({...cow,code:'UG-3',source:'existing'}), /unassigned/);
  assert.throws(() => f.record({kind:'loss',quantity:1,product:'cattle',note:'Death'}), /unassigned/);
  f.approve(second);
  assert.equal(f.summary().stock.cattle,2);
  assert.throws(() => f.record({...production,animalId:second,session:'morning'}),/milking/);
  assert.throws(() => f.record({kind:'change',animalId:second,stage:'milking',note:'Wrong sex'}));
  const exit = {kind:'sale',animalId:second,quantity:1,product:'cattle',unitPrice:500000,buyer:'Buyer'};
  const saleId = f.record(exit);
  assert.throws(() => f.record(exit));
  f.approve(saleId);
  assert.equal(f.summary().stock.cattle,1);
  assert.equal(animalRegister(f.read().livestockEntries!).find(a => a.id === second)?.count,0);
});

test('approved sessions add stock exactly once and curves preserve missing, zero, and dry periods', () => {
  const f = farm();
  const date = '2026-12-17';
  const animalId = f.record({...cow,date});
  f.approve(animalId);
  const am = {...production,animalId,session:'morning',date};
  const pm = {...am,session:'evening',quantity:0};
  assert.throws(() => f.record({...am,session:'night'}));
  assert.throws(() => f.record(production));
  const first = f.record(am);
  assert.throws(() => f.record(am));
  f.approve(first);
  assert.throws(() => f.record(am));
  assert.throws(() => f.record(pm),/zero/);
  const curves = () => curveData(f.read().livestockEntries!,'cattle',date,today).rows;
  assert.equal(curves()[0].values[animalId], null);
  assert.equal(f.summary().stock.milk,4.125);
  const mistake = f.record({...pm,quantity:25});
  assert.equal(curves()[0].herd,null);
  f.reject(mistake);
  f.approve(f.record({...pm,note:'No milk'}));
  assert.equal(curves()[0].herd,4.125);
  assert.throws(() => f.record({kind:'change',animalId,date,stage:'dry',note:'Dry period'}));
  f.approve(f.record({kind:'change',animalId,date:'2026-12-18',stage:'dry',note:'Dry period'}));
  assert.throws(() => f.record({...am,date:'2026-12-19'}));
  f.approve(f.record({kind:'change',animalId,stage:'milking',note:'Resumed'}));
  for (const session of ['morning','evening']) f.approve(f.record({...pm,session,date:today,note:'No milk'}));
  assert.deepEqual(curves().map(r => r.herd),[4.125,null,null,0]);
  assert.equal(trend([4.125,null,null,0]).delta,null);
  assert.equal(trend([10,10,10,10,10,10,10,8]).falling,true);
  assert.equal(trend([5,5.25]).delta,0.25);
  assert.throws(() => f.record({kind:'loss',quantity:1,product:'cattle',animalId,date:'2026-12-19',note:'Death'}));
});

test('splitting a poultry batch preserves stock and permits production only from layers', () => {
  const f = farm();
  const id = f.record({...batch,source:'birth',stage:'chick',sex:'Unknown'});
  f.approve(id);
  const next = {kind:'change',animalId:id,stage:'layer',count:4,note:'Started laying',code:'LAY-01'};
  assert.throws(() => f.record({...next,count:7}));
  const child = f.record(next);
  assert.throws(() => f.record(next));
  f.approve(child);
  assert.equal(f.summary().stock.birds,6);
  const birds = animalRegister(f.read().livestockEntries!);
  assert.equal(birds.find(b => b.id === id)?.count,2);
  assert.equal(birds.find(b => b.id === child)?.count,4);
  const eggs = {kind:'production',product:'eggs',quantity:3,animalId:child};
  assert.throws(() => f.record({...eggs,animalId:id}));
  f.approve(f.record(eggs));
  assert.throws(() => f.record(eggs));
  assert.equal(curveData(f.read().livestockEntries!,'birds',today,today).rows[0].herd,3);
  f.approve(f.record({kind:'health',animalId:child,note:'Vaccination recorded'}));
  assert.equal(f.summary().stock.eggs,3);
});

test('a pending flock loss cannot also be allocated to a later batch split', () => {
  const f = farm();
  const date = '2026-12-19';
  const animalId = f.record({...batch,stage:'chick',sex:'Unknown',source:'birth',date});
  f.approve(animalId);
  const loss = f.record({kind:'loss',product:'birds',animalId,date,quantity:4,note:'Loss'});
  const change = {kind:'change',animalId,stage:'pullet',count:4,code:'P-02',note:'Growing'};
  assert.throws(() => f.record(change), /pending/);
  f.approve(loss);
  assert.throws(() => f.record(change), /exceeds/);
});
