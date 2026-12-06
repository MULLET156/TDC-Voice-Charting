'use strict';
// Notes started from Open Dental templates: Auto Notes and procedure default notes. Made-up data only.
const test = require('node:test');
const assert = require('node:assert/strict');
const { fakeGateway, fakeClaude, startApp, makeDraft, formState, TODAY, GW_KEY } = require('./helpers');
const { parseAutoNotes, noteBlanks } = require('../lib/templates');
const { createOd } = require('../lib/od');
const { runClaudeTool, claudeTools, systemPrompt } = require('../lib/drafting');

test('Auto Notes are read with their prompts and options', () => {
  const list = parseAutoNotes(
    [{ AutoNoteNum: 1, AutoNoteName: 'Crown prep', MainText: 'Prep #[Prompt:"Tooth"]. Shade [Prompt:"Shade"]. Shade again [Prompt:"Shade"].' }, { AutoNoteNum: 2, AutoNoteName: '' }],
    [{ Descript: 'Shade', ControlType: 'OneResponse', ControlLabel: 'Which shade?', ControlOptions: 'A1\r\nA2\r\n' }],
  );
  assert.equal(list.length, 1);
  assert.deepEqual(list[0].prompts.map((p) => p.label), ['Tooth', 'Shade']);
  assert.deepEqual(list[0].prompts[1], { label: 'Shade', question: 'Which shade?', type: 'OneResponse', options: ['A1', 'A2'] });
  assert.equal(list[0].prompts[0].type, 'Text');
});

test('blanks left in a note are found', () => {
  assert.deepEqual(noteBlanks('Shade ___(Shade). Cement ___(Cement). Shade ___(Shade).'), ['Shade', 'Cement']);
  assert.deepEqual(noteBlanks('Temp with [Prompt:"Temp cement"].'), ['Temp cement']);
  assert.deepEqual(noteBlanks('Shade ___.'), ['a blank (___)']);
  assert.deepEqual(noteBlanks('Shade A2. Tolerated well.'), []);
});

test('Claude gets template tools only for the chosen starting point, never write tools', () => {
  const names = (start) => claudeTools('note', { noteStart: start }).map((t) => t.name).sort();
  assert.ok(names('autonote').includes('get_auto_note') && !names('autonote').includes('get_default_notes'));
  assert.ok(names('default').includes('get_default_notes') && !names('default').includes('list_auto_notes'));
  assert.ok(names('both').includes('get_auto_note') && names('both').includes('get_default_notes'));
  assert.ok(!names('dictation').some((n) => /auto_note|default_notes/.test(n)));
  for (const s of ['autonote', 'default', 'both', 'dictation']) assert.ok(!names(s).some((n) => /plan_procedure|group_note|append|create/.test(n)));
  assert.match(systemPrompt('note', { today: TODAY, noteStart: 'autonote' }), /___\(what it asks\)/);
});

test('template tools read Auto Notes and default notes for today\'s completed procedures', async () => {
  const g = fakeGateway();
  const od = createOd({ url: 'http://127.0.0.1:8787', key: GW_KEY, fetch: g.fetch });
  const names = await runClaudeTool(od, 8133, TODAY, 'list_auto_notes', {});
  assert.deepEqual(names.auto_notes, ['Crown prep', 'Adult prophy']);
  const one = await runClaudeTool(od, 8133, TODAY, 'get_auto_note', { name: 'crown PREP' });
  assert.match(one.text, /\[Prompt:"Shade"\]/);
  assert.deepEqual(one.prompts.find((p) => p.prompt === 'Shade').options, ['A1', 'A2', 'A3']);
  assert.ok((await runClaudeTool(od, 8133, TODAY, 'get_auto_note', { name: 'nope' })).error);
  const d = await runClaudeTool(od, 8133, TODAY, 'get_default_notes', {});
  assert.deepEqual(d.default_notes, [{ code: 'D2391', description: 'resin-based composite - one surface, posterior', default_note: 'Composite placed. Shade ___. Occlusion checked.' }]);
  const byCode = await runClaudeTool(od, 8133, TODAY, 'get_default_notes', { codes: ['d2740', 'D0274'] });
  assert.equal(byCode.default_notes[0].default_note, 'Crown seated. Shade ___. Cement: ___.');
  assert.equal(byCode.default_notes[1].default_note, null);
  assert.ok(!g.writes().length);
});

