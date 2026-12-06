'use strict';
// The office mic: model download with a checksum, the speech server, and the transcribe route.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { createWhisper, isWav } = require('../lib/whisper');
const { startApp } = require('./helpers');

const BIN = path.join(__dirname, '..', 'fixtures', 'fake-whisper-server.js');
const MODEL = Buffer.from('made-up speech model');
const MODELS = {
  fast: { file: 'fast.bin', sha256: crypto.createHash('sha256').update(MODEL).digest('hex'), mb: 1, label: 'Fast' },
  accurate: { file: 'acc.bin', sha256: 'f'.repeat(64), mb: 1, label: 'Accurate' },
};
const modelFetch = (u, init) => (String(u).startsWith('https://')
  ? Promise.resolve(new Response(MODEL, { status: 200, headers: { 'content-length': String(MODEL.length) } }))
  : fetch(u, init));
function wav(seconds = 1) {
  const n = 16000 * seconds; const b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVE', 8); b.write('fmt ', 12);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(16000, 24);
  b.writeUInt32LE(32000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  return b;
}
let port = 20000 + Math.floor(Math.random() * 20000);
const mk = (dir, extra = {}) => createWhisper({ dir, bin: process.execPath, binArgs: [BIN], port: port++, threads: 2, fetch: modelFetch, models: MODELS, ...extra });

test('off by default; switching on downloads the model (checked), starts the server, transcribes', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'voice-mic-'));
  const w = mk(dir);
  try {
    assert.equal(w.status().status, 'off');
    await w.apply('fast');
    assert.equal(w.status().status, 'ready', w.status().error);
    assert.ok(fs.existsSync(path.join(dir, 'fast.bin')));
    const out = await w.transcribe(wav(), { prompt: 'CEREC' });
    assert.equal(out.text, 'Crown on thirty, phase two.');
    await assert.rejects(w.transcribe(Buffer.from('not audio')), /Not a WAV/);
    await w.apply('off');
    assert.equal(w.status().status, 'off');
    await assert.rejects(w.transcribe(wav()), /isn't ready/);
  } finally { w.stop(); }
});

test('a model that fails its checksum is thrown away and nothing starts', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'voice-mic-'));
  const w = mk(dir);
  try {
    await w.apply('accurate');
    assert.equal(w.status().status, 'error');
    assert.match(w.status().error, /failed its check/);
    assert.deepEqual(fs.readdirSync(dir), []);
  } finally { w.stop(); }
});

test('an image without the speech server says how to fix it', async () => {
  const w = createWhisper({ dir: os.tmpdir(), bin: '/nope/whisper-server', fetch: modelFetch, models: MODELS });
  await w.apply('fast');
  assert.equal(w.status().status, 'error');
  assert.match(w.status().error, /Update the Voice Charting container/);
});

test('transcribe route: text back, never logged; Settings switches the mic; button only when ready', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'voice-mic-'));
  const mic = mk(dir);
  const t = await startApp({ mic });
  try {
    let home = await t.request('GET', '/?pat=8133', t.as.doctor);
    assert.ok(!home.text.includes('id="mic-btn"'), 'no button while off');
    assert.equal((await t.request('POST', '/settings', { ...t.as.doctor, body: { mic: 'fast' } })).status, 403);
    const s = await t.request('POST', '/settings', { ...t.as.owner, body: { model: '', words: '', numbering: 'match', noteStart: 'autonote', mic: 'fast' } });
    assert.match(s.text, /Starting the speech server|Downloading/);
    // Starting the stand-in server can take a few seconds on Windows CI.
    for (let i = 0; i < 300 && !['ready', 'error'].includes(mic.status().status); i++) await new Promise((r) => setTimeout(r, 100));
    assert.equal(mic.status().status, 'ready', mic.status().error);
    home = await t.request('GET', '/?pat=8133', t.as.doctor);
    assert.ok(home.text.includes('id="mic-btn"'));
    const r = await t.request('POST', '/transcribe', { ...t.as.assistant, raw: wav(), type: 'audio/wav' });
    assert.equal(r.status, 200, r.text);
    assert.equal(JSON.parse(r.text).text, 'Crown on thirty, phase two.', 'office words reach the speech server as its prompt');
    assert.ok(!t.logs.some((l) => /Crown on thirty/.test(l)), 'the text is never logged');
    assert.ok(t.logs.some((l) => /"event":"transcribe"/.test(l)));
    assert.equal((await t.request('POST', '/transcribe', { ...t.as.doctor, raw: Buffer.from('x'), type: 'audio/wav' })).status, 400);
    assert.match((await t.request('GET', '/settings', t.as.owner)).text, /Ready \(fast\.bin/);
  } finally { mic.stop(); await t.close(); }
});

