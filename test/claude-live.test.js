'use strict';
// The real Anthropic API, one invented dictation (no patient data). Runs only when
// ANTHROPIC_API_KEY is set (CI: the repo secret), so a model change can't break Draft silently (#15).
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp, makeDraft } = require('./helpers');
const { createClaude } = require('../lib/claude');

const KEY = process.env.ANTHROPIC_API_KEY;
const skip = KEY ? false : 'set ANTHROPIC_API_KEY to test against the real Claude API';

// Speed for the PR (#18): seconds and Claude calls, no content.
function report(name, started, t, id) {
  let calls = '?';
  try { calls = JSON.parse(require('node:fs').readFileSync(require('node:path').join(t.dir, 'drafts.json'), 'utf8'))[id].claudeCalls; } catch { /* only for the log */ }
  console.log(`# timing ${name}: ${((Date.now() - started) / 1000).toFixed(1)} s, ${calls} Claude call(s)`);
}

test('real Claude API: a plan draft from an invented dictation', { skip, timeout: 240000 }, async () => {
  const t = await startApp({ claudeClient: createClaude({ apiKey: KEY, timeoutMs: 120000 }) });
  try {
    const started = Date.now();
    const id = await makeDraft(t, { who: t.as.doctor, dictation: 'Crown on thirty, phase two.' });
    const page = await t.request('GET', `/draft/${id}`, t.as.doctor);
    report('plan, crown', started, t, id);
    assert.match(page.text, /D2740/, 'Claude planned a crown');
    assert.equal(t.gateway.writes().length, 0, 'nothing written');
  } finally { await t.close(); }
});

test('real Claude API: a note draft that starts from an Auto Note', { skip, timeout: 240000 }, async () => {
  const t = await startApp({ claudeClient: createClaude({ apiKey: KEY, timeoutMs: 120000 }) });
  try {
    const started = Date.now();
    const id = await makeDraft(t, { who: t.as.doctor, kind: 'note', noteStart: 'autonote', dictation: 'Crown prep on thirty, temp with TempBond.' });
    report('note, Auto Note', started, t, id);
    const page = await t.request('GET', `/draft/${id}`, t.as.doctor);
    assert.match(page.text, /Started from: (Auto Note · Crown prep|Dictation only)/);
    assert.match(page.text, /TempBond/i);
    assert.equal(t.gateway.writes().length, 0, 'nothing written');
  } finally { await t.close(); }
});

test('the hand-in tool is strict on every kind of draft', () => {
  const { claudeTools } = require('../lib/drafting');
  for (const [kind, noteStart] of [['plan'], ['note', 'autonote'], ['note', 'both']]) {
    const s = claudeTools(kind, { noteStart }).find((x) => x.name === 'submit_draft');
    assert.equal(s.strict, true);
    assert.ok(!/minItems|maxItems/.test(JSON.stringify(s.input_schema)));
  }
});

test('real Claude API: several procedures with surfaces and x-rays', { skip, timeout: 240000 }, async () => {
  const t = await startApp({ claudeClient: createClaude({ apiKey: KEY, timeoutMs: 120000 }) });
  try {
    const started = Date.now();
    const id = await makeDraft(t, { who: t.as.doctor, dictation: 'MOD composite on three, crown on thirty, four bitewings. Phase one.' });
    const page = await t.request('GET', `/draft/${id}`, t.as.doctor);
    report('plan, three lines', started, t, id);
    for (const code of ['D2393', 'D2740', 'D0274']) assert.ok(page.text.includes(code), code);
    assert.equal(t.gateway.writes().length, 0);
  } finally { await t.close(); }
});
