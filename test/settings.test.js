'use strict';
// CONTRACT §8: keys from the Dashboard's module.env (re-read, win over .env,
// never logged); §3 the office time zone header; the PatNum 8133 write rule.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createSettings, parseEnvText } = require('../lib/shared-config');
const { createSwitchableOd } = require('../lib/od');
const { createApp } = require('../lib/app');
const { createClaude } = require('../lib/claude');
const { createStore } = require('../lib/store');
const { officeFromHeaders, tdcSignature } = require('../lib/tdc-verify');
const { writeAllowed, parseWritePatNums } = require('../lib/writer');
const { fakeGateway, fakeClaude, PLAN_ANSWER, GW_KEY, startApp, makeDraft, formState } = require('./helpers');

const tmp = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'voice-settings-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const SECRET_A = 'a1'.repeat(32);
const SECRET_B = 'b2'.repeat(32);

test('module.env wins over .env, is re-read, and only its allowed keys count', (t) => {
  const dir = tmp(t);
  const file = path.join(dir, 'module.env');
  const logs = []; const changes = [];
  const s = createSettings({ file, env: { GATEWAY_KEY: 'from-dotenv', TDC_STAGE: 'design' }, log: (m) => logs.push(m), onChange: (c) => changes.push(c) });
  s.reload();
  assert.equal(s.get('GATEWAY_KEY'), 'from-dotenv', 'no file: .env');
  fs.writeFileSync(file, 'MODULE_SECRET=secret-value-1\nGATEWAY_KEY=odg_from_dashboard\nANTHROPIC_API_KEY=sk-ant-x\nTDC_STAGE=live\n');
  assert.deepEqual(s.reload().sort(), ['ANTHROPIC_API_KEY', 'GATEWAY_KEY', 'MODULE_SECRET']);
  assert.equal(s.get('GATEWAY_KEY'), 'odg_from_dashboard');
  assert.equal(s.get('TDC_STAGE'), 'design', 'the file can never change the stage');
  assert.deepEqual(s.reload(), [], 'unchanged file: nothing to do');
  fs.writeFileSync(file, 'MODULE_SECRET=secret-value-2\nGATEWAY_KEY=odg_from_dashboard\n');
  assert.deepEqual(s.reload().sort(), ['ANTHROPIC_API_KEY', 'MODULE_SECRET']);
  fs.rmSync(file);
  s.reload();
  assert.equal(s.get('GATEWAY_KEY'), 'from-dotenv', 'file gone: back to .env');
  assert.equal(changes.length, 3);
  const all = logs.join('\n');
  for (const v of ['secret-value', 'odg_from_dashboard', 'sk-ant-x']) assert.ok(!all.includes(v), `value ${v} logged`);
  assert.deepEqual(s.describe().find((k) => k.name === 'GATEWAY_KEY'), { name: 'GATEWAY_KEY', set: true, from: '.env' });
  assert.ok(!JSON.stringify(s.describe()).includes('from-dotenv'));
});

test('parseEnvText handles quotes, comments and Windows line ends', () => {
  assert.deepEqual(parseEnvText('# note\r\nA="1"\r\nB=two\r\n'), { A: '1', B: 'two' });
});

test('a new module secret and gateway key work without a restart', async (t) => {
  const dir = tmp(t);
  const file = path.join(dir, 'module.env');
  const gateway = fakeGateway();
  const settings = createSettings({ file, env: {}, log: () => {} });
  settings.reload();
  const od = createSwitchableOd({ getUrl: () => settings.get('GATEWAY_URL'), getKey: () => settings.get('GATEWAY_KEY'), fetch: gateway.fetch });
  const claude = fakeClaude(() => PLAN_ANSWER);
  const app = createApp({
    getSecret: () => settings.get('MODULE_SECRET'), stage: 'design', od, settings,
    claude: createClaude({ getApiKey: () => settings.get('ANTHROPIC_API_KEY'), fetch: claude.fetch }),
    store: createStore({ dir: path.join(dir, 'data') }), log: () => {},
  });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => { app.stop(); app.server.close(r); }));
  const port = app.server.address().port;
  const get = async (p, secret) => {
    const time = String(Date.now());
    const h = { 'X-TDC-User': 'drsmith', 'X-TDC-Name': 'Dr Smith', 'X-TDC-Roles': 'owner', 'X-TDC-Base': '/m/voice', 'X-TDC-Time': time, 'X-TDC-Sig': tdcSignature(secret, time, 'GET', p, 'drsmith', 'owner', '/m/voice') };
    const r = await fetch(`http://127.0.0.1:${port}${p}`, { headers: h });
    return { status: r.status, text: await r.text() };
  };

  // Nothing set yet: only /health answers; patient pages wait for the gateway key.
  assert.equal((await fetch(`http://127.0.0.1:${port}/health`)).status, 200);
  assert.equal((await get('/', SECRET_A)).status, 401);
  fs.writeFileSync(file, `MODULE_SECRET=${SECRET_A}\n`);
  settings.reload();
  await app.checkStage();
  const paused = await get('/?q=Apple', SECRET_A);
  assert.equal(paused.status, 503);
  assert.match(paused.text, /no gateway key yet/);

  // The Dashboard adds the gateway key and Anthropic key, then changes the secret.
  fs.writeFileSync(file, `MODULE_SECRET=${SECRET_A}\nGATEWAY_KEY=${GW_KEY}\nANTHROPIC_API_KEY=sk-test-not-real\n`);
  settings.reload();
  await app.checkStage();
  assert.equal((await get('/?q=Apple', SECRET_A)).status, 200);
  const settingsPage = await get('/settings', SECRET_A);
  assert.match(settingsPage.text, /Anthropic key<\/th><td><span class="tdc-badge-ok">Set ✓<\/span> <span class="tdc-muted">from Dashboard/);
  assert.ok(!settingsPage.text.includes('sk-test-not-real') && !settingsPage.text.includes(GW_KEY) && !settingsPage.text.includes(SECRET_A));
  fs.writeFileSync(file, `MODULE_SECRET=${SECRET_B}\nGATEWAY_KEY=${GW_KEY}\nANTHROPIC_API_KEY=sk-test-not-real\n`);
  settings.reload();
  assert.equal((await get('/', SECRET_A)).status, 401, 'old secret refused');
  assert.equal((await get('/', SECRET_B)).status, 200, 'new secret works');
  assert.equal(claude.requests.length, 0);
});

