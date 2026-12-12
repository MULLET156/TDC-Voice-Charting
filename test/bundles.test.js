'use strict';
// Code bundles, findings (conditions) and the "saved but the check said no" case (#38).
// MADE-UP DATA ONLY.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp, makeDraft, editForm, fakeGateway, fakeClaude, GW_KEY } = require('./helpers');
const { parseBundles } = require('../lib/bundles');
const { sameSurfaces } = require('../lib/drafting');
const { createOd } = require('../lib/od');

test('bundles: "main -> added" lines are read, bad lines are explained', () => {
  const r = parseBundles('D2740 -> N4119\nd6010: D6056, D6058\n\n# a comment\nD2740 → D9981');
  assert.deepEqual(r.problems, []);
  assert.deepEqual(r.bundles, [{ code: 'D2740', add: ['N4119', 'D9981'] }, { code: 'D6010', add: ['D6056', 'D6058'] }]);
  assert.match(parseBundles('D2740 N4119').problems[0], /Line 1/);
  assert.match(parseBundles('D2740 -> D2740').problems[0], /itself/);
  assert.equal(sameSurfaces('DO', 'OD'), true);
  assert.equal(sameSurfaces('DO', 'MO'), false);
});

test('bundles: Settings checks the codes; a crown brings its seat code on the same tooth and priority', async () => {
  const t = await startApp();
  try {
    let r = await t.request('POST', '/settings', { ...t.as.owner, body: { bundles: 'D2740 -> NOPE1' } });
    assert.equal(r.status, 400);
    assert.match(r.text, /NOPE1/);
    r = await t.request('POST', '/settings', { ...t.as.owner, body: { bundles: 'D2740 -> N4119' } });
    assert.equal(r.status, 200);
    const id = await makeDraft(t, { who: t.as.doctor });
    const page = await t.request('GET', `/draft/${id}`, t.as.doctor);
    assert.match(page.text, /All Cer Crn Seat/);
    assert.match(page.text, /code bundle/);
    const done = await t.request('POST', `/draft/${id}`, { ...t.as.doctor, body: editForm(page.text, { action: 'confirm' }) });
    assert.match(done.location, /done/);
    const seat = t.gateway.procs.find((p) => p.PatNum === 8133 && p.CodeNum === 10);
    const crown = t.gateway.procs.find((p) => p.PatNum === 8133 && p.CodeNum === 1);
    assert.equal(seat.ToothNum, crown.ToothNum);
    assert.equal(seat.Priority, crown.Priority);
    assert.equal(seat.ProcStatus, 'TP');
  } finally { await t.close(); }
});

test('findings are charted as conditions, never planned, and read back', async () => {
  const claude = fakeClaude(() => ({ draft: { items: [{ proc_code: 'D2392', tooth: '4', surfaces: 'do', priority: '2', diagnosis: 'Caries' }], findings: [{ proc_code: '15105', tooth: '4', surfaces: 'do' }], warnings: [] } }));
  const t = await startApp({ claude });
  try {
    t.gateway.surfOrder = 'MOIDBFLV5';
    const id = await makeDraft(t, { who: t.as.doctor, dictation: 'Decay on four DO, plan a DO composite.' });
    const page = await t.request('GET', `/draft/${id}`, t.as.doctor);
    assert.match(page.text, /Finding · charted as a condition/);
    const done = await t.request('POST', `/draft/${id}`, { ...t.as.doctor, body: editForm(page.text, { action: 'confirm' }) });
    assert.match(done.location, /done/);
    const read = await t.request('GET', new URL(done.location, 'http://x').pathname.replace(/^\/m\/voice/, ''), t.as.doctor);
    assert.doesNotMatch(read.text, /Check in Open Dental/);
    const mine = t.gateway.procs.filter((p) => p.PatNum === 8133 && p.ProcDate === p.ProcDate && [11, 12].includes(p.CodeNum));
    assert.deepEqual(mine.map((p) => [p.CodeNum, p.ProcStatus, p.Surf]).sort(), [[11, 'Cn', 'OD'], [12, 'TP', 'OD']]);
  } finally { await t.close(); }
});

test('Voice Charting never charts a procedure complete (no fees), only findings', async () => {
  const od = createOd({ url: 'https://gw.invalid', key: 'k', fetch: async () => { throw new Error('should not be called'); } });
  await assert.rejects(() => od.write('od_chart_procedure', { pat_num: 8133, proc_code: 'D2740', status: 'complete', tooth: '30' }), /findings/);
});

test('saved in Open Dental but the check after saving said no: Confirm finds it, puts it on the plan and never writes it twice', async () => {
  const claude = fakeClaude(() => ({ draft: { plan_heading: 'Test plan', items: [{ proc_code: 'D2392', tooth: '4', surfaces: 'OD', priority: '2', diagnosis: 'Caries' }, { proc_code: 'D2740', tooth: '30', priority: '3', diagnosis: 'Cracked Tooth' }], warnings: [] } }));
  const t = await startApp({ claude });
  try {
    // An order Voice Charting doesn't expect: Open Dental saves "DO", the core's check wants "OD".
    t.gateway.surfOrder = 'DO';
    const id = await makeDraft(t, { who: t.as.doctor });
    const page = await t.request('GET', `/draft/${id}`, t.as.doctor);
    const r = await t.request('POST', `/draft/${id}`, { ...t.as.doctor, body: editForm(page.text, { action: 'confirm', target: 'new', heading: 'Test plan' }) });
    assert.match(r.location, /done/);
    const fillings = t.gateway.procs.filter((p) => p.PatNum === 8133 && p.CodeNum === 12);
    assert.equal(fillings.length, 1, 'the filling was not written a second time');
    const plan = t.gateway.plans.find((p) => p.Heading === 'Test plan');
    assert.ok(t.gateway.attaches.some((a) => a.TreatPlanNum === plan.TreatPlanNum && a.ProcNum === fillings[0].ProcNum), 'and it was put on the plan');
  } finally { await t.close(); }
});

test('codes added in Open Dental later are found: the client is rebuilt every 15 minutes', async () => {
  const { createSwitchableOd } = require('../lib/od');
  const g = fakeGateway();
  let t = 0;
  const od = createSwitchableOd({ getUrl: () => 'http://127.0.0.1:8787', getKey: () => GW_KEY, fetch: g.fetch, now: () => t });
  assert.equal(await od.lookupCode('N2740'), null);
  g.codes.push({ CodeNum: 99, ProcCode: 'N2740', Descript: 'Crown Seat - Porcelain/Ceramic', TreatArea: 'Tooth', Fee: 0 });
  assert.equal(await od.lookupCode('N2740'), null, 'still remembered within 15 minutes');
  t += 16 * 60 * 1000;
  assert.equal((await od.lookupCode('N2740')).ProcCode, 'N2740');
});
