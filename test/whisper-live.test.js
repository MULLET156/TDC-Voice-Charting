'use strict';
// The real whisper-server and a real model (CI job "whisper", inside the built Docker image).
// Runs only when WHISPER_LIVE=1. Uses whisper.cpp's public sample recording (no patient audio).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createWhisper } = require('../lib/whisper');

const skip = process.env.WHISPER_LIVE === '1' ? false : 'set WHISPER_LIVE=1 (with whisper-server and internet) to test real speech to text';

test('real whisper-server: downloads the fast model, checks it and transcribes the sample', { skip, timeout: 600000 }, async () => {
  const dir = process.env.WHISPER_MODELS || fs.mkdtempSync(path.join(os.tmpdir(), 'voice-models-'));
  const w = createWhisper({ dir, port: 3110 });
  try {
    const t0 = Date.now();
    await w.apply('fast');
    assert.equal(w.status().status, 'ready', w.status().error);
    console.log(`# model ready in ${((Date.now() - t0) / 1000).toFixed(1)} s, ${w.status().threads} threads`);
    const out = await w.transcribe(fs.readFileSync(process.env.WHISPER_SAMPLE), { prompt: 'Dental chart dictation. CEREC, MOD.' });
    console.log(`# transcribed 11 s of speech in ${out.seconds} s`);
    assert.match(out.text.toLowerCase(), /ask not what your country can do for you/);
  } finally { w.stop(); }
});
