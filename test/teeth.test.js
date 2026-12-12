'use strict';
// Tooth numbering: shown and typed the office's way (Universal or FDI, matching
// Open Dental by default), always kept and sent to Open Dental as Universal.
const test = require('node:test');
const assert = require('node:assert/strict');
const teeth = require('../lib/teeth');
const { startApp, makeDraft, formState, fakeGateway, fakeClaude, jsonResponse } = require('./helpers');

test('Universal <-> FDI for every permanent and baby tooth', () => {
  const pairs = { 1: 18, 8: 11, 9: 21, 14: 26, 16: 28, 17: 38, 19: 36, 24: 31, 25: 41, 30: 46, 32: 48, A: 55, E: 51, F: 61, J: 65, K: 75, O: 71, P: 81, T: 85 };
  for (const [u, f] of Object.entries(pairs)) {
    assert.equal(teeth.show(u, 'fdi'), String(f), `${u} -> ${f}`);
    assert.equal(teeth.toUniversal(String(f), 'fdi'), u, `${f} -> ${u}`);
  }
  // Every one of the 52 teeth goes there and back.
  const all = [...Array.from({ length: 32 }, (_, i) => String(i + 1)), ...'ABCDEFGHIJKLMNOPQRST'];
  assert.equal(new Set(all.map((u) => teeth.show(u, 'fdi'))).size, 52);
  for (const u of all) assert.equal(teeth.toUniversal(teeth.show(u, 'fdi'), 'fdi'), u);
  assert.equal(teeth.show('30', 'universal'), '30');
});

test('a number that is not a tooth in the office numbering is refused, never read as Universal', () => {
  for (const bad of ['19', '9', '49', '56', '90', 'K']) assert.equal(teeth.toUniversal(bad, 'fdi'), null, bad);
  for (const bad of ['33', '0', 'U', '36']) assert.equal(teeth.toUniversal(bad, 'universal'), null, bad);
  assert.deepEqual(teeth.rangeToUniversal('15, 14,13', 'fdi'), { range: '4,5,6', bad: [] });
  assert.deepEqual(teeth.rangeToUniversal('15,19', 'fdi'), { range: '4', bad: ['19'] });
});

test("Open Dental's setting: 0 Universal, 1 FDI, Haderup/Palmer fall back with a note", () => {
  assert.deepEqual(teeth.fromOpenDental(0), { system: 'universal' });
  assert.deepEqual(teeth.fromOpenDental('1'), { system: 'fdi' });
  assert.match(teeth.fromOpenDental(3).note, /Palmer/);
  assert.equal(teeth.fromOpenDental(undefined), null);
});

/** A fake gateway that also answers the requested "tooth_numbering" report. */
function gatewayWithNumbering(value) {
  const g = fakeGateway();
  const inner = g.fetch;
  g.fetch = async (url, init) => {
    if (new URL(url).pathname === '/v1/reports/tooth_numbering') return jsonResponse(200, { rows: [{ UseInternationalToothNumbers: value }], truncated: false });
    return inner(url, init);
  };
  return g;
}

test('Settings: Universal or FDI chosen by hand wins; "Match Open Dental" falls back to Universal when it cannot be read', async () => {
  const t = await startApp(); // the plain fake gateway has no tooth_numbering report
  try {
    let s = await t.request('GET', '/settings', t.as.owner);
    assert.match(s.text, /<option value="match" selected>Match Open Dental \(now: Universal\)/);
    assert.match(s.text, /can&#39;t be read yet, so Universal is used/);
    await t.request('POST', '/settings', { ...t.as.owner, body: { model: '', words: '', numbering: 'fdi' } });
    s = await t.request('GET', '/settings', t.as.owner);
    assert.match(s.text, /<option value="fdi" selected>FDI/);
    const home = await t.request('GET', '/?pat=8133', t.as.doctor);
    assert.match(home.text, /Crown on three six/);
  } finally { await t.close(); }
});
