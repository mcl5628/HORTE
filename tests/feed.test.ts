import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, emptyState, availableRequisitionExpenses } from '../lib/domain';
import { feedBalances, feedRegisterCsv, feedForecast, feedPerformance, feedingBatches, rationCoverage } from '../lib/feed';
import { previousWeekDrafts } from '../lib/drafts';
import { attentionVisible, buildAttention } from '../lib/attention';
import type { Actor, Role } from '../lib/types';

const date = '2026-12-22', now = new Date(date + 'T07:00:00Z');
const user = (role: Role): Actor => ({ id: role, name: role, roles: [role], email: role + '@example.test', today: date });
const clerk = user('clerk'), manager = user('manager'), director = user('director');
const bag = { group: 'poultry', product: 'Layers mash', unit: 'bag', kgPerBag: 50, quantity: 2, price: 90000 };
const loose = { group: 'poultry', product: 'Starter crumbs', unit: 'kg', quantity: 12.345, price: 1100 };
const purchase = { date, kind: 'purchase', lines: [bag, loose], supplier: 'Mill', reference: 'A-12' };
function store() {
  let state = emptyState();
  function act(actor: Actor, type: string, payload: Record<string, unknown>) {
    state = applyAction(state, { type, payload }, actor, now);
  }
  function target() {
    const entry = state.feedEntries!.at(-1)!;
    return { id: entry.id, expectedVersion: entry.version };
  }
  return { act, target, read: () => state, balances: () => feedBalances(state, date) };
}

test('one delivery creates one approved unpaid invoice only on independent approval', () => {
  const { act, target, read, balances } = store();
  assert.throws(() => act(manager, 'feed.save', purchase));
  assert.throws(() => act(director, 'feed.save', purchase));
  act(clerk, 'feed.save', { ...purchase, total: 1, status: 'approved' });
  assert.deepEqual(balances(), []);
  assert.equal(read().expenses.length, 0);
  assert.ok(buildAttention(read(), manager, now).some(i => i.target?.recordId === target().id));
  assert.throws(() => act(clerk, 'feed.approve', target()));
  assert.throws(() => act({ ...manager, id: clerk.id }, 'feed.approve', target()), /different manager/);
  act(manager, 'feed.approve', target());
  assert.deepEqual(balances().map(b => b.availableKg), [100, 12.345]);
  const [invoice] = read().expenses;
  assert.equal(invoice.id, read().feedEntries![0].expenseId);
  assert.equal(invoice.paid, 0);
  assert.equal(invoice.amount, 193580);
  assert.equal(invoice.approvedBy, manager.id);
  assert.deepEqual(availableRequisitionExpenses(read(), '2026-12-21', date, now), [invoice]);
  for (const type of ['feed.approve','feed.return']) assert.throws(() => act(manager, type, target()), /closed/);
  assert.throws(() => act(clerk, 'feed.cancel', target()), /closed/);
  assert.equal(read().expenses.length, 1);
  assert.deepEqual(read().foodEntries, []);
  assert.deepEqual(read().teaInputEntries, []);
  assert.deepEqual(read().livestockEntries, []);
});

test('duplicate feed lines are blocked at entry and approval while separate lots remain valid', () => {
  for (const kind of ['opening','purchase']) {
    const { act, target, balances, read } = store();
    const duplicate = { ...bag, product:'  LAYERS   mash ', reorderKg: 20 };
    const payload = { ...purchase, kind, lines: [bag, duplicate] };
    assert.throws(() => act(clerk,'feed.save',payload), /Items 1 and 2/);
    assert.throws(() => act(clerk,'feed.save',{ ...payload, lines:[{...bag,lot:'B 12'},{...duplicate,lot:' b  12 '}] }), /repeat/);
    act(clerk,'feed.save',{ ...payload, lines:[{...bag,lot:'A'},{...duplicate,lot:'B'}] });
    const entry = read().feedEntries![0];
    entry.lines[1].lot = 'A'; // Simulate an older unchecked draft.
    assert.throws(() => act(manager,'feed.approve',target()), /repeat/);
    assert.equal(read().expenses.length,0);
    assert.deepEqual(balances(),[]);
    entry.lines[1].lot = 'B';
    act(manager,'feed.approve',target());
    assert.equal(balances()[0].availableKg,200);
    assert.equal(read().expenses.length,kind==='purchase'?1:0);
    assert.deepEqual(read().feedEntries![0].lines.map(l=>l.lot),['A','B']);
  }
});

