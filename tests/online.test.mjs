import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { buildSync } from 'esbuild';
import { PGlite } from '@electric-sql/pglite';
import { onlineSnapshot, verifyOnlineSnapshot } from '../scripts/online-snapshot.mjs';

// All database and Auth calls stay inside this process. No deployment credentials needed.
test('hosted login, director access, member roles, revision checks and logout', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec('create role anon; create role authenticated;');
  for (const name of ['20261219000100_horte_estate', '20261219000200_horte_server_role']) {
    await db.exec(readFileSync('supabase/migrations/' + name + '.sql', 'utf8'));
  }
  await db.exec(`set role horte_app;
    insert into horte.estate_state(id,owner_id,last_write_id) values ('horte','owner-uid','initial');
    insert into horte.estate_policy values ('horte','2026-12-14','2026-12-14');`);
  const built = buildSync({
    stdin: { contents: "export * as auth from './app/api/auth/route'; export * as state from './app/api/state/route'; export * as accounts from './app/api/auth/accounts/route';", resolveDir: process.cwd() },
    bundle: true, platform: 'node', packages: 'external', format: 'cjs', write: false,
    define: {
      'process.env.HORTE_DATABASE_URL': JSON.stringify('postgresql://horte_app.project:test@aws-0-eu-test-1.pooler.supabase.com:6543/postgres'),
      'process.env.HORTE_SUPABASE_PUBLISHABLE_KEY': JSON.stringify('sb_publishable_test'),
      'process.env.HORTE_SUPABASE_SECRET_KEY': JSON.stringify('sb_secret_test'),
    },
  });
  const mod = {exports:{}};
  const require = createRequire(import.meta.url);
  class TestPool {
    on() {}
    query(text, values) { return db.query(text, values); }
  }
  new Function('module', 'exports', 'require', built.outputFiles[0].text)(
    mod, mod.exports, name => name === 'pg' ? {Pool: TestPool} : require(name));
  const {auth, state, accounts} = mod.exports;
  const users = {
    director: {id: 'owner-uid', email: 'director@example.test'},
    stranger: {id: 'stranger-uid', email: 'stranger@example.test'},
    clerk: {id: 'clerk-uid', email: 'clerk@example.test'},
  };
  const sessions = new Map();
  const emails = [], passwords = [];
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  globalThis.fetch = async (url, opts) => {
    assert.equal(new URL(url).origin, 'https://project.supabase.co');
    if (url.endsWith('/invite')) {
      assert.equal(opts.headers.apikey,'sb_secret_test');
      emails.push(JSON.parse(opts.body).email);
      return Response.json(users.clerk);
    }
    assert.equal(opts.headers.apikey, 'sb_publishable_test');
    if (url.endsWith('/recover')) return Response.json({});
    if (url.endsWith('/verify')) {
      const {type,token_hash} = JSON.parse(opts.body);
      if (token_hash !== 'a'.repeat(40)) return Response.json({}, {status:403});
      const user = type === 'invite' ? users.clerk : users.director;
      const access_token = 'temporary.' + user.id + '.token';
      sessions.set(access_token,user);
      return Response.json({user,access_token});
    }
    if (url.endsWith('/token?grant_type=password')) {
      const {email, password} = JSON.parse(opts.body);
      if (password !== 'correct') return Response.json({}, {status: 400});
      const user = Object.values(users).find(u => u.email === email);
      const access_token = 'test.' + user.id + '.token';
      sessions.set(access_token, user);
      return Response.json({access_token, user, expires_in: 3600});
    }
    const token = opts.headers.Authorization.slice(7);
    if (url.endsWith('/logout?scope=local')) {
      sessions.delete(token);
      return new Response(null, {status:204});
    }
    assert.ok(url.endsWith('/user'));
    if (opts.method === 'PUT' && sessions.has(token)) passwords.push(sessions.get(token).id);
    return sessions.has(token) ? Response.json(sessions.get(token)) : Response.json({}, {status:401});
  };
  const origin = 'https://example.test';
  const request = (cookie = '', data) => new Request(origin + '/api/auth', {
    method: data ? 'POST' : 'GET', headers: {cookie, origin}, body: data ? JSON.stringify(data) : undefined,
  });
  const login = (user, password='correct') => auth.POST(request('',{action:'login',email:user.email,password}));
  const get = cookie => state.GET(request(cookie));
  const post = (cookie, op) => state.POST(request(cookie, op));
  assert.equal((await get()).status, 401);
  assert.equal((await auth.POST(request('', {action:'setup'}))).status, 403);
  assert.equal((await auth.GET(request())).status, 200);
  assert.equal((await login(users.director,'wrong')).status, 401);
  assert.equal((await login(users.director)).status, 403);
  for (const u of Object.values(users)) {
    u.email_confirmed_at = new Date().toISOString();
    u.user_metadata = {roles:['director']};
  }
  assert.equal((await login(users.stranger)).status, 403);
  const res = await login(users.director);
  assert.equal(res.status, 200);
  const header = res.headers.get('set-cookie');
  assert.match(header, /HttpOnly; Secure; SameSite=Strict/);
  assert.deepEqual(await res.json(), {ok:true});
  const director = header.split(';')[0];
  const initial = await (await get(director)).json();
  assert.deepEqual(initial.actor.roles,['director']);
  assert.equal(initial.actor.isOwner, true);
  assert.equal(initial.state.weeklyCasualStart, '2026-12-14');
  const invite = (cookie,user) => accounts.POST(request(cookie,{action:'invite', email:user.email}));
  assert.equal((await invite(director,users.stranger)).status,400);
  assert.equal((await invite(director,users.director)).status,400);
  assert.equal((await invite('',users.clerk)).status,401);
  const op = {operationId:'add-clerk-00001', revision:0, action:{type:'member.save',
    payload:{email:users.clerk.email,name:'Clerk',roles:['clerk'],active:true}}};
  const created = await post(director, op);
  assert.equal(created.status, 200, await created.clone().text());
  assert.equal((await created.json()).revision, 1);
  assert.equal((await (await post(director, op)).json()).replayed,true);
  assert.equal((await post(director,{...op,operationId:'stale-save-0001'})).status,409);
  assert.equal((await invite(director,users.clerk)).status,200);
  const finish = (type,tokenHash = 'a'.repeat(40)) => auth.POST(request('',{action:'finishPassword',type,tokenHash,password:'sampleTestPassword'}));
  assert.equal((await finish('invite','b'.repeat(40))).status,400);
  assert.equal((await finish('invite')).status,200);
  assert.equal((await auth.POST(request('',{action:'recover',email:users.director.email}))).status,200);
  assert.equal((await finish('recovery')).status,200);
  assert.deepEqual(passwords,[users.clerk.id,users.director.id]);
  assert.ok(!sessions.has('temporary.clerk-uid.token'));
  const clerk = (await login(users.clerk)).headers.get('set-cookie').split(';')[0];
  assert.deepEqual((await (await get(clerk)).json()).actor.roles,['clerk']);
  assert.equal((await invite(clerk,users.clerk)).status,403);
  assert.equal((await accounts.GET(request(clerk))).status,403);
  const accountData=await (await accounts.GET(request(director))).json();
  assert.equal(accountData.invitations,true);
  assert.ok(accountData.history.find(a=>a.email===users.clerk.email)?.invitedAt);
  assert.equal(accountData.history.find(a=>a.email===users.clerk.email).logins.length,1);
  assert.doesNotMatch(JSON.stringify(accountData),/sb_secret|sampleTestPassword|token_hash/);
  for (const roles of [['director'],['supervisor'],['clerk'],['clerk','manager']]) {
    const extra = {type:'member.save',payload:{...op.action.payload,roles,email:users.stranger.email}};
    assert.equal((await post(director,{action:extra,revision:1,operationId:crypto.randomUUID()})).status,400);
  }
  assert.equal((await post(clerk,{...op,revision:1,operationId:'blocked-00001'})).status,400);
  const disable = structuredClone(op);
  disable.operationId = 'deactivate-0001';
  disable.revision = 1;
  disable.action.payload.active = false;
  assert.equal((await post(director,disable)).status,200);
  assert.equal((await get(clerk)).status,403);
  assert.equal((await invite(director,users.clerk)).status,400);
  assert.equal((await finish('invite')).status,403);
  assert.deepEqual(emails,[users.clerk.email]);
  assert.equal((await login(users.clerk)).status,403);
  assert.equal((await db.query('select id from horte.audit_log')).rows.length,2);
  const restore = {...op,revision:2,operationId:'restore-clerk-01'};
  assert.equal((await post(director,restore)).status,200);
  assert.equal((await get(clerk)).status,403,'old sessions must stay invalid after reassignment');
  const replacement = (await login(users.clerk)).headers.get('set-cookie').split(';')[0];
  assert.equal((await get(replacement)).status,200);
  const refreshed = await (await get(replacement)).json();
  assert.equal(refreshed.revision,3);
  assert.equal(refreshed.actor.online,true);
  for (const type of ['receipt.save','expense.save','transfer.send']) {
    const blocked = await post(type==='transfer.send'?director:replacement,{
      operationId:crypto.randomUUID(),revision:3,action:{type,payload:{attachmentId:'missing-online-file'}},
    });
    assert.equal(blocked.status,400);
    assert.match((await blocked.json()).error,/file storage/);
  }
  await db.exec("set time zone 'Africa/Kampala'");
  const snapshot = JSON.parse(JSON.stringify(await onlineSnapshot(db)));
  await db.exec("set time zone 'UTC'");
  assert.equal(snapshot.records.audit_log.length,3);
  assert.ok(snapshot.records.estate_records.some(row=>row.collection==='members' && row.record_id===users.clerk.email));
  assert.doesNotMatch(JSON.stringify(snapshot),/sb_secret|sampleTestPassword|token_hash/);
  const restored = await verifyOnlineSnapshot(snapshot);
  assert.equal(restored.revision,3);
  assert.equal(restored.audit,3);
  await assert.rejects(verifyOnlineSnapshot({...snapshot,records:{...snapshot.records,estate_policy:[]}}), /complete HORTE/);
  assert.match(header, /Max-Age=300/);
  const session = res.headers.get('x-horte-session');
  assert.ok(session);
  const start = Date.now();
  let now = start;
  t.mock.method(Date,'now',()=>now);
  const activity = cookie => auth.POST(request(cookie, {action:'activity', session}));
  now += 180_000;
  const readOnly = await get(director);
  assert.equal(readOnly.status, 200);
  assert.equal(readOnly.headers.get('set-cookie'), null);
  const renewed = await activity(director);
  assert.equal(renewed.status, 200);
  const fresh = renewed.headers.get('set-cookie').split(';')[0];
  assert.notEqual(fresh, director);
  assert.equal((await get(fresh.replace(/~\d+~/, '~9999999999999~'))).status,401);
  now += 120_000;
  assert.equal((await get(director)).status,401);
  assert.equal((await get(fresh)).status,200);
  now += 180_000;
  assert.equal((await get(fresh)).status,401);
  assert.equal((await activity(fresh)).status,401);
  assert.equal((await post(fresh,op)).status,401);
  const active = (await login(users.director)).headers.get('set-cookie').split(';')[0];
  const logout = await auth.POST(request(active, {action:'logout'}));
  assert.match(logout.headers.get('set-cookie'), /Max-Age=0/);
  assert.equal((await get(active)).status,401);
});
