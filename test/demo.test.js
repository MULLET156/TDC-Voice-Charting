'use strict';
// Against the shared demo Open Dental (opendental-claude `npm run demo`): real gateway, invented
// practice. Runs only when VOICE_DEMO_GATEWAY is set. CI starts the demo for it. On Windows:
// double-click start-demo.cmd in opendental-claude, then `set VOICE_DEMO_GATEWAY=http://127.0.0.1:8787`
// and `npm test`. Claude is still faked, so no Anthropic key is needed.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp, makeDraft, editForm, fakeClaude } = require('./helpers');
const { createOd, openDentalKind } = require('../lib/od');

const URL_ = process.env.VOICE_DEMO_GATEWAY;
const KEY = process.env.VOICE_DEMO_KEY || 'odg_test_voice_key_0003';
const skip = URL_ ? false : 'set VOICE_DEMO_GATEWAY to run against the demo Open Dental';
const demoOd = () => createOd({ url: URL_, key: KEY, fetch });
const localToday = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

test('demo Open Dental: detected as demo with TDC_DEMO_ONLY=on; patients, priorities and Auto Notes read', { skip }, async () => {
  const od = demoOd();
  assert.equal(openDentalKind(await od.health()), 'demo');
  const t = await startApp({ od, demoOnly: true, today: localToday });
  try {
    assert.ok(!t.app.state.paused, t.app.state.paused);
    assert.equal(t.app.state.openDental, 'demo');
    const r = await t.request('GET', '/?q=a', t.as.doctor);
    assert.equal(r.status, 200);
    assert.match(r.text, /#\d+/);
    assert.ok((await od.priorities()).length);
    assert.ok((await od.autoNotes()).some((n) => n.prompts.length), 'Auto Notes with prompts');
  } finally { await t.close(); }
});

test('demo Open Dental: Confirm plans a crown for an invented patient and reads it back', { skip }, async () => {
  const od = demoOd();
  const patient = (await od.searchPatients('a'))[0];
  assert.ok(patient && patient.PatNum !== 8133);
  const claude = fakeClaude(() => ({ lookup: 'D2740', draft: { items: [{ proc_code: 'D2740', tooth: '30', priority: '2' }], warnings: [] } }));
  const t = await startApp({ od, claude, demoOnly: true, today: localToday });
  try {
    const id = await makeDraft(t, { who: t.as.doctor, patNum: patient.PatNum, dictation: 'crown on thirty, phase two' });
    const page = await t.request('GET', `/draft/${id}`, t.as.doctor);
    const c = await t.request('POST', `/draft/${id}`, { ...t.as.doctor, body: editForm(page.text, { action: 'confirm' }) });
    assert.match(c.location || '', /\/done\//, 'confirmed');
    const planned = await od.read('od_get_procedures', { pat_num: patient.PatNum, status: 'TP', max_rows: 200 });
    assert.ok((planned.results || []).some((p) => (p.procCode || p.ProcCode) === 'D2740' && String(p.ToothNum) === '30'), 'D2740 #30 planned');
  } finally { await t.close(); }
});

test('demo Open Dental: default notes and Auto Notes for notes; a note from an Auto Note is written as an addendum', { skip }, async () => {
  const { runClaudeTool } = require('../lib/drafting');
  const { formState } = require('./helpers');
  const od = demoOd();
  const d = await runClaudeTool(od, 0, localToday(), 'get_default_notes', { codes: ['D2740', 'D2391'] });
  assert.ok(d.default_notes.every((n) => n.default_note), 'demo codes have default notes');
  assert.ok((await od.autoNotes()).length >= 3);
  const patient = (await od.searchPatients('a'))[0];
  const done = ((await od.read('od_get_procedures', { pat_num: patient.PatNum, status: 'C', max_rows: 50 })).results || []).find((p) => (p.procCode || p.ProcCode) !== '~GRP~');
  assert.ok(done, 'the invented patient has a completed procedure');
  const claude = fakeClaude(() => ({ draft: { note_text: 'Crown prep #30. Shade ___(Shade). Temp cemented with TempBond.', started_from: 'auto_note', template_names: ['Crown prep'], warnings: [] } }));
  const t = await startApp({ od, claude, demoOnly: true, today: localToday });
  try {
    const id = await makeDraft(t, { who: t.as.doctor, patNum: patient.PatNum, kind: 'note', dictation: 'crown prep thirty temp tempbond', noteStart: 'autonote' });
    const page = await t.request('GET', `/draft/${id}`, t.as.doctor);
    assert.match(page.text, /Started from: Auto Note · Crown prep/);
    const text = `Crown prep #30. Shade A2. Temp cemented with TempBond. (test ${Date.now()})`;
    const c = await t.request('POST', `/draft/${id}`, { ...t.as.doctor, body: new URLSearchParams({ version: formState(page.text).version, noteText: text, noteType: 'addendum', addendumProc: String(done.ProcNum), action: 'confirm' }) });
    assert.match(c.location || '', /\/done\//, 'confirmed');
    const notes = await od.read('od_get_procedure_notes', { pat_num: patient.PatNum, proc_num: done.ProcNum });
    assert.ok(JSON.stringify(notes.results || notes).includes(text.slice(-20)), 'note read back');
  } finally { await t.close(); }
});
