import { GET as fetchReport } from '../app/api/reports/route';
import { custodyIssues, livestockSummary } from '../lib/livestock';
import { estateStock } from '../lib/tea-inputs';
import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync, readFileSync, readdirSync, cpSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes, createHash } from 'node:crypto';
import { getDatabase, closeDatabase, LocalDatabase, type LocalStatement } from '../lib/local-store';
import { rateFor, emptyState, getWeek, previewRequisition, availableRequisitionExpenses, expenseAwaitingRequisitionApproval } from '../lib/domain';
import { GET as requisitionGET } from '../app/api/requisition/route';
import { GET as attentionGET } from '../app/api/attention/route';
import { foodBalances } from '../lib/food';
import { pluckerRecruitmentWeek, pluckerFirstWorkDate } from '../lib/plucker-register';
import { addDays, mondayOf } from '../lib/format';
import { GET, POST } from '../app/api/state/route';
import { GET as authGET, POST as authPOST } from '../app/api/auth/route';
import { GET as accountsGET, POST as accountsPOST } from '../app/api/auth/accounts/route';
import { POST as filePOST } from '../app/api/files/route';
import { GET as fileGET } from '../app/api/files/[id]/route';
import { checkOrigin } from '../lib/http';
import type { Action, Actor, EstateState, Member, FoodEntry, Expense, PayRequisition } from '../lib/types';

// Use the production filesystem/SQLite adapter, including migrations and real
// transactions. The only scheduling shim forces both competing replay reads to
// complete before either mutation commits.
class TestDatabase {
  readonly directory = mkdtempSync(join(tmpdir(), 'horte-local-test-'));
  readonly local;
  readonly casChanges: number[] = [];
  private barrier: { remaining: number; promise: Promise<void>; release: () => void } | null = null;
  constructor(t: TestContext) {
    const priorDirectory = process.env.HORTE_DATA_DIR;
    process.env.HORTE_DATA_DIR = this.directory;
    this.local = getDatabase();
    const originalPrepare = this.local.prepare.bind(this.local);
    this.local.prepare = (sql: string) => {
      const wrap = (statement: LocalStatement): LocalStatement => {
        const bind = statement.bind.bind(statement), first = statement.first.bind(statement);
        statement.bind = (...values) => wrap(bind(...values));
        statement.first = async <T>(column?: string): Promise<T | null> => {
          const result = await first<T>(column);
          await this.afterRead(sql);
          return result;
        };
        return statement;
      };
      return wrap(originalPrepare(sql));
    };
    const batch = this.local.batch.bind(this.local);
    this.local.batch = async statements => {
      const results = await batch(statements);
      if (statements[0]?.sql.startsWith('UPDATE estate_state SET revision')) this.casChanges.push(results[0].meta.changes);
      return results;
    };
    t.after(() => {
      this.barrier?.release(); closeDatabase(this.directory);
      if (priorDirectory === undefined) delete process.env.HORTE_DATA_DIR;
      else process.env.HORTE_DATA_DIR = priorDirectory;
      rmSync(this.directory, { recursive: true, force: true });
    });
  }
  get sqlite() { return this.local.sqlite; }
  synchronizeNextReplayLookups(count = 2) {
    assert.equal(this.barrier, null);
    let release!: () => void;
    const promise = new Promise<void>(resolve => { release = resolve; });
    this.barrier = { remaining: count, promise, release };
  }
  private async afterRead(sql: string) {
    const barrier = this.barrier;
    if (!barrier || !sql.includes('FROM audit_log WHERE id = ?')) return;
    barrier.remaining -= 1;
    if (barrier.remaining === 0) { this.barrier = null; barrier.release(); }
    await barrier.promise;
  }
  rowCount(table: 'estate_state' | 'estate_records' | 'audit_log' | 'auth_users' | 'auth_sessions', collection?: string) {
    const row = collection
      ? this.sqlite.prepare(`SELECT COUNT(*) AS count FROM ${table} WHERE collection = ?`).get(collection)
      : this.sqlite.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get();
    return Number(row?.count);
  }
  revision() { return Number(this.sqlite.prepare('SELECT revision FROM estate_state WHERE id = ?').get('horte')?.revision ?? -1); }
  seed(collection: string, id: string, record: unknown) {
    this.sqlite.prepare('INSERT INTO estate_records (collection, record_id, data_json) VALUES (?, ?, ?)').run(collection, id, JSON.stringify(record));
  }
  records<T>(collection: string): T[] {
    return this.sqlite.prepare('SELECT data_json FROM estate_records WHERE collection = ? ORDER BY record_id').all(collection).map(row => JSON.parse(String(row.data_json)) as T);
  }
}

type Identity = { id: string; email: string; name: string; cookie?: string };
type StateResponse = { state: EstateState; actor: Actor; revision: number; replayed?: boolean; error?: string };
type AuthResponse = { setupRequired: boolean; user: Identity | null; error?: string; ok?: boolean };
const PASSWORD = 'estate-test-password-2026';
const owner: Identity = { id: 'owner-account', email: 'director@horte.test', name: 'Estate Director' };
const clerk: Identity = { id: 'clerk-account', email: 'clerk@horte.test', name: 'Estate Clerk' };
const secondClerk: Identity = { id: 'second-clerk-account', email: 'second-clerk@horte.test', name: 'Second Clerk' };
const manager: Identity = { id: 'manager-account', email: 'manager@horte.test', name: 'Estate Manager' };
const supervisor: Identity = { id: 'supervisor-account', email: 'supervisor@horte.test', name: 'Tea Supervisor' };