test('feed warnings compare fractional reorder amounts to the nearest gram', () => {
  for (const quantity of [1, 1.001, 1.002, 8.008]) {
    const { act, target, balances, read } = store();
    const reorderKg = quantity === 8.008 ? 8.008 : 1.001;
    act(clerk,'feed.save',{kind:'opening',date,lines:[{...loose,quantity,reorderKg}]});
    act(manager,'feed.approve',target());
    assert.equal(balances()[0].low,quantity <= reorderKg);
    assert.equal(buildAttention(read(),clerk,now).some(a=>a.id.startsWith('feed-stock:')),quantity <= reorderKg);
  }
});

test('feed exports use linked supplier payments and report amounts once across invoice lines', () => {
  const { act, target, read } = store();
  const rows = () => feedRegisterCsv(read().feedEntries!,read().expenses);
  const column = (header:string) => {
    const [headers,...items] = rows();
    return items.map(item=>item[headers.indexOf(header)]);
  };
  act(clerk,'feed.save',purchase);
  assert.deepEqual(column('Supplier payment status'),['','']);
  act(manager,'feed.approve',target());
  const id = read().expenses[0].id;
  for (const [paid,label] of [[0,'Unpaid'],[90000,'Partially paid'],[193580,'Paid']] as const) {
    if (paid) act(clerk,'expense.pay',{id,amount:paid-read().expenses[0].paid,date,reference:'PMT-'+paid});
    assert.deepEqual(column('Supplier payment status'),[label,label]);
    assert.deepEqual(column('Invoice total UGX'),[193580,undefined]);
    assert.deepEqual(column('Paid UGX'),[paid,undefined]);
    assert.deepEqual(column('Outstanding UGX'),[193580-paid,undefined]);
  }
  const [headers,first] = feedRegisterCsv(read().feedEntries!,[]);
  assert.equal(first[headers.indexOf('Supplier payment status')],'Expense unavailable');
  assert.equal(first[headers.indexOf('Outstanding UGX')],undefined);
});

test('stock keeps expired quantities separate and flags reorder and approaching expiry', () => {
  const { act, target, balances, read } = store();
  const opening = { date: '2026-12-18', kind: 'opening', lines: [{ ...bag, expiry: '2026-12-21', reorderKg: 120 }] };
  act(clerk, 'feed.save', opening);
  act(manager, 'feed.approve', target());
  assert.equal(read().expenses.length, 0);
  assert.throws(() => act(clerk, 'feed.save', opening), /opening/);
  act(clerk, 'feed.save', { ...purchase, lines: [{ ...bag, product: ' layers   mash ', expiry: '2026-12-30' }] });
  act(manager, 'feed.approve', target());
  const [row] = balances();
  assert.equal(balances().length, 1);
  assert.equal(row.physicalKg, 200);
  assert.equal(row.expiringKg, 100);
  assert.equal(row.expiredKg, 100);
  assert.equal(row.availableKg, 100);
  assert.ok(row.low);
  assert.ok(buildAttention(read(), director, now).some(i => i.id.startsWith('feed-stock:')));
});

test('duplicate invoice is blocked across both registers and after approval', () => {
  const { act, target } = store();
  const invoice = { date, category: 'inputs', crop: 'shared', supplier: ' MILL ', reference: 'a 12', amount: 1234, description: 'Feed' };
  act(clerk, 'feed.save', purchase);
  assert.throws(() => act(clerk, 'feed.save', { ...purchase, reference: 'A12' }), /already/);
  assert.throws(() => act(clerk, 'expense.save', invoice), /already/);
  act(manager, 'feed.approve', target());
  assert.throws(() => act(clerk, 'expense.save', invoice), /already/);
  const second = store();
  second.act(clerk, 'expense.save', invoice);
  assert.throws(() => second.act(clerk, 'feed.save', purchase), /already/);
});

