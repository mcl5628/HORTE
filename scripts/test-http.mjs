import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Runs the real Next.js HTTP server against a disposable database. No real
// estate records or credentials are read or changed by this test.
const project = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const directory = await mkdtemp(join(tmpdir(), 'horte-http-'));
const port = Number(process.env.HORTE_TEST_PORT || 3137);
let server;
let serverLog = '';
let origin = `http://localhost:${port}`;
let cookie = '';

async function start(hostname) {
  serverLog = '';
  server = spawn(process.execPath, [join(project, 'node_modules/next/dist/bin/next'), 'dev', '--hostname', hostname, '--port', String(port)], {
    cwd: project,
    env: { ...process.env, HORTE_DATA_DIR: directory, NEXT_TELEMETRY_DISABLED: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  await new Promise((resolveReady, reject) => {
    const timer = setTimeout(() => reject(new Error('The test server did not become ready.')), 30000);
    const onData = chunk => {
      serverLog = (serverLog + chunk.toString()).slice(-8000);
      if (serverLog.includes('Ready in')) { clearTimeout(timer); resolveReady(); }
    };
    server.stdout.on('data', onData);
    server.stderr.on('data', onData);
    server.once('error', error => { clearTimeout(timer); reject(error); });
    server.once('exit', code => { clearTimeout(timer); reject(new Error(`Test server exited (${code}).`)); });
  });
}

async function stop() {
  if (!server || server.exitCode !== null) return;
  const child = server;
  await new Promise(resolveClosed => {
    const timer = setTimeout(() => child.kill('SIGKILL'), 5000);
    child.once('close', () => { clearTimeout(timer); resolveClosed(); });
    child.kill('SIGTERM');
  });
  server = undefined;
}

async function request(path, body, extraHeaders = {}) {
  const response = await fetch(origin + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { Origin: origin, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(cookie ? { Cookie: cookie } : {}), ...extraHeaders },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(30000),
  });
  const data = await response.json();
  const setCookie = response.headers.get('set-cookie');
  if (setCookie) cookie = setCookie.split(';')[0];
  return { response, data };
}

try {
  await start('127.0.0.1');
  const initial = await request('/api/auth');
  assert.equal(initial.response.status, 200);
  assert.equal(initial.data.setupRequired, true);
  const password = randomBytes(24).toString('base64url');
  const setup = await request('/api/auth', { action: 'setup', name: 'HTTP Test Owner', email: 'owner@horte-test.example', password });
  assert.equal(setup.response.status, 200, JSON.stringify(setup.data));
  let estate = await request('/api/state');
  assert.equal(estate.response.status, 200);
  assert.deepEqual(estate.data.actor.roles, ['director']);
  const saved = await request('/api/state', {
    operationId: randomUUID(), revision: estate.data.revision,
    action: { type: 'person.save', payload: { workerNo: '0007', name: 'HTTP Test Worker', kind: 'staff', staffRole: 'clerk', team: 'tea_pluckers', active: true } },
  });
  assert.equal(saved.response.status, 200, JSON.stringify(saved.data));
  assert.equal(saved.data.state.people[0].workerNo, '0007');
  const wrongOrigin = await request('/api/auth', { action: 'logout' }, { Origin: 'https://outside.example' });
  assert.equal(wrongOrigin.response.status, 403);

  const form = new FormData();
  form.set('purpose', 'transfer');
  form.set('file', new Blob(['%PDF-1.4\n% HORTE HTTP fixture\n%%EOF'], { type: 'application/pdf' }), 'test-receipt.pdf');
  const uploaded = await fetch(origin + '/api/files', { method: 'POST', headers: { Origin: origin, Cookie: cookie }, body: form });
  const attachment = await uploaded.json();
  assert.equal(uploaded.status, 200, JSON.stringify(attachment));
  const evidence = await fetch(origin + '/api/files/' + attachment.id, { headers: { Cookie: cookie } });
  assert.equal(evidence.status, 200);
  assert.match(await evidence.text(), /HORTE HTTP fixture/);
  assert.equal((await fetch(origin + '/api/files/' + attachment.id)).status, 401);
  await request('/api/auth', { action: 'logout' });
  assert.equal((await request('/api/state')).response.status, 401);
  assert.equal((await request('/api/auth', { action: 'login', email: 'owner@horte-test.example', password })).response.status, 200);
  await stop();

  // Switching from localhost to its IPv4 address exercises Next's Host/Origin
  // behavior while listening on all interfaces, without another device.
  await start('0.0.0.0');
  origin = `http://127.0.0.1:${port}`;
  assert.equal((await request('/api/auth')).data.setupRequired, false);
  estate = await request('/api/state');
  assert.equal(estate.response.status, 200);
  assert.equal(estate.data.state.people[0].name, 'HTTP Test Worker');
  const changed = await request('/api/state', {
    operationId: randomUUID(), revision: estate.data.revision,
    action: { type: 'person.save', payload: { ...estate.data.state.people[0], notes: 'Saved after restart through another host address.' } },
  });
  assert.equal(changed.response.status, 200, JSON.stringify(changed.data));
  const retained = await fetch(origin + '/api/files/' + attachment.id, { headers: { Cookie: cookie } });
  assert.equal(retained.status, 200);
  console.log('PASS real Next.js HTTP: setup/login, localhost Origin, worker save, private receipt upload, logout, restart persistence and alternate-host saves.');
} catch (error) {
  console.error(serverLog);
  throw error;
} finally {
  await stop();
  await rm(directory, { recursive: true, force: true });
}