test('the Anthropic key is read on each Draft', async () => {
  let key = '';
  const seen = [];
  const c = createClaude({ getApiKey: () => key, fetch: async (u, init) => { seen.push(init.headers['x-api-key']); return new Response('{"content":[]}', { status: 200 }); } });
  await assert.rejects(c.message({ system: '', messages: [] }), /Dashboard → Settings → Connections/);
  key = 'sk-new';
  await c.message({ system: '', messages: [] });
  assert.deepEqual(seen, ['sk-new']);
});

test('X-TDC-Office: time zone, clinic days and closed dates; bad parts ignored', () => {
  const o = officeFromHeaders({ headers: { 'x-tdc-office': 'tz=America/Denver;days=1,2,3,4,9;closed=2026-12-24,2026-12-25,nope' } });
  assert.deepEqual(o, { tz: 'America/Denver', days: [1, 2, 3, 4], closed: ['2026-12-24', '2026-12-25'] });
  assert.deepEqual(officeFromHeaders({ headers: { 'x-tdc-office': 'tz=Not/AZone' } }), { tz: null, days: null, closed: null });
  assert.deepEqual(officeFromHeaders({ headers: {} }), { tz: null, days: null, closed: null });
});

test('the office time zone from the Dashboard sets "today"', async () => {
  const t = await startApp();
  try {
    const pages = require('../lib/pages');
    const before = pages.getTimeZone();
    await t.request('GET', '/', { ...t.as.doctor, headers: { 'X-TDC-Office': 'tz=Pacific/Honolulu;days=1,2,3,4' } });
    assert.equal(pages.getTimeZone(), 'Pacific/Honolulu');
    pages.setTimeZone(before);
    process.env.TZ = before;
  } finally { await t.close(); }
});

test('real Open Dental: Confirm writes only to PatNum 8133 in every stage, until WRITE_PATNUMS=all', () => {
  for (const stage of ['design', 'live']) {
    assert.equal(writeAllowed({ stage, gatewayFake: false, writePatNums: [8133] }, 8133).ok, true);
    assert.equal(writeAllowed({ stage, gatewayFake: false, writePatNums: [8133] }, 101).ok, false);
    assert.match(writeAllowed({ stage, gatewayFake: false, writePatNums: [8133] }, 101).why, /PatNum 8133/);
  }
  assert.equal(writeAllowed({ stage: 'live', gatewayFake: false, writePatNums: 'all' }, 101).ok, true);
  assert.equal(writeAllowed({ stage: 'design', gatewayFake: true, writePatNums: [8133] }, 101).ok, true, 'fake data');
  assert.equal(parseWritePatNums(''), 'all', 'empty = any patient (#22)');
  assert.equal(parseWritePatNums(undefined), 'all');
  assert.equal(parseWritePatNums('ALL'), 'all');
  assert.deepEqual(parseWritePatNums('8133, 9000'), [8133, 9000]);
  assert.throws(() => parseWritePatNums('8133,x'));
});

test('live stage with real Open Dental: a draft for another patient is not written', async () => {
  const t = await startApp({ stage: 'live', gateway: fakeGateway({ stage: 'live', fake: false }) });
  try {
    const id = await makeDraft(t, { who: t.as.doctor, patNum: 101 });
    const page = await t.request('GET', `/draft/${id}`, t.as.doctor);
    assert.match(page.text, /Testing<\/strong>/);
    const f = new URLSearchParams({ version: formState(page.text).version, target: 'none', action: 'confirm' });
    for (const { i, id: lid } of formState(page.text).ids) f.set(`l${i}.id`, lid);
    await t.request('POST', `/draft/${id}`, { ...t.as.doctor, body: f });
    assert.equal(t.gateway.writes().length, 0);
  } finally { await t.close(); }
});

test('server.js --check: good and bad settings', () => {
  const { spawnSync } = require('node:child_process');
  const run = (env) => spawnSync(process.execPath, [path.join(__dirname, '..', 'server.js'), '--check'], { encoding: 'utf8', env: { PATH: process.env.PATH, ...env } });
  assert.equal(run({ DATA_DIR: os.tmpdir() }).status, 0, 'office: nothing to set');
  assert.match(run({ TDC_DEMO_ONLY: 'on', DATA_DIR: os.tmpdir() }).stdout, /demo only/);
  assert.match(run({ TDC_STAGE: 'design', DATA_DIR: os.tmpdir() }).stdout, /demo only/, 'retired TDC_STAGE still accepted');
  assert.equal(run({ TDC_DEMO_ONLY: 'maybe' }).status, 1);
  assert.equal(run({ TDC_STAGE: 'nope' }).status, 1);
  assert.match(run({ TDC_STAGE: 'live', HOST: '0.0.0.0' }).stderr, /HOST must be 127\.0\.0\.1/);
  assert.match(run({ TDC_STAGE: 'live', WRITE_PATNUMS: 'x' }).stderr, /WRITE_PATNUMS/);
});
