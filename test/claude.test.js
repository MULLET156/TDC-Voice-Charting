'use strict';
// The Claude client and tool loop as Claude 5.5 needs them (#15). Made-up data, fake API.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createClaude } = require('../lib/claude');
const { jsonResponse, startApp, makeDraft, fakeClaude, PLAN_ANSWER } = require('./helpers');

test('requests never force a tool, send no sampling settings and leave room for thinking', async () => {
  const claude = fakeClaude(() => PLAN_ANSWER);
  const t = await startApp({ claude });
  try {
    await makeDraft(t, { who: t.as.doctor });
    assert.ok(claude.requests.length >= 2);
    for (const { body } of claude.requests) {
      assert.deepEqual(body.tool_choice, { type: 'auto' });
      for (const k of ['temperature', 'top_p', 'top_k', 'thinking']) assert.ok(!(k in body), k);
      assert.ok(body.max_tokens >= 16000);
      assert.ok(body.messages[body.messages.length - 1].role === 'user', 'no assistant prefill');
    }
    assert.match(claude.requests[0].body.system, /ONLY by calling the submit_draft tool/);
  } finally { await t.close(); }
});

test('a text-only answer gets one reminder; thinking blocks are skipped and sent back', async () => {
  const seen = [];
  const answers = [
    { content: [{ type: 'thinking', thinking: 'x', signature: 's' }, { type: 'text', text: 'Here is the plan...' }] },
    { content: [{ type: 'thinking', thinking: 'y', signature: 's2' }, { type: 'tool_use', id: 't1', name: 'submit_draft', input: PLAN_ANSWER.draft }] },
  ];
  const fake = { fetch: async (u, init) => { seen.push(JSON.parse(init.body)); return jsonResponse(200, answers.shift()); } };
  const t = await startApp({ claude: fake });
  try {
    const id = await makeDraft(t, { who: t.as.doctor });
    assert.ok(id);
    assert.equal(seen.length, 2);
    const msgs = seen[1].messages;
    assert.equal(msgs[1].role, 'assistant');
    assert.equal(msgs[1].content[0].type, 'thinking', 'thinking sent back unchanged');
    assert.match(msgs[2].content, /Call submit_draft/);
  } finally { await t.close(); }
});

test('still no tool call after the reminder: a plain error and nothing written', async () => {
  const fake = { fetch: async () => jsonResponse(200, { content: [{ type: 'text', text: 'no' }] }) };
  const t = await startApp({ claude: fake });
  try {
    const r = await t.request('POST', '/draft', { ...t.as.doctor, body: { pat: '8133', kind: 'plan', dictation: 'crown on 30' } });
    assert.equal(r.status, 422);
    assert.match(r.text, /did not finish a draft/);
    assert.equal(t.gateway.writes().length, 0);
  } finally { await t.close(); }
});

test("Anthropic's error message is shown (capped), with plain words for credit and spend limits", async () => {
  const call = (status, message) => createClaude({ apiKey: 'sk-test', fetch: async () => jsonResponse(status, { type: 'error', error: { type: 'invalid_request_error', message } }) }).message({ messages: [] }).catch((e) => e.message);
  assert.match(await call(400, 'tool_choice.type: any is not supported for this model'), /\(400 invalid_request_error\): tool_choice\.type: any is not supported/);
  assert.match(await call(400, 'Your credit balance is too low to access the Anthropic API.'), /out of credit/);
  assert.match(await call(400, 'You have reached your specified workspace API usage limits.'), /spend limit/);
  assert.ok((await call(400, 'x'.repeat(500))).length < 300);
  assert.match(await call(401, 'invalid x-api-key'), /key was refused/);
});

test('Settings → Test Claude: one harmless request, shows whether it worked', async () => {
  const ok = { fetch: async (u, init) => { const b = JSON.parse(init.body); assert.ok(!/8133|Testpatient/.test(init.body)); return jsonResponse(200, { model: b.model, content: [{ type: 'tool_use', id: 'x', name: 'reply', input: { ok: true } }] }); } };
  let t = await startApp({ claude: ok });
  try {
    const r = await t.request('POST', '/settings', { ...t.as.owner, body: { action: 'test-claude' } });
    assert.match(r.text, /Claude works/);
    assert.equal((await t.request('POST', '/settings', { ...t.as.doctor, body: { action: 'test-claude' } })).status, 403);
  } finally { await t.close(); }
  const bad = { fetch: async () => jsonResponse(400, { type: 'error', error: { type: 'invalid_request_error', message: 'Your credit balance is too low to access the Anthropic API.' } }) };
  t = await startApp({ claude: bad });
  try {
    const r = await t.request('POST', '/settings', { ...t.as.owner, body: { action: 'test-claude' } });
    assert.match(r.text, /Claude test failed/);
    assert.match(r.text, /out of credit/);
  } finally { await t.close(); }
});

test('speed (#18): the chart is read before Claude starts, effort is low, and History shows seconds only', async () => {
  const claude = fakeClaude(() => PLAN_ANSWER);
  const t = await startApp({ claude });
  try {
    const id = await makeDraft(t, { who: t.as.doctor });
    const first = claude.requests[0].body;
    assert.deepEqual(first.output_config, { effort: 'low' });
    const msg = first.messages[0].content;
    assert.match(msg, /<open_dental>/);
    for (const k of ['"patient"', '"planned"', '"treatment_plans"', '"priorities"']) assert.ok(msg.includes(k), k);
    assert.ok(msg.indexOf('<open_dental>') < msg.indexOf('<dictation>'));
    const page = await t.request('GET', `/draft/${id}`, t.as.doctor);
    const { formState, editForm } = require('./helpers');
    await t.request('POST', `/draft/${id}`, { ...t.as.doctor, body: editForm(page.text, { action: 'confirm' }) });
    const hist = await t.request('GET', '/history', t.as.doctor);
    assert.match(hist.text, /Drafted in \d+(\.\d)? s/);
    assert.ok(formState);
  } finally { await t.close(); }
});

test('speed (#18): a note prefetches today\'s work and the Auto Notes with their text', async () => {
  const claude = fakeClaude(() => ({ draft: { note_text: 'x', started_from: 'dictation', template_names: [], warnings: [] } }));
  const t = await startApp({ claude });
  try {
    await makeDraft(t, { who: t.as.doctor, kind: 'note', dictation: 'crown prep thirty', noteStart: 'both' });
    const msg = claude.requests[0].body.messages[0].content;
    for (const k of ['"completed_today"', '"auto_notes"', 'Crown prep', '[Prompt:\\"Shade\\"]', '"default_notes"']) assert.ok(msg.includes(k), k);
  } finally { await t.close(); }
});

test('a stuck gateway: reads give up after the read timeout with a clear message', async () => {
  const { createOd } = require('../lib/od');
  const hang = (u, init) => new Promise((resolve, reject) => { init.signal.addEventListener('abort', () => reject(init.signal.reason)); });
  const od = createOd({ url: 'http://127.0.0.1:8787', key: require('./helpers').GW_KEY, fetch: hang, readTimeoutMs: 300 });
  const started = Date.now();
  const keepAlive = setTimeout(() => {}, 5000); // AbortSignal.timeout doesn't hold the event loop open
  const e = await od.searchPatients('Test').catch((x) => x);
  clearTimeout(keepAlive);
  assert.equal(e.code, 'unreachable');
  assert.match(e.message, /timed out/);
  assert.ok(Date.now() - started < 3000);
});