test('isWav', () => {
  assert.ok(isWav(wav()));
  assert.ok(!isWav(Buffer.from('RIFF....WAVX')));
});

test('mic prompt: office words first, then the hard dental words, under the length whisper reads', () => {
  const { micPrompt } = require('../lib/words');
  const p = micPrompt('Obrien Dental Lab = our lab\nTempbondNE');
  assert.ok(p.length <= 800);
  assert.ok(p.startsWith('Dental chart dictation. Obrien Dental Lab, our lab, TempbondNE, MOD'));
  for (const w of ['Septocaine', 'Citanest', 'Arestin', 'G-aenial', 'Traxodent', 'Composi-Tight']) assert.ok(p.includes(w), w);
  const { GROUPS } = require('../lib/words');
  assert.ok(GROUPS.some(([n, l]) => /pathology/i.test(n) && l.includes('leukoplakia')));
  assert.ok(GROUPS.some(([n, l]) => /Anatomy/.test(n) && l.includes('mental foramen')));
  assert.equal((p.match(/\bMOD\b/g) || []).length, 1, 'no repeats');
});

test('mic trial (#28): source and edits recorded without text; Settings compares; test clip; limits', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'voice-mic-'));
  const sample = path.join(dir, 'sample.wav'); fs.writeFileSync(sample, wav(2));
  process.env.WHISPER_SAMPLE_WAV = sample;
  delete require.cache[require.resolve('../lib/whisper')];
  const { createWhisper: cw, MAX_AUDIO_BYTES, THREAD_CHOICES } = require('../lib/whisper');
  const mic = cw({ dir, bin: process.execPath, binArgs: [BIN], port: port++, threads: 2, fetch: modelFetch, models: MODELS });
  const t = await startApp({ mic });
  try {
    assert.ok(MAX_AUDIO_BYTES < 6 * 1024 * 1024, 'about 3 minutes at most');
    assert.deepEqual(THREAD_CHOICES, [2, 4, 8, 12]);
    await t.request('POST', '/settings', { ...t.as.owner, body: { model: '', words: '', numbering: 'match', noteStart: 'autonote', mic: 'fast', micThreads: '4' } });
    for (let i = 0; i < 300 && !['ready', 'error'].includes(mic.status().status); i++) await new Promise((r) => setTimeout(r, 100));
    assert.equal(mic.status().status, 'ready', mic.status().error);
    assert.equal(mic.status().threads, 4);
    const test1 = await t.request('POST', '/settings', { ...t.as.owner, body: { action: 'test-mic' } });
    assert.match(test1.text, /Office mic works/);
    assert.match(test1.text, /Turned 2 s of speech into text in/);

    const home = await t.request('GET', '/?pat=8133', t.as.doctor);
    assert.match(home.text, /name="source" id="text-source" value="typed"/);
    const d1 = await t.request('POST', '/draft', { ...t.as.doctor, body: { pat: '8133', kind: 'plan', dictation: 'Crown on thirty, phase two.', source: 'mic', micEdited: '1', micSeconds: '2.4' } });
    const id = d1.location.split('/').pop();
    const page = await t.request('GET', `/draft/${id}`, t.as.doctor);
    const { editForm } = require('./helpers');
    await t.request('POST', `/draft/${id}`, { ...t.as.doctor, body: editForm(page.text, { action: 'confirm' }) });
    await t.request('POST', '/draft', { ...t.as.doctor, body: { pat: '8133', kind: 'plan', dictation: 'Crown on thirty.' } });
    const hist = await t.request('GET', '/history', t.as.doctor);
    assert.match(hist.text, /Office mic/);
    const st = await t.request('GET', '/settings', t.as.owner);
    assert.match(st.text, /<th>Office mic<\/th><td>1<\/td><td>1<\/td><td>1<\/td><td>2\.4 s<\/td>/);
    const files = fs.readdirSync(t.dir).map((f) => fs.readFileSync(path.join(t.dir, f), 'utf8')).join('\n');
    assert.ok(!/Crown on thirty/.test(JSON.stringify(JSON.parse(fs.readFileSync(path.join(t.dir, 'history.json'), 'utf8')))), 'no text in history');
    assert.ok(files.length > 0);
  } finally { mic.stop(); delete process.env.WHISPER_SAMPLE_WAV; await t.close(); }
});
