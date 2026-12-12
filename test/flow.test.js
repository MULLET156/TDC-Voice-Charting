'use strict';
// The whole flow with made-up data: pick patient -> dictate -> Draft -> review
// -> Confirm -> write -> read back. Writes happen only after Confirm, only by a
// confirming role, only to allowed patients, and are never signed.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startApp, makeDraft, formState, editForm, fakeGateway, fakeClaude, PLAN_ANSWER } = require('./helpers');

test('patient search finds by last name, "Last, First" and number', async () => {
  const t = await startApp();
  try {
    let r = await t.request('GET', '/?q=Apple', t.as.doctor);
    assert.match(r.text, /Applewood, Dana/);
    assert.match(r.text, /Applegate, Sam/);
    r = await t.request('GET', `/?q=${encodeURIComponent('Applegate, S')}`, t.as.doctor);
    assert.ok(!r.text.includes('Applewood'));
    r = await t.request('GET', '/?q=8133', t.as.doctor);
    assert.match(r.text, /Testpatient, Rae/);
    r = await t.request('GET', '/?pat=8133', t.as.doctor);
    assert.match(r.text, /id="dictation"[^>]*autofocus/);
    assert.match(r.text, /Tap here and dictate with Wispr Flow, or type/);
  } finally { await t.close(); }
});

test('TDC_DEMO_ONLY=on and the gateway says real: patient pages are off, nothing is read or written', async () => {
  const g = fakeGateway({ stage: 'live', fake: false, opendental: 'real' });
  const t = await startApp({ demoOnly: true, gateway: g });
  try {
    const r = await t.request('GET', '/?q=Apple', t.as.doctor);
    assert.equal(r.status, 503);
    assert.match(r.text, /test setup can never touch real patients/);
    assert.ok(!g.calls.some((c) => c.path.includes('/patients')));
    assert.equal((await t.request('POST', '/draft', { ...t.as.doctor, body: { pat: '8133', kind: 'plan', dictation: 'x' } })).status, 503);
    assert.equal(g.writes().length, 0);
  } finally { await t.close(); }
});

test('Open Dental not connected yet ("not-set"): pages say where to connect it', async () => {
  const g = fakeGateway({ stage: 'live', fake: false, opendental: 'not-set' });
  const t = await startApp({ demoOnly: false, gateway: g });
  try {
    const r = await t.request('GET', '/', t.as.doctor);
    assert.equal(r.status, 503);
    assert.match(r.text, /Settings → Connections/);
    g.health.opendental = 'demo';
    await t.app.checkStage();
    assert.equal((await t.request('GET', '/', t.as.doctor)).status, 200);
    const s = await t.request('GET', '/settings', t.as.owner);
    assert.match(s.text, /Demo database/);
    assert.match(s.text, /Any patient \(demo data\)/);
  } finally { await t.close(); }
});

test('old gateway (switch-over): TDC_STAGE=design and stage live means real, so pages pause', async () => {
  const g = fakeGateway({ stage: 'live', fake: false });
  const t = await startApp({ gateway: g });
  try {
    const r = await t.request('GET', '/?q=Apple', t.as.doctor);
    assert.equal(r.status, 503);
    assert.match(r.text, /paused/i);
    assert.ok(!g.calls.some((c) => c.path.includes('/patients')));
    assert.equal(t.app.state.paused.length > 0, true);
    // The gateway comes back in the design stage: pages work again after the next check.
    g.health.stage = 'design';
    await t.app.checkStage();
    assert.equal((await t.request('GET', '/?q=Apple', t.as.doctor)).status, 200);
  } finally { await t.close(); }
});

test('someone else changed the draft: no write, newest version shown', async () => {
  const t = await startApp();
  try {
    const id = await makeDraft(t, { who: t.as.doctor });
    const page = await t.request('GET', `/draft/${id}`, t.as.doctor);
    await t.request('POST', `/draft/${id}`, { ...t.as.hygienist, body: editForm(page.text, { action: 'save' }) });
    await t.request('POST', `/draft/${id}`, { ...t.as.doctor, body: editForm(page.text, { action: 'confirm' }) });
    assert.equal(t.gateway.writes().length, 0);
    assert.match((await t.request('GET', `/draft/${id}`, t.as.doctor)).text, /Someone else changed this draft/);
  } finally { await t.close(); }
});