function request(identity: Identity | null, body?: unknown, extraHeaders: Record<string, string> = {}) {
  const headers: Record<string, string> = { Origin: 'https://horte.test', ...extraHeaders };
  if (identity?.cookie) headers.Cookie = identity.cookie;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  return new Request('https://horte.test/api/state', {
    method: body === undefined ? 'GET' : 'POST', headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}
async function result<T = StateResponse>(response: Response) {
  return { status: response.status, body: await response.json() as T, cookie: response.headers.get('set-cookie')?.split(';')[0], headers: response.headers };
}
async function read(identity: Identity | null) { return result(await GET(request(identity))); }
async function save(identity: Identity | null, action: Action, revision: number, operationId = crypto.randomUUID(), extra: Record<string, unknown> = {}) {
  return result(await POST(request(identity, { operationId, revision, action, ...extra })));
}
function cash(amount = 50_000): Action {
  return { type: 'cash.save', payload: { weekStart: '2020-01-06', type: 'receipt', date: '2020-01-10', amount, managerId: 'manager-person', reference: 'Director cash handover C-1' } };
}
function rate(): Action {
  return { type: 'rate.save', payload: { team: 'coffee', amount: 10_000, effectiveFrom: '2020-01-06', reason: 'Agreed work-date rate' } };
}
function database(t: TestContext) { return new TestDatabase(t); }
async function setupOwner() {
  const setup = await result<AuthResponse>(await authPOST(request(null, { action: 'setup', name: owner.name, email: owner.email, password: PASSWORD })));
  assert.equal(setup.status, 200);
  owner.cookie = setup.cookie;
  const state = await read(owner);
  owner.id = state.body.actor.id;
  return setup;
}
async function fixture(t: TestContext) {
  const db = database(t);
  await setupOwner();
  const memberships: (Member & Identity)[] = [
    { ...clerk, roles: ['clerk'], active: true },
    { ...secondClerk, roles: ['clerk'], active: false },
    { ...manager, roles: ['manager'], active: true },
    { ...supervisor, roles: ['supervisor'], team: 'tea_pluckers', active: true },
  ];
  const encoded = db.sqlite.prepare('SELECT password_hash FROM auth_users LIMIT 1').get()!.password_hash;
  for (const membership of memberships) {
    const { id, email, name, roles, active, team } = membership;
    db.seed('members', email, { email, name, roles, active, team });
    db.sqlite.prepare('INSERT INTO auth_users (id, email, name, password_hash) VALUES (?, ?, ?, ?)').run(id, email, name, encoded);
    const token = randomBytes(32).toString('base64url');
    db.sqlite.prepare('INSERT INTO auth_sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)').run(createHash('sha256').update('idle-v1:' + token).digest('hex'), id, Date.now() + 300_000);
    [clerk, secondClerk, manager, supervisor].find(identity => identity.id === id)!.cookie = `horte_session=${token}`;
  }
  db.seed('people', 'manager-person', { id: 'manager-person', workerNo: 'S-001', name: 'Cash Custodian', kind: 'staff', team: 'tea_casuals', staffRole: 'manager', active: true });
  return db;
}
function switchTestClerk(db: Awaited<ReturnType<typeof fixture>>, next: Identity) {
  // Simulate a handover without advancing the revision under test.
  for (const who of [clerk,secondClerk]) db.sqlite.prepare("UPDATE estate_records SET data_json=? WHERE collection='members' AND record_id=?")
    .run(JSON.stringify({email:who.email,name:who.name,roles:['clerk'],active:who===next}),who.email);
}
test('feed and its single approved supplier expense survive reopening together', async t => {
  const db = await fixture(t);
  const date = (await read(clerk)).body.actor.today!;
  const payload = { date, kind: 'purchase', supplier: 'Mill', reference: 'F-4',
    lines: [{ group: 'poultry', product: 'Chick mash', unit: 'bag', quantity: 2, kgPerBag: 25, price: 85000 }] };
  const result = await save(clerk, { type: 'feed.save', payload }, db.revision());
  assert.equal(result.status, 200);
  const { id, version } = result.body.state.feedEntries![0];
  const approve = { type: 'feed.approve', payload: { id, expectedVersion: version } };
  assert.equal((await save(manager, approve, db.revision())).status, 200);
  assert.equal((await save(manager, approve, db.revision())).status, 400);
  db.seed('livestockEntries','chicks',{id:'chicks',date,status:'approved',kind:'register',product:'birds',
    profile:{code:'C1',species:'birds',stage:'chick',count:50,name:''},quantity:50});
  const planned = await save(manager, {type:'feed.plan',payload:{stage:'chick',effectiveFrom:date,grams:25,
    product:'Chick mash',sessions:['morning']}},db.revision());
  assert.equal(planned.status,200,planned.body.error);
  const feeding = await save(clerk, { type: 'feed.save', payload: { kind: 'feeding', batchId:'chicks', date, session: 'morning',
    lines: [{ group: 'poultry', product: 'Chick mash', unit: 'kg', quantity: 1.25 }] } }, db.revision());
  assert.equal(feeding.status, 200);
  const issue = feeding.body.state.feedEntries!.find(e => e.kind === 'feeding')!;
  assert.equal((await save(manager, { type: 'feed.approve', payload: { id: issue.id, expectedVersion: issue.version } }, db.revision())).status, 200);
  closeDatabase(db.directory);
  const state = (await read(owner)).body.state;
  const entry = state.feedEntries!.find(e => e.id === id)!;
  assert.equal(state.feedEntries!.find(e => e.id === issue.id)?.status, 'approved');
  assert.equal(state.feedEntries!.find(e => e.id === issue.id)?.session, 'morning');
  assert.equal(state.feedPlans![0].grams,25);
  assert.equal(state.feedEntries!.find(e => e.id === issue.id)?.expectedKg,1.25);
  assert.equal(entry.reviewedBy, manager.id);
  assert.equal(entry.lines[0].kg, 50);
  assert.deepEqual(state.expenses.filter(e => e.id === entry.expenseId).map(e => e.amount), [170000]);
});
test('livestock recovery, rejected receipt and director reversal persist across a database restart', async t => {
  const db = await fixture(t);
  const date = (await read(clerk)).body.actor.today!;
  async function write(actor: Identity, type: string, payload: Record<string,unknown>) {
    const result = await save(actor,{type,payload},db.revision());
    assert.equal(result.status,200);
    return result.body.state.livestockEntries!.at(-1)?.id;
  }
  await write(manager,'livestock.price',{product:'milk',effectiveFrom:date,unitPrice:2000});
  const opening = await write(clerk,'livestock.record',{date,kind:'opening',product:'milk',quantity:10});
  await write(manager,'livestock.review',{id:opening,decision:'approve'});
  const payment = {date,method:'cash',managerEmail:manager.email};
  const saleId = await write(clerk,'livestock.record',{...payment,kind:'sale',product:'milk',quantity:3,buyer:'Shop',
    buyerPhone:'0700000001',buyerAddress:'Market Road, Fort Portal',amount:4000,reference:'RC1'});
  await write(manager,'livestock.review',{id:saleId,decision:'approve'});
  const id = await write(clerk,'livestock.record',{...payment,kind:'payment',amount:2000,saleId,reference:'RC2'});
  assert.equal(custodyIssues((await read(owner)).body.state).funds.length,0);
  await write(owner,'member.save',{email:manager.email,roles:['manager'],active:false});
  assert.notEqual((await read(manager)).status,200);
  assert.equal(custodyIssues((await read(owner)).body.state).funds.length,1);
  await write(owner,'livestock.resolve',{id,decision:'reject',note:'RC2 was never collected'});
  await write(owner,'livestock.recover',{holderId:manager.id,amount:4000,method:'cash',reference:'HD1',note:'Signed recovery receipt'});
  const reverse = await write(clerk,'livestock.record',{kind:'reversal',saleId,stockVerified:true,directorRefund:4000,reference:'RF1',note:'Goods returned'});
  await write(owner,'livestock.receive',{id:reverse,decision:'approve'});
  closeDatabase(db.directory);
  const state = (await read(owner)).body.state;
  const totals = livestockSummary(state.livestockEntries);
  const storedSale = state.livestockEntries!.find(e=>e.id===saleId)!;
  assert.equal(storedSale.buyerPhone,'0700000001');
  assert.equal(storedSale.buyerAddress,'Market Road, Fort Portal');
  assert.deepEqual([totals.stock.milk,totals.held,totals.handedOver,totals.sold,totals.due],[10,0,0,0,0]);
  assert.equal(state.livestockEntries!.find(e=>e.id===id)?.status,'rejected');
  assert.equal(state.livestockEntries!.find(e=>e.id===reverse)?.saleId,saleId);
  assert.equal(state.audit.filter(e=>['livestock.resolve','livestock.recover','livestock.receive'].includes(e.action)).length,3);
});

test('manager prices survive reopening and apply to clerk sales without trusting the submitted price', async t => {
  const db = await fixture(t);
  const date = (await read(clerk)).body.actor.today!;
  const price = { type: 'livestock.price', payload: { product: 'milk', effectiveFrom: date, unitPrice: 2300 } };
  assert.notEqual((await save(clerk, price, db.revision())).status, 200);
  assert.equal((await save(manager, price, db.revision())).status, 200);
  const opening = await save(clerk, { type: 'livestock.record', payload: { date, kind: 'opening', product: 'milk', quantity: 10 } }, db.revision());
  const id = opening.body.state.livestockEntries![0].id;
  assert.equal((await save(manager, { type: 'livestock.review', payload: { id, decision: 'approve' } }, db.revision())).status, 200);
  closeDatabase(db.directory);
  const reopened = (await read(owner)).body;
  const prices = reopened.state.livestockPrices!;
  assert.equal(prices[0].unitPrice, 2300);
  const payload = { date, kind: 'sale', product: 'milk', quantity: 2.5, buyer: 'Shop', priceId: prices[0].id,
    buyerPhone:'0700000001',buyerAddress:'Market Road, Fort Portal' };
  assert.equal((await save(clerk, { type: 'livestock.record', payload: { ...payload, unitPrice: 2000 } }, reopened.revision)).status, 400);
  const result = await save(clerk, { type: 'livestock.record', payload }, reopened.revision);
  assert.equal(result.status, 200);
  const sale = result.body.state.livestockEntries!.find(e => e.kind === 'sale')!;
  assert.equal(sale.priceId, prices[0].id);
  assert.equal(sale.total, 5750);
  assert.equal(sale.receiptSerial,1);
  const revision = result.body.revision;
  const action = {type:'livestock.record',payload:{...payload,quantity:1,receiptSerial:1}};
  const operationId = crypto.randomUUID();
  assert.equal((await save(clerk,action,revision,operationId)).status,200);
  assert.equal((await save(clerk,action,revision,operationId)).body.replayed,true);
  assert.equal((await save(clerk,action,revision)).status,409);
  assert.equal((await save(clerk,action,revision+1)).status,200);
  closeDatabase(db.directory);
  const persisted = (await read(owner)).body.state.livestockEntries!.filter(e=>e.kind==='sale');
  assert.deepEqual(persisted.map(s=>s.receiptSerial).sort(),[1,2,3]);
});
test('one laying batch retains separate daily collection intervals across a restart', async t => {
  const db = await fixture(t);
  const date = (await read(clerk)).body.actor.today!;
  const record = (payload: Record<string, unknown>) =>
    save(clerk, { type: 'livestock.record', payload: { date, ...payload } }, db.revision());
  const approval = (id: string) => save(manager, { type: 'livestock.review', payload: { id, decision: 'approve' } }, db.revision());
  const batch = await record({ kind: 'register', product: 'birds', code: 'L-1', stage: 'layer', count: 60, source: 'opening' });
  const animalId = batch.body.state.livestockEntries![0].id;
  assert.equal((await approval(animalId)).status, 200);
  const eggs = { kind: 'production', product: 'eggs', animalId, quantity: 12 };
  for (const session of ['morning', 'afternoon', 'evening']) {
    const result = await record({ ...eggs, session });
    assert.equal(result.status, 200);
    assert.equal((await approval(result.body.state.livestockEntries!.find(e => e.session === session)!.id)).status, 200);
  }
  assert.equal((await record({ ...eggs, session: 'afternoon' })).status, 400);
  closeDatabase(db.directory);
  const entries = (await read(owner)).body.state.livestockEntries!.filter(e => e.animalId === animalId && e.status === 'approved');
  assert.deepEqual(entries.map(e => e.session).sort(), ['afternoon', 'evening', 'morning']);
  assert.equal(entries.reduce((n,e) => n + e.quantity!, 0), 36);
});
test('livestock approvals survive reopening and stay out of supervisor responses', async t => {
  const db = await fixture(t);
  const date = (await read(clerk)).body.actor.today!;
  const payload = { date, kind: 'register', product: 'cattle', code: 'UG-25', name: 'Bella', stage: 'milking', count: 1, source: 'opening' };
  const response = await save(clerk, { type: 'livestock.record', payload }, db.revision());
  assert.equal(response.status, 200);
  const id = response.body.state.livestockEntries![0].id;
  const review = { type: 'livestock.review', payload: { id, decision: 'approve' } };
  assert.equal((await save(manager, review, db.revision())).status, 200);
  assert.equal((await save(manager, review, db.revision())).status, 400);
  const milk = { date, kind:'production', product:'milk', animalId:id, session:'morning', quantity:4.5 };
  assert.equal((await save(clerk, { type:'livestock.record', payload:milk }, db.revision())).status, 200);
  assert.equal((await save(clerk, { type:'livestock.record', payload:milk }, db.revision())).status, 400);
  closeDatabase(db.directory);
  const saved = (await read(owner)).body.state.livestockEntries!;
  assert.equal(saved.find(e => e.id === id)?.reviewedBy, manager.id);
  assert.equal(saved.find(e => e.animalId === id)?.quantity, 4.5);
  assert.equal((await read(supervisor)).status,401);
});
test('only the manager saves a working week and book supervisors have no access', async t => {
  const db = await fixture(t);
  const weekStart = addDays(mondayOf((await read(manager)).body.actor.today!), 7);
  const days = ['work', 'holiday', 'work', 'work', 'closed', 'closed'];
  const action = { type: 'calendar.save', payload: { weekStart, days } };
  assert.equal((await save(clerk, action, db.revision())).status, 400);
  assert.equal((await save(manager, action, db.revision())).status, 200);
  const week = getWeek((await read(clerk)).body.state, weekStart);
  assert.deepEqual(week.calendar?.days, days);
  assert.equal((await read(manager)).body.state.audit[0].action, 'calendar.save');
  assert.equal((await save(manager, rate(), db.revision())).status, 200);
  assert.equal((await read(supervisor)).status,401);
});

test('director adds active manager and clerk staff records independently of sign-in roles', async t => {
  const db = await fixture(t);
  const initial = (await read(owner)).body.state;
  const add = (workerNo: string, staffRole: string) => ({
    type: 'person.save', payload: { workerNo, name: 'New ' + staffRole, staffRole, kind: 'staff', team: 'coffee' },
  });
  for (const actor of [clerk, manager, supervisor]) {
    assert.equal((await save(actor, add('S-801', 'Manager'), db.revision())).status, actor === supervisor ? 401 : 400);
  }
  assert.equal((await save(owner, add('S-801', 'Manager'), db.revision())).status, 200);
  assert.equal((await save(owner, add('S-802', 'Clerk'), db.revision())).status, 200);
  const state = (await read(clerk)).body.state;
  const activeManager = state.people.find(p => p.workerNo === 'S-801')!;
  const activeClerk = state.people.find(p => p.workerNo === 'S-802')!;
  assert.deepEqual([activeManager.staffRole, activeManager.active, activeClerk.staffRole, activeClerk.active], ['manager', true, 'clerk', true]);
  assert.deepEqual(state.members, initial.members);
  const movement = cash();
  movement.payload.managerId = activeClerk.id;
  assert.equal((await save(clerk, movement, db.revision())).status, 400);
  movement.payload.managerId = activeManager.id;
  assert.equal((await save(clerk, movement, db.revision())).status, 200);
  const edit = (active: boolean) => save(owner, { type: 'person.save', payload: { ...activeManager, active } }, db.revision());
  assert.equal((await edit(false)).status, 200);
  assert.equal((await save(clerk, movement, db.revision())).status, 400);
  assert.equal((await edit(true)).status, 200);
  const after = (await read(manager)).body.state;
  assert.equal(after.people.filter(p => p.id === activeManager.id && p.active).length, 1);
  assert.equal(after.cash[0].managerId, activeManager.id);
});

test('a noted director transfer is acknowledged and persists without a requisition', async t => {
  const db = await fixture(t);
  const weekStart = '2020-01-06';
  const payload = { weekStart, direct: true, managerEmail: manager.email, amount: 28000, wages: 8000,
    phone: '0771234567', network: 'MTN', reference: 'DIR-123', sentAt: '2020-01-10T11:00', note: 'Field costs and wage advance' };
  const action = {type: 'transfer.send', payload};
  assert.equal((await save(owner, { ...action, payload: { ...payload, note: '' } }, db.revision())).status, 400);
  assert.equal((await save(clerk, action, db.revision())).status, 400);
  const post = await save(owner, action, db.revision());
  assert.equal(post.status, 200);
  assert.equal((await save(owner, action, db.revision())).status, 400);
  const week = getWeek((await read(manager)).body.state, weekStart);
  assert.equal(week.requisition, undefined);
  const transfer = week.transfers![0];
  assert.equal(transfer.note, payload.note);
  const ack = {type:'transfer.acknowledge',payload:{weekStart,transferId:transfer.id,amount:payload.amount}};
  assert.equal((await save(manager, ack, db.revision())).status, 200);
  closeDatabase(db.directory);
  const saved = getWeek((await read(owner)).body.state,weekStart).transfers![0];
  assert.equal(saved.confirmation?.by, manager.id);
  assert.equal(saved.confirmation?.wages, 8000);
  assert.equal(saved.requestId, undefined);
});

test('Mobile Money proof, director send, manager acknowledgement and linked clerk withdrawal persist exactly once', async t => {
  const db = await fixture(t);
  const weekStart = '2020-01-06', time = '2020-01-10T06:00:00Z';
  const source = emptyState();
  const snapshot = previewRequisition(source, weekStart, addDays(weekStart, 4), [], {}, new Date(time)).snapshot;
  const expense = { id: 'funded-transport', date: weekStart, crop: 'tea', category: 'transport', asset: 'Truck',
    supplier: 'Transporter', description: 'Tea transport', amount: 10000, paid: 0, reference: 'INV-1',
    approvedAt: time, approvedBy: manager.id };
  db.seed('expenses', expense.id, expense);
  const req = { ...snapshot, id: 'release', submittedAt: time, submittedBy: clerk.id, submittedByName: clerk.name,
    approvedAt: time, approvedBy: manager.id, directorSubmittedAt: time, directorSubmittedBy: manager.id, directorSubmittedByName: manager.name,
    total: 30000, wages: 20000, wageRequest: 20000, expenseTotal: 10000, expenses: [{ expense, requested: 10000 }] };
  db.seed('weeks', weekStart, { ...getWeek(source, weekStart), requisition: req });
  const form = new FormData();
  form.set('file', new File(['%PDF-1.4 test transfer'], 'money.pdf', { type: 'application/pdf' }));
  const upload = () => filePOST(new Request('https://horte.test/api/files', { method: 'POST', headers: { Origin: 'https://horte.test', Cookie: owner.cookie! }, body: form }));
  assert.equal((await upload()).status, 403);
  form.set('purpose', 'transfer');
  const attachmentId = (await result<{id:string}>(await upload())).body.id;
  assert.ok(attachmentId);
  const payload = { weekStart, requestId: req.id, amount: 30000, wages: 20000, phone: '0771234567', network: 'MTN', reference: 'TX123', sentAt: '2020-01-10T11:00', attachmentId };
  const send = { type: 'transfer.send', payload };
  assert.equal((await save(owner, { type: send.type, payload: { ...payload, attachmentId: 'bad' } }, db.revision())).status, 400);
  assert.equal((await save(manager, send, db.revision())).status, 400);
  const op = crypto.randomUUID(), rev = db.revision();
  assert.equal((await save(owner, send, rev, op)).status, 200);
  assert.equal((await save(owner, send, rev, op)).body.replayed, true);
  const received = getWeek((await read(manager)).body.state, weekStart).transfers!;
  assert.equal(received.length, 1);
  assert.equal(received[0].attachmentId, attachmentId);
  const transferId = received[0].id;
  assert.equal((await read(supervisor)).status,401);
  const ack = { type: 'transfer.acknowledge', payload: { weekStart, transferId, amount: 30000 } };
  assert.equal((await save(owner, ack, db.revision())).status, 400);
  assert.equal((await save(clerk, ack, db.revision())).status, 400);
  assert.equal((await save(manager, ack, db.revision())).status, 200);
  const confirmed = (await read(owner)).body.state;
  assert.equal(getWeek(confirmed, weekStart).transfers![0].confirmation?.by, manager.id);
  assert.equal(confirmed.cash.length, 0);
  const withdraw = { type: 'transfer.withdraw', payload: { weekStart, transferId, managerId: 'manager-person', date: '2020-01-11', amount: 20000, reference: 'WD101' } };
  const withdrawalId = crypto.randomUUID(), previous = db.revision();
  assert.equal((await save(clerk, withdraw, previous, withdrawalId)).status, 200);
  assert.equal((await save(clerk, withdraw, previous, withdrawalId)).body.replayed, true);
  const after = (await read(owner)).body.state;
  assert.equal(after.cash.length, 1);
  assert.equal(after.cash[0].amount, 20000);
  assert.equal(after.cash[0].transferId, transferId);
  assert.equal(after.audit.filter(a => a.action.startsWith('transfer.')).length, 3);
  assert.deepEqual(getWeek(after, weekStart).requisition, req);
});

function assertOneCashSave(db: TestDatabase, amount = 50_000) {
  assert.equal(db.revision(), 1);
  assert.equal(db.rowCount('audit_log'), 1);
  assert.equal(db.rowCount('estate_records', 'audit'), 1);
  assert.equal(db.rowCount('estate_records', 'cash'), 1);
  assert.equal(db.records<{ amount: number }>('cash')[0].amount, amount);
}

test('fresh local setup requires an explicit password and grants the owner only configured roles', async t => {
  const db = database(t);
  const before = await result<AuthResponse>(await authGET(request(null)));
  assert.deepEqual(before.body, { setupRequired: true, user: null });
  assert.equal((await read(null)).status, 401);
  assert.equal(db.rowCount('estate_state'), 0);
  const short = await authPOST(request(null, { action: 'setup', name: owner.name, email: owner.email, password: 'short' }));
  assert.equal(short.status, 400);
  const setup = await setupOwner();
  assert.match(setup.headers.get('set-cookie')!, /HttpOnly/);
  assert.match(setup.headers.get('set-cookie')!, /SameSite=Strict/);
  assert.match(setup.headers.get('set-cookie')!, /Secure/);
  const state = await read(owner);
  assert.equal(state.status, 200);
  assert.deepEqual(state.body.actor.roles, ['director']);
  assert.equal(state.body.actor.isOwner, true);
  assert.equal(state.body.revision, 0);
  assert.equal(state.body.state.people.length, 0);
  assert.equal(state.body.state.rates.length, 3);
  assert.equal(db.rowCount('auth_users'), 1);
  const stored = db.sqlite.prepare('SELECT password_hash FROM auth_users').get()!;
  assert.match(String(stored.password_hash), /^scrypt\$32768\$8\$1\$/);
  assert.equal(String(stored.password_hash).includes(PASSWORD), false);
  const token = owner.cookie!.split('=')[1];
  assert.notEqual(db.sqlite.prepare('SELECT token_hash FROM auth_sessions').get()!.token_hash, token);
  const duplicate = await authPOST(request(null, { action: 'setup', name: 'Second Owner', email: 'second@horte.test', password: PASSWORD }));
  assert.equal(duplicate.status, 409);
  assert.equal(db.rowCount('estate_records', 'members'), 1);
});

test('missing sessions and forged hosted-platform headers cannot authenticate or bootstrap', async t => {
  const db = database(t);
  const forged = { 'oai-authenticated-user-id': 'forged-owner', 'oai-authenticated-user-email': owner.email, 'oai-authenticated-user-full-name': owner.name };
  assert.equal((await GET(request(null, undefined, forged))).status, 401);
  assert.equal((await save(null, cash(), 0)).status, 401);
  assert.equal(db.rowCount('estate_state'), 0);
  await setupOwner();
  assert.equal((await GET(request(null, undefined, forged))).status, 401);
  assert.equal((await GET(request(null, undefined, { Cookie: 'horte_session=' + 'A'.repeat(43) }))).status, 401);
  assert.equal((await GET(request(null, undefined, { Cookie: owner.cookie + '; ' + owner.cookie }))).status, 401);
  assert.equal(db.rowCount('estate_state'), 1);
});

test('concurrent setup requests atomically create exactly one owner and one login', { timeout: 10_000 }, async t => {
  const db = database(t);
  const results = await Promise.all([
    authPOST(request(null, { action: 'setup', name: 'First Owner', email: 'first@horte.test', password: PASSWORD })),
    authPOST(request(null, { action: 'setup', name: 'Second Owner', email: 'second@horte.test', password: PASSWORD })),
  ]);
  assert.deepEqual(results.map(response => response.status).sort(), [200, 409]);
  assert.equal(db.rowCount('estate_state'), 1);
  assert.equal(db.rowCount('estate_records', 'members'), 1);
  assert.equal(db.rowCount('auth_users'), 1);
  assert.equal(db.rowCount('auth_sessions'), 1);
});

test('five idle minutes expire local access, including after automatic reads', async t => {
  database(t);
  const start = Date.now();
  let now = start;
  t.mock.method(Date, 'now', () => now);
  const setup = await setupOwner();
  assert.match(setup.headers.get('set-cookie')!, /Max-Age=300/);
  const session = setup.headers.get('x-horte-session');
  assert.ok(session);
  const activity = () => authPOST(request(owner, {action:'activity', session, elapsed:1000}));
  now += 120_000;
  assert.equal((await read(owner)).headers.get('x-horte-remaining-ms'), '180000');
  assert.equal((await authPOST(request(owner, {action:'activity',session:'wrong'}))).status,401);
  const fresh = await activity();
  assert.equal(fresh.headers.get('x-horte-remaining-ms'),'299000');
  now += 298_999;
  assert.equal((await read(owner)).status,200);
  now++;
  assert.equal((await read(owner)).status,401);
  assert.equal((await activity()).status,401);
  assert.equal((await save(owner,rate(),0)).status,401);
});

test('login uses password credentials, expires sessions and invalidates the logged-out cookie', async t => {
  const db = database(t);
  await setupOwner();
  const oldCookie = owner.cookie;
  assert.equal((await authPOST(request(owner, { action: 'logout' }))).status, 200);
  assert.equal((await read(owner)).status, 401);
  assert.equal(db.rowCount('auth_sessions'), 0);
  const bad = await authPOST(request(null, { action: 'login', email: owner.email, password: 'incorrect-password' }));
  assert.equal(bad.status, 401);
  const signedIn = await result<AuthResponse>(await authPOST(request(null, { action: 'login', email: owner.email.toUpperCase(), password: PASSWORD })));
  assert.equal(signedIn.status, 200);
  assert.notEqual(signedIn.cookie, oldCookie);
  owner.cookie = signedIn.cookie;
  const profile = await result<AuthResponse>(await authGET(request(owner)));
  assert.equal(profile.body.setupRequired, false);
  assert.equal(profile.body.user?.email, owner.email);
  assert.equal((await read(owner)).status, 200);
  db.sqlite.prepare('UPDATE auth_sessions SET expires_at = 0').run();
  assert.equal((await read(owner)).status, 401);
});

test('repeated incorrect passwords trigger persisted login throttling', async t => {
  database(t);
  await setupOwner();
  for (let i = 0; i < 5; i += 1) assert.equal((await authPOST(request(null, { action: 'login', email: owner.email, password: 'incorrect-password' }))).status, 401);
  const locked = await authPOST(request(null, { action: 'login', email: owner.email, password: PASSWORD }));
  assert.equal(locked.status, 429);
});

test('directors create/reset logins only for active members, without changing roles, and revoke old sessions', async t => {
  const db = database(t);
  await setupOwner();
  const memberAction: Action = { type: 'member.save', payload: { email: clerk.email, name: clerk.name, roles: ['clerk'], active: true } };
  assert.equal((await save(owner, memberAction, 0)).status, 200);
  const accounts = await result<{ accounts: { email: string; name: string; hasLogin: boolean }[] }>(await accountsGET(request(owner)));
  assert.equal(accounts.body.accounts.find(account => account.email === clerk.email)?.hasLogin, false);
  assert.equal((await accountsPOST(request(owner, { email: 'unknown@horte.test', password: PASSWORD }))).status, 400);
  assert.equal((await accountsPOST(request(owner, { email: clerk.email, password: PASSWORD, roles: ['director'] }))).status, 200);
  const firstLogin = await result<AuthResponse>(await authPOST(request(null, { action: 'login', email: clerk.email, password: PASSWORD })));
  assert.equal(firstLogin.status, 200);
  clerk.cookie = firstLogin.cookie;
  assert.deepEqual((await read(clerk)).body.actor.roles, ['clerk']);
  assert.equal((await accountsGET(request(clerk))).status, 403);
  assert.equal((await accountsPOST(request(clerk, { email: owner.email, password: 'changed-by-clerk' }))).status, 403);
  assert.equal((await accountsPOST(request(owner, { email: clerk.email, password: 'replacement-password' }))).status, 200);
  assert.equal((await read(clerk)).status, 401, 'Resetting a password revokes the previous login cookie.');
  assert.equal((await authPOST(request(null, { action: 'login', email: clerk.email, password: PASSWORD }))).status, 401);
  const replacement = await result<AuthResponse>(await authPOST(request(null, { action: 'login', email: clerk.email, password: 'replacement-password' })));
  assert.equal(replacement.status, 200);
  clerk.cookie = replacement.cookie;
  assert.deepEqual((await read(clerk)).body.actor.roles, ['clerk']);
  assert.equal(db.revision(), 1, 'Credential resets do not overwrite membership or estate records.');
  const audit = JSON.stringify(db.sqlite.prepare('SELECT * FROM audit_log').all());
  assert.equal(audit.includes(PASSWORD), false);
  assert.equal(audit.includes('replacement-password'), false);
});

test('deactivating membership immediately blocks its existing session and excludes it from login setup', async t => {
  await fixture(t);
  assert.equal((await read(clerk)).status, 200);
  assert.equal((await save(owner, { type: 'member.save', payload: { email: clerk.email, name: clerk.name, roles: ['clerk'], active: false } }, 0)).status, 200);
  assert.equal((await read(clerk)).status, 401);
  assert.equal((await authPOST(request(null, { action: 'login', email: clerk.email, password: PASSWORD }))).status, 401);
  assert.equal((await accountsPOST(request(owner, { email: clerk.email, password: PASSWORD }))).status, 400);
  const accounts = await result<{ accounts: { email: string }[] }>(await accountsGET(request(owner)));
  assert.equal(accounts.body.accounts.some(account => account.email === clerk.email), false);
});

test('own password change verifies the old password, revokes old sessions and issues a fresh current cookie', async t => {
  database(t);
  await setupOwner();
  const oldCookie = owner.cookie;
  assert.equal((await authPOST(request(owner, { action: 'changePassword', currentPassword: 'wrong-password', password: 'new-owner-password' }))).status, 401);
  const changed = await result<AuthResponse>(await authPOST(request(owner, { action: 'changePassword', currentPassword: PASSWORD, password: 'new-owner-password' })));
  assert.equal(changed.status, 200);
  assert.notEqual(changed.cookie, oldCookie);
  assert.equal((await read(owner)).status, 401);
  owner.cookie = changed.cookie;
  assert.equal((await read(owner)).status, 200);
  assert.equal((await authPOST(request(null, { action: 'login', email: owner.email, password: PASSWORD }))).status, 401);
  assert.equal((await authPOST(request(null, { action: 'login', email: owner.email, password: 'new-owner-password' }))).status, 200);
});

test('estate data and authenticated sessions survive closing and reopening the local database', async t => {
  const db = await fixture(t);
  assert.equal((await save(clerk, cash(), 0)).status, 200);
  assert.equal(existsSync(join(db.directory, 'horte.sqlite')), true);
  assert.equal(existsSync(join(db.directory, 'uploads')), true);
  closeDatabase(db.directory);
  const reopened = await read(clerk);
  assert.equal(reopened.status, 200);
  assert.equal(reopened.body.revision, 1);
  assert.equal(reopened.body.state.cash.length, 1);
  assert.equal(reopened.body.state.cash[0].amount, 50_000);
  assert.equal(getDatabase().sqlite.prepare('SELECT COUNT(*) AS count FROM schema_migrations').get()!.count, 4);
  assert.equal(getDatabase().sqlite.prepare('SELECT COUNT(*) AS count FROM auth_users').get()!.count, 5);
});

test('expense evidence, audit history and records survive an isolated local backup and restore', async t => {
  const db = await fixture(t);
  const date = (await read(clerk)).body.actor.today!;
  const form = new FormData();
  form.set('file', new File(['%PDF-1.4 local evidence'], 'evidence.pdf', {type:'application/pdf'}));
  const uploaded = await result<{id:string}>(await filePOST(new Request('https://horte.test/api/files', {
    method:'POST', headers:{Origin:'https://horte.test', Cookie:clerk.cookie!}, body:form,
  })));
  assert.equal(uploaded.status,200);
  const attachmentId = uploaded.body.id;
  const payload = {date,crop:'shared',category:'fuel',asset:'Tractor',supplier:'Supplier',description:'Diesel invoice',amount:50000,reference:'INV-01',attachmentId};
  for (const type of ['expense.save','receipt.save']) {
    const bad = await save(clerk,{type,payload:{...payload,attachmentId:'missing'}},0);
    assert.equal(bad.status,400);
    assert.match(bad.body.error!,/evidence/);
  }
  const action = {type:'expense.save',payload};
  const operationId = crypto.randomUUID();
  assert.equal((await save(clerk,action,0,operationId,{actorId:manager.id})).status,403);
  assert.equal((await save(clerk,action,0,operationId,{actorId:clerk.id})).status,200);
  assert.equal((await save(clerk,action,0,operationId)).body.replayed,true);
  const sandbox = mkdtempSync(join(tmpdir(),'horte-backup-test-'));
  t.after(()=>rmSync(sandbox,{recursive:true,force:true}));
  const backup = (url='') => spawnSync(process.execPath,[join(process.cwd(),'scripts','backup.mjs')],{
    cwd:sandbox, encoding:'utf8',env:{...process.env,HORTE_DATA_DIR:db.directory,HORTE_DATABASE_URL:url,NETLIFY:'false'},
  });
  assert.match(backup('test-hosted').stderr,/backup:online/);
  const completed = backup();
  assert.equal(completed.status,0,completed.stderr);
  const root = join(sandbox,'backups');
  const [name] = readdirSync(root);
  assert.ok(!name.endsWith('.partial'));
  const target = join(sandbox,'restored');
  cpSync(join(root,name,'data'),target,{recursive:true});
  const restored = new DatabaseSync(join(target,'horte.sqlite'),{readOnly:true});
  try {
    assert.equal(restored.prepare('SELECT revision FROM estate_state').get()?.revision,1);
    assert.equal(restored.prepare('SELECT id FROM audit_log').get()?.id,operationId);
    assert.equal(restored.prepare('SELECT * FROM auth_sessions').get(),undefined);
    assert.ok(db.rowCount('auth_sessions')>0);
    const row = restored.prepare("SELECT data_json FROM estate_records WHERE collection='expenses'").get();
    assert.equal(JSON.parse(String(row?.data_json)).attachmentId,attachmentId);
    assert.equal(readFileSync(join(target,'uploads',attachmentId),'utf8'),'%PDF-1.4 local evidence');
  } finally { restored.close(); }
  writeFileSync(join(db.directory,'uploads',attachmentId),'truncated');
  assert.equal((await fileGET(request(manager),{params:Promise.resolve({id:attachmentId})})).status,404);
  assert.equal((await save(clerk,action,1)).status,400);
  assert.match(backup().stderr,/incomplete evidence/);
  assert.deepEqual(readdirSync(root).filter(n=>!n.endsWith('.partial')),[name]);
});

test('local attachments are persisted privately and require permitted session roles', async t => {
  const db = await fixture(t);
  const form = new FormData();
  form.set('file', new File(['%PDF-1.4 test receipt'], 'factory receipt.pdf', { type: 'application/pdf' }));
  const uploaded = await result<{ id: string; filename: string }>(await filePOST(new Request('https://horte.test/api/files', { method: 'POST', headers: { Origin: 'https://horte.test', Cookie: clerk.cookie! }, body: form })));
  assert.equal(uploaded.status, 200);
  assert.equal(existsSync(join(db.directory, 'uploads', uploaded.body.id)), true);
  const context = { params: Promise.resolve({ id: uploaded.body.id }) };
  assert.equal((await fileGET(request(null), context)).status, 401);
  assert.equal((await fileGET(request(supervisor), context)).status, 401);
  const downloaded = await fileGET(request(manager), context);
  assert.equal(downloaded.status, 200);
  assert.equal(downloaded.headers.get('cache-control'), 'private, no-store');
  assert.match(downloaded.headers.get('content-security-policy')!, /sandbox/);
  assert.equal(await downloaded.text(), '%PDF-1.4 test receipt');
  const blocked = await filePOST(new Request('https://horte.test/api/files', { method: 'POST', headers: { Origin: 'https://horte.test', Cookie: supervisor.cookie! }, body: form }));
  assert.equal(blocked.status, 401);
});

test('stored roles control writes and request-supplied actors cannot elevate permissions', async t => {
  const db = await fixture(t);
  for (const [identity, action] of [[clerk, rate()], [manager, cash()], [supervisor, rate()]] as const) {
    const denied = await save(identity, action, 0, crypto.randomUUID(), { actor: { ...identity, roles: ['director', 'manager', 'clerk'] }, roles: ['manager', 'clerk'] });
    assert.equal(denied.status, identity === supervisor ? 401 : 400);
    if (identity !== supervisor) assert.match(denied.body.error!, /role does not permit/);
  }
  assert.equal(db.revision(), 0);
  assert.equal(db.rowCount('audit_log'), 0);
  assert.equal(db.rowCount('estate_records', 'cash'), 0);
  assert.equal(db.rowCount('estate_records', 'rates'), 3);
  assert.equal((await save(manager, rate(), 0)).status, 200);
  assert.equal((await save(clerk, cash(), 1)).status, 200);
  assert.equal(db.revision(), 2);
  assert.equal(db.rowCount('estate_records', 'rates'), 4);
  assert.equal(db.rowCount('estate_records', 'cash'), 1);
});

test('legacy supervisor sessions are denied, and ambiguous old clerk seats require owner review', async t => {
  const db = await fixture(t);
  assert.equal((await read(supervisor)).status,401);
  assert.equal((await authPOST(request(null,{action:'login',email:supervisor.email,password:PASSWORD}))).status,401);
  db.sqlite.prepare("UPDATE estate_records SET data_json=json_set(data_json,'$.active',json('true')) WHERE collection='members' AND record_id=?").run(secondClerk.email);
  for (const who of [clerk,secondClerk]) assert.equal((await read(who)).status,401);
  const suspend = {type:'member.save',payload:{email:secondClerk.email,active:false,roles:['clerk']}};
  assert.equal((await save(owner,suspend,db.revision())).status,200);
  assert.equal((await read(clerk)).status,200);
  assert.equal((await read(secondClerk)).status,401);
});

test('cross-origin mutations are rejected before any estate write', async t => {
  const db = await fixture(t);
  const response = await POST(request(clerk, { operationId: crypto.randomUUID(), revision: 0, action: cash() }, { Origin: 'https://other.test' }));
  assert.equal(response.status, 403);
  assert.equal(db.revision(), 0);
  assert.equal(db.rowCount('audit_log'), 0);
});

test('origin checks use the incoming localhost, IPv4, LAN or IPv6 Host when Next reconstructs its URL', () => {
  for (const host of ['localhost:3137', '127.0.0.1:3137', '192.168.1.35:3137', '[::1]:3137']) {
    assert.doesNotThrow(() => checkOrigin(new Request('http://localhost:3137/api/state', { headers: { Host: host, Origin: `http://${host}` } })));
    assert.doesNotThrow(() => checkOrigin(new Request('http://0.0.0.0:3137/api/state', { headers: { Host: host, Origin: `http://${host}` } })));
  }
  assert.doesNotThrow(() => checkOrigin(new Request('https://localhost/api/state', { headers: { Host: 'estate.example', Origin: 'https://estate.example' } })));
  assert.doesNotThrow(() => checkOrigin(new Request('https://horte.test/api/state', { headers: { Origin: 'https://horte.test' } })), 'Synthetic requests without Host retain their URL fallback.');
});

test('origin checks still reject another host, port, protocol, cross-site metadata and malformed Host', () => {
  for (const origin of ['http://localhost:3137', 'https://127.0.0.1:3137', 'http://127.0.0.1:3138', 'https://outside.example', 'null']) {
    assert.throws(() => checkOrigin(new Request('http://localhost:3137/api/state', { headers: { Host: '127.0.0.1:3137', Origin: origin } })), /must come from/);
  }
  assert.throws(() => checkOrigin(new Request('http://localhost:3137/api/state', { headers: { Host: '127.0.0.1:3137', Origin: 'http://127.0.0.1:3137', 'Sec-Fetch-Site': 'cross-site' } })), /must come from/);
  assert.throws(() => checkOrigin(new Request('http://localhost:3137/api/state', { headers: { Host: '127.0.0.1:3137', Origin: 'https://outside.example', 'X-Forwarded-Host': 'outside.example', 'X-Forwarded-Proto': 'https' } })), /must come from/);
  for (const host of ['127.0.0.1:3137, outside.example', 'outside.example@127.0.0.1:3137', '127.0.0.1:3137/path', '127.0.0.1:bad-port']) {
    assert.throws(() => checkOrigin(new Request('http://localhost:3137/api/state', { headers: { Host: host, Origin: 'http://127.0.0.1:3137' } })), /must come from/);
  }
});

test('authenticated writes through the incoming LAN Host preserve exact-origin enforcement', async t => {
  const db = await fixture(t);
  const make = (origin: string) => new Request('http://localhost:3137/api/state', {
    method: 'POST',
    headers: { Host: '192.168.1.35:3137', Origin: origin, Cookie: clerk.cookie!, 'Content-Type': 'application/json' },
    body: JSON.stringify({ operationId: crypto.randomUUID(), revision: 0, action: cash() }),
  });
  assert.equal((await POST(make('http://outside.example:3137'))).status, 403);
  assert.equal(db.revision(), 0);
  assert.equal((await POST(make('http://192.168.1.35:3137'))).status, 200);
  assertOneCashSave(db);
});

test('same operation retry is idempotent across reordered payload keys and returns fresh state', async t => {
  const db = await fixture(t);
  const operationId = crypto.randomUUID();
  const action = cash();
  const first = await save(clerk, action, 0, operationId);
  assert.equal(first.status, 200);
  assertOneCashSave(db);
  const retry = await save(clerk, { ...action, payload: Object.fromEntries(Object.entries(action.payload).reverse()) }, 0, operationId);
  assert.equal(retry.status, 200);
  assert.equal(retry.body.replayed, true);
  assertOneCashSave(db);
  assert.equal(retry.body.state.cash[0].id, first.body.state.cash[0].id);

  const duplicate = await save(clerk, action, 1, crypto.randomUUID());
  assert.equal(duplicate.status, 400);
  assert.match(duplicate.body.error || '', /already recorded/);
  assertOneCashSave(db);

  assert.equal((await save(manager, rate(), 1)).status, 200);
  const laterRetry = await save(clerk, action, 0, operationId);
  assert.equal(laterRetry.status, 200);
  assert.equal(laterRetry.body.revision, 2);
  assert.equal(laterRetry.body.state.rates.length, 4, 'A replay must include other writes committed since the original request.');
  assert.equal(db.rowCount('estate_records', 'cash'), 1);
  assert.equal(db.rowCount('audit_log'), 2);
});

test('an operation ID cannot be reused for a different payload, action or authenticated actor', async t => {
  const db = await fixture(t);
  const operationId = crypto.randomUUID();
  assert.equal((await save(clerk, cash(), 0, operationId)).status, 200);
  const attempts = [
    await save(clerk, cash(90_000), 0, operationId),
    await save(clerk, { type: 'expense.save', payload: cash().payload }, 0, operationId),
    await save(manager, cash(), 0, operationId),
  ];
  for (const attempt of attempts) {
    assert.equal(attempt.status, 409);
    assert.match(attempt.body.error!, /another operation/);
  }
  assertOneCashSave(db);
});

test('two concurrent same-ID requests succeed with exactly one cash record and one audit operation', { timeout: 5_000 }, async t => {
  const db = await fixture(t);
  const operationId = crypto.randomUUID();
  db.synchronizeNextReplayLookups();
  const responses = await Promise.all([save(clerk, cash(), 0, operationId), save(clerk, cash(), 0, operationId)]);
  assert.deepEqual(responses.map(response => response.status), [200, 200]);
  assert.deepEqual(db.casChanges, [1, 0], 'Both requests must reach the CAS; the losing attempt must write no entity.');
  assertOneCashSave(db);
  for (const response of responses) {
    assert.equal(response.body.revision, 1);
    assert.equal(response.body.state.cash.length, 1);
    assert.equal(response.body.state.cash[0].id, db.records<{ id: string }>('cash')[0].id);
  }
});

test('a stale different-ID request is rejected without overwriting a committed cash record', async t => {
  const db = await fixture(t);
  assert.equal((await save(clerk, cash(), 0)).status, 200);
  const stale = await save(clerk, cash(90_000), 0);
  assert.equal(stale.status, 409);
  assert.match(stale.body.error!, /saved while you were editing/);
  assertOneCashSave(db);
});

test('concurrent distinct operations at the same revision commit only one complete transaction', { timeout: 5_000 }, async t => {
  const db = await fixture(t);
  db.synchronizeNextReplayLookups();
  const responses = await Promise.all([save(clerk, cash(30_000), 0), save(clerk, cash(70_000), 0)]);
  assert.deepEqual(responses.map(response => response.status).sort(), [200, 409]);
  assert.deepEqual(db.casChanges, [1, 0]);
  const successful = responses.find(response => response.status === 200)!;
  assertOneCashSave(db, successful.body.state.cash[0].amount);
  const operation = db.sqlite.prepare('SELECT actor_id, before_json, after_json FROM audit_log').get()!;
  assert.equal(operation.actor_id, successful.body.actor.id);
  const before = JSON.parse(String(operation.before_json)) as { collection: string; data: unknown }[];
  const after = JSON.parse(String(operation.after_json)) as { collection: string; data: unknown }[];
  assert.deepEqual(before.map(entry => entry.collection).sort(), ['audit', 'cash']);
  assert.equal(before.every(entry => entry.data === null), true);
  assert.deepEqual(after.map(entry => entry.collection).sort(), ['audit', 'cash']);
});

test('same-ID concurrent requests with different payloads cannot both be accepted', { timeout: 5_000 }, async t => {
  const db = await fixture(t);
  const operationId = crypto.randomUUID();
  db.synchronizeNextReplayLookups();
  const responses = await Promise.all([save(clerk, cash(30_000), 0, operationId), save(clerk, cash(70_000), 0, operationId)]);
  assert.deepEqual(responses.map(response => response.status).sort(), [200, 409]);
  assert.deepEqual(db.casChanges, [1, 0]);
  const successful = responses.find(response => response.status === 200)!;
  assertOneCashSave(db, successful.body.state.cash[0].amount);
  assert.match(responses.find(response => response.status === 409)!.body.error!, /another operation/);
});

test('an entity write failure rolls back the revision, cash and both audit representations', async t => {
  const db = await fixture(t);
  db.sqlite.exec("CREATE TRIGGER reject_cash_write BEFORE INSERT ON estate_records WHEN NEW.collection = 'cash' BEGIN SELECT RAISE(ABORT, 'Injected cash write failure'); END;");
  const failed = await save(clerk, cash(), 0);
  assert.equal(failed.status, 400);
  assert.match(failed.body.error!, /Injected cash write failure/);
  assert.equal(db.revision(), 0);
  assert.equal(db.rowCount('estate_records', 'cash'), 0);
  assert.equal(db.rowCount('estate_records', 'audit'), 0);
  assert.equal(db.rowCount('audit_log'), 0);
  db.sqlite.exec('DROP TRIGGER reject_cash_write');
  assert.equal((await save(clerk, cash(), 0)).status, 200);
  assertOneCashSave(db);
});


test('weekly register migration preserves legacy records and introduces dated baseline rates exactly once', t => {
  const directory = mkdtempSync(join(tmpdir(), 'horte-upgrade-test-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const legacy = new DatabaseSync(join(directory, 'horte.sqlite'));
  legacy.exec('CREATE TABLE schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)');
  for (const name of ['0000_estate.sql', '0001_local_auth.sql']) {
    legacy.exec(readFileSync(join(process.cwd(),'drizzle',name),'utf8'));
    legacy.prepare('INSERT INTO schema_migrations (name) VALUES (?)').run(name);
  }
  const person = JSON.stringify({id:'old-person',workerNo:'TEA-001',name:'Earlier worker',kind:'casual',team:'tea_casuals',active:true});
  const rate = JSON.stringify({id:'old-rate',team:'tea_casuals',amount:8000,effectiveFrom:'2020-01-06',reason:'Historical rate',createdAt:'2020-01-06T00:00:00Z',createdBy:'Manager'});
  legacy.prepare('INSERT INTO estate_records VALUES (?, ?, ?)').run('people','old-person',person);
  legacy.prepare('INSERT INTO estate_records VALUES (?, ?, ?)').run('rates','old-rate',rate);
  legacy.close();
  const migrated = new LocalDatabase(directory);
  try {
    assert.equal(migrated.sqlite.prepare("SELECT data_json FROM estate_records WHERE collection='people' AND record_id='old-person'").get()?.data_json,person);
    assert.equal(migrated.sqlite.prepare("SELECT data_json FROM estate_records WHERE collection='rates' AND record_id='old-rate'").get()?.data_json,rate);
    const start = String(migrated.sqlite.prepare('SELECT weekly_casual_start FROM estate_policy').get()?.weekly_casual_start);
    assert.equal(new Date(`${start}T12:00:00Z`).getUTCDay(),1);
    const state = emptyState();
    state.rates = migrated.sqlite.prepare("SELECT data_json FROM estate_records WHERE collection='rates'").all().map(r=>JSON.parse(String(r.data_json)));
    assert.equal(rateFor(state,'tea_casuals','2020-01-06')?.amount,8000);
    assert.equal(rateFor(state,'tea_casuals',start)?.amount,5000);
    assert.equal(rateFor(state,'coffee',start)?.amount,5000);
    assert.equal(rateFor(state,'hass',start)?.amount,5000);
    assert.equal(state.rates.length,4);
  } finally { migrated.close(); }
  const reopened = new LocalDatabase(directory);
  try { assert.equal(reopened.sqlite.prepare("SELECT COUNT(*) AS count FROM estate_records WHERE collection='rates'").get()?.count,4); } finally { reopened.close(); }
});

test('weekly plucker migration retains an in-progress legacy week and its original records', t=>{
  const directory=mkdtempSync(join(tmpdir(),'horte-plucker-upgrade-'));
  t.after(()=>rmSync(directory,{recursive:true,force:true}));
  const db=new DatabaseSync(join(directory,'horte.sqlite'));
  db.exec('CREATE TABLE schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)');
  for(const name of ['0000_estate.sql','0001_local_auth.sql','0002_weekly_casual_register.sql']){
    db.exec(readFileSync(join(process.cwd(),'drizzle',name),'utf8'));db.prepare('INSERT INTO schema_migrations(name) VALUES (?)').run(name);
  }
  const monday=String(db.prepare("SELECT date('now','+3 hours','-6 days','weekday 1') AS d").get()?.d);
  const nextMonday=String(db.prepare("SELECT date(?,'+7 days') AS d").get(monday)?.d);
  const oldPerson=JSON.stringify({id:'old-plucker',workerNo:'TP-001',name:'Legacy plucker',kind:'casual',team:'tea_pluckers',active:true});
  const oldWeight=JSON.stringify({id:'old-weight',workerId:'old-plucker',date:monday,kg:42.5,round:'AM',block:'Tea',source:'Book'});
  db.prepare('INSERT INTO estate_records VALUES (?,?,?)').run('people','old-plucker',oldPerson);
  db.prepare('INSERT INTO estate_records VALUES (?,?,?)').run('weighings','old-weight',oldWeight);
  db.close();
  const upgraded=new LocalDatabase(directory);
  try{
    assert.equal(upgraded.sqlite.prepare('SELECT weekly_plucker_start FROM estate_policy').get()?.weekly_plucker_start,nextMonday);
    assert.equal(upgraded.sqlite.prepare("SELECT data_json FROM estate_records WHERE record_id='old-plucker'").get()?.data_json,oldPerson);
    assert.equal(upgraded.sqlite.prepare("SELECT data_json FROM estate_records WHERE record_id='old-weight'").get()?.data_json,oldWeight);
    assert.equal(upgraded.sqlite.prepare("SELECT COUNT(*) AS n FROM estate_records WHERE collection='rates'").get()?.n,3);
  }finally{upgraded.close();}
  const again=new LocalDatabase(directory);try{assert.equal(again.sqlite.prepare('SELECT weekly_plucker_start FROM estate_policy').get()?.weekly_plucker_start,nextMonday)}finally{again.close()}
});

test('weekly duplicate confirmation and manager spelling audit survive a database restart',async t=>{
  const db=await fixture(t);
  const initial=await read(clerk);
  const weekStart=pluckerRecruitmentWeek(initial.body.state);
  const action={type:'plucker.recruit',payload:{weekStart,names:['Test Workr']}};
  const added=await save(clerk,action,initial.body.revision);
  assert.equal(added.status,200,added.body.error);
  const person=added.body.state.people.find(p=>p.name==='Test Workr')!;
  const duplicate=await save(clerk,action,added.body.revision);
  assert.equal(duplicate.status,400);
  assert.match(duplicate.body.error!,/Possible duplicate/);
  const other=await save(clerk,{...action,payload:{...action.payload,confirmedDistinct:true}},added.body.revision);
  assert.equal(other.status,200,other.body.error);
  const fix={type:'plucker.rename',payload:{personId:person.id,originalName:person.name,name:'Test Worker',reason:'Verified against book'}};
  assert.equal((await save(clerk,fix,other.body.revision)).status,400);
  const approved=await save(manager,fix,other.body.revision);
  assert.equal(approved.status,200,approved.body.error);
  closeDatabase(db.directory);
  const state=(await read(manager)).body.state;
  assert.deepEqual(state.people.find(p=>p.id===person.id),{...person,name:'Test Worker'});
  assert.equal(state.people.filter(p=>p.name==='Test Workr').length,1);
  assert.equal(JSON.parse(state.audit.at(-1)!.detail).context.reason,fix.payload.reason);
});

test('clerk can recruit weekly PLC workers and persist daily kilograms through authenticated API',async t=>{
  const db=await fixture(t);
  const initial=await read(clerk);
  const today=initial.body.actor.today!;
  const week=pluckerRecruitmentWeek(initial.body.state);
  const firstWork=pluckerFirstWorkDate(initial.body.state);
  const recruited=await save(clerk,{type:'plucker.recruit',payload:{weekStart:week,names:['API plucker'],recruitedOn:firstWork}},0);
  assert.equal(recruited.status,200);
  const person=recruited.body.state.people.find(p=>p.workerNo==='PLC-001')!;
  assert.ok(person);
  assert.equal(person.recruitmentWeek,week);assert.equal(person.recruitedOn,firstWork);
  if(firstWork>today){
    assert.equal(recruited.body.state.weighings.length,0);
    closeDatabase(db.directory);
    const reopened=await read(clerk);assert.ok(reopened.body.state.people.some(p=>p.id===person.id));
    return;
  }
  const action={type:'plucker.saveDay',payload:{weekStart:week,date:today,entries:[{personId:person.id,kg:52.25}],source:'Book p. 1'}};
  const saved=await save(clerk,action,recruited.body.revision);
  assert.equal(saved.status,200);assert.equal(saved.body.state.weighings[0].kg,52.25);
  closeDatabase(db.directory);
  const reopened=await read(clerk);
  assert.equal(reopened.body.state.weighings[0].kg,52.25);
  assert.equal(reopened.body.state.attendance.find(a=>a.personId===person.id)?.status,'present');
});

test('recruitment API rejects direct identity edits and only director can create staff', async t=>{
  const db=await fixture(t);
  const initial=await read(clerk);
  const today=initial.body.actor.today!;
  const week=String(db.sqlite.prepare("SELECT date(?,'-6 days','weekday 1') AS d").get(today)?.d);
  const old={id:'protected-recruit',workerNo:'CF-001',name:'Protected Worker',kind:'casual',team:'coffee',active:true,recruitmentWeek:week,recruitmentSequence:1,recruitedOn:week};
  db.seed('people',old.id,old);
  const before=db.revision();
  const renamed=await save(clerk,{type:'casual.rename',payload:{personId:old.id,name:'Other worker'}},before);
  assert.equal(renamed.status,400);assert.match(renamed.body.error||'',/locked after creation/);
  const altered=await save(clerk,{type:'person.save',payload:{...old,team:'hass'}},before);
  assert.equal(altered.status,400);
  const manual=await save(clerk,{type:'person.save',payload:{workerNo:'TEA-999',name:'Manual',team:'tea_casuals',kind:'casual',active:true}},before);
  assert.equal(manual.status,400);assert.match(manual.body.error||'',/role does not permit/);
  assert.equal(db.revision(),before);
  const staffDenied=await save(clerk,{type:'person.save',payload:{workerNo:'S-999',name:'Estate Supervisor',team:'coffee',kind:'staff',staffRole:'supervisor',active:true}},before);
  assert.equal(staffDenied.status,400);
  const staff=await save(owner,{type:'person.save',payload:{workerNo:'S-999',name:'Estate Supervisor',team:'coffee',kind:'staff',staffRole:'supervisor',active:true}},before);
  assert.equal(staff.status,200);
  const result=await read(clerk);
  assert.equal(result.body.state.people.find(p=>p.id===old.id)?.name,old.name);
  assert.equal(result.body.state.people.find(p=>p.id===old.id)?.team,old.team);
  assert.ok(result.body.state.people.some(p=>p.workerNo==='S-999'&&p.kind==='staff'));
});


test('authenticated clerk recruits for the actual working week despite a deferred migration',async t=>{
  const db=await fixture(t);
  const initial=await read(clerk);
  const today=initial.body.actor.today!, current=mondayOf(today), sunday=today===addDays(current,6), expected=sunday?addDays(current,7):current, wrong=addDays(expected,7);
  db.sqlite.prepare('UPDATE estate_policy SET weekly_plucker_start=? WHERE id=?').run(wrong,'horte');
  const rejected=await save(clerk,{type:'plucker.recruit',payload:{weekStart:wrong,names:['Wrong week']}},0);
  assert.equal(rejected.status,400);assert.equal(db.revision(),0);
  const accepted=await save(clerk,{type:'plucker.recruit',payload:{weekStart:expected,names:['Current API worker']}},0);
  assert.equal(accepted.status,200);
  const person=accepted.body.state.people.find(p=>p.name==='Current API worker')!;
  assert.equal(person.workerNo,'PLC-001');assert.equal(person.recruitedOn,sunday?expected:today);assert.equal(person.recruitmentWeek,expected);
  const forged=await save(clerk,{type:'plucker.recruit',payload:{weekStart:expected,names:['Forged date'],recruitedOn:addDays(today,-1)}},accepted.body.revision);
  assert.equal(forged.status,400);assert.match(forged.body.error||'',/Backdating/);
  if(!sunday){const saved=await save(clerk,{type:'plucker.saveDay',payload:{weekStart:expected,date:today,entries:[{personId:person.id,kg:48.25}],source:'Book'}},accepted.body.revision);assert.equal(saved.status,200);assert.equal(saved.body.state.weighings.find(w=>w.workerId===person.id)?.kg,48.25);}
  closeDatabase(db.directory);const reopened=await read(clerk);
  assert.ok(reopened.body.state.people.some(p=>p.id===person.id));
  if(!sunday)assert.equal(reopened.body.state.weighings.find(w=>w.workerId===person.id)?.kg,48.25);
});

test('authenticated recruitment correction is manager-only and persists the original audit date',async t=>{
  const db=await fixture(t);const initial=await read(clerk),today=initial.body.actor.today!,week=mondayOf(today);
  if(today===addDays(week,6)){t.skip('Sunday is an off day; deterministic domain tests cover the correction.');return;}
  const future=addDays(week,7),p={id:'forwarded-api-worker',workerNo:'PLC-001',name:'Previously forwarded',kind:'casual',team:'tea_pluckers',active:true,recruitmentWeek:future,recruitmentSequence:1,recruitedOn:future};
  db.seed('people',p.id,p);db.seed('audit','original-recruitment',{id:'original-recruitment',actor:clerk.name,actorId:clerk.id,action:'plucker.recruit',at:new Date().toISOString(),detail:JSON.stringify({before:null,after:[p]})});
  const action={type:'plucker.correctWeek',payload:{personId:p.id,reason:'Earlier bug assigned wrong week'}};
  const before=db.revision(),denied=await save(clerk,action,before);assert.equal(denied.status,400);assert.match(denied.body.error||'',/role does not permit/);
  const corrected=await save(manager,action,before);assert.equal(corrected.status,200);const person=corrected.body.state.people.find(x=>x.id===p.id)!;
  assert.equal(person.recruitmentWeek,week);assert.equal(person.recruitedOn,today);assert.equal(person.name,p.name);assert.equal(corrected.body.state.weighings.length,0);
  const stored=JSON.parse(corrected.body.state.audit.at(-1)!.detail);assert.equal(stored.before.recruitmentWeek,future);assert.equal(stored.context.reason,action.payload.reason);
  closeDatabase(db.directory);const reopened=await read(clerk);assert.equal(reopened.body.state.people.find(x=>x.id===p.id)?.recruitmentWeek,week);
});


test('daily report and automatic delivery persist atomically, and the manager receives a read-only snapshot',async t=>{
  const db=await fixture(t);const initial=await read(clerk);const today=initial.body.actor.today!,week=pluckerRecruitmentWeek(initial.body.state);
  if(pluckerFirstWorkDate(initial.body.state)>today){t.skip('Sunday; deterministic domain tests cover every working day.');return;}
  const recruited=await save(clerk,{type:'plucker.recruit',payload:{weekStart:week,names:['Report A','Report B']}},initial.body.revision);assert.equal(recruited.status,200);
  const [a,b]=recruited.body.state.people.filter(p=>p.workerNo.startsWith('PLC-')).sort((x,y)=>x.workerNo.localeCompare(y.workerNo));const action={type:'plucker.createReport',payload:{weekStart:week,date:today,entries:[{personId:a.id,kg:62.5},{personId:b.id,kg:0}],source:'Test book'}};
  const denied=await save(manager,action,recruited.body.revision);assert.equal(denied.status,400);
  const incomplete=await save(clerk,{...action,payload:{...action.payload,entries:action.payload.entries.slice(0,1)}},recruited.body.revision);assert.equal(incomplete.status,400);assert.equal(db.rowCount('estate_records','deliveries'),0);
  const operationId=crypto.randomUUID();const submitted=await save(clerk,action,recruited.body.revision,operationId);assert.equal(submitted.status,200);assert.equal(db.rowCount('estate_records','dailyPluckingReports'),1);assert.equal(db.rowCount('estate_records','deliveries'),1);
  const replay=await save(clerk,action,recruited.body.revision,operationId);assert.equal(replay.status,200);assert.equal(db.rowCount('estate_records','deliveries'),1);
  closeDatabase(db.directory);const viewed=await read(manager);assert.equal(viewed.status,200);const report=viewed.body.state.dailyPluckingReports![0];assert.equal(report.totalKg,62.5);assert.equal(report.rows.length,2);assert.equal(viewed.body.state.deliveries[0].id,report.deliveryId);assert.equal(viewed.body.state.deliveries[0].date,today);
  const locked=await save(clerk,{type:'plucker.saveDay',payload:{weekStart:week,date:today,entries:[{personId:a.id,kg:70}]}},viewed.body.revision);assert.equal(locked.status,400);assert.match(locked.body.error||'',/final and locked/);
});


test('approved requisition PDF is protected by authenticated manager role, not a hidden button',async t=>{
  const db=await fixture(t),weekStart='2020-01-06';
  const source=emptyState(); const snapshot=previewRequisition(source,weekStart,addDays(weekStart,4),[],{},new Date('2020-01-10T06:00:00Z')).snapshot;
  const req={...snapshot,id:'requisition-test',submittedAt:'2020-01-10T06:00:00Z',submittedBy:clerk.id,submittedByName:clerk.name};
  db.seed('weeks',weekStart,{...getWeek(source,weekStart),requisition:req});
  const download=async(identity:Identity|null)=>requisitionGET(new Request(`https://horte.test/api/requisition?week=${weekStart}`,{headers:identity?.cookie?{Cookie:identity.cookie}:{}}));
  assert.equal((await download(null)).status,401);
  assert.equal((await download(clerk)).status,403);
  assert.equal((await download(supervisor)).status,401);
  assert.equal((await download(manager)).status,404);
  const current=await read(manager);const approval=await save(manager,{type:'requisition.approve',payload:{weekStart,id:req.id}},current.body.revision);
  assert.equal(approval.status,200,JSON.stringify(approval.body));
  assert.equal((await download(manager)).status,404,'director submission is a separate step');
  const sent=await save(manager,{type:'requisition.sendDirector',payload:{weekStart,id:req.id}},approval.body.revision);
  assert.equal(sent.status,200,JSON.stringify(sent.body));
  assert.equal((await download(clerk)).status,403);
  // The owner initially has all three roles for setup. A director-only role
  // must not be able to fetch the manager-only file.
  const member=db.records<Member>('members').find(m=>m.email===owner.email);
  if(member)db.sqlite.prepare("UPDATE estate_records SET data_json=? WHERE collection='members' AND record_id=?").run(JSON.stringify({...member,roles:['director']}),owner.email);
  assert.equal((await download(owner)).status,403);
  const pdf=await download(manager);assert.equal(pdf.status,200);assert.equal(pdf.headers.get('content-type'),'application/pdf');assert.match(pdf.headers.get('content-disposition')||'',/attachment.*HORTE-Pay-Requisition/);assert.match(pdf.headers.get('cache-control')||'',/no-store/);const buffer=Buffer.from(await pdf.arrayBuffer());assert.equal(buffer.subarray(0,8).toString(),'%PDF-1.4');assert.ok(buffer.length>10000);
});

test('a short week request is rebuilt by the API and visible only after manager release', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-14T06:50:00+03:00') });
  const db = await fixture(t);
  const weekStart = '2026-12-14', paymentDate = '2026-12-15';
  db.seed('rates', 'test-leaf', { id: 'test-leaf', team: 'tea_pluckers', amount: 300, effectiveFrom: weekStart, createdAt: '2026-12-12' });
  db.seed('people', 'plucker', { id: 'plucker', name: 'Test', workerNo: 'PLC-001', active: true, kind: 'casual', team: 'tea_pluckers', recruitmentWeek: weekStart });
  db.seed('expenses', 'fuel', { id: 'fuel', date: weekStart, supplier: 'Supplier', category: 'fuel', amount: 5000, paid: 2000, approvedAt: new Date().toISOString() });
  const payload = { weekStart, paymentDate, requestLeafKg: 12, paymentLeafKg: 20, total: 1, expenses: [], expenseIds: [] };
  const submitted = await save(clerk, { type: 'requisition.submit', payload }, db.revision());
  assert.equal(submitted.status, 200, submitted.body.error);
  const req = getWeek(submitted.body.state, weekStart).requisition!;
  assert.equal(req.total, 12600);
  assert.equal(req.expenses[0].requested, 3000);
  assert.equal(getWeek((await read(owner)).body.state, weekStart).requisition, undefined);
  const review = { weekStart, id: req.id };
  const approved = await save(manager, { type: 'requisition.approve', payload: review }, db.revision());
  assert.equal(approved.status, 200, approved.body.error);
  assert.equal(getWeek((await read(owner)).body.state, weekStart).requisition, undefined);
  const sent = await save(manager, { type: 'requisition.sendDirector', payload: review }, db.revision());
  assert.equal(sent.status, 200, sent.body.error);
  const released = getWeek((await read(owner)).body.state, weekStart).requisition!;
  assert.equal(released.paymentDate, paymentDate);
  assert.equal(released.total, 12600);
  assert.equal(db.rowCount('estate_records', 'weighings'), 0);
  assert.equal(db.rowCount('estate_records', 'attendance'), 0);
});

test('director does not receive a requisition in authenticated API until the manager submits it',async t=>{
 const db=await fixture(t);
 const today=(await read(clerk)).body.actor.today!;
 const weekStart=mondayOf(today);
 const cutoff=today>addDays(weekStart,5)?addDays(weekStart,5):today;
 const source=emptyState();
 const snapshot=previewRequisition(source,weekStart,cutoff,[],{},new Date(`${today}T12:00:00+03:00`)).snapshot;
 const req={...snapshot,id:'privately-held-requisition',submittedAt:new Date().toISOString(),submittedBy:clerk.id,submittedByName:clerk.name};
 db.seed('weeks',weekStart,{...getWeek(source,weekStart),requisition:req});
 let directorView=await read(owner);
 assert.equal(directorView.status,200);
 assert.equal(directorView.body.state.weeks.find(week=>week.weekStart===weekStart)?.requisition,undefined);
 let managerView=await read(manager);
 assert.equal(managerView.body.state.weeks.find(week=>week.weekStart===weekStart)?.requisition?.id,req.id);
 const approved=await save(manager,{type:'requisition.approve',payload:{weekStart,id:req.id}},managerView.body.revision);
 assert.equal(approved.status,200,approved.body.error);
 directorView=await read(owner);
 assert.equal(directorView.body.state.weeks.find(week=>week.weekStart===weekStart)?.requisition,undefined);
 assert.ok(!directorView.body.state.audit.some(event=>event.action==='requisition.approve'));
 const released=await save(manager,{type:'requisition.sendDirector',payload:{weekStart,id:req.id}},approved.body.revision);
 assert.equal(released.status,200,released.body.error);
 directorView=await read(owner);
 assert.equal(directorView.body.state.weeks.find(week=>week.weekStart===weekStart)?.requisition?.id,req.id);
 const attempted=await save(owner,{type:'requisition.return',payload:{weekStart,id:req.id,reason:'Not a director action'}},directorView.body.revision);
 assert.equal(attempted.status,400);
});

test('crop invoice, stock and payment checks survive a database restart', async t => {
  const db = await fixture(t);
  const date = mondayOf((await read(clerk)).body.actor.today!);
  const invoice = {date,crop:'coffee',buyer:'Coffee shop',product:'Cherry',quantity:10,unit:'kg',price:4000,reference:'C-10'};
  const harvest = {date,crop:'coffee',block:'Block 1',grade:'Cherry',quantity:10,unit:'kg'};
  assert.equal((await save(clerk,{type:'production.save',payload:harvest},0)).status,400);
  const pending = await save(clerk,{type:'coffee.save',payload:{...harvest,kind:'harvest',item:'Cherry',reference:'B1'}},0);
  const {id,version}=pending.body.state.coffeeEntries![0];
  assert.equal((await save(manager,{type:'coffee.approve',payload:{id,version}},1)).status,200);
  const priced=await save(manager,{type:'coffee.price',payload:{product:'Cherry',unit:'kg',effectiveFrom:date,price:4000}},2);
  const details={...invoice,managerEmail:manager.email,buyerPhone:'0700000001',buyerAddress:'Town',
    priceId:priced.body.state.coffeePrices![0].id,amount:20000,method:'mobile',paymentReference:'MOMO-01'};
  const created = await save(clerk,{type:'sale.save',payload:details},3);
  assert.equal(created.status,200,created.body.error);
  const payment = {id:created.body.state.sales[0].id,date,amount:20000,managerEmail:manager.email,method:'mobile'};
  const review=(id:string,rev:number)=>save(manager,{type:'sale.review',payload:{id,decision:'approve'}},rev);
  closeDatabase(db.directory);
  const restored = (await read(owner)).body.state;
  assert.equal(restored.sales[0].received,0);
  assert.equal(restored.sales[0].originalDate,date);
  assert.equal(restored.coffeePrices![0].id,details.priceId);
  const approved=await review(restored.coffeeTransactions![0].id,4);
  assert.equal(approved.body.state.sales[0].received,20000);
  const repeated = await save(clerk,{type:'sale.collect',payload:{...payment,reference:'momo 01'}},5);
  assert.equal(repeated.status,400);
  assert.match(repeated.body.error || '',/reference/);
  const oversold = await save(clerk,{type:'sale.save',payload:{...details,reference:'C-11'}},5);
  assert.equal(oversold.status,400);
  assert.match(oversold.body.error || '',/Insufficient stock/);
  const pendingPay = await save(clerk,{type:'sale.collect',payload:{...payment,reference:'MOMO-02'}},5);
  const settled=await review(pendingPay.body.state.coffeeTransactions!.at(-1)!.id,6);
  assert.equal(settled.body.state.sales[0].received,40000);
  const transfer=await save(manager,{type:'livestock.handover',payload:{fund:'coffee',date,method:'mobile',amount:40000,reference:'HAND-01'}},7);
  assert.equal(transfer.status,200,transfer.body.error);
  const confirm=await save(owner,{type:'livestock.receive',payload:{fund:'coffee',id:transfer.body.state.coffeeTransactions!.at(-1)!.id,decision:'approve'}},8);
  assert.equal(confirm.body.state.coffeeTransactions!.at(-1)!.status,'approved');
});

test('authenticated expense approvals lock the exact version and separate recording from review',async t=>{
 const db=await fixture(t),initial=await read(clerk),date=initial.body.actor.today!;
 const payload={date,crop:'shared',category:'fuel',asset:'Tractor',supplier:'Supplier',description:'Diesel invoice',amount:50000,reference:'INV-01'};
 for(const actor of [manager,supervisor,owner]){const denied=await save(actor,{type:'expense.save',payload},0);assert.equal(denied.status,actor===supervisor?401:400);}
 const created=await save(clerk,{type:'expense.save',payload:{...payload,approvedAt:'forged',approvedBy:manager.id}},0);assert.equal(created.status,200);const first=created.body.state.expenses[0];assert.equal(first.approvedAt,undefined);assert.equal(first.recordedBy,clerk.id);
 const pendingPay=await save(clerk,{type:'expense.pay',payload:{id:first.id,amount:1,reference:'Attempt'}},1);assert.equal(pendingPay.status,400);assert.match(pendingPay.body.error||'',/manager must approve/);
 const deniedEdit=await save(manager,{type:'expense.save',payload:{...payload,id:first.id,expectedVersion:first.version,amount:1}},1);assert.equal(deniedEdit.status,400);
  switchTestClerk(db, secondClerk);
 const edit=await save(secondClerk,{type:'expense.save',payload:{...payload,id:first.id,expectedVersion:first.version,amount:60000}},1);assert.equal(edit.status,200);const updated=edit.body.state.expenses[0];assert.equal(updated.updatedBy,secondClerk.id);assert.equal(updated.recordedBy,clerk.id);
  switchTestClerk(db, clerk);
 const oldApproval=await save(manager,{type:'expense.approve',payload:{id:first.id,expectedVersion:first.version}},2);assert.equal(oldApproval.status,400);assert.match(oldApproval.body.error||'',/changed since review/);
 const approval={type:'expense.approve',payload:{id:first.id,expectedVersion:updated.version}};
 for(const actor of [clerk,secondClerk,supervisor])assert.equal((await save(actor,approval,2)).status,actor===clerk?400:401);
 assert.equal(db.revision(),2);
 const accepted=await save(manager,approval,2);assert.equal(accepted.status,200);assert.equal(accepted.body.state.expenses[0].approvedBy,manager.id);assert.equal(accepted.body.state.expenses[0].amount,60000);
 assert.equal((await save(manager,approval,3)).status,400);
 assert.equal((await save(clerk,{type:'expense.save',payload:{...payload,id:first.id,expectedVersion:updated.version,amount:1}},3)).status,400);
 const paid=await save(clerk,{type:'expense.pay',payload:{id:first.id,amount:10000,reference:'Payment voucher'}},3);assert.equal(paid.status,200);assert.equal(paid.body.state.expenses[0].paid,10000);
 closeDatabase(db.directory);const reopened=await read(manager);assert.equal(reopened.body.state.expenses[0].amount,60000);assert.equal(reopened.body.state.expenses[0].approvedBy,manager.id);assert.equal(reopened.body.state.expenses[0].paid,10000);assert.equal(reopened.body.revision,4);
 const duplicate = await save(clerk,{type:'expense.pay',payload:{id:first.id,amount:10000,reference:'PAYMENT-VOUCHER'}},4);
 assert.equal(duplicate.status,400);
 assert.match(duplicate.body.error || '', /already recorded/);
 const afterDuplicate = await read(manager);
 assert.equal(afterDuplicate.body.revision,4);
 assert.equal(afterDuplicate.body.state.expenses[0].paid,10000);
 const audit=reopened.body.state.audit.find(a=>a.action==='expense.approve');assert.ok(audit);assert.equal(audit.actorId,manager.id);assert.equal(JSON.parse(audit.detail).after.amount,60000);
});

test('manager wage corrections reject zero and repeated rates and preserve the recorded name after restart', async t => {
  const db=await fixture(t);
  const change=(amount:number,reason='Book rate')=>({type:'rate.save',payload:{team:'coffee',effectiveFrom:'2026-12-14',amount,reason}});
  for (const amount of [0,0.001]) assert.equal((await save(manager,change(amount),db.revision())).status,400);
  const rev=db.revision(), operation=crypto.randomUUID();
  assert.equal((await save(manager,change(5000),rev,operation)).status,200);
  assert.equal((await save(manager,change(5000),rev,operation)).body.replayed,true);
  assert.equal((await save(manager,change(6000,'Corrected'),db.revision())).status,200);
  assert.equal((await save(manager,change(6000,'Duplicate'),db.revision())).status,400);
  closeDatabase(db.directory);
  const state=(await read(owner)).body.state;
  const stored=state.rates.filter(r=>r.team==='coffee'&&r.effectiveFrom==='2026-12-14');
  assert.deepEqual(stored.map(r=>r.amount),[5000,6000]);
  assert.equal(stored[1].createdByName,manager.name);
  assert.equal(stored[1].createdBy,manager.id);
  assert.equal(rateFor(state,'coffee','2026-12-14')?.amount,6000);
  assert.equal(state.audit.filter(e=>e.action==='rate.save').length,2);
});

test('reserved wage returns require independent confirmation and survive a restart exactly once', async t => {
  const db = await fixture(t);
  const weekStart = '2020-01-06';
  const row = {workerId:'worker', name:'Farm worker', workerNo:'C1', team:'coffee', unit:'day', daily:[],
    quantity:5, gross:25000, missingDays:0, missingRates:0};
  db.seed('weeks',weekStart,{...getWeek(emptyState(),weekStart),final:{
    id:'payroll',approvedAt:'2020-01-11T15:00:00Z',approvedBy:manager.id,rows:[row],total:25000}});
  assert.equal((await save(clerk,cash(25000),db.revision())).status,200);
  const payload={weekStart,date:'2020-01-11',managerId:'manager-person',type:'return',amount:10000,reference:'Handover-4'};
  assert.equal((await save(clerk,{type:'cash.save',payload},db.revision())).status,400);
  const result=await save(clerk,{type:'cash.save',payload:{...payload,requestReview:true,reason:'Unclaimed wages'}},db.revision());
  assert.equal(result.status,200);
  assert.equal(result.body.state.cash.length,1);
  const id=getWeek(result.body.state,weekStart).returnRequests![0].movement.id;
  const approve={type:'cash.reviewReturn',payload:{weekStart,id,decision:'approve',note:'Signed receipt. Director to return wages on collection.'}};
  assert.equal((await save(clerk,approve,db.revision())).status,400);
  assert.equal((await save(manager,approve,db.revision())).status,200);
  assert.equal((await save(manager,approve,db.revision())).status,400);
  closeDatabase(db.directory);
  const reopened=(await read(owner)).body.state;
  assert.equal(reopened.cash.filter(m=>m.type==='return').length,1);
  assert.equal(getWeek(reopened,weekStart).returnRequests![0].review?.by,manager.id);
  assert.equal(reopened.audit.filter(e=>e.action==='cash.reviewReturn').length,1);
});

test('authenticated payment desk confirms the exact full approved balance once and retains the cash audit',async t=>{
 const db=await fixture(t), start='2020-01-06', saturday='2020-01-11';
 const person={id:'worker-pay',workerNo:'TEA-001',name:'Pay worker',kind:'casual' as const,team:'tea_casuals' as const,active:true,recruitmentWeek:start,recruitmentSequence:1,recruitedOn:start};
 db.seed('people',person.id,person);
 const daily=Array.from({length:6},(_,i)=>({date:addDays(start,i),quantity:i===1?0:1,rate:5000,amount:i===1?0:5000,status:i===1?'no_work':'present',team:'tea_casuals' as const}));
 const row={workerId:person.id,workerNo:person.workerNo,name:person.name,team:person.team,unit:'day' as const,daily,quantity:5,gross:25000,missingRates:0,missingDays:0};
 db.seed('weeks',start,{...getWeek(emptyState(),start),final:{id:'approved-payroll',approvedAt:'2020-01-11T15:00:00Z',approvedBy:manager.id,rows:[row],total:25000}});
 const funded=await save(clerk,cash(25000),db.revision());assert.equal(funded.status,200);
 const payload={weekStart:start,workerId:person.id,payrollId:'approved-payroll',confirmed:true,date:saturday,amount:25000,managerId:'manager-person',acknowledgement:'Signed pay sheet row 1'};
 const action:Action={type:'payment.save',payload};
 for(const identity of [manager,owner,supervisor]){const denied=await save(identity,action,db.revision());assert.notEqual(denied.status,200);}
 for(const changes of [{amount:5000},{payrollId:'old'},{confirmed:false},{acknowledgement:''}]){const denied=await save(clerk,{type:action.type,payload:{...payload,...changes}},db.revision());assert.notEqual(denied.status,200);}
 const operationId=crypto.randomUUID(), revision=db.revision();
 const accepted=await save(clerk,action,revision,operationId);assert.equal(accepted.status,200);assert.equal(accepted.body.state.payments.length,1);assert.equal(accepted.body.state.payments[0].amount,25000);
 const replay=await save(clerk,action,revision,operationId);assert.equal(replay.status,200);assert.equal(replay.body.replayed,true);
  switchTestClerk(db, secondClerk);
 const repeat=await save(secondClerk,action,db.revision());assert.notEqual(repeat.status,200);
  switchTestClerk(db, clerk);
 assert.equal(db.rowCount('estate_records','payments'),1);assert.equal(db.records<{amount:number,recordedBy:string}>('payments')[0].recordedBy,clerk.id);
 const refreshed=await read(manager);assert.equal(refreshed.body.state.payments.length,1);assert.equal(refreshed.body.state.weeks.find(w=>w.weekStart===start)?.final?.total,25000);
});

const foodPayload = (overrides: Record<string, unknown> = {}) => ({ item: 'beans', kind: 'restock', date: '2020-01-06', quantityKg: 25.125, source: 'Store book 1 / voucher 3', supplier: 'Test supplier', totalCost: 100000, ...overrides });
const foodApprove = (entry: FoodEntry): Action => ({type:'food.approve', payload:{id:entry.id,expectedVersion:entry.version}});

test('food approval persists exact reviewed stock, rejects stale edits and preserves cash records', async t => {
  const db = await fixture(t);
  const payload = foodPayload({status:'approved',approvedBy:clerk.id,approvedAt:'2000-01-01T00:00:00Z',recordedBy:manager.id});
  const created = await save(clerk,{type:'food.save',payload},db.revision());
  assert.equal(created.status,200,created.body.error);
  const draft = created.body.state.foodEntries![0];
  assert.equal(draft.status,'pending'); assert.equal(draft.recordedBy,clerk.id);
  assert.equal(draft.approvedBy,undefined); assert.equal(foodBalances(created.body.state)[0].balanceKg,0);
  switchTestClerk(db, secondClerk);
  const edited = await save(secondClerk,{type:'food.save',payload:{...foodPayload({quantityKg:30}),id:draft.id,expectedVersion:draft.version}},db.revision());
  switchTestClerk(db, clerk);
  assert.equal(edited.status,200,edited.body.error);
  const revised = edited.body.state.foodEntries![0];
  assert.notEqual(revised.version,draft.version); assert.equal(revised.updatedBy,secondClerk.id);
  const stale = await save(manager,foodApprove(draft),db.revision());
  assert.notEqual(stale.status,200,'the manager must review the revised quantity');
  const operation = crypto.randomUUID(), revision = db.revision();
  const approved = await save(manager,foodApprove(revised),revision,operation);
  assert.equal(approved.status,200,approved.body.error);
  const final = approved.body.state.foodEntries![0];
  assert.equal(final.status,'approved'); assert.equal(final.approvedBy,manager.id);
  assert.equal(foodBalances(approved.body.state)[0].balanceKg,30);
  const replay = await save(manager,foodApprove(revised),revision,operation);
  assert.equal(replay.status,200); assert.equal(replay.body.replayed,true);
  for (const identity of [clerk,manager]) {
    const locked = await save(identity,{type:'food.save',payload:{...foodPayload({quantityKg:300}),id:final.id,expectedVersion:final.version}},db.revision());
    assert.notEqual(locked.status,200);
  }
  assert.equal(db.rowCount('estate_records','foodEntries'),1);
  assert.equal(db.rowCount('estate_records','cash'),0);
  assert.equal(db.rowCount('estate_records','expenses'),0,'food inventory costs are not duplicate expenses');
  assert.equal(db.records<FoodEntry>('foodEntries')[0].quantityKg,30);
  const audit = approved.body.state.audit.filter(event=>event.action.startsWith('food.'));
  assert.deepEqual(audit.map(event=>event.action),['food.save','food.save','food.approve']);
  assert.equal(JSON.parse(audit[2].detail).before.status,'pending');
  assert.equal(JSON.parse(audit[2].detail).after.status,'approved');
  closeDatabase(db.directory);
  const reopened = await read(manager);
  assert.equal(reopened.status,200); assert.equal(reopened.body.state.foodEntries![0].quantityKg,30);
  assert.equal(reopened.body.state.foodEntries![0].approvedBy,manager.id);
});

test('authenticated food permissions reject manager recording, self approval, and supervisor disclosure', async t => {
  const db = await fixture(t);
  for(const identity of [manager,owner,supervisor]) {
    const denied = await save(identity,{type:'food.save',payload:foodPayload()},db.revision());
    assert.notEqual(denied.status,200);
  }
  const created = await save(clerk,{type:'food.save',payload:foodPayload()},db.revision());
  assert.equal(created.status,200);
  const entry = created.body.state.foodEntries![0];
  for(const identity of [clerk,supervisor]) {
    const denied = await save(identity,foodApprove(entry),db.revision());
    assert.notEqual(denied.status,200);
  }
  const forged = await save(clerk,foodApprove(entry),db.revision(),crypto.randomUUID(),{actor:{...manager,roles:['manager']}});
  assert.notEqual(forged.status,200);
  const filtered = await read(supervisor);
  assert.equal(filtered.status,401);
  assert.equal(db.records<FoodEntry>('foodEntries')[0].status,'pending');
  const promoted = {email:clerk.email,name:clerk.name,roles:['manager'],active:true};
  db.sqlite.prepare('UPDATE estate_records SET data_json = ? WHERE collection = ? AND record_id = ?').run(JSON.stringify(promoted),'members',clerk.email);
  const own = await save(clerk,foodApprove(entry),db.revision());
  assert.notEqual(own.status,200,'changing roles cannot approve an entry created by the same account');
  assert.equal(db.records<FoodEntry>('foodEntries')[0].status,'pending');
});

test('concurrent food usage approvals cannot spend the same approved stock twice', async t => {
  const db = await fixture(t);
  const stocked = await save(clerk,{type:'food.save',payload:foodPayload({quantityKg:10})},db.revision());
  assert.equal(stocked.status,200);
  const approvedStock = await save(manager,foodApprove(stocked.body.state.foodEntries![0]),db.revision());
  assert.equal(approvedStock.status,200);
  const manual = await save(clerk,{type:'food.save',payload:foodPayload({kind:'usage'})},db.revision());
  assert.equal(manual.status,400);
  for(const [date,beans] of [['2020-01-07',7],['2020-01-08',6]] as const) {
    db.seed('attendance',date,{id:date,personId:'manager-person',date,team:'tea_casuals',status:'present',source:'Staff book'});
    const payload = {date,source:'Kitchen '+date,issuedKg:{beans,posho:0,salt:0},
      adjustmentReason:'Actual amounts from the store book',lateReason:'Late entry from the kitchen register'};
    const created = await save(clerk,{type:'foodReport.submit',payload},db.revision());
    assert.equal(created.status,200,created.body.error);
    assert.equal((await save(clerk,{type:'foodReport.submit',payload},db.revision())).status,400);
  }
  const before = await read(manager), drafts = before.body.state.foodDailyReports!;
  const approve = (entry: typeof drafts[number]) => ({type:'foodReport.approve',payload:{id:entry.id,expectedVersion:entry.version}});
  db.synchronizeNextReplayLookups();
  const results = await Promise.all(drafts.map(entry=>save(manager,approve(entry),before.body.revision)));
  assert.deepEqual(results.map(result=>result.status).sort(),[200,409]);
  const current = await read(manager);
  const remaining = current.body.state.foodDailyReports!.find(entry=>entry.status==='pending')!;
  const overdraw = await save(manager,approve(remaining),current.body.revision);
  assert.notEqual(overdraw.status,200);
  const stock = foodBalances((await read(manager)).body.state)[0].balanceKg;
  assert.ok(stock===3||stock===4);
  assert.equal(db.records<FoodEntry>('foodEntries').filter(entry=>entry.status==='approved'&&entry.kind==='usage').length,1);
});

test('food returned for correction can be resubmitted or cancelled only by a clerk and remains auditable', async t => {
  const db = await fixture(t);
  const created = await save(clerk,{type:'food.save',payload:foodPayload()},db.revision());
  const entry = created.body.state.foodEntries![0];
  const returned = await save(manager,{type:'food.return',payload:{id:entry.id,expectedVersion:entry.version,reason:'Verify quantity against the store book'}},db.revision());
  assert.equal(returned.status,200,returned.body.error);
  const correction = returned.body.state.foodEntries![0];
  assert.equal(correction.status,'returned'); assert.equal(correction.reviewNote,'Verify quantity against the store book');
  assert.equal(foodBalances(returned.body.state)[0].balanceKg,0);
  assert.notEqual((await save(manager,foodApprove(correction),db.revision())).status,200);
  const resubmitted = await save(clerk,{type:'food.save',payload:{...foodPayload({quantityKg:20}),id:entry.id,expectedVersion:correction.version}},db.revision());
  assert.equal(resubmitted.status,200,resubmitted.body.error);
  const pending = resubmitted.body.state.foodEntries![0];
  assert.equal(pending.status,'pending');
  const cancel:Action={type:'food.cancel',payload:{id:entry.id,expectedVersion:pending.version,reason:'Duplicate voucher discovered before approval'}};
  assert.notEqual((await save(manager,cancel,db.revision())).status,200);
  const cancelled = await save(clerk,cancel,db.revision());
  assert.equal(cancelled.status,200,cancelled.body.error);
  assert.equal(cancelled.body.state.foodEntries![0].status,'cancelled');
  assert.equal(cancelled.body.state.audit.filter(event=>event.action.startsWith('food.')).length,4);
  assert.notEqual((await save(manager,foodApprove(cancelled.body.state.foodEntries![0]),db.revision())).status,200);
});

test('attention endpoint is private, read-only and reflects food tasks for the correct account', async t => {
  const db = await fixture(t);
  const anonymous = await result<{error?:string}>(await attentionGET(request(null)));
  assert.equal(anonymous.status,401);
  const today = (await read(clerk)).body.actor.today!;
  const created = await save(clerk,{type:'food.save',payload:foodPayload({date:today})},db.revision());
  assert.equal(created.status,200);
  const entry = created.body.state.foodEntries![0];
  type AttentionResponse = {actorId:string;serverNow:string;items:{id:string;count:number;title:string;view:string;target?:{storeSection?:string}}[]};
  const revision = db.revision(), auditCount = db.rowCount('audit_log');
  const managerAlerts = await result<AttentionResponse>(await attentionGET(request(manager)));
  assert.equal(managerAlerts.status,200);
  assert.equal(managerAlerts.headers.get('cache-control'),'no-store');
  assert.equal(managerAlerts.body.actorId,manager.id);
  assert.ok(Number.isFinite(Date.parse(managerAlerts.body.serverNow)));
  assert.equal(managerAlerts.body.items.find(item=>item.id==='food-approval')?.count,1);
  const foodAlert = managerAlerts.body.items.find(item=>item.id==='food-approval');
  assert.equal(foodAlert?.view,'inputs');
  assert.equal(foodAlert?.target?.storeSection,'foods');
  assert.equal(db.revision(),revision); assert.equal(db.rowCount('audit_log'),auditCount);
  const clerkAlerts = await result<AttentionResponse>(await attentionGET(request(clerk)));
  assert.equal(clerkAlerts.body.items.some(item=>item.id==='food-approval'),false);
  const supervisorAlerts = await result<AttentionResponse>(await attentionGET(request(supervisor)));
  assert.equal(supervisorAlerts.status,401);
  const returned = await save(manager,{type:'food.return',payload:{id:entry.id,expectedVersion:entry.version,reason:'Check the source quantity'}},db.revision());
  assert.equal(returned.status,200);
  const afterReturn = await result<AttentionResponse>(await attentionGET(request(clerk)));
  assert.equal(afterReturn.body.items.find(item=>item.id==='food-returned')?.count,1);
  const managerAfter = await result<AttentionResponse>(await attentionGET(request(manager)));
  assert.equal(managerAfter.body.items.some(item=>item.id==='food-approval'),false);
  const revised = returned.body.state.foodEntries![0];
  const cancelled = await save(clerk,{type:'food.cancel',payload:{id:revised.id,expectedVersion:revised.version,reason:'Wrong source voucher'}},db.revision());
  assert.equal(cancelled.status,200);
  const resolved = await result<AttentionResponse>(await attentionGET(request(clerk)));
  assert.equal(resolved.body.items.some(item=>item.id==='food-returned'),false);
  assert.equal(db.records<FoodEntry>('foodEntries')[0].status,'cancelled');
});

test('earlier unapproved work persists as original-week drafts without entering current approval counts', async t => {
  const db = await fixture(t);
  const today = (await read(clerk)).body.actor.today!;
  const thisWeek = mondayOf(today), earlier = addDays(thisWeek,-7);
  const older = await save(clerk,{type:'food.save',payload:foodPayload({date:earlier,quantityKg:10,source:'Earlier draft voucher'})},db.revision());
  assert.equal(older.status,200,older.body.error);
  const oldFood = older.body.state.foodEntries![0];
  const current = await save(clerk,{type:'food.save',payload:foodPayload({date:today,quantityKg:20,source:'Current week voucher'})},db.revision());
  assert.equal(current.status,200,current.body.error);
  const currentFood = current.body.state.foodEntries!.find(entry=>entry.id!==oldFood.id)!;
  const expensePayload = {date:earlier,crop:'shared',category:'other',asset:'',supplier:'Draft supplier',description:'Earlier food transport',amount:5000,paid:0,reference:'Older expense book'};
  const expense = await save(clerk,{type:'expense.save',payload:expensePayload},db.revision());
  assert.equal(expense.status,200,expense.body.error);
  const oldExpense=expense.body.state.expenses[0];
  const beforeRevision=db.revision();
  type Feed = {items:{id:string;count:number}[];drafts:{sourceId?:string;kind:string;weekStart:string;target:{recordId?:string}}[];approvedBalances:unknown[]};
  const feed=await result<Feed>(await attentionGET(request(manager)));
  assert.equal(feed.status,200);
  assert.equal(feed.body.items.find(item=>item.id==='food-approval')?.count,1);
  assert.equal(feed.body.items.some(item=>item.id==='expense-approval'),false);
  assert.ok(feed.body.drafts.some(draft=>draft.sourceId===oldFood.id&&draft.weekStart===earlier&&draft.target.recordId===oldFood.id));
  assert.ok(feed.body.drafts.some(draft=>draft.sourceId===oldExpense.id&&draft.kind==='expense'));
  assert.equal(feed.body.drafts.some(draft=>draft.sourceId===currentFood.id),false);
  assert.equal(db.revision(),beforeRevision,'classifying drafts never rewrites records');
  const movedFood=await save(clerk,{type:'food.save',payload:{...foodPayload({date:today}),id:oldFood.id,expectedVersion:oldFood.version}},db.revision());
  assert.notEqual(movedFood.status,200);
  const movedExpense=await save(clerk,{type:'expense.save',payload:{...expensePayload,date:today,id:oldExpense.id,expectedVersion:oldExpense.version}},db.revision());
  assert.notEqual(movedExpense.status,200);
  const approved=await save(manager,foodApprove(currentFood),db.revision());
  assert.equal(approved.status,200,approved.body.error);
  assert.equal(foodBalances(approved.body.state)[0].balanceKg,20,'old pending stock is excluded');
  assert.equal(approved.body.state.foodEntries!.find(entry=>entry.id===oldFood.id)?.status,'pending');
  const earlierApproval=await save(manager,foodApprove(oldFood),db.revision());
  assert.equal(earlierApproval.status,200,earlierApproval.body.error);
  assert.equal(earlierApproval.body.state.foodEntries!.find(entry=>entry.id===oldFood.id)?.date,earlier);
  assert.equal(foodBalances(earlierApproval.body.state)[0].balanceKg,30,'independently approved real stock remains cumulative');
  const resolved=await result<Feed>(await attentionGET(request(manager)));
  assert.equal(resolved.body.drafts.some(draft=>draft.sourceId===oldFood.id),false);
  const supervisorFeed=await result<Feed>(await attentionGET(request(supervisor)));
  assert.equal(supervisorFeed.status,401);
  closeDatabase(db.directory);
  const reopened=await read(manager);
  assert.equal(reopened.body.state.expenses.find(entry=>entry.id===oldExpense.id)?.date,earlier);
  assert.equal(reopened.body.state.expenses.find(entry=>entry.id===oldExpense.id)?.approvedAt,undefined);
});

test('an earlier opening draft cannot block this week, and approval can establish only one opening balance',async t=>{
  const db=await fixture(t);
  const today=(await read(clerk)).body.actor.today!;
  const olderDate=addDays(mondayOf(today),-7);
  const first=await save(clerk,{type:'food.save',payload:foodPayload({kind:'opening',date:olderDate,quantityKg:5,supplier:undefined,totalCost:undefined})},db.revision());
  assert.equal(first.status,200,first.body.error);
  const oldOpening=first.body.state.foodEntries![0];
  const second=await save(clerk,{type:'food.save',payload:foodPayload({kind:'opening',date:today,quantityKg:8,supplier:undefined,totalCost:undefined})},db.revision());
  assert.equal(second.status,200,second.body.error);
  const thisOpening=second.body.state.foodEntries!.find(entry=>entry.id!==oldOpening.id)!;
  const approved=await save(manager,foodApprove(thisOpening),db.revision());
  assert.equal(approved.status,200,approved.body.error);
  assert.equal(foodBalances(approved.body.state)[0].balanceKg,8);
  const duplicate=await save(manager,foodApprove(oldOpening),db.revision());
  assert.notEqual(duplicate.status,200);
  const retained=(await read(clerk)).body.state.foodEntries!.find(entry=>entry.id===oldOpening.id)!;
  assert.equal(retained.status,'pending'); assert.equal(retained.date,olderDate);
  assert.equal(db.records<FoodEntry>('foodEntries').filter(entry=>entry.status==='approved'&&entry.kind==='opening').length,1);
});

function priorRequisition(state:EstateState, weekStart:string, id:string, expenseIds:string[]=[], submitter:Identity=clerk):PayRequisition {
  const submittedAt=`${addDays(weekStart,4)}T06:00:00Z`;
  return {...previewRequisition(state,weekStart,addDays(weekStart,4),expenseIds,Object.fromEntries(expenseIds.map(id=>[id,'This earlier supplier expense was not funded last week.'])),new Date(submittedAt)).snapshot,
    id,submittedAt,submittedBy:submitter.id,submittedByName:submitter.name};
}

test('an older pending requisition no longer blocks current supplier payment or funding availability',async t=>{
  const db=await fixture(t), today=(await read(clerk)).body.actor.today!;
  const current=mondayOf(today), earlier=addDays(current,-7);
  const expense:Expense={id:'older-funding-expense',date:earlier,crop:'shared',category:'transport',asset:'Truck',supplier:'Transporter',description:'Approved older transport',amount:12000,paid:0,reference:'OLD-TR',approvedAt:`${earlier}T06:00:00Z`,approvedBy:manager.id,approvedByName:manager.name};
  const source=emptyState();source.expenses.push(expense);
  const request=priorRequisition(source,earlier,'inactive-old-request',[expense.id]);
  db.seed('expenses',expense.id,expense);db.seed('weeks',earlier,{...getWeek(source,earlier),requisition:request});
  const before=await read(clerk);
  assert.equal(expenseAwaitingRequisitionApproval(before.body.state,expense.id),false);
  assert.equal(availableRequisitionExpenses(before.body.state,current)[0]?.id,expense.id);
  const paid=await save(clerk,{type:'expense.pay',payload:{id:expense.id,amount:2000,reference:'Supplier received cash'}},db.revision());
  assert.equal(paid.status,200,paid.body.error);
  assert.equal(paid.body.state.expenses[0].paid,2000);
  assert.deepEqual(paid.body.state.weeks.find(week=>week.weekStart===earlier)?.requisition,request,'the earlier frozen request is not rewritten');
  const approval=await save(manager,{type:'requisition.approve',payload:{weekStart:earlier,id:request.id}},db.revision());
  assert.equal(approval.status,400);assert.match(approval.body.error||'',/changed after preparation/);
});

test('current requisition claims take precedence over inactive earlier drafts and prevent double funding',async t=>{
  const db=await fixture(t),today=(await read(clerk)).body.actor.today!;
  const current=mondayOf(today),earlier=addDays(current,-7);
  const expense:Expense={id:'shared-funding-expense',date:earlier,crop:'shared',category:'fuel',asset:'Tractor',supplier:'Fuel supplier',description:'One approved invoice',amount:50000,paid:0,reference:'SINGLE-INV',approvedAt:`${earlier}T06:00:00Z`,approvedBy:manager.id,approvedByName:manager.name};
  const source=emptyState();source.expenses.push(expense);
  const old=priorRequisition(source,earlier,'old-expense-request',[expense.id]);
  source.weeks.push({...getWeek(source,earlier),requisition:old});
  const active=priorRequisition(source,current,'current-expense-request',[expense.id]);
  db.seed('expenses',expense.id,expense);
  db.seed('weeks',earlier,source.weeks[0]);db.seed('weeks',current,{...getWeek(source,current),requisition:active});
  const before=await read(manager);
  assert.equal(expenseAwaitingRequisitionApproval(before.body.state,expense.id),true);
  const held=await save(clerk,{type:'expense.pay',payload:{id:expense.id,amount:1000,reference:'Attempt'}},db.revision());
  assert.equal(held.status,400);assert.match(held.body.error||'',/awaiting manager/);
  const conflicting=await save(manager,{type:'requisition.approve',payload:{weekStart:earlier,id:old.id}},db.revision());
  assert.equal(conflicting.status,400);assert.match(conflicting.body.error||'',/another active or approved requisition/);
  const approved=await save(manager,{type:'requisition.approve',payload:{weekStart:current,id:active.id}},db.revision());
  assert.equal(approved.status,200,approved.body.error);
  assert.equal(availableRequisitionExpenses(approved.body.state,addDays(current,7)).length,0);
  const duplicate=await save(manager,{type:'requisition.approve',payload:{weekStart:earlier,id:old.id}},db.revision());
  assert.equal(duplicate.status,400);assert.match(duplicate.body.error||'',/another active or approved requisition/);
  assert.equal((await read(manager)).body.state.expenses[0].paid,0,'approval itself never records a supplier payment');
});

test('only an independent manager can close an earlier requisition draft with a reason and a retained audit trail',async t=>{
  const db=await fixture(t),today=(await read(clerk)).body.actor.today!;
  const current=mondayOf(today),earlier=addDays(current,-7),selfWeek=addDays(current,-14),approvedWeek=addDays(current,-21);
  const source=emptyState(),old=priorRequisition(source,earlier,'closable-draft');
  const active=priorRequisition(source,current,'active-draft');
  const own=priorRequisition(source,selfWeek,'self-submitted-draft',[],manager);
  const approved={...priorRequisition(source,approvedWeek,'approved-history'),approvedAt:`${addDays(approvedWeek,4)}T07:00:00Z`,approvedBy:manager.id,approvedByName:manager.name};
  for(const [week,request] of [[earlier,old],[current,active],[selfWeek,own],[approvedWeek,approved]] as const) db.seed('weeks',week,{...getWeek(source,week),requisition:request});
  const payload={weekStart:earlier,id:old.id,reason:'Funding will be completed from the current valid requisition.'};
  for(const identity of [clerk,supervisor]) assert.equal((await save(identity,{type:'requisition.cancel',payload},db.revision())).status,identity===supervisor?401:400);
  assert.equal((await save(manager,{type:'requisition.cancel',payload:{...payload,reason:'  '}},db.revision())).status,400);
  assert.equal((await save(manager,{type:'requisition.cancel',payload:{...payload,reason:'x'.repeat(1001)}},db.revision())).status,400);
  for(const [week,req] of [[current,active],[selfWeek,own],[approvedWeek,approved]] as const) assert.equal((await save(manager,{type:'requisition.cancel',payload:{...payload,weekStart:week,id:req.id}},db.revision())).status,400);
  const operationId=crypto.randomUUID(),revision=db.revision();
  const closed=await save(manager,{type:'requisition.cancel',payload},revision,operationId);
  assert.equal(closed.status,200,closed.body.error);
  const retained=closed.body.state.weeks.find(week=>week.weekStart===earlier)!.requisition!;
  const {cancelledAt,cancelledBy,cancelledByName,cancellationReason,...snapshot}=retained;
  assert.deepEqual(snapshot,old);assert.ok(cancelledAt);assert.equal(cancelledBy,manager.id);assert.equal(cancelledByName,manager.name);assert.equal(cancellationReason,payload.reason);
  assert.equal(closed.body.state.cash.length,0);assert.equal(closed.body.state.payments.length,0);
  const event=closed.body.state.audit.find(item=>item.action==='requisition.cancel')!;
  const detail=JSON.parse(event.detail);assert.deepEqual(detail.before,old);assert.equal(detail.after.cancellationReason,payload.reason);assert.equal(event.actorId,manager.id);
  const replay=await save(manager,{type:'requisition.cancel',payload},revision,operationId);assert.equal(replay.status,200);assert.equal(replay.body.revision,closed.body.revision);
  const blocked=await save(manager,{type:'requisition.approve',payload:{weekStart:earlier,id:old.id}},db.revision());assert.equal(blocked.status,400);assert.match(blocked.body.error||'',/closed or returned/);
  const pdf=await requisitionGET(new Request(`https://horte.test/api/requisition?week=${earlier}`,{headers:{Cookie:manager.cookie!}}));assert.equal(pdf.status,404);
  const feed=await result<{drafts:{sourceId?:string}[]}>(await attentionGET(request(manager)));assert.equal(feed.body.drafts.some(item=>item.sourceId===old.id),false);
  closeDatabase(db.directory);const reopened=await read(manager);assert.deepEqual(reopened.body.state.weeks.find(week=>week.weekStart===earlier)!.requisition,retained);
});

test('authenticated director can maintain staff but cannot mark attendance or approve operations',async t=>{
 // This checks permissions on a working day. Sunday disallows even the clerk's entry.
 t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-14T10:00:00+03:00') });
 const db=await fixture(t);
 const initial=await read(owner);
 assert.deepEqual(initial.body.actor.roles,['director']);
 const person={workerNo:'STF-410',name:'Estate Staff',kind:'staff',staffRole:'supervisor',team:'coffee',active:true};
 const created=await save(owner,{type:'person.save',payload:person},initial.body.revision);
 assert.equal(created.status,200);
 const staff=created.body.state.people.find(p=>p.workerNo===person.workerNo)!;
 for(const actor of [clerk,manager,supervisor]){
   const denied=await save(actor,{type:'person.save',payload:{...person,id:staff.id,name:'Tampered'}},created.body.revision);
   assert.equal(denied.status,actor===supervisor?401:400);
 }
 const ownAttendance=await save(owner,{type:'attendance.save',payload:{personId:staff.id,date:created.body.actor.today,team:'coffee',status:'present',source:'Book'}},created.body.revision);
 assert.equal(ownAttendance.status,400);
 const clerkAttendance=await save(clerk,{type:'attendance.save',payload:{personId:staff.id,date:created.body.actor.today,team:'coffee',status:'present',source:'Book'}},created.body.revision);
 assert.equal(clerkAttendance.status,200);
 assert.equal(clerkAttendance.body.state.attendance.find(a=>a.personId===staff.id)?.status,'present');
 assert.equal((await save(owner,{type:'rate.save',payload:{team:'coffee',amount:1000,effectiveFrom:created.body.actor.today,reason:'Unsupported director edit'}},clerkAttendance.body.revision)).status,400);
 assert.equal(db.revision(),2);
});

test('morning plucker report: authenticated clerk saves original-date snapshot and it survives a SQLite restart', async t => {
  const db = await fixture(t);
  db.sqlite.prepare("UPDATE estate_policy SET weekly_plucker_start = ? WHERE id = 'horte'").run('2026-12-07');
  db.seed('people', 'morning-p1', { id: 'morning-p1', workerNo: 'PLC-001', name: 'Morning Test Plucker', kind: 'casual', team: 'tea_pluckers', active: true, recruitmentWeek: '2026-12-07', recruitedOn: '2026-12-07' });
  db.seed('morningPluckerMarks', 'morning-mark-1', { id: 'morning-mark-1', personId: 'morning-p1', date: '2026-12-11', weekStart: '2026-12-07', present: true, markedAt: '2026-12-11T06:59:00Z', markedBy: clerk.id });
  const before = await read(clerk);
  assert.equal(before.status, 200);
  assert.equal(before.body.state.morningPluckerMarks?.length, 1);
  const submit = await save(clerk, { type: 'plucker.morningReport', payload: { date: '2026-12-11', weekStart: '2026-12-07', source: 'Supervisor book p.4' } }, before.body.revision);
  assert.equal(submit.status, 200);
  assert.equal(submit.body.state.morningPluckerReports?.[0].presentCount, 1);
  assert.equal(db.rowCount('estate_records', 'morningPluckerReports'), 1);
  assert.equal(db.records<{rows: unknown[]} >('morningPluckerReports')[0].rows.length, 1);
  const duplicate = await save(clerk, { type: 'plucker.morningReport', payload: { date: '2026-12-11', weekStart: '2026-12-07' } }, submit.body.revision);
  assert.notEqual(duplicate.status, 200, 'repeating a report with a different operation ID must be rejected');
  const noBackdate = await save(clerk, { type: 'plucker.morningMark', payload: { personId: 'morning-p1', date: '2026-12-11', present: false } }, submit.body.revision);
  assert.notEqual(noBackdate.status, 200);
  const managerAttempt = await save(manager, { type: 'plucker.morningReport', payload: { date: '2026-12-12', weekStart: '2026-12-07' } }, submit.body.revision);
  assert.notEqual(managerAttempt.status, 200);
  const directorAttempt = await save(owner, { type: 'plucker.morningMark', payload: { personId: 'morning-p1', date: '2026-12-11', present: false } }, submit.body.revision);
  assert.notEqual(directorAttempt.status, 200);
  const count = db.rowCount('audit_log');
  closeDatabase(db.directory);
  const afterRestart = await read(clerk);
  assert.equal(afterRestart.status, 200);
  assert.equal(afterRestart.body.state.morningPluckerReports?.[0].presentCount, 1);
  assert.equal(afterRestart.body.state.morningPluckerMarks?.[0].present, true);
  assert.equal(afterRestart.body.state.attendance?.filter(a => a.personId === 'morning-p1').length, 0);
  assert.equal(afterRestart.body.state.weighings?.filter(w => w.workerId === 'morning-p1').length, 0);
  assert.equal(getDatabase().sqlite.prepare('SELECT COUNT(*) AS n FROM audit_log').get()?.n, count);
});

test('authenticated consolidated daily food report is manager-approved as one stock issue and survives restart', async t => {
  const db = await fixture(t);
  const today = new Intl.DateTimeFormat('en-CA', {timeZone:'Africa/Kampala',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const week = mondayOf(today);
  const date = week;
  db.seed('attendance', 'staff-food-day', {id:'staff-food-day',personId:'manager-person',date,team:'tea_casuals',status:'present',source:'Staff register'});
  // All three foods have approved starting stock, not pending supplies.
  for (const item of ['beans','posho','salt'] as const) {
    db.seed('foodEntries',`first-${item}`,{id:`first-${item}`,item,kind:'opening',date:week,quantityKg:10,source:`OPEN-${item}`,status:'approved',version:'v1',recordedAt:new Date().toISOString(),recordedBy:clerk.id,recordedByName:clerk.name,approvedAt:new Date().toISOString(),approvedBy:manager.id,approvedByName:manager.name});
  }
  const payload = {date,lateReason:'Copied the Monday register later.',source:'DAILY-MEAL-BOOK-1',issuedKg:{beans:.2,posho:.25,salt:.5},adjustmentReason:'Kitchen issued a partial kg of beans.'};
  const sunday = await save(clerk,{type:'foodReport.submit',payload:{...payload,date:'2020-01-05'}},db.revision());
  assert.equal(sunday.status,400);
  assert.match(sunday.body.error ?? '',/Sunday/);
  assert.equal((await save(manager,{type:'foodReport.submit',payload},db.revision())).status,400);
  const saved = await save(clerk,{type:'foodReport.submit',payload},db.revision());
  assert.equal(saved.status,200,saved.body.error);
  assert.equal(saved.body.state.foodDailyReports?.length,1);
  const pending = saved.body.state.foodDailyReports![0];
  assert.equal(pending.totalPeople,1);assert.equal(pending.status,'pending');
  assert.equal(saved.body.state.foodEntries!.length,3,'a pending report never consumes stock');
  assert.equal((await save(owner,{type:'foodReport.approve',payload:{id:pending.id,expectedVersion:pending.version}},db.revision())).status,400);
  assert.equal((await save(clerk,{type:'foodReport.approve',payload:{id:pending.id,expectedVersion:pending.version}},db.revision())).status,400);
  const managerView=await read(manager);
  assert.equal(managerView.body.state.foodDailyReports![0].status,'pending');
  const approved=await save(manager,{type:'foodReport.approve',payload:{id:pending.id,expectedVersion:pending.version}},db.revision());
  assert.equal(approved.status,200,approved.body.error);
  assert.equal(approved.body.state.foodDailyReports![0].status,'approved');
  assert.equal(approved.body.state.foodEntries!.filter(e=>e.reportId===pending.id).length,3);
  assert.deepEqual(Object.fromEntries(foodBalances(approved.body.state,date).map(row=>[row.item,row.balanceKg])),{beans:9.8,posho:9.75,salt:9.5});
  assert.equal(db.rowCount('estate_records','foodDailyReports'),1);
  assert.equal(db.rowCount('estate_records','foodEntries'),6);
  assert.equal((await save(manager,{type:'foodReport.approve',payload:{id:pending.id,expectedVersion:pending.version}},db.revision())).status,400);
  const ownerView=await read(owner);
  assert.equal(ownerView.body.state.foodDailyReports?.[0].status,'approved','director may view the approved food issue but cannot edit it');
  closeDatabase(db.directory);
  const afterRestart = await read(clerk);
  assert.equal(afterRestart.status,200);
  assert.equal(afterRestart.body.state.foodDailyReports?.[0].id,pending.id);
  assert.equal(afterRestart.body.state.foodEntries!.filter(e=>e.reportId===pending.id).length,3);
});


test('authenticated Hass operations persist to SQLite and preserve independent approval and role limits', async t => {
  const db = await fixture(t);
  const start = await read(clerk);
  assert.equal(start.status, 200);
  const date = mondayOf(start.body.actor.today!);
  const payload = { kind: 'harvest', date, block: 'Hass Block A', item: 'Hass avocados', quantity: 475.25, unit: 'kg', reference: 'HARVEST-BOOK-1', grade: 'Grade A', fruitCount: 1800, crates: 48, destination: 'Estate packing shed' };
  const sunday = await save(clerk, { type: 'hass.save', payload: { ...payload, date: addDays(date, -1) } }, start.body.revision);
  assert.equal(sunday.status, 400);
  assert.match(sunday.body.error!, /Sunday off duty/);
  assert.equal((await save(manager, { type: 'hass.save', payload }, start.body.revision)).status, 400);
  assert.equal((await save(owner, { type: 'hass.save', payload }, start.body.revision)).status, 400);
  const saved = await save(clerk, { type: 'hass.save', payload }, start.body.revision);
  assert.equal(saved.status, 200, saved.body.error);
  const entry = saved.body.state.hassEntries![0];
  assert.equal(entry.status, 'pending');
  assert.equal(entry.quantity, 475.25);
  assert.equal(db.rowCount('estate_records', 'hassEntries'), 1);
  const close = await save(manager, { type: 'calendar.save', payload: { weekStart: date, days: Array(6).fill('closed') } }, saved.body.revision);
  assert.equal(close.status, 400);
  assert.match(close.body.error!, /Hass harvest/);
  assert.equal(db.rowCount('audit_log'), 1);
  assert.equal((await save(clerk, { type: 'hass.approve', payload: { id: entry.id, version: entry.version } }, saved.body.revision)).status, 400);
  assert.equal((await save(owner, { type: 'hass.approve', payload: { id: entry.id, version: entry.version } }, saved.body.revision)).status, 400);
  const managerView = await read(manager);
  assert.equal(managerView.body.state.hassEntries![0].status, 'pending');
  const supervisorView = await read(supervisor);
  assert.equal(supervisorView.status,401);
  const approved = await save(manager, { type: 'hass.approve', payload: { id: entry.id, version: entry.version } }, saved.body.revision);
  assert.equal(approved.status, 200, approved.body.error);
  assert.equal(approved.body.state.hassEntries![0].status, 'approved');
  assert.equal(db.records<{ quantity: number }>('hassEntries')[0].quantity, 475.25);
  assert.equal(db.rowCount('audit_log'), 2);
  assert.equal((await save(clerk, { type: 'hass.save', payload: { ...payload, id: entry.id, version: approved.body.state.hassEntries![0].version } }, approved.body.revision)).status, 400);
  const directorView = await read(owner);
  assert.equal(directorView.body.state.hassEntries?.[0].status, 'approved');
  closeDatabase(db.directory);
  const reopened = await read(clerk);
  assert.equal(reopened.status, 200);
  assert.equal(reopened.body.state.hassEntries?.[0].id, entry.id);
  assert.equal(reopened.body.state.hassEntries?.[0].status, 'approved');
  const repeat = await save(clerk, {type:'hass.save', payload}, reopened.body.revision);
  assert.equal(repeat.status, 400);
  assert.match(repeat.body.error ?? '', /Duplicate Hass harvest/);
  assert.equal(Number(getDatabase().sqlite.prepare('SELECT COUNT(*) AS count FROM audit_log').get()?.count), 2);
  assert.equal(Number(getDatabase().sqlite.prepare("SELECT COUNT(*) AS count FROM estate_records WHERE collection = 'hassEntries'").get()?.count), 1);
  const priced=await save(manager,{type:'hass.price',payload:{effectiveFrom:date,product:'Grade A',unit:'kg',price:2000}},reopened.body.revision);
  assert.equal(priced.status,200,priced.body.error);
  const sale=await save(clerk,{type:'sale.save',payload:{crop:'hass',date,product:'Grade A',unit:'kg',quantity:10,
    price:2000,priceId:priced.body.state.hassPrices![0].id,buyer:'Shop',buyerAddress:'Town',buyerPhone:'0700000001',
    amount:20000,method:'mobile',paymentReference:'HASS-DIRECT-1'}},priced.body.revision);
  assert.equal(sale.status,200,sale.body.error);
  const decision={type:'sale.review',payload:{id:sale.body.state.hassTransactions![0].id,decision:'approve'}};
  assert.equal((await save(manager,decision,sale.body.revision)).status,400);
  const confirmed=await save(owner,decision,sale.body.revision);
  assert.equal(confirmed.status,200,confirmed.body.error);
  closeDatabase(db.directory);
  const after=(await read(clerk)).body.state;
  assert.equal(after.hassTransactions![0].status,'approved');
  assert.equal(after.sales[0].received,20000);
  assert.equal(after.sales[0].hassPriceId,after.hassPrices![0].id);
  assert.equal(after.coffeeTransactions?.length,0);
});

function seedFieldAttendance(db: Awaited<ReturnType<typeof fixture>>, date: string, team: 'tea_casuals' | 'coffee' | 'hass') {
  const id = 'field-' + team;
  db.seed('people', id, { id, workerNo: id, name: team, kind: 'casual', team, active: true });
  db.seed('attendance', id, { id, personId: id, date, team, status: 'present', source: 'Weekly casual register' });
}

test('authenticated tea chemical/fertilizer ledger persists to SQLite and enforces stock approvals', async t => {
  const db = await fixture(t);
  const start = await read(clerk);
  assert.equal(start.status, 200);
  const date = mondayOf(start.body.actor.today!);
  const opening = { kind:'opening', date, category:'Chemical', product:'Tea Spray Product', unit:'litres', quantity:20, reference:'STOCK-001', reorderAt:5 };
  assert.equal((await save(manager,{type:'teaInput.save',payload:opening}, start.body.revision)).status,400);
  assert.equal((await save(owner,{type:'teaInput.save',payload:opening}, start.body.revision)).status,400);
  const added=await save(clerk,{type:'teaInput.save',payload:opening}, start.body.revision);
  assert.equal(added.status,200, added.body.error);
  const item=added.body.state.teaInputEntries![0];
  assert.equal(item.status,'pending');
  assert.equal(db.rowCount('estate_records','teaInputEntries'),1);
  assert.equal((await save(clerk,{type:'teaInput.approve',payload:{id:item.id,version:item.version}},added.body.revision)).status,400);
  assert.equal((await save(owner,{type:'teaInput.approve',payload:{id:item.id,version:item.version}},added.body.revision)).status,400);
  assert.equal((await read(supervisor)).status,401);
  const approved=await save(manager,{type:'teaInput.approve',payload:{id:item.id,version:item.version}}, added.body.revision);
  assert.equal(approved.status,200,approved.body.error);
  assert.equal(approved.body.state.teaInputEntries![0].status,'approved');
  assert.equal((await save(clerk,{type:'teaInput.save',payload:{...opening,id:item.id,version:approved.body.state.teaInputEntries![0].version}},approved.body.revision)).status,400);
  const usage={kind:'application',date,category:'Chemical',product:'Tea Spray Product',unit:'litres',quantity:3.5,block:'Tea Block North',reference:'FIELD-003',areaAcres:1.5,applicationMethod:'Foliar spray'};
  const blocked = await save(clerk,{type:'teaInput.save',payload:usage}, approved.body.revision);
  assert.equal(blocked.status, 400);
  assert.match(blocked.body.error || '', /casual worker/);
  assert.equal(db.rowCount('estate_records','teaInputEntries'),1);
  seedFieldAttendance(db, date, 'tea_casuals');
  const pending=await save(clerk,{type:'teaInput.save',payload:usage}, approved.body.revision);
  assert.equal(pending.status,200,pending.body.error);
  const usageEntry=pending.body.state.teaInputEntries![1];
  assert.equal(usageEntry.status,'pending');
  const posted=await save(manager,{type:'teaInput.approve',payload:{id:usageEntry.id,version:usageEntry.version}},pending.body.revision);
  assert.equal(posted.status,200,posted.body.error);
  assert.equal(posted.body.state.teaInputEntries![1].status,'approved');
  assert.equal(db.rowCount('estate_records','teaInputEntries'),2);
  assert.equal(db.rowCount('audit_log'),4);
  const directorView=await read(owner);
  assert.equal(directorView.body.state.teaInputEntries?.[1].quantity,3.5);
  closeDatabase(db.directory);
  const reopened=await read(clerk);
  assert.equal(reopened.status,200);
  assert.equal(reopened.body.state.teaInputEntries?.length,2);
  assert.equal(reopened.body.state.teaInputEntries?.[1].status,'approved');
  assert.equal(Number(getDatabase().sqlite.prepare("SELECT COUNT(*) AS count FROM estate_records WHERE collection = 'teaInputEntries'").get()?.count),2);
  const oversized=await save(clerk,{type:'teaInput.save',payload:{...usage,quantity:30,reference:'BIG-APP'}}, reopened.body.revision);
  assert.equal(oversized.status,400);
  const attempt=await save(clerk,{type:'teaInput.save',payload:{...usage,quantity:16,reference:'NEXT'}}, reopened.body.revision);
  assert.equal(attempt.status,200,attempt.body.error);
  const overdraft=attempt.body.state.teaInputEntries![2];
  const second=await save(clerk,{type:'teaInput.save',payload:{...usage,quantity:1,reference:'OTHER'}},attempt.body.revision);
  const {id,version}=second.body.state.teaInputEntries![3];
  const other=await save(manager,{type:'teaInput.approve',payload:{id,version}},second.body.revision);
  assert.equal(other.status,200);
  const rejected=await save(manager,{type:'teaInput.approve',payload:{id:overdraft.id,version:overdraft.version}},other.body.revision);
  assert.equal(rejected.status,400);
  assert.match(rejected.body.error || '',/Insufficient approved tea input stock/);
  assert.equal((await read(clerk)).body.state.teaInputEntries?.[2].status,'pending');
});

test('shared store survives SQLite reopen, one deduction per crop approval and retried request', async t => {
  const db = await fixture(t);
  const start = await read(clerk);
  const date = mondayOf(start.body.actor.today!);
  const shared = {date, unit:'bags', quantity:10, reference:'STORE-1'};
  const opening = { ...shared, kind:'opening', category:'Other', product:'Mulch', fields:['coffee','hass'] };
  const added = await save(clerk, {type:'teaInput.save',payload:opening},start.body.revision);
  const item = added.body.state.teaInputEntries![0];
  let latest = await save(manager,{type:'teaInput.approve',payload:{id:item.id,version:item.version}},added.body.revision);
  for (const crop of ['coffee','hass'] as const) {
    seedFieldAttendance(db, date, crop);
    const payload = {...shared,kind:'input',quantity:3,block:'North',item:'Mulch',inputCategory:'Other',reference:crop};
    const pending=await save(clerk,{type:crop+'.save',payload},latest.body.revision);
    assert.equal(pending.status,200,pending.body.error);
    const {id,version} = (crop==='coffee'?pending.body.state.coffeeEntries:pending.body.state.hassEntries)![0];
    const action = {type:crop+'.approve',payload:{id,version}};
    const operationId=crypto.randomUUID();
    latest=await save(manager,action,pending.body.revision,operationId);
    assert.equal(latest.status,200,latest.body.error);
    assert.equal((await save(manager,action,pending.body.revision,operationId)).body.replayed,true);
  }
  assert.equal(db.rowCount('estate_records','teaInputEntries'),1);
  closeDatabase(db.directory);
  const reopened=await read(owner);
  assert.equal(estateStock(reopened.body.state,date)[0].balance,4);
  assert.equal(reopened.body.state.expenses.length,0);
});

test('authenticated farm reports use session scope and never write records, approvals, audit or revisions',async t=>{
  const db=await fixture(t);
  const today=(await read(owner)).body.actor.today!;
  const url='https://horte.test/api/reports?period=custom&from='+today+'&to='+today+'&role=director&team=coffee';
  db.seed('expenses','ex',{id:'ex',date:today,crop:'tea',category:'fuel',amount:456123,paid:0,reference:'Private voucher',approvedAt:today});
  db.seed('livestockEntries','milk',{id:'milk',date:today,kind:'production',product:'milk',quantity:5.75,session:'morning',status:'approved',note:'Private milk note'});
  const before=[db.revision(),db.rowCount('audit_log'),db.rowCount('estate_records')];
  assert.equal((await fetchReport(new Request(url))).status,401);
  for(const who of [owner,manager,clerk,supervisor]){
    const r=await fetchReport(new Request(url,{headers:request(who).headers}));
    if (who === supervisor) { assert.equal(r.status,401); continue; }
    assert.equal(r.status,200);assert.match(r.headers.get('Cache-Control')||'',/no-store/);
    const {report,revision}=await r.json();
    assert.equal(revision,before[0]);
    assert.equal(report.from,today);
    assert.doesNotMatch(JSON.stringify(report),/Private voucher|Private milk note|Cash Custodian|horte\.test/);
    assert.equal(report.livestock.morning,5.75);
      assert.equal(report.scope,'estate');assert.equal(report.expenses.approvedAmount,456123);
  }
  const invalid=new Request('https://horte.test/api/reports?period=custom&from=2026-02-30&to=2026-02-01',{headers:request(clerk).headers});
  assert.equal((await fetchReport(invalid)).status,400);
  assert.deepEqual([db.revision(),db.rowCount('audit_log'),db.rowCount('estate_records')],before);
});

test('daily allocation and approval survive reopening the local database',async t=>{
  const db=await fixture(t);
  const workDate=(await read(clerk)).body.actor.today!;
  const weekStart=mondayOf(workDate);
  const key={weekStart,workDate,sector:'poultry'};
  const action={type:'plan.submit',payload:{...key,supervisor:'Supervisor',reference:'Poultry p.12',
    tasks:[{activity:'Collect eggs',location:'Unit A',production:true,target:180,date:workDate,workers:1}]}};
  assert.equal((await save(manager,action,db.revision())).status,400);
  assert.equal((await save(clerk,action,db.revision())).status,200);
  const draft=(await read(manager)).body.state.weeklyPlans![0];
  const review={type:'plan.review',payload:{...key,version:draft.version,decision:'approve'}};
  assert.equal((await save(clerk,review,db.revision())).status,400);
  assert.equal((await save(manager,review,db.revision())).status,200);
  const approved=(await read(clerk)).body.state.weeklyPlans![0];
  const adjust={type:'plan.allocate',payload:{...key,date:workDate,version:approved.version,available:0,
    reason:'No staff available',reference:'Book 3',assignments:[{taskId:approved.approved!.tasks[0].id,workers:0}]}};
  assert.equal((await save(manager,adjust,db.revision())).status,400);
  assert.equal((await save(clerk,adjust,db.revision())).status,200);
  closeDatabase(db.directory);
  const restored=(await read(owner)).body.state.weeklyPlans![0];
  assert.equal(restored.workDate,workDate);
  assert.equal(restored.allocations?.[0].assignments[0].workers,0);
  assert.equal(restored.approved?.tasks[0].workers,1);
  assert.equal(restored.approved?.reference,'Poultry p.12');
  assert.equal(restored.approved?.tasks[0].unit,'eggs');
  assert.ok(restored.approved?.approved);
  assert.equal(restored.draft,undefined);
});