test('a note from an Auto Note: labelled, blanks block Confirm, history keeps only the source', async () => {
  const claude = fakeClaude((kind, req) => ({ draft: { note_text: 'Crown prep #30. Shade ___(Shade). Temp cemented with TempBond.', started_from: 'auto_note', template_names: ['Crown prep'], warnings: [] } }));
  const t = await startApp({ claude });
  try {
    const id = await makeDraft(t, { who: t.as.doctor, kind: 'note', dictation: 'crown prep on thirty, temp with tempbond', noteStart: 'autonote' });
    assert.ok(claude.requests[0].body.tools.some((x) => x.name === 'get_auto_note'));
    let page = await t.request('GET', `/draft/${id}`, t.as.doctor);
    assert.match(page.text, /Started from: Auto Note · Crown prep/);
    assert.match(page.text, /Fill in or delete before Confirm: <strong>Shade<\/strong>/);

    let { version } = formState(page.text);
    const blocked = await t.request('POST', `/draft/${id}`, { ...t.as.doctor, body: new URLSearchParams({ version, noteText: 'Crown prep #30. Shade ___(Shade). Temp cemented with TempBond.', noteType: 'group', proc: '902', action: 'confirm' }) });
    assert.match(blocked.location, /draft/);
    assert.equal(t.gateway.writes().length, 0, 'nothing written while a blank is left');
    page = await t.request('GET', `/draft/${id}`, t.as.doctor);
    assert.match(page.text, /Fill in or delete these in the note first: Shade/);

    ({ version } = formState(page.text));
    const ok = await t.request('POST', `/draft/${id}`, { ...t.as.doctor, body: new URLSearchParams({ version, noteText: 'Crown prep #30. Shade A2. Temp cemented with TempBond.', noteType: 'group', proc: '902', action: 'confirm' }) });
    assert.match(ok.location, /done/);
    assert.ok(t.gateway.notes.some((n) => /Shade A2/.test(n.Note)));

    const hist = await t.request('GET', '/history', t.as.doctor);
    assert.match(hist.text, /Auto Note: Crown prep/);
    assert.ok(!/Shade A2/.test(hist.text), 'no note text in history');
    const set = await t.request('GET', '/settings', t.as.owner);
    assert.match(set.text, /Which notes work better/);
    assert.match(set.text, /<th>Auto Note<\/th><td>1<\/td><td>0<\/td><td>0<\/td>/);
  } finally { await t.close(); }
});