test('returns, stale versions and cancelled entries never inflate stock or expenses', () => {
  const { act, target, read, balances } = store();
  const draft = { ...purchase, date: '2026-12-16' };
  act(clerk, 'feed.save', draft);
  const first = target();
  assert.throws(() => act(manager, 'feed.return', first), /Reason/);
  act(manager, 'feed.return', { ...first, reason: 'Wrong bag size' });
  assert.ok(previousWeekDrafts(read(), clerk, now).some(i => i.kind === 'feed'));
  assert.equal(buildAttention(read(), clerk, now).some(i => i.target?.recordId === first.id), false);
  assert.throws(() => act(manager, 'feed.approve', target()));
  assert.throws(() => act(clerk, 'feed.save', { ...purchase, ...target() }));
  act(clerk, 'feed.save', { ...draft, ...target(), lines: [loose] });
  assert.throws(() => act(manager, 'feed.approve', first), /changed/);
  act(clerk, 'feed.cancel', { ...target(), reason: 'Supplier withdrew invoice' });
  assert.equal(balances().length, 0);
  assert.equal(read().expenses.length, 0);
  act(clerk, 'feed.save', purchase);
});

test('feed review and correction alerts expire at Monday midnight, stock alerts remain', () => {
  const { act, target, read } = store();
  const sunday = new Date('2026-12-27T23:59:59+03:00');
  const monday = new Date('2026-12-28T00:00:00+03:00');
  act(clerk, 'feed.save', {...purchase, lines:[{...bag, reorderKg:150}]});
  act(manager, 'feed.approve', target());
  act(clerk, 'feed.save', {...purchase, reference:'A-13',lines:[loose]});
  const id = target().id;
  for (const actor of [manager, clerk]) {
    if (actor === clerk) act(manager,'feed.return',{...target(), reason:'Check bag size'});
    const item = buildAttention(read(), actor, sunday).find(i=>i.target?.recordId === id)!;
    assert.equal(attentionVisible(item, sunday.getTime()), true);
    assert.equal(attentionVisible(item, monday.getTime()), false);
    const after = buildAttention(read(), actor, monday);
    assert.equal(after.some(i=>i.id.startsWith('feed-review:')),false);
    assert.ok(after.some(i=>i.id.startsWith('feed-stock:')));
    const drafts=previousWeekDrafts(read(),actor,monday);
    assert.equal(drafts.length,1);
    assert.deepEqual(drafts[0].target,{weekStart:'2026-12-21',date,recordId:id});
    assert.equal(drafts[0].status,actor===manager?'Awaiting approval':'Needs correction');
  }
});

test('book-only items cannot be submitted or approved, and historical lines stay out of feed balances', () => {
  const { act, target, read, balances } = store();
  for (const group of ['ingredient', 'medication', 'mixing', 'cattle']) {
    assert.throws(() => act(clerk, 'feed.save', { ...purchase, lines: [{ ...loose, group }] }), /feed group/);
  }
  act(clerk, 'feed.save', purchase);
  const old = read().feedEntries![0];
  old.lines[1].group = 'ingredient';
  assert.throws(() => act(manager, 'feed.approve', target()), /correction/);
  assert.equal(read().expenses.length, 0);
  old.status = 'approved';
  assert.deepEqual(balances().map(b => b.product), ['Layers mash']);
  assert.equal(old.lines.length, 2);
});

test('invalid dates, quantities, weights, group, supplier and prices are rejected', () => {
  const { act } = store();
  for (const fields of [{ date: '2027-01-01' }, { supplier: '' }, { reference: '-' }, { lines: [] }])
    assert.throws(() => act(clerk, 'feed.save', { ...purchase, ...fields }));
  for (const fields of [{ quantity: 1.5 }, { quantity: 0 }, { kgPerBag: -1 }, { price: 0 }, { price: 1.5 },
    { expiry: '2026-02-30' }, { expiry: '2026-12-21' }, { group: 'tea' }, { product: ' ' }, { unit: 'kg', quantity: 0.0001 }])
    assert.throws(() => act(clerk, 'feed.save', { ...purchase, lines: [{ ...bag, ...fields }] }));
});

