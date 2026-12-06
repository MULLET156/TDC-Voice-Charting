/* Voice Charting page script. No inline scripts (CONTRACT §6).
 *
 * Text gets into the dictation box by typing, or by Wispr Flow, which types into
 * whichever box has focus. There is deliberately NO browser speech recognition
 * here (Chrome's Web Speech API sends audio to Google). A later built-in mic with
 * local Whisper would be one more "text source" that fills the same box; see
 * TEXT_SOURCES below.
 *
 * The dictation stays in this page only: it is not saved on the device and it is
 * cleared when you tap Discard or leave and come back.
 */
(function () {
  'use strict';

  // Ways text can get into the box: the keyboard and Wispr Flow (both just type), and the
  // office mic (speech to text on the office server, lib/whisper.js; no browser speech API).
  var TEXT_SOURCES = ['keyboard-or-wispr-flow', 'office-mic'];
  window.TDCVoice = { textSources: TEXT_SOURCES };

  var box = document.getElementById('dictation');
  var form = document.getElementById('dictate-form');

  // ---- Plan / Note switch
  var seg = document.getElementById('kind-seg');
  var kindInput = document.getElementById('kind-input');
  var hint = document.getElementById('dictation-hint');
  if (seg && kindInput) {
    seg.querySelectorAll('button').forEach(function (b) {
      b.addEventListener('click', function () {
        kindInput.value = b.getAttribute('data-kind');
        seg.querySelectorAll('button').forEach(function (x) { x.setAttribute('aria-pressed', x === b ? 'true' : 'false'); });
        if (hint) hint.textContent = hint.getAttribute('data-hint-' + kindInput.value) || '';
        var ns = document.getElementById('note-start');
        if (ns) ns.hidden = kindInput.value !== 'note';
        if (box) box.focus();
      });
    });
  }

  if (box) {
    // Focus the box so Wispr Flow types straight into it (autofocus can be skipped on some tablets).
    if (document.activeElement !== box) box.focus();
    // Coming back with the Back button: don't bring old dictation back.
    window.addEventListener('pageshow', function (e) { if (e.persisted && !box.hasAttribute('data-keep')) box.value = ''; });
    if (box.value) box.setAttribute('data-keep', '1'); // shown again after an error: keep it
  }

  var clearBtn = document.getElementById('clear-btn');
  if (clearBtn && box) {
    clearBtn.addEventListener('click', function () {
      var old = box.value;
      box.value = '';
      box.focus();
      if (old && window.TDC && window.TDC.toast) {
        window.TDC.toast('Dictation cleared', { action: 'Undo', onAction: function () { box.value = old; old = ''; box.focus(); } });
        setTimeout(function () { old = ''; }, 8000);
      }
    });
  }

  if (form) {
    form.addEventListener('submit', function (e) {
      if (!box.value.trim()) { e.preventDefault(); box.focus(); setStatus('draft-status', 'The dictation box is empty.'); return; }
      var btn = document.getElementById('draft-btn');
      if (btn.disabled) { e.preventDefault(); return; }
      btn.disabled = true;
      // Progress, so a few seconds never look frozen (#18).
      setStatus('draft-status', 'Reading the chart…');
      setTimeout(function () { setStatus('draft-status', 'Drafting…'); }, 1500);
      setTimeout(function () { setStatus('draft-status', 'Still drafting… almost there.'); }, 12000);
    });
  }

  // ---- Draft page
  function setStatus(id, text) { var el = document.getElementById(id); if (el) el.textContent = text; }

  var draftForm = document.getElementById('draft-form');
  if (draftForm) {
    var confirmBtn = document.getElementById('confirm-btn');
    var submitting = false;
    draftForm.addEventListener('submit', function (e) {
      var by = e.submitter;
      if (submitting) { e.preventDefault(); return; }
      if (by && by.id === 'discard-btn') {
        e.preventDefault();
        openDiscard();
        return;
      }
      submitting = true;
      if (by && by.value === 'confirm') { by.disabled = true; setStatus('confirm-status', 'Writing to Open Dental and reading it back…'); addHidden('confirm'); }
    });
    // A disabled submit button isn't sent; keep the chosen action.
    function addHidden(v) { var i = document.createElement('input'); i.type = 'hidden'; i.name = 'action'; i.value = v; draftForm.appendChild(i); }

    // Editing a line after a red problem: let the person save to re-check.
    if (confirmBtn && confirmBtn.disabled) {
      draftForm.addEventListener('input', function () { setStatus('confirm-status', 'Tap Save changes to check the lines again.'); });
    }

    // "New plan name" only when "A new named plan" is chosen.
    var target = document.getElementById('target-select');
    var heading = document.getElementById('heading-field');
    function syncTarget() { if (target && heading) heading.hidden = target.value !== 'new'; }
    if (target) { target.addEventListener('change', syncTarget); syncTarget(); }

    // Note: show the group list or the addendum choice.
    var types = draftForm.querySelectorAll('input[name="noteType"]');
    function syncType() {
      var v = 'group';
      types.forEach(function (r) { if (r.checked) v = r.value; });
      draftForm.querySelectorAll('[data-show-for]').forEach(function (el) { el.hidden = el.getAttribute('data-show-for') !== v; });
    }
    types.forEach(function (r) { r.addEventListener('change', syncType); });
    if (types.length) syncType();

    // Discard asks first (DESIGN.md §11 dialog).
    var dlg = document.getElementById('discard-dialog');
    function openDiscard() { if (!dlg) return; dlg.hidden = false; document.getElementById('discard-no').focus(); }
    function closeDiscard() { dlg.hidden = true; document.getElementById('discard-btn').focus(); }
    if (dlg) {
      document.getElementById('discard-no').addEventListener('click', closeDiscard);
      dlg.addEventListener('click', function (e) { if (e.target === dlg) closeDiscard(); });
      document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !dlg.hidden) closeDiscard(); });
      document.getElementById('discard-yes').addEventListener('click', function () { submitting = true; addHidden('discard'); draftForm.submit(); });
    }
  }

  // ---- Office mic: record here, turn into text on the office server, add to the box.
  // The recording lives only in this page's memory and is dropped after it is sent.
  var micBtn = document.getElementById('mic-btn');
  if (micBtn && box) {
    var micLabel = document.getElementById('mic-label');
    var micStatus = document.getElementById('mic-status');
    var rec = null;
    var say = function (t) { if (micStatus) micStatus.textContent = t; };
    var level = document.getElementById('mic-level');
    var srcInput = document.getElementById('text-source');
    var editedInput = document.getElementById('mic-edited');
    var secondsInput = document.getElementById('mic-seconds');
    var afterMic = null; // the box's text right after the mic last added to it
    var LIMIT = 180; // seconds; the server takes at most 3 minutes
    box.addEventListener('input', function () {
      if (afterMic !== null && box.value !== afterMic && editedInput) editedInput.value = '1';
    });

    var toWav = function (chunks, rate) {
      var n = 0; chunks.forEach(function (c) { n += c.length; });
      var all = new Float32Array(n); var o = 0;
      chunks.forEach(function (c) { all.set(c, o); o += c.length; });
      var ratio = rate / 16000; var len = Math.floor(n / ratio);
      var buf = new ArrayBuffer(44 + len * 2); var v = new DataView(buf);
      var w = function (off, str) { for (var i = 0; i < str.length; i++) v.setUint8(off + i, str.charCodeAt(i)); };
      w(0, 'RIFF'); v.setUint32(4, 36 + len * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
      v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
      v.setUint32(24, 16000, true); v.setUint32(28, 32000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
      w(36, 'data'); v.setUint32(40, len * 2, true);
      for (var j = 0; j < len; j++) {
        // Average the samples that fall into each 16 kHz slot (simple low-pass while downsampling).
        var a = Math.floor(j * ratio), b = Math.min(n, Math.floor((j + 1) * ratio)), sum = 0;
        for (var k = a; k < b; k++) sum += all[k];
        var x = Math.max(-1, Math.min(1, sum / Math.max(1, b - a)));
        v.setInt16(44 + j * 2, x < 0 ? x * 0x8000 : x * 0x7fff, true);
      }
      return new Blob([buf], { type: 'audio/wav' });
    };

    var insert = function (text) {
      if (!text) return;
      var start = box.selectionStart == null ? box.value.length : box.selectionStart;
      var end = box.selectionEnd == null ? start : box.selectionEnd;
      var before = box.value.slice(0, start); var after = box.value.slice(end);
      var add = (before && !/\s$/.test(before) ? ' ' : '') + text;
      box.value = before + add + after;
      box.selectionStart = box.selectionEnd = (before + add).length;
      box.dispatchEvent(new Event('input', { bubbles: true }));
      afterMic = box.value;
      if (srcInput) srcInput.value = 'mic';
      box.focus();
    };

    var stop = function () {
      if (!rec) return;
      var r = rec; rec = null;
      clearInterval(r.tick);
      if (level) { level.value = 0; level.hidden = true; }
      micBtn.setAttribute('aria-pressed', 'false'); if (micLabel) micLabel.textContent = 'Office mic';
      r.node.disconnect(); r.src.disconnect(); r.stream.getTracks().forEach(function (t) { t.stop(); });
      var wav = toWav(r.chunks, r.ctx.sampleRate); r.chunks = []; r.ctx.close();
      if (wav.size < 16000) { say('That was too short. Tap and speak again.'); return; }
      micBtn.disabled = true; say('Turning speech into text…');
      fetch(micBtn.getAttribute('data-url'), { method: 'POST', headers: { 'Content-Type': 'audio/wav' }, body: wav, credentials: 'same-origin' })
        .then(function (res) { return res.json().then(function (j) { return { ok: res.ok, j: j }; }); })
        .then(function (r2) {
          if (!r2.ok) { say(r2.j.error || 'Speech to text failed.'); return; }
          if (secondsInput) secondsInput.value = String((Number(secondsInput.value) || 0) + (Number(r2.j.seconds) || 0));
          insert(r2.j.text);
          say(r2.j.text ? 'Added (' + r2.j.seconds + ' s). Check it, then tap Draft.' : 'Nothing was heard. Try again a little closer to the mic.');
        })
        .catch(function () { say('The office server could not be reached. Try again.'); })
        .then(function () { micBtn.disabled = false; });
    };

    micBtn.addEventListener('click', function () {
      if (rec) { stop(); return; }
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { say('This browser can\'t use the microphone here.'); return; }
      navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } }).then(function (stream) {
        var AC = window.AudioContext || window.webkitAudioContext;
        var ctx = new AC();
        var src = ctx.createMediaStreamSource(stream);
        var node = ctx.createScriptProcessor(4096, 1, 1);
        var r = { ctx: ctx, src: src, node: node, stream: stream, chunks: [], started: Date.now() };
        node.onaudioprocess = function (e) {
          var data = e.inputBuffer.getChannelData(0);
          r.chunks.push(new Float32Array(data));
          if (level) { var peak = 0; for (var i = 0; i < data.length; i += 16) peak = Math.max(peak, Math.abs(data[i])); level.value = Math.min(1, peak * 2); }
          if (Date.now() - r.started > LIMIT * 1000) stop();
        };
        src.connect(node); node.connect(ctx.destination);
        rec = r;
        micBtn.setAttribute('aria-pressed', 'true'); if (micLabel) micLabel.textContent = 'Stop';
        if (level) level.hidden = false;
        var show = function () {
          var t = Math.floor((Date.now() - r.started) / 1000);
          say('Listening… ' + Math.floor(t / 60) + ':' + ('0' + (t % 60)).slice(-2) + ' (3:00 at most). Tap Stop when you\'re done.');
        };
        show(); r.tick = setInterval(show, 1000);
      }).catch(function () { say('The microphone wasn\'t allowed. Allow it in the browser\'s address bar, then try again.'); });
    });
    window.addEventListener('pagehide', function () { if (rec) { clearInterval(rec.tick); rec.stream.getTracks().forEach(function (t) { t.stop(); }); rec = null; } });
  }

  // ---- Settings: while the speech model downloads or starts, refresh the status line.
  var micState = document.getElementById('mic-state');
  if (micState && /downloading|starting/.test(micState.getAttribute('data-state'))) {
    var poll = setInterval(function () {
      fetch(micState.getAttribute('data-status-url'), { credentials: 'same-origin' }).then(function (r) { return r.json(); }).then(function (j) {
        if (j.status === 'downloading') micState.textContent = 'Downloading the speech model… ' + j.progress + '%';
        else if (j.status === 'starting') micState.textContent = 'Starting the speech server…';
        else { clearInterval(poll); location.reload(); }
      }).catch(function () { /* try again next time */ });
    }, 2000);
  }
})();
