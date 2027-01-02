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
    stdin: { contents: "export * as auth from './app/api/auth/route'; export * as state from './app/api/state/route'; export * as accounts from './app/api/auth/accounts/route'; export * as files from './app/api/files/route'; export * as download from './app/api/files/[id]/route'; export {uploadFile} from './lib/client';", resolveDir: process.cwd() },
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
  const managed = new Map();
  let unavailable = false;
  const emails = [], passwords = [];
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  globalThis.fetch = async (url, opts) => {
    assert.equal(new URL(url).origin, 'https://project.supabase.co');
    if(url.includes('/admin/users')) {
      assert.equal(opts.headers.apikey,'sb_secret_test');
      const body=opts.body && JSON.parse(opts.body);
      const id=body?.id || url.split('/').at(-1);
      const current=managed.get(id);
      if(opts.method==='GET') return current ? Response.json(current.user) : Response.json({}, {status:404});
      if(unavailable) return Response.json({}, {status:503});
      const user=current?.user || {id,email:body.email,email_confirmed_at:new Date().toISOString()};
      managed.set(id,{user,password:body.password});
      return Response.json(user);
    }
    if (url.endsWith('/invite')) {
      assert.equal(opts.headers.apikey,'sb_secret_test');
      emails.push(JSON.parse(opts.body).email);
      return Response.json(users.clerk);
    }
    assert.equal(opts.headers.apikey, 'sb_publishable_test');
    if (url.endsWith('/recover')) return Response.json({});
    if (url.endsWith('/auth/v1/verify')) {
      const {type,token_hash} = JSON.parse(opts.body);
      if (token_hash !== 'a'.repeat(40)) return Response.json({}, {status:403});
      const user = type === 'invite' ? users.clerk : users.director;
      const access_token = 'temporary.' + user.id + '.token';
      sessions.set(access_token,user);
      return Response.json({user,access_token});
    }
    if (url.endsWith('/token?grant_type=password')) {
      const {email, password} = JSON.parse(opts.body);
      const seat=[...managed.values()].find(row=>row.user.email===email);
      if (password !== (seat?.password ?? 'correct')) return Response.json({}, {status: 400});
      const user = seat?.user || Object.values(users).find(u => u.email === email);
      const access_token = 'test.' + user.id + '.token';
      sessions.set(access_token, user);
      return Response.json({access_token, user, expires_in: 3600});
    }
    const token = opts.headers.Authorization.slice(7);
    if(url.endsWith('/factors')) return Response.json({id:'authenticator',totp:{secret:'sample-setup-key'}});
    if(url.endsWith('/factors/authenticator/challenge'))return Response.json({id:'challenge'});
    if(url.endsWith('/factors/authenticator/verify')){
      if(JSON.parse(opts.body).code!=='123456')return Response.json({},{status:400});
      const user=sessions.get(token);
      user.factors=[{id:'authenticator',factor_type:'totp',status:'verified'}];
      const access_token='test.'+Buffer.from(JSON.stringify({aal:'aal2'})).toString('base64url')+'.token';
      sessions.set(access_token,user);
      return Response.json({access_token,expires_in:3600});
    }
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
    assert.match((await blocked.json()).error,/evidence from your own account/);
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
  await t.test('private Supabase files use scoped uploads and verified attachment records', async () => {
    const { files, download, uploadFile } = mod.exports;
    const priorFetch = globalThis.fetch;
    const objects = new Map();
    let bucket, session = replacement;
    const send = (cookie, data) => files.POST(new Request(origin+'/api/files',{
      method:'POST',headers:{cookie, origin,'Content-Type':'application/json'},body:JSON.stringify(data),
    }));
    const open = (cookie,id) => download.GET(request(cookie),{params:Promise.resolve({id})});
    globalThis.fetch = async (url,opts) => {
      if (url === '/api/files') return send(session, JSON.parse(opts.body));
      if (!url.startsWith('https://project.supabase.co/storage/v1/')) return priorFetch(url,opts);
      const path = new URL(url).pathname.slice('/storage/v1'.length);
      if (opts.method === 'PUT') {
        assert.equal(opts.credentials,'omit');
        assert.equal(opts.headers.apikey,undefined);
        assert.equal(new URL(url).searchParams.get('token'),'single-use');
        objects.set(path.split('/sign/')[1],opts.body);
        return Response.json({});
      }
      assert.equal(opts.headers.apikey,'sb_secret_test');
      if (path === '/bucket') {
        bucket = JSON.parse(opts.body);
        assert.equal(bucket.public,false);
        assert.equal(bucket.file_size_limit,10*1024*1024);
        return Response.json({});
      }
      if (path === '/bucket/horte-evidence') return bucket ? Response.json(bucket) : Response.json({statusCode:'404'},{status:400});
      if (path.startsWith('/object/upload/sign/')) {
        assert.equal(opts.headers['x-upsert'],'false');
        return Response.json({url:path+'?token=single-use'});
      }
      const file = objects.get(path.split('/authenticated/')[1]);
      if (!file) return new Response(null,{status:404});
      if (opts.headers.Range) return new Response(file.slice(0,12),{status:206,headers:{
        'Content-Type':file.type,'Content-Range':'bytes 0-11/'+file.size,
      }});
      return new Response(file,{headers:{'Content-Type':file.type,'Content-Length':String(file.size)}});
    };
    try {
      const file = new File(['%PDF-1.4 private test receipt'],'receipt.pdf',{type:'application/pdf'});
      const prepare = {action:'prepare',purpose:'receipt',name:file.name,type:file.type,size:file.size};
      assert.equal((await send('',prepare)).status,401);
      assert.equal((await send(director,prepare)).status,403);
      assert.equal((await send(replacement,{...prepare,purpose:'transfer'})).status,403);
      assert.equal((await send(replacement,{...prepare,size:11*1024*1024})).status,400);
      const id = await uploadFile(file,undefined,true);
      assert.equal((await open('',id)).status,401);
      const view = await open(director,id);
      assert.equal(view.status,200);
      assert.equal(view.headers.get('cache-control'),'private, no-store');
      assert.equal(await view.text(),await file.text());
      assert.equal((await send(replacement,{...prepare,action:'finish',id})).status,200);
      assert.equal((await send(director,{...prepare,purpose:'transfer',action:'finish',id})).status,404);
      assert.equal((await db.query('select id from horte.attachments')).rows.length,1);
      bucket.public=true;
      assert.equal((await send(replacement,prepare)).status,503);
      bucket.public=false;
      await assert.rejects(uploadFile(new File(['invalid content'],'fake.pdf',{type:file.type}),undefined,true),/contents/);
      session=director;
      const proof=await uploadFile(file,'transfer',true);
      const expense = attachmentId => post(replacement,{revision:3,operationId:crypto.randomUUID(),action:{type:'expense.save',
        payload:{date:refreshed.actor.today,crop:'shared',category:'fuel',asset:'Tractor',supplier:'Test vendor',description:'Diesel invoice',amount:50000,reference:'INV-01',attachmentId}}});
      assert.equal((await expense(proof)).status,400);
      const saved=await expense(id);
      assert.equal(saved.status,200,await saved.clone().text());
      assert.equal((await saved.json()).state.expenses[0].attachmentId,id);
      objects.clear();
      assert.equal((await open(replacement,id)).status,404);
    } finally { globalThis.fetch = priorFetch; }
  });
  await t.test('director-managed permanent mailbox keeps distinct employee history and revokes old sessions', async t=>{
    const email='manager@example.test';
    const manage=async(action,data={},cookie=director)=>{
      const state=await (await get(director)).json();
      const member=state.state.members.find(m=>m.email===email);
      return accounts.POST(request(cookie,{email,action,role:'manager',expectedSince:member?.accessSince??null,...data}));
    };
    const temp='Unique temporary secret 1',personal='Private employee password 1';
    const sign=(password,newPassword)=>auth.POST(request('',{action:'login',email,password,newPassword}));
    const cookie=async password=>{
      const res=await sign(password);
      assert.equal(res.status,200,await res.clone().text());
      return res.headers.get('set-cookie').split(';')[0];
    };
    const assign={name:'First manager',password:temp};
    assert.equal((await manage('assign',assign,replacement)).status,403);
    assert.equal((await manage('assign',{...assign,email:users.director.email})).status,400);
    assert.equal((await manage('assign',{...assign,password:'short'})).status,400);
    const created=await manage('assign',assign);
    assert.equal(created.status,200,await created.clone().text());
    const initial=await sign(temp);
    assert.equal(initial.headers.get('set-cookie'),null);
    assert.equal((await initial.json()).changeRequired,true);
    assert.equal((await sign(temp,temp)).status,400);
    assert.equal((await sign(temp,personal)).status,200);
    assert.equal((await sign(temp)).status,401);
    const original=await cookie(personal);
    const actor=(await (await get(original)).json()).actor;
    assert.equal(actor.name,'First manager');
    assert.equal((await manage('logout')).status,200);
    assert.equal((await get(original)).status,403);
    const again=await cookie(personal);
    assert.equal((await manage('suspend')).status,200);
    assert.equal((await get(again)).status,403);
    assert.equal((await sign(personal)).status,403);
    assert.equal((await manage('reset',{password:temp})).status,200);
    assert.equal((await sign(temp,personal)).status,200);
    const afterReset=await cookie(personal);
    assert.equal((await (await get(afterReset)).json()).actor.id,actor.id);
    assert.equal((await manage('replace',{name:'New manager',password:temp})).status,200);
    assert.equal((await get(afterReset)).status,403);
    assert.equal((await sign(personal)).status,401);
    assert.equal((await sign(temp,'Second personal password')).status,200);
    const next=await cookie('Second personal password');
    const second=(await (await get(next)).json()).actor;
    assert.notEqual(second.id,actor.id);
    assert.equal(second.email,email);
    assert.equal(second.name,'New manager');
    assert.equal((await get(afterReset)).status,403);
    await t.test('hosted daily allocations, coffee handovers and direct Hass receipts persist across authenticated requests',async()=>{
      async function write(session,type,payload) {
        const {revision}=await (await get(session)).json();
        const result=await post(session,{revision,action:{type,payload},operationId:crypto.randomUUID()});
        assert.equal(result.status,200,type+' '+(result.ok?'':await result.text()));
        return (await result.json()).state;
      }
      const day=new Date(second.today+'T12:00:00Z');
      if(day.getUTCDay()===0) day.setUTCDate(day.getUTCDate()-1);
      const date=day.toISOString().slice(0,10), product='Fresh cherries',unit='kg';
      const harvest=await write(replacement,'coffee.save',{date,kind:'harvest',item:product,harvestForm:product,
        block:'Coffee block',unit,quantity:20,reference:'Load 01'});
      const {id,version}=harvest.coffeeEntries.at(-1);
      await write(next,'coffee.approve',{id,version});
      const priced=await write(next,'coffee.price',{effectiveFrom:date,product,unit,price:4000});
      const invoice=await write(replacement,'sale.save',{crop:'coffee',date,product,unit,price:4000,
        priceId:priced.coffeePrices[0].id,quantity:10,buyer:'Buyer',buyerAddress:'Town',buyerPhone:'0700000001',
        managerEmail:email,amount:40000,method:'cash',paymentReference:'VOUCHER-01'});
      assert.equal(invoice.sales[0].received,0);
      const approved=await write(next,'sale.review',{id:invoice.coffeeTransactions[0].id,decision:'approve'});
      assert.equal(approved.sales[0].received,40000);
      const transfer=await write(next,'livestock.handover',{date,fund:'coffee',amount:40000,method:'mobile',reference:'SEND-01'});
      await write(director,'livestock.receive',{fund:'coffee',id:transfer.coffeeTransactions.at(-1).id,decision:'approve'});
      const saved=(await (await get(replacement)).json()).state;
      assert.equal(saved.coffeeTransactions[0].reviewedBy,second.id);
      assert.equal(saved.coffeeTransactions.at(-1).status,'approved');
      assert.equal(saved.sales[0].coffeePriceId,saved.coffeePrices[0].id);
      assert.match(JSON.stringify(await onlineSnapshot(db)),/SEND-01/);
      const hass=await write(replacement,'hass.save',{date,kind:'harvest',item:'Avocados',grade:'Grade A',
        block:'Hass block',unit,quantity:100,reference:'HASS-1'});
      const batch=hass.hassEntries.at(-1);
      await write(next,'hass.approve',{id:batch.id,version:batch.version});
      const rates=await write(next,'hass.price',{effectiveFrom:date,product:'Grade A',unit,price:2000});
      const submitted=await write(replacement,'sale.save',{crop:'hass',date,product:'Grade A',unit,price:2000,
        priceId:rates.hassPrices[0].id,quantity:10,buyer:'Buyer',buyerAddress:'Town',buyerPhone:'0700000001',
        amount:20000,method:'mobile',paymentReference:'HASS-DIRECT-1'});
      const receipt=submitted.hassTransactions[0];
      await write(director,'sale.review',{id:receipt.id,decision:'approve'});
      const refreshed=(await (await get(replacement)).json()).state;
      assert.equal(refreshed.hassTransactions[0].status,'approved');
      assert.equal(refreshed.sales.find(s=>s.id===receipt.saleId).received,20000);
      assert.equal(refreshed.coffeeTransactions.length,saved.coffeeTransactions.length);
      assert.match(JSON.stringify(await onlineSnapshot(db)),/HASS-DIRECT-1/);
      day.setUTCDate(day.getUTCDate()+1-day.getUTCDay());
      const workDate=second.today;
      const planKey={weekStart:day.toISOString().slice(0,10),workDate,sector:date===workDate?'coffee':'cattle'};
      const proposed=await write(replacement,'plan.submit',{...planKey,supervisor:'Field supervisor',reference:'Book 1',
        tasks:[{activity:'Harvest',date:workDate,location:'Block A',workers:2,target:20,production:true}]});
      await write(next,'plan.review',{...planKey,version:proposed.weeklyPlans[0].version,decision:'approve'});
      const savedPlan=(await (await get(director)).json()).state.weeklyPlans[0];
      assert.equal(savedPlan.approved.reference,'Book 1');
      assert.equal(savedPlan.approved.tasks[0].target,20);
      assert.equal(savedPlan.draft,undefined);
      const care={weekStart:planKey.weekStart,workDate,sector:'poultry'};
      const book=await write(replacement,'plan.submit',{...care,supervisor:'Supervisor',reference:'Book 2',
        tasks:[{id:'draft_feed',date:workDate,activity:'Feed',location:'Unit A',workers:2,target:6,unit:'kg'},
          {date:workDate,activity:'Collect eggs',sharedWith:'draft_feed',workers:2,target:120,production:true,location:'Unit A'}]});
      const careState=await write(next,'plan.review',{...care,decision:'approve',version:book.weeklyPlans.find(p=>p.sector==='poultry').version});
      const poultryPlan=careState.weeklyPlans.find(p=>p.sector==='poultry');
      await write(replacement,'plan.allocate',{...care,date:workDate,version:poultryPlan.version,reason:'Leave',reference:'Page 5',
        available:1,assignments:poultryPlan.approved.tasks.map(t=>({taskId:t.id,workers:1}))});
      const recorded=(await (await get(director)).json()).state.weeklyPlans.find(p=>p.sector==='poultry');
      assert.equal(recorded.allocations[0].assignments[1].workers,1);
      assert.equal(recorded.approved.tasks[1].sharedWith,recorded.approved.tasks[0].id);
      assert.equal(recorded.approved.tasks[1].workers,2);
    });
    unavailable=true;
    assert.equal((await manage('reset',{password:temp})).status,409);
    assert.equal((await get(next)).status,403);
    unavailable=false;
    const copy=JSON.stringify(await onlineSnapshot(db));
    assert.doesNotMatch(copy,/Unique temporary secret|Private employee password|Second personal password/);
    assert.match(copy,/First manager/);assert.match(copy,/New manager/);assert.match(copy,/account.replace/);
  });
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
  await t.test('director must verify the authenticator before receiving estate access',async()=>{
    const owner=(await login(users.director)).headers.get('set-cookie').split(';')[0];
    const enroll=await accounts.POST(request(owner,{action:'enrollFactor',password:'correct'}));
    assert.equal((await enroll.json()).factorId,'authenticator');
    const verify=await accounts.POST(request(owner,{action:'verifyFactor',factorId:'authenticator',code:'123456'}));
    assert.equal(verify.status,200);
    assert.equal((await get(verify.headers.get('set-cookie').split(';')[0])).status,200);
    assert.notEqual((await get(owner)).status,200);
    const first=await login(users.director);
    assert.equal((await first.json()).factorRequired,true);
    assert.equal(first.headers.get('set-cookie'),null);
    const second=code=>auth.POST(request('',{action:'login',email:users.director.email,password:'correct',code}));
    assert.equal((await second('000000')).status,401);
    const valid=await second('123456');
    assert.equal((await get(valid.headers.get('set-cookie').split(';')[0])).status,200);
  });
});