const mash = { group: 'poultry', product: 'Layers mash', quantity: 1.125, unit: 'kg' };
const feeding = { kind: 'feeding', batchId: 'hens', session: 'morning', date, lines: [mash], explanation: 'Extra feed per field book' };
const plan = { stage: 'layer', grams: 120, sessions: ['morning', 'afternoon', 'evening'], product: 'Layers mash', effectiveFrom: '2026-12-18' };
const hens = {
  id: 'hens', kind: 'register', product: 'birds', quantity: 30, date: '2026-12-18', note: '', status: 'approved',
  profile: { species: 'birds', stage: 'layer', count: 30, code: 'H1', sex: 'Female', name: '', born: '', age: '', source: 'opening', breed: '' },
  recordedBy: 'clerk', recordedName: 'Clerk', recordedAt: now.toISOString(),
} as const;
function stocked(lines: object[] = [bag, loose]) {
  const farm = store();
  farm.read().livestockEntries!.push(hens);
  farm.act(manager, 'feed.plan', plan);
  farm.act(clerk, 'feed.save', { kind: 'opening', date: '2026-12-19', lines });
  farm.act(manager, 'feed.approve', farm.target());
  return farm;
}

test('ration coverage starts with active batches and keeps chicks separate from broilers', () => {
  const { act, read } = store();
  const chicks = { ...hens, id: 'chicks', quantity: 400,
    profile: { ...hens.profile, stage: 'chick', count: 400, code: 'C1' } } as const;
  read().livestockEntries!.push(
    { ...hens, quantity: 300, profile: { ...hens.profile, count: 300 } },
    chicks, { ...hens, kind: 'sale', id: 'sale', animalId: 'chicks', profile: undefined, quantity: 50, date },
    { ...chicks, id: 'pending', profile: { ...chicks.profile, code: 'C2' }, status: 'pending' },
  );
  act(manager, 'feed.plan', { ...plan, grams: 100 });
  act(manager, 'feed.plan', { ...plan, stage: 'broiler', product: 'Broiler finisher' });
  const coverage = (day = date) => rationCoverage(feedingBatches(read(), day));
  assert.deepEqual(coverage().filter(c => c.birds).map(c => [c.stage, c.birds, c.dailyKg, !!c.plan]),
    [['layer', 300, 30, true], ['chick', 350, 0, false]]);
  assert.equal(coverage().find(c => c.stage === 'broiler')?.birds, 0);
  assert.equal(coverage().find(c => c.stage === 'chick')?.batches[0].label, 'C1');
  assert.equal(coverage('2026-12-21').find(c => c.stage === 'chick')?.birds, 400);
  assert.ok(buildAttention(read(), manager, now).some(item => item.id === 'feed-rations'));
  act(manager, 'feed.plan', { ...plan, stage: 'chick', product: 'Chick mash', grams: 25,
    sessions: ['morning', 'evening'], effectiveFrom: date });
  const group = coverage().find(c => c.stage === 'chick')!;
  assert.equal(group.dailyKg, 8.75);
  assert.deepEqual(group.batches[0].sessions.map(s => s.expectedKg), [4.375, 4.375]);
  assert.equal(coverage('2026-12-21').find(c => c.stage === 'chick')?.dailyKg, 0);
  assert.equal(feedForecast(read(), date).reduce((sum, p) => sum + p.dailyKg, 0), 38.75);
  assert.ok(!buildAttention(read(), manager, now).some(item => item.id === 'feed-rations'));
  read().livestockEntries!.at(-1)!.status = 'approved';
  const updated = coverage().find(c => c.stage === 'chick')!;
  assert.equal(updated.batches.length, 2);
  assert.equal(updated.dailyKg, 18.75);
});

test('three feeding sessions debit approved kilograms once per group and product without charges', () => {
  const { act, target, read, balances } = stocked();
  for (const session of ['morning', 'afternoon', 'evening']) {
    const before = balances();
    act(clerk, 'feed.save', { ...feeding, session, lines: [mash, { ...loose, quantity: 0.1 }] });
    assert.deepEqual(balances(), before);
    assert.equal(read().feedEntries!.at(-1)?.total, 0);
    act(manager, 'feed.approve', target());
    assert.throws(() => act(manager, 'feed.approve', target()), /closed/);
    assert.throws(() => act(clerk, 'feed.save', { ...feeding, session }), /already/);
  }
  assert.deepEqual(balances().map(b => b.availableKg), [96.625, 12.045]);
  assert.equal(read().expenses.length, 0);
  assert.equal(read().feedEntries![0].lines[0].kg, 100);
  assert.deepEqual(feedBalances(read(), '2026-12-21').map(b => b.availableKg), [100, 12.345]);
});

