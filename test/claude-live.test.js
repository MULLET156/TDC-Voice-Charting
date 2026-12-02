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