test('a note used as drafted counts as "used as drafted"; unknown Auto Note names fall back to dictation', async () => {
  let n = 0;
  const claude = fakeClaude(() => (n++ === 0
    ? { draft: { note_text: 'Composite placed. Shade A2. Occlusion checked.', started_from: 'default_notes', template_names: ['d2391'], warnings: [] } }
    : { draft: { note_text: 'Made-up note.', started_from: 'auto_note', template_names: ['Not an office note'], warnings: [] } }));
  const t = await startApp({ claude });
  try {
    const id = await makeDraft(t, { who: t.as.doctor, kind: 'note', dictation: 'composite on thirty shade a two', noteStart: 'default' });
    const page = await t.request('GET', `/draft/${id}`, t.as.doctor);
    assert.match(page.text, /Started from: Procedure default notes · D2391/);
    const { version } = formState(page.text);
    await t.request('POST', `/draft/${id}`, { ...t.as.doctor, body: new URLSearchParams({ version, noteText: 'Composite placed. Shade A2. Occlusion checked.', noteType: 'group', proc: '902', action: 'confirm' }) });
    assert.match((await t.request('GET', '/history', t.as.doctor)).text, /Used as drafted/);
    assert.match((await t.request('GET', '/settings', t.as.owner)).text, /<th>Procedure default notes<\/th><td>1<\/td><td>1<\/td>/);

    const id2 = await makeDraft(t, { who: t.as.doctor, kind: 'note', dictation: 'made up', noteStart: 'autonote' });
    const p2 = await t.request('GET', `/draft/${id2}`, t.as.doctor);
    assert.match(p2.text, /Started from: Dictation only/);
    assert.match(p2.text, /doesn(&#39;|')t have/);
  } finally { await t.close(); }
});

test('the usual starting point is saved in Settings and chosen on the dictation page', async () => {
  const t = await startApp();
  try {
    let home = await t.request('GET', '/?pat=8133&kind=note', t.as.doctor);
    assert.match(home.text, /<option value="autonote" selected>Auto Notes<\/option>/, 'Auto Notes by default');
    const set = await t.request('GET', '/settings', t.as.owner);
    assert.match(set.text, /Notes start from/);
    await t.request('POST', '/settings', { ...t.as.owner, body: { model: '', words: '', numbering: 'match', noteStart: 'both' } });
    home = await t.request('GET', '/?pat=8133&kind=note', t.as.doctor);
    assert.match(home.text, /<option value="both" selected>/);
  } finally { await t.close(); }
});

test('one Auto Note with answers: Voice Charting fills the template, blanks for the rest', async () => {
  const claude = fakeClaude(() => ({ draft: { note_text: '', started_from: 'auto_note', template_names: ['Crown prep'], auto_note_answers: [{ prompt: 'Tooth', value: '30' }, { prompt: 'Temp cement', value: 'TempBond' }], added_text: 'Patient tolerated well.', warnings: [] } }));
  const t = await startApp({ claude });
  try {
    const id = await makeDraft(t, { who: t.as.doctor, kind: 'note', dictation: 'crown prep thirty tempbond, tolerated well', noteStart: 'autonote' });
    const page = await t.request('GET', `/draft/${id}`, t.as.doctor);
    assert.match(page.text, /Crown prep #30\. Shade ___\(Shade\)\. Temp cemented with TempBond\./);
    assert.match(page.text, /Patient tolerated well\./);
    assert.match(page.text, /Started from: Auto Note · Crown prep/);
    assert.match(page.text, /Fill in or delete before Confirm: <strong>Shade<\/strong>/);
  } finally { await t.close(); }
});

test('an answer outside the Auto Note\'s choices, or an unknown prompt, is flagged', async () => {
  const { composeAutoNote } = require('../lib/drafting');
  const g = fakeGateway();
  const od = createOd({ url: 'http://127.0.0.1:8787', key: GW_KEY, fetch: g.fetch });
  const w = [];
  const text = await composeAutoNote(od, { started_from: 'auto_note', template_names: ['crown prep'], auto_note_answers: [{ prompt: 'Shade', value: 'B9' }, { prompt: 'Color', value: 'x' }] }, w);
  assert.match(text, /Shade B9\./);
  assert.ok(w.some((x) => /isn't one of the Auto Note's choices/.test(x)));
  assert.ok(w.some((x) => /doesn't have/.test(x)));
  assert.equal(await composeAutoNote(od, { started_from: 'auto_note', template_names: ['A', 'B'], note_text: 'x' }, []), null, 'several Auto Notes: note_text is used');
});

test('one Auto Note with no answers and no text: Claude is asked once more', async () => {
  let n = 0;
  const claude = fakeClaude(() => (n++ === 0
    ? { draft: { note_text: '', started_from: 'auto_note', template_names: ['Crown prep'], auto_note_answers: [], added_text: '', warnings: [] } }
    : { draft: { note_text: '', started_from: 'auto_note', template_names: ['Crown prep'], auto_note_answers: [{ prompt: 'Tooth', value: '30' }, { prompt: 'Temp cement', value: 'TempBond' }], added_text: '', warnings: [] } }));
  const t = await startApp({ claude });
  try {
    const id = await makeDraft(t, { who: t.as.doctor, kind: 'note', dictation: 'crown prep thirty tempbond', noteStart: 'autonote' });
    const page = await t.request('GET', `/draft/${id}`, t.as.doctor);
    assert.match(page.text, /Crown prep #30\. Shade ___\(Shade\)\. Temp cemented with TempBond\./);
    assert.ok(claude.requests.some((r) => /auto_note_answers was empty/.test(JSON.stringify(r.body.messages[0]))));
  } finally { await t.close(); }
});