test('feeding uses earliest expiry first, skips expired lots, and preserves reorder levels', () => {
  const { act, target, read, balances } = stocked([
    { ...mash, quantity: 7, expiry: '2027-02-01' },
    { ...mash, quantity: 3, expiry: '2026-12-21', reorderKg: 6 },
    { ...mash, quantity: 10, expiry: '2026-12-19' },
  ]);
  act(clerk, 'feed.save', { ...feeding, date: '2026-12-21', lines: [{ ...mash, quantity: 4 }] });
  act(manager, 'feed.approve', target());
  const [row] = balances();
  assert.equal(row.physicalKg, 16);
  assert.equal(row.expiredKg, 10);
  assert.equal(row.availableKg, 6);
  assert.equal(row.nextExpiry, '2027-02-01');
  assert.ok(row.low);
  assert.ok(buildAttention(read(), clerk, now).some(i => i.id.startsWith('feed-stock:')));
  assert.throws(() => act(clerk, 'feed.save', { ...feeding, lines: [{ ...mash, quantity: 6.001 }] }), /Insufficient/);
  act(clerk, 'feed.save', { ...feeding, lines: [{ ...mash, quantity: 6 }] });
  act(manager, 'feed.approve', target());
  assert.equal(balances()[0].nextExpiry, undefined);
  assert.equal(balances()[0].availableKg, 0);
});

test('approval rechecks competing drafts and earlier feedings cannot overdraw later approved stock', () => {
  const { act, target, read, balances } = stocked([{ ...mash, quantity: 2 }]);
  act(clerk, 'feed.save', feeding);
  const morning = target();
  act(clerk, 'feed.save', { ...feeding, session: 'evening' });
  act(manager, 'feed.approve', target());
  assert.throws(() => act(manager, 'feed.approve', morning), /Insufficient/);
  act(manager, 'feed.return', { ...morning, reason: 'Check quantity' });
  assert.equal(balances()[0].availableKg, 0.875);
  assert.throws(() => act(clerk, 'feed.save', { ...feeding, date: '2026-12-20' }), /2026-12-22/);
  assert.throws(() => act(clerk, 'feed.save', { ...feeding, date: '2026-12-18' }), /Insufficient/);
  const version = read().feedEntries!.find(e => e.id === morning.id)!.version;
  act(clerk, 'feed.save', { ...feeding, id: morning.id, expectedVersion: version, lines: [{ ...mash, quantity: 0.875 }] });
  const revised = read().feedEntries!.find(e => e.id === morning.id)!;
  act(clerk, 'feed.cancel', { id: morning.id, expectedVersion: revised.version, reason: 'Book corrected' });
  assert.equal(balances()[0].availableKg, 0.875);
});

test('feeding validates sessions, products, units, dates, duplicate lines and pending deliveries', () => {
  const { act } = stocked([bag]);
  for (const changes of [{ session: undefined }, { session: 'night' }, { date: '2026-12-23' }, { lines: [bag] },
    { lines: [mash, { ...mash, product: ' layers   mash' }] }, { lines: [{ ...mash, quantity: 0 }] },
    { lines: [{ ...mash, group: 'cattle' }] }, { lines: [{ ...mash, product: 'Missing' }] }])
    assert.throws(() => act(clerk, 'feed.save', { ...feeding, ...changes }));
  act(clerk, 'feed.save', purchase);
  assert.throws(() => act(clerk, 'feed.save', { ...feeding, lines: [loose] }), /Insufficient/);
  act(clerk, 'feed.save', feeding);
  assert.throws(() => act(clerk, 'feed.save', feeding), /already/);
});

