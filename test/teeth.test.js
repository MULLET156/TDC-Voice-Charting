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

test('office on FDI (from Open Dental): Claude and the page use FDI, Open Dental gets Universal', async () => {
  const claude = fakeClaude(() => ({ draft: { items: [{ proc_code: 'D2740', tooth: '46', priority: '2', diagnosis: 'Cracked Tooth' }, { proc_code: 'D2393', tooth: '16', surfaces: 'MOD', diagnosis: 'Caries' }], warnings: [] } }));
  const t = await startApp({ gateway: gatewayWithNumbering(1), claude });
  try {
    const id = await makeDraft(t, { who: t.as.doctor, dictation: 'crown on four six, MOD composite on one six' });
    assert.match(t.claude.requests[0].body.system, /FDI \(ISO\) two-digit numbering/);
    const page = await t.request('GET', `/draft/${id}`, t.as.doctor);
    assert.match(page.text, /Tooth \(FDI\)<input name="l0\.tooth" value="46"/);
    assert.match(page.text, /name="l1\.tooth" value="16"/);
    // Confirm: Open Dental gets Universal 30 and 3.
    const f = new URLSearchParams({ version: formState(page.text).version, target: 'none', action: 'confirm' });
    for (const { i, id: lid } of formState(page.text).ids) f.set(`l${i}.id`, lid);
    f.set('l0.procCode', 'D2740'); f.set('l0.tooth', '46'); f.set('l0.priorityDefNum', '502');
    f.set('l1.procCode', 'D2393'); f.set('l1.tooth', '16'); f.set('l1.surfaces', 'MOD');
    f.set('l0.dxDefNum', '602'); f.set('l1.dxDefNum', '601');
    const r = await t.request('POST', `/draft/${id}`, { ...t.as.doctor, body: f });
    assert.match(r.location || '', /done/, r.text);
    const written = t.gateway.procs.filter((p) => p.PatNum === 8133 && p.ProcStatus === 'TP').map((p) => p.ToothNum).sort();
    assert.deepEqual(written, ['3', '30']); // FDI 16 = Universal 3, FDI 46 = Universal 30
    const done = await t.request('GET', r.location.replace('/m/voice', ''), t.as.doctor);
    assert.match(done.text, /#46<\/span>/);
    assert.match(done.text, /#16<\/span>/);
  } finally { await t.close(); }
});

test('FDI: a typed "19" is flagged, not saved as Universal tooth 19', async () => {
  const claude = fakeClaude(() => ({ draft: { items: [{ proc_code: 'D2740', tooth: '19' }], warnings: [] } }));
  const t = await startApp({ gateway: gatewayWithNumbering(1), claude });
  try {
    const id = await makeDraft(t, { who: t.as.doctor });
    const page = await t.request('GET', `/draft/${id}`, t.as.doctor);
    assert.match(page.text, /&quot;19&quot; is not a tooth number in FDI numbering/);
    assert.match(page.text, /value="19"/, 'what was said stays in the box to fix');
    assert.match(page.text, /id="confirm-btn" disabled/);
  } finally { await t.close(); }
});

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
