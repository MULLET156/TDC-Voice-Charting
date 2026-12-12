'use strict';
// CONTRACT §8 recheck file: forget cached Open Dental answers, re-check demo or real, delete the file.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { watchRecheck } = require('../lib/recheck');
const { startApp, fakeGateway } = require('./helpers');

test('recheck file: handled once, then deleted; a failure leaves it for the next try', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'voice-recheck-'));
  const file = path.join(dir, 'recheck');
  let calls = 0;
  let fail = true;
  const w = watchRecheck({ file, onRecheck: async () => { calls++; if (fail) throw Object.assign(new Error('x'), { code: 'unreachable' }); } });
  assert.equal(await w.tick(), false, 'no file, nothing to do');
  fs.writeFileSync(file, '');
  assert.equal(await w.tick(), false);
  assert.ok(fs.existsSync(file), 'kept after a failure');
  fail = false;
  assert.equal(await w.tick(), true);
  assert.ok(!fs.existsSync(file), 'deleted once done');
  assert.equal(calls, 2);
});

test('app.recheck: a switch from demo to real is seen at once and the caches are cleared', async () => {
  const g = fakeGateway({ stage: 'design', fake: false, opendental: 'demo' });
  const t = await startApp({ gateway: g, demoOnly: false });
  try {
    assert.equal(t.app.state.openDental, 'demo');
    await t.request('GET', '/?q=Test', t.as.doctor);
    g.health.opendental = 'real';
    await t.app.recheck();
    assert.equal(t.app.state.openDental, 'real');
    await t.request('GET', '/?pat=8133', t.as.doctor);
    g.health.opendental = 'not-set';
    await t.app.recheck();
    assert.match(t.app.state.paused, /Settings → Connections/);
  } finally { await t.close(); }
});

test('paused at start (gateway not up yet): checks again every 5 s, and a short pause is not logged (#36)', async () => {
  const g = fakeGateway({ stage: 'live', fake: false, opendental: 'not-set' });
  const t = await startApp({ gateway: g, demoOnly: false });
  try {
    assert.ok(t.app.state.paused);
    const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'lib', 'app.js'), 'utf8');
    assert.match(src, /PAUSED_EVERY_MS = 5 \* 1000/);
    assert.match(src, /PAUSE_LOG_AFTER_MS = 2 \* 60 \* 1000/);
    g.health.opendental = 'real';
    await t.app.checkStage();
    assert.ok(!t.app.state.paused);
    assert.ok(!t.logs.some((l) => /"event":"(paused|resumed)"/.test(l)), 'a start-up race leaves no paused line');
  } finally { await t.close(); }
});

test('manifest says the module uses AI (#19)', async () => {
  const t = await startApp();
  try {
    const m = JSON.parse((await t.request('GET', '/manifest.json', t.as.doctor)).text);
    assert.deepEqual(m.uses, ['ai']);
    assert.equal(m.opendental, 'write');
  } finally { await t.close(); }
});
