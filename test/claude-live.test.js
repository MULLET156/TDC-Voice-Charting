'use strict';
// The real Anthropic API, one invented dictation (no patient data). Runs only when
// ANTHROPIC_API_KEY is set (CI: the repo secret), so a model change can't break Draft silently (#15).
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp, makeDraft } = require('./helpers');
const { createClaude } = require('../lib/claude');

const KEY = process.env.ANTHROPIC_API_KEY;
const skip = KEY ? false : 'set ANTHROPIC_API_KEY to test against the real Claude API';

test('real Claude API: a plan draft from an invented dictation', { skip, timeout: 240000 }, async () => {
  const t = await startApp({ claudeClient: createClaude({ apiKey: KEY, timeoutMs: 120000 }) });
  try {
    const id = await makeDraft(t, { who: t.as.doctor, dictation: 'Crown on thirty, phase two.' });
    const page = await t.request('GET', `/draft/${id}`, t.as.doctor);
    assert.match(page.text, /D2740/, 'Claude planned a crown');
    assert.equal(t.gateway.writes().length, 0, 'nothing written');
  } finally { await t.close(); }
});

test('real Claude API: a note draft that starts from an Auto Note', { skip, timeout: 240000 }, async () => {
  const t = await startApp({ claudeClient: createClaude({ apiKey: KEY, timeoutMs: 120000 }) });
  try {
    const id = await makeDraft(t, { who: t.as.doctor, kind: 'note', noteStart: 'autonote', dictation: 'Crown prep on thirty, temp with TempBond.' });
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