test('note: group note on today\'s completed procedures, unsigned, read back', async () => {
  const claude = fakeClaude(() => ({ draft: { note_text: 'Tooth 30: O composite. 2 carpules lidocaine 2% with epi 1:100k. Patient tolerated well.', warnings: [] } }));
  const t = await startApp({ claude });
  try {
    const id = await makeDraft(t, { who: t.as.hygienist, kind: 'note', dictation: 'two carp lido with epi, O composite on thirty, tolerated well' });
    const page = await t.request('GET', `/draft/${id}`, t.as.hygienist);
    assert.match(page.text, /Group note on today(&#39;|')s completed procedures/);
    assert.match(page.text, /name="proc" value="902" checked/);
    const { version } = formState(page.text);
    const f = new URLSearchParams({ version, noteText: 'Tooth 30: O composite. 2 carpules lidocaine 2% with epi 1:100k. Patient tolerated well.', noteType: 'group', proc: '902', action: 'confirm' });
    const r = await t.request('POST', `/draft/${id}`, { ...t.as.hygienist, body: f });
    assert.match(r.location || '', /done/, r.text);
    const note = t.gateway.notes.find((n) => n.PatNum === 8133);
    assert.match(note.Note, /lidocaine/);
    assert.equal(note.isSigned, 'false');
    const done = await t.request('GET', r.location.replace('/m/notes', ''), t.as.hygienist);
    assert.match(done.text, /Group note covering 1 procedure/);

    assert.match(done.text, /Unsigned/);
    // The note text is not kept in history.
    assert.ok(!fs.readFileSync(path.join(t.dir, 'history.json'), 'utf8').includes('lidocaine'));
  } finally { await t.close(); }
});

test('note addendum appends to an earlier procedure note', async () => {
  const claude = fakeClaude(() => ({ draft: { note_text: 'Addendum: patient called, no sensitivity.', warnings: [] } }));
  const t = await startApp({ claude });
  try {
    const id = await makeDraft(t, { who: t.as.doctor, kind: 'note', dictation: 'addendum patient called no sensitivity' });
    const page = await t.request('GET', `/draft/${id}`, t.as.doctor);
    const { version } = formState(page.text);
    const f = new URLSearchParams({ version, noteText: 'Addendum: patient called, no sensitivity.', noteType: 'addendum', addendumProc: '902', action: 'confirm' });
    const r = await t.request('POST', `/draft/${id}`, { ...t.as.doctor, body: f });
    assert.match(r.location, /done/);
    assert.ok(t.gateway.notes.some((n) => n.ProcNum === 902 && /no sensitivity/.test(n.Note)));
  } finally { await t.close(); }
});

test('the dictation is never stored or logged; discarded drafts are deleted', async () => {
  const t = await startApp();
  try {
    const id = await makeDraft(t, { who: t.as.doctor, dictation: 'Crown on thirty UNIQUE-DICTATION-WORDS' });
    const files = fs.readdirSync(t.dir).map((f) => fs.readFileSync(path.join(t.dir, f), 'utf8')).join('\n');
    assert.ok(!files.includes('UNIQUE-DICTATION-WORDS'), 'not in data files');
    assert.ok(!t.logs.join('\n').includes('UNIQUE-DICTATION-WORDS'), 'not in logs');
    const page = await t.request('GET', `/draft/${id}`, t.as.doctor);
    const r = await t.request('POST', `/draft/${id}`, { ...t.as.doctor, body: editForm(page.text, { action: 'discard' }) });
    assert.match(r.location, /discarded=1/);
    assert.equal(JSON.parse(fs.readFileSync(path.join(t.dir, 'drafts.json'), 'utf8'))[id], undefined);
    assert.equal(t.gateway.writes().length, 0);
  } finally { await t.close(); }
});

test('if Claude fails, the dictation stays in the box', async () => {
  const claude = { requests: [], fetch: async () => new Response('{"error":{"type":"overloaded_error"}}', { status: 529 }) };
  const t = await startApp({ claude });
  try {
    const r = await t.request('POST', '/draft', { ...t.as.doctor, body: { pat: '8133', kind: 'plan', dictation: 'Crown on thirty' } });
    assert.equal(r.status, 422);
    assert.match(r.text, /Claude is busy/);
    assert.match(r.text, />Crown on thirty<\/textarea>/);
  } finally { await t.close(); }
});

test('assistants only see their own drafts; confirmers see all', async () => {
  const t = await startApp({ claude: fakeClaude(() => PLAN_ANSWER) });
  try {
    const mine = await makeDraft(t, { who: t.as.assistant });
    const docs = await makeDraft(t, { who: t.as.doctor });
    assert.equal((await t.request('GET', `/draft/${docs}`, t.as.assistant)).status, 404);
    assert.equal((await t.request('GET', `/draft/${mine}`, t.as.hygienist)).status, 200);
    const tile = (await t.request('GET', '/tiles/drafts', t.as.doctor)).json();
    assert.equal(tile.items[0].text, '1 from others to confirm');
  } finally { await t.close(); }
});

test('a note draft in the waiting list has one "Note" chip', async () => {
  const claude = fakeClaude(() => ({ draft: { note_text: 'Made-up note.', warnings: [] } }));
  const t = await startApp({ claude });
  try {
    await makeDraft(t, { who: t.as.doctor, kind: 'note', dictation: 'made-up note' });
    const home = await t.request('GET', '/', t.as.doctor);
    const row = home.text.slice(home.text.indexOf('id="waiting"'));
    assert.equal((row.match(/<span class="tdc-chip">Note<\/span>/g) || []).length, 1);
  } finally { await t.close(); }
});