test('poultry rations are manager-only, depend on the active batch and allow weekends', () => {
  const { act, read, target } = store();
  act(clerk, 'feed.save', purchase);
  act(manager, 'feed.approve', target());
  assert.throws(() => act(clerk, 'feed.plan', plan));
  assert.throws(() => act(director, 'feed.plan', plan));
  assert.throws(() => act(clerk, 'feed.save', feeding), /active poultry/);
  read().livestockEntries!.push(hens);
  assert.throws(() => act(clerk, 'feed.save', feeding), /ration/);
  for (const p of [{stage:'milking'}, {grams:0}, {sessions:[]}, {sessions:['night']}, {sessions:['morning','morning']}])
    assert.throws(() => act(manager, 'feed.plan', { ...plan, ...p }));
  act(manager, 'feed.plan', { ...plan, sessions: ['morning', 'evening'] });
  assert.throws(() => act(clerk,'feed.save',{...feeding, session:'afternoon'}), /scheduled/);
  assert.throws(() => act(clerk,'feed.save',{...feeding, explanation:'', lines:[{...mash,quantity:1.801}]}), /excess/);
  assert.throws(() => act(clerk,'feed.save',{...feeding, explanation:'', lines:[{...loose,quantity:1}]}), /change/);
  act(clerk,'feed.save',{...feeding, expectedKg:50, birds:1000});
  assert.equal(read().feedEntries!.at(-1)?.expectedKg, 1.8);
  assert.equal(read().feedEntries!.at(-1)?.birds, 30);
  assert.throws(() => act(manager,'feed.plan',{...plan,effectiveFrom:date}), /recorded/);
  read().livestockEntries!.push({...hens,id:'second',profile:{...hens.profile, code:'H2'}});
  assert.throws(() => act(clerk,'feed.save',{...feeding,lines:[loose]}), /already/);
  act(clerk,'feed.save',{...feeding,batchId:'second'});
  assert.equal(feedForecast(read(),date)[0].dailyKg, 7.2);
  read().livestockEntries!.push({...hens,kind:'sale',id:'sold',profile:undefined,animalId:'second',quantity:10});
  assert.throws(() => act(manager,'feed.approve',target()), /changed/);
  assert.equal(feedForecast(read(),date)[0].dailyKg,6);
  const sale = read().livestockEntries!.at(-1)!;
  sale.status = 'pending';
  assert.equal(feedForecast(read(),date)[0].dailyKg,6);
  sale.status = 'rejected';
  assert.equal(feedForecast(read(),date)[0].dailyKg,7.2);
  sale.status = 'approved';
  read().livestockEntries!.push({...hens,kind:'loss',id:'loss',profile:undefined,animalId:'second',quantity:20});
  assert.throws(() => act(manager,'feed.approve',target()), /active poultry/);
  assert.equal(feedingBatches(read(),date).length,1);
  assert.ok(buildAttention(read(),clerk,now).some(i=>i.id.startsWith('feed-missed')));
  const sunday = stocked();
  sunday.act(clerk, 'feed.save', { ...feeding, date:'2026-12-20' });
  sunday.act(manager, 'feed.approve', sunday.target());
});
test('weekly counts retain book and physical stock, require reasons and never add feed', () => {
  const {act,read,target,balances} = stocked([bag]);
  const count = { kind:'count',date,lines:[{ ...mash,quantity:97 }] };
  assert.throws(()=>act(clerk,'feed.save',count),/Explain/);
  act(clerk,'feed.save',{...count,explanation:'Three kilograms spilled'});
  assert.equal(read().feedEntries!.at(-1)?.lines[0].bookKg,100);
  assert.throws(()=>act(clerk,'feed.save',{...count,date:'2026-12-21'}),/already/);
  act(manager,'feed.approve',target());
  assert.equal(balances()[0].availableKg,100);
  assert.equal(read().expenses.length,0);
  const other = stocked([bag]);
  other.act(clerk,'feed.save',{...count,explanation:'Mismatch'});
  const pending = other.target();
  other.act(clerk,'feed.save',feeding);
  other.act(manager,'feed.approve',other.target());
  assert.throws(()=>other.act(manager,'feed.approve',pending),/Stock changed/);
});
test('tray cost follows actual approved layer feed and unpriced opening lots are flagged', () => {
  const {act,read,target} = store();
  read().livestockEntries!.push(hens,{...hens,kind:'production',profile:undefined,id:'eggs',animalId:'hens',product:'eggs',quantity:45});
  act(manager,'feed.plan',plan);
  act(clerk,'feed.save',purchase);
  act(manager,'feed.approve',target());
  act(clerk,'feed.save',{...feeding,lines:[{...mash,quantity:1.5}]});
  act(manager,'feed.approve',target());
  const report = feedPerformance(read(),hens.date,date);
  assert.deepEqual(report.batches,[{label:'H1',expected:1.2,actual:1.5,eggs:45}]);
  assert.equal(report.perTray,1800);
  assert.equal(report.cost,2700);
  assert.equal(report.variance,0.3);
  const other = stocked();
  other.act(clerk,'feed.save',feeding);
  other.act(manager,'feed.approve',other.target());
  assert.equal(feedPerformance(other.read(),date,date).cost,undefined);
});
