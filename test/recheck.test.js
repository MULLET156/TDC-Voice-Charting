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
