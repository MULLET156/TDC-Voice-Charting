'use strict';
const { MIC_CHOICES, MODELS } = require('./whisper');
const { GROUPS: WORD_GROUPS } = require('./words');
const { NOTE_STARTS, NOTE_START_NAMES, SOURCE_NAMES, noteBlanks } = require('./templates');
// HTML for every page. Shared look only (CONTRACT §6, DESIGN.md): /shared/tdc.css,
// /shared/shell.js, data-module="notes" (magenta accent), .tdc-* classes.
// No inline scripts; every value is escaped.

// The office time zone: from the Dashboard's X-TDC-Office header (CONTRACT §3),
// else TZ, else Pacific.
let TZ = process.env.TZ || 'America/Los_Angeles';
function setTimeZone(tz) {
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); TZ = tz; return true; } catch { return false; }
}
const getTimeZone = () => TZ;

// The office's tooth numbering (Settings → Tooth numbers; matches Open Dental by default).
// Teeth are kept in Universal, as Open Dental stores them; T() shows them the office's way.
const teeth = require('./teeth');
let NB = 'universal';
const setNumbering = (system) => { NB = system === 'fdi' ? 'fdi' : 'universal'; };
const T = (u) => teeth.show(u, NB);
const TR = (r) => teeth.showRange(r, NB);
const hintPlan = () => (NB === 'fdi' ? 'For example: “Crown on three six, MOD composite on one six, phase two. Bitewings next visit.”' : 'For example: “Crown on thirty, MOD composite on three, phase two. Bitewings next visit.”');
const hintNote = () => (NB === 'fdi' ? 'For example: “Two carpules lido with epi, MOD composite on one six, A2, patient tolerated well.”' : 'For example: “Two carpules lido with epi, MOD composite on three, A2, patient tolerated well.”');

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
const rowDate = (iso) => (iso ? new Date(iso).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: TZ }) : '');
const rowTime = (iso) => (iso ? new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: TZ }) : '');
const ymdDate = (ymd) => (ymd ? new Date(`${ymd}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }) : '');
const money = (n) => (n === null || n === undefined || Number.isNaN(Number(n)) ? '' : `$${Number(n).toFixed(2)}`);
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function patientName(p) {
  if (!p) return '';
  const first = p.Preferred && p.Preferred !== p.FName ? `${p.FName} “${p.Preferred}”` : p.FName;
  return `${p.LName}, ${first}`;
}

function actions(who, current, { canSettings }) {
  const b = esc(who.base);
  const btn = (kind, icon, label, href) => `<a class="tdc-hbtn" data-kind="${kind}" data-icon="${icon}" href="${b}${href}"${current === href ? ' aria-current="page"' : ''}>${label}</a>`;
  return `<nav class="tdc-actions" aria-label="Page actions">
${btn('new', 'plus', 'New dictation', '/')}
${btn('log', 'history', 'History', '/history')}
${canSettings ? btn('setup', 'settings', 'Settings', '/settings') : ''}
</nav>`;
}

function layout(who, { title, current = '', canSettings = false }, inner) {
  const b = esc(who.base);
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex">
<title>${esc(title)} · Smart Notes</title>
<link rel="stylesheet" href="/shared/tdc.css">
<link rel="stylesheet" href="${b}/static/notes.css">
<script src="/shared/shell.js" defer></script>
<script src="${b}/static/notes.js" defer></script>
</head>
<body data-module="notes">
<main class="tdc-main">
${actions(who, current, { canSettings })}
${inner}
</main>
</body></html>`;
}

function pagehead({ icon, title, count = '', help = '', status = '' }) {
  return `<header class="tdc-pagehead"${status ? ` data-status="${status}"` : ''}>
  <h2><span data-icon="${icon}"></span>${esc(title)}</h2>
  ${count ? `<span class="tdc-count">${esc(count)}</span>` : ''}
  ${help ? `<p class="tdc-help">${esc(help)}</p>` : ''}
</header>`;
}

function callout(status, title, body = '') {
  const icon = status === 'ok' ? 'check' : status === 'info' ? 'pending' : 'alert';
  return `<div class="tdc-callout" data-status="${status}" role="${status === 'alert' ? 'alert' : 'status'}"><span data-icon="${icon}"></span><div><strong>${esc(title)}</strong>${body}</div></div>`;
}

function pausedPage(who, opts, reason) {
  return layout(who, { title: 'Paused', ...opts }, `${pagehead({ icon: 'alert', title: 'Smart Notes is paused', status: 'alert' })}
${callout('alert', 'Not showing patient information right now', `${esc(reason)} It checks again every few minutes.`)}`);
}

// ---------------------------------------------------------------- home: dictate
function patientRow(p, { href, action }) {
  return `<div class="tdc-row" data-status="accent">
  <div class="tdc-row-main">
    <p class="tdc-row-title">${esc(patientName(p))} <span class="tdc-id">#${esc(p.PatNum)}</span></p>
    <div class="tdc-row-chips">${p.Birthdate && p.Birthdate !== '0001-01-01' ? `<span class="tdc-chip tdc-mono">Born ${esc(p.Birthdate)}</span>` : ''}${p.PatStatus && p.PatStatus !== 'Patient' ? `<span class="tdc-chip" data-status="warn">${esc(p.PatStatus)}</span>` : ''}</div>
  </div>
  <div class="tdc-row-act"><a class="tdc-btn${action === 'Choose' ? ' tdc-btn-primary' : ''}" href="${esc(href)}">${esc(action)}</a></div>
</div>`;
}

function waitingRows(who, drafts, nameOf, canConfirm) {
  if (!drafts.length) return '<div class="tdc-empty"><p>Nothing waiting</p>Drafts show up here until someone confirms or discards them.</div>';
  return drafts.map((d) => {
    const mine = d.dictatedBy.user === who.user;
    const lines = d.kind === 'plan' ? plural(d.plan.items.length, 'line') : '';
    const problems = d.kind === 'plan' ? d.plan.items.filter((l) => !l.written && l.problems.length).length : 0;
    return `<div class="tdc-row" data-status="${problems ? 'warn' : 'new'}">
  <div class="tdc-row-main">
    <p class="tdc-row-title">${esc(nameOf(d.patNum))} <span class="tdc-id">#${esc(d.patNum)}</span></p>
    <div class="tdc-row-chips"><span class="tdc-chip">${d.kind === 'plan' ? 'Treatment plan' : 'Note'}</span>${d.kind === 'plan' ? `<span class="tdc-chip">${esc(lines)}</span>` : ''}${problems ? `<span class="tdc-chip" data-status="warn">${plural(problems, 'line')} to fix</span>` : ''}${mine ? '<span class="tdc-chip" data-status="info">Mine</span>' : ''}</div>
    <div class="tdc-row-sub">Dictated by <strong>${esc(d.dictatedBy.name)}</strong></div>
  </div>
  <div class="tdc-row-side"><div>${esc(rowDate(d.createdAt))}</div><div>${esc(rowTime(d.createdAt))}</div></div>
  <div class="tdc-row-act"><a class="tdc-btn${canConfirm ? ' tdc-btn-primary' : ''}" href="${esc(who.base)}/draft/${esc(d.id)}">${canConfirm ? 'Review' : 'Open'}</a></div>
</div>`;
  }).join('\n');
}

/** Today's patients (Smart Notes): one tap starts the note from today's work. */
function todayList(who, today, nameOf) {
  if (!today) return '';
  if (today.error) return callout('warn', 'Today\'s schedule', esc(today.error));
  const b = esc(who.base);
  const rows = today.rows.map((a) => `<form class="tdc-row" method="post" action="${b}/draft" data-status="${a.draftId ? 'new' : 'none'}">
  <input type="hidden" name="pat" value="${esc(a.patNum)}"><input type="hidden" name="kind" value="note">
  <div class="tdc-row-main"><p class="tdc-row-title">${esc(nameOf(a.patNum) || `#${a.patNum}`)}</p>
    <div class="tdc-row-chips"><span class="tdc-chip">${esc(a.time)}</span>${a.procedures ? `<span class="tdc-chip">${esc(String(a.procedures).slice(0, 80))}</span>` : ''}${a.status ? `<span class="tdc-chip" data-status="${/complete/i.test(a.status) ? 'ok' : 'info'}">${esc(a.status)}</span>` : ''}</div></div>
  <div class="tdc-row-side">${a.draftId ? `<a class="tdc-btn" href="${b}/draft/${esc(a.draftId)}">Open note</a>` : '<button class="tdc-btn tdc-btn-primary" type="submit"><span data-icon="edit"></span> Start note</button>'}</div>
</form>`).join('\n');
  return `<section class="tdc-list" aria-label="Today's patients" id="today">
<h3 class="tdc-gh" data-nofold><span>Today's patients</span><span class="tdc-gcount">${today.rows.length}</span></h3>
${rows || '<div class="tdc-empty"><p>No appointments today.</p>Find any patient below.</div>'}
</section>`;
}

function homePage(who, opts, { micReady = false, patient, search, results, kind, noteStart = 'autonote', dictation, error, notice, drafts, nameOf, canConfirm, today = null }) {
  const b = esc(who.base);
  let step1;
  if (patient) {
    step1 = `<section class="tdc-list" aria-label="Patient">
<h3 class="tdc-gh" data-nofold><span>Patient</span></h3>
${patientRow(patient, { href: `${who.base}/`, action: 'Change' })}
</section>`;
  } else {
    const list = results === null ? '' : results.length
      ? `<section class="tdc-list" aria-label="Matching patients"><h3 class="tdc-gh" data-nofold><span>Matching patients</span><span class="tdc-gcount">${results.length}</span></h3>${results.map((p) => patientRow(p, { href: `${who.base}/?pat=${p.PatNum}`, action: 'Choose' })).join('\n')}</section>`
      : `<div class="tdc-empty"><p>No patients match “${esc(search)}”</p>Try the last name only, “Last, First”, or the patient number. <a href="${b}/">Clear search</a></div>`;
    step1 = `<form class="tdc-find" method="get" action="${b}/" role="search" autocomplete="off">
  <input type="search" name="q" value="${esc(search || '')}" placeholder="Find the patient: last name, “Last, First” or patient #" aria-label="Find the patient" autofocus>
  <button class="tdc-btn tdc-btn-primary" type="submit">Find</button>
</form>
${list}`;
  }

  const form = patient ? `<form class="tdc-dictate" method="post" action="${b}/draft" autocomplete="off" id="dictate-form">
  <input type="hidden" name="pat" value="${esc(patient.PatNum)}">
  <input type="hidden" name="kind" value="${esc(kind)}" id="kind-input">
  <label class="tdc-notestart" id="note-start">Start the note from
    <select name="noteStart">${NOTE_STARTS.map((k) => `<option value="${k}"${k === noteStart ? ' selected' : ''}>${esc(NOTE_START_NAMES[k])}</option>`).join('')}</select>
  </label>
  <label class="tdc-dictate-label" for="dictation">Dictation</label>
  <input type="hidden" name="source" id="text-source" value="typed">
  <input type="hidden" name="micEdited" id="mic-edited" value="0">
  <input type="hidden" name="micSeconds" id="mic-seconds" value="0">
  <textarea id="dictation" name="dictation" class="tdc-dictation" rows="9" maxlength="8000" autofocus spellcheck="false" autocorrect="off" autocomplete="off"
    placeholder="Tap here and dictate with Wispr Flow, or type" aria-describedby="dictation-hint">${esc(dictation || '')}</textarea>
  ${micReady ? `<div class="tdc-btn-row tdc-mic-row">
    <button class="tdc-btn" type="button" id="mic-btn" data-url="${b}/transcribe" aria-pressed="false"><span data-icon="mic"></span> <span id="mic-label">Office mic</span></button>
    <meter id="mic-level" min="0" max="1" value="0" hidden aria-label="Mic level"></meter>
    <span class="tdc-muted" id="mic-status" role="status" aria-live="polite">Tap, speak, tap again. Speech is turned into text on the office server; nothing is kept.</span>
  </div>` : ''}
  <p class="tdc-muted tdc-dictate-hint" id="dictation-hint" data-hint-plan="${esc(hintPlan())}" data-hint-note="${esc(hintNote())}">${esc(kind === 'note' ? hintNote() : hintPlan())}</p>
  <div class="tdc-btn-row">
    <button class="tdc-btn tdc-btn-primary tdc-btn-big" type="submit" id="draft-btn"><span data-icon="edit"></span> Draft</button>
    <button class="tdc-btn" type="button" id="clear-btn">Discard</button>
    <span class="tdc-muted" id="draft-status" role="status" aria-live="polite"></span>
  </div>
</form>` : '';

  return layout(who, { title: 'Smart Notes', current: '/', ...opts }, `${pagehead({ icon: 'edit', title: 'Smart Notes', count: patient ? `#${patient.PatNum}` : '', help: 'Tap a patient from today\'s list to start their note from today\'s work, or find any patient. Add details by voice or typing, check, then Confirm. Nothing goes into Open Dental until a doctor, hygienist or owner taps Confirm.' })}
${error ? callout('alert', 'Couldn\'t make a draft', `${esc(error)}`) : ''}
${notice ? callout('ok', notice) : ''}
${patient ? '' : todayList(who, today, nameOf)}
${step1}
${form}
<section class="tdc-list" aria-label="Waiting for Confirm" id="waiting">
<h3 class="tdc-gh" data-status="new"><span>Waiting for Confirm</span><span class="tdc-gcount">${drafts.length}</span></h3>
${waitingRows(who, drafts, nameOf, canConfirm)}
</section>`);
}

// ---------------------------------------------------------------- draft review
function prioritySelect(name, value, priorities) {
  return `<select name="${name}" aria-label="Priority"><option value="0">No priority</option>${priorities.map((d) => `<option value="${d.defNum}"${d.defNum === value ? ' selected' : ''}>${esc(d.name)}</option>`).join('')}</select>`;
}

/** "Finding" or "with D2740" (a bundle line), as a chip. */
function kindChip(line) {
  if (line.kind === 'finding') return '<span class="tdc-chip" data-status="warn">Finding · charted as a condition</span>';
  if (line.bundleOf) return `<span class="tdc-chip" data-status="info">With <span class="tdc-mono">${esc(line.bundleOf)}</span> (code bundle)</span>`;
  return '';
}

function planLine(line, i, priorities) {
  if (line.written) {
    return `<div class="tdc-row" data-status="ok">
  <div class="tdc-row-main">
    <p class="tdc-row-title"><span class="tdc-mono">${esc(line.procCode)}</span> ${esc(line.descript)}</p>
    <div class="tdc-row-chips">${kindChip(line)}${line.tooth ? `<span class="tdc-chip">#${esc(T(line.tooth))}</span>` : ''}${line.surfaces ? `<span class="tdc-chip">${esc(line.surfaces)}</span>` : ''}<span class="tdc-chip" data-status="ok">Written · ProcNum ${esc(line.written.procNum)}</span></div>
  </div>
  <input type="hidden" name="l${i}.id" value="${esc(line.id)}">
</div>`;
  }
  const bad = line.problems.length > 0;
  return `<div class="tdc-row tdc-line" data-status="${bad ? 'alert' : 'accent'}">
  <div class="tdc-row-main">
    <input type="hidden" name="l${i}.id" value="${esc(line.id)}">
    <p class="tdc-row-title">${line.descript ? esc(line.descript) : '<span class="tdc-muted">Unknown code</span>'}</p>
    ${kindChip(line) ? `<div class="tdc-row-chips">${kindChip(line)}</div>` : ''}
    <div class="tdc-line-fields">
      <label>Code<input name="l${i}.procCode" value="${esc(line.procCode)}" class="tdc-mono" maxlength="15" required autocapitalize="characters"></label>
      <label>Tooth${NB === 'fdi' ? ' (FDI)' : ''}<input name="l${i}.tooth" value="${esc(line.toothBad || T(line.tooth))}" class="tdc-mono" maxlength="4" inputmode="text" autocapitalize="characters"></label>
      <label>Surfaces<input name="l${i}.surfaces" value="${esc(line.surfaces)}" class="tdc-mono" maxlength="8" autocapitalize="characters"></label>
      ${line.toothRange || line.rangeBad || line.treatArea.toLowerCase() === 'toothrange' ? `<label class="tdc-line-range">Teeth (range)<input name="l${i}.toothRange" value="${esc(line.rangeBad || TR(line.toothRange))}" class="tdc-mono" maxlength="120" aria-describedby="range-hint-${i}"><span class="tdc-muted" id="range-hint-${i}">e.g. ${NB === 'fdi' ? '15,14,13' : '3,4,5'}</span></label>` : `<input type="hidden" name="l${i}.toothRange" value="">`}
      ${line.kind === 'finding' ? `<input type="hidden" name="l${i}.priorityDefNum" value="0">` : `<label class="tdc-line-pri">Priority${prioritySelect(`l${i}.priorityDefNum`, line.priorityDefNum, priorities)}</label>`}
      <label class="tdc-line-note">Note<input name="l${i}.note" value="${esc(line.note)}" maxlength="2000"></label>
    </div>
    ${bad ? `<ul class="tdc-problems">${line.problems.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>` : ''}
  </div>
  <div class="tdc-row-act"><button class="tdc-btn tdc-compact" type="submit" name="action" value="remove:${esc(line.id)}" aria-label="Remove this line" formnovalidate>Remove</button></div>
</div>`;
}

function draftPage(who, opts, { draft, patient, priorities, plans, todayProcs, recentProcs, canConfirm, error, writeNote, checks = [] }) {
  const b = esc(who.base);
  const d = draft;
  const isPlan = d.kind === 'plan';
  const toWrite = isPlan ? d.plan.items.filter((l) => !l.written) : [];
  const problems = toWrite.filter((l) => l.problems.length).length;
  const partly = isPlan && d.plan.items.some((l) => l.written);
  let body;
  if (isPlan) {
    const t = d.plan.target || { type: 'none' };
    const planOptions = plans.filter((p) => p.TPStatus !== 'Saved');
    body = `<section class="tdc-list" aria-label="Plan lines">
<h3 class="tdc-gh" data-nofold><span>Procedures</span><span class="tdc-gcount">${d.plan.items.length}</span></h3>
${d.plan.items.length ? d.plan.items.map((l, i) => planLine(l, i, priorities)).join('\n') : '<div class="tdc-empty"><p>No lines yet</p>Tap “Add a line” to type one in.</div>'}
</section>
<div class="tdc-btn-row"><button class="tdc-btn" type="submit" name="action" value="add" formnovalidate><span data-icon="plus"></span> Add a line</button><button class="tdc-btn" type="submit" name="action" value="add-finding" formnovalidate><span data-icon="plus"></span> Add a finding</button></div>
<div class="tdc-card tdc-form">
  <label>Put these on
    <select name="target" id="target-select">
      <option value="none"${t.type === 'none' ? ' selected' : ''}>The patient's Active plan (no named plan)</option>
      <option value="new"${t.type === 'new' ? ' selected' : ''}>A new named plan…</option>
      ${planOptions.map((p) => `<option value="plan:${esc(p.TreatPlanNum)}"${t.type === 'existing' && Number(t.treatPlanNum) === Number(p.TreatPlanNum) ? ' selected' : ''}>${esc(p.Heading || 'Untitled plan')} (${esc(p.TPStatus)})</option>`).join('')}
    </select>
  </label>
  <label id="heading-field"${t.type === 'new' ? '' : ' data-hidden-unless="new"'}>New plan name<input name="heading" value="${esc(t.type === 'new' ? t.heading : '')}" maxlength="200" placeholder="Phase 1 – Urgent"></label>
  ${d.plan.writtenPlanNum ? `<p class="tdc-muted">The new plan was already made (TreatPlanNum ${esc(d.plan.writtenPlanNum)}).</p>` : ''}
</div>`;
  } else {
    const n = d.note;
    const chosen = Array.isArray(n.procNums) ? new Set(n.procNums.map(Number)) : null;
    const src = n.source || { type: 'dictation', names: [] };
    const blanks = n.written ? [] : noteBlanks(n.text);
    body = `${blanks.length ? callout('warn', 'Blanks to fill in', `Fill in or delete before Confirm: <strong>${esc(blanks.join(', '))}</strong>. They look like ___(Shade).`) : ''}<div class="tdc-card tdc-form">
  <div class="tdc-row-chips"><span class="tdc-chip" data-status="${src.type === 'dictation' ? 'new' : 'ok'}">Started from: ${esc(SOURCE_NAMES[src.type] || 'Dictation only')}${src.names && src.names.length ? ` · ${esc(src.names.join(', '))}` : ''}</span></div>
  <label for="note-text">Note text</label>
  <textarea id="note-text" name="noteText" class="tdc-dictation" rows="12" maxlength="20000" spellcheck="false">${esc(n.text)}</textarea>
</div>
${n.written ? '' : `<div class="tdc-card tdc-form" id="revise">
  <label for="additions">Add or correct (say it with Wispr Flow, or type)</label>
  <textarea id="additions" name="additions" rows="3" maxlength="8000" spellcheck="false" autocomplete="off" placeholder="For example: two carps articaine 4% with epi, shade A2, tolerated well, PARQ given"></textarea>
  <div class="tdc-btn-row"><button class="tdc-btn tdc-btn-primary" type="submit" name="action" value="revise" formnovalidate><span data-icon="edit"></span> Update the note</button>
  <span class="tdc-muted">Claude puts each piece in the right place and fills the matching blanks. Nothing you say is kept.</span></div>
</div>`}
${n.written || !checks.length ? '' : callout('info', 'Before you Confirm', `<ul>${checks.map((c) => `<li><span class="tdc-chip" data-status="${c.group === 'board' ? 'warn' : 'info'}">${c.group === 'board' ? 'Board' : 'Insurance'}</span> ${esc(c.text)}</li>`).join('')}</ul><p class="tdc-muted">These don't stop Confirm. Add them above, or leave them if they don't apply.</p>`)}
<fieldset class="tdc-card tdc-form tdc-notetype">
  <legend>Where it goes</legend>
  <label class="tdc-check"><input type="radio" name="noteType" value="group"${n.type !== 'addendum' ? ' checked' : ''}> Group note on today's completed procedures</label>
  <div data-show-for="group">
  ${todayProcs.length ? todayProcs.map((p) => `<label class="tdc-check"><input type="checkbox" name="proc" value="${esc(p.ProcNum)}"${!chosen || chosen.has(Number(p.ProcNum)) ? ' checked' : ''}> <span class="tdc-mono">${esc(p.procCode || p.ProcCode)}</span> ${p.ToothNum ? `#${esc(T(p.ToothNum))} ` : ''}${p.Surf ? `${esc(p.Surf)} ` : ''}<span class="tdc-muted">${esc(p.descript || '')}</span></label>`).join('')
    : '<p class="tdc-muted">No completed procedures today yet. Set today\'s work complete in Open Dental, then come back and Confirm (or save the draft for later).</p>'}
  </div>
  <label class="tdc-check"><input type="radio" name="noteType" value="addendum"${n.type === 'addendum' ? ' checked' : ''}> Addendum to an earlier procedure's note</label>
  <div data-show-for="addendum">
    <select name="addendumProc" aria-label="Procedure for the addendum"><option value="">Choose a procedure…</option>${recentProcs.map((p) => `<option value="${esc(p.ProcNum)}"${Number(n.procNum) === Number(p.ProcNum) ? ' selected' : ''}>${esc(ymdDate(String(p.ProcDate).slice(0, 10)))} · ${esc(p.procCode || p.ProcCode)}${p.ToothNum ? ` #${esc(T(p.ToothNum))}` : ''}${p.Surf ? ` ${esc(p.Surf)}` : ''}</option>`).join('')}</select>
  </div>
</fieldset>`;
  }

  const count = isPlan ? plural(d.plan.items.length, 'line') : `${(d.note.text || '').length} characters`;
  const confirmBlock = canConfirm
    ? `<button class="tdc-btn tdc-btn-primary tdc-btn-big" type="submit" name="action" value="confirm" id="confirm-btn"${problems ? ' disabled' : ''}><span data-icon="check"></span> Confirm and write to Open Dental</button>`
    : '';
  return layout(who, { title: 'Review draft', ...opts }, `${pagehead({ icon: 'edit', title: isPlan ? 'Treatment plan draft' : 'Note draft', count, help: 'Check every line against what was said. Edit anything, then Confirm to write it to Open Dental. Nothing is signed: sign in Open Dental as usual. Discard throws the draft away.' })}
${error ? callout('alert', 'Not written', `${esc(error)}`) : ''}
${partly ? callout('warn', 'Partly written', 'The green lines are already in Open Dental. Confirm again to write the rest; the green lines won\'t be written twice.') : ''}
${writeNote ? callout('info', 'Testing', `${esc(writeNote)}`) : ''}
${!canConfirm ? callout('info', 'Waiting for Confirm', 'A doctor, hygienist or owner reviews and confirms this draft. You can still edit it.') : ''}
<section class="tdc-list" aria-label="Patient">
<h3 class="tdc-gh" data-nofold><span>Patient</span></h3>
<div class="tdc-row" data-status="accent">
  <div class="tdc-row-main">
    <p class="tdc-row-title">${esc(patient ? patientName(patient) : `Patient #${d.patNum}`)} <span class="tdc-id">#${esc(d.patNum)}</span></p>
    <div class="tdc-row-sub">Dictated by <strong>${esc(d.dictatedBy.name)}</strong> · ${esc(rowDate(d.createdAt))} ${esc(rowTime(d.createdAt))}${d.editedBy ? ` · last edited by <strong>${esc(d.editedBy.name)}</strong>` : ''}</div>
  </div>
</div>
</section>
${d.warnings && d.warnings.length ? callout('warn', 'Please check', `<ul>${d.warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>`) : ''}
<form method="post" action="${b}/draft/${esc(d.id)}" id="draft-form" autocomplete="off">
<input type="hidden" name="version" value="${esc(d.version)}">
${body}
<div class="tdc-btn-row tdc-draft-actions">
  ${confirmBlock}
  <button class="tdc-btn" type="submit" name="action" value="save">Save changes</button>
  <button class="tdc-btn tdc-btn-danger" type="submit" name="action" value="discard" id="discard-btn" formnovalidate>Discard draft</button>
  <span class="tdc-muted" id="confirm-status" role="status" aria-live="polite">${problems ? `Fix ${plural(problems, 'line')} in red to Confirm.` : ''}</span>
</div>
</form>
<div class="tdc-scrim" id="discard-dialog" hidden>
  <div class="tdc-dialog" role="dialog" aria-modal="true" aria-labelledby="discard-title">
    <h2 id="discard-title">Discard this draft?</h2>
    <p>The draft is deleted. Nothing was written to Open Dental${partly ? ' except the green lines, which stay' : ''}.</p>
    <div class="tdc-btn-row"><button class="tdc-btn tdc-btn-danger" type="button" id="discard-yes">Discard</button><button class="tdc-btn" type="button" id="discard-no">Keep it</button></div>
  </div>
</div>`);
}

// ---------------------------------------------------------------- done (read-back)
function donePage(who, opts, { result, patient, patNum }) {
  const b = esc(who.base);
  const r = result;
  let rows;
  if (r.kind === 'plan') {
    rows = `<section class="tdc-list" aria-label="Written">
<h3 class="tdc-gh" data-status="${r.allOk ? 'ok' : 'alert'}" data-nofold><span>${r.planNum ? `Plan ${esc(r.planHeading || `#${r.planNum}`)}` : 'Active plan'}</span><span class="tdc-gcount">${r.lines.length}</span></h3>
${r.lines.map((l) => `<div class="tdc-row" data-status="${l.ok ? 'ok' : 'alert'}">
  <div class="tdc-row-main">
    <p class="tdc-row-title"><span class="tdc-mono">${esc(l.procCode)}</span> ${esc(l.descript)}</p>
    <div class="tdc-row-chips">${kindChip(l)}${l.tooth ? `<span class="tdc-chip">#${esc(T(l.tooth))}</span>` : ''}${l.surfaces ? `<span class="tdc-chip">${esc(l.surfaces)}</span>` : ''}${l.toothRange ? `<span class="tdc-chip">#${esc(TR(l.toothRange))}</span>` : ''}${l.priority ? `<span class="tdc-chip" data-status="info">Priority ${esc(l.priority)}</span>` : ''}<span class="tdc-chip">ProcNum ${esc(l.procNum)}</span>${l.ok ? '<span class="tdc-chip" data-status="ok">Read back</span>' : '<span class="tdc-chip" data-status="alert">Check in Open Dental</span>'}</div>
  </div>
  ${l.kind === 'finding' ? '' : `<div class="tdc-row-side"><div>${esc(money(l.fee))}</div><div class="tdc-muted">fee</div></div>`}
</div>`).join('\n')}
</section>`;
  } else {
    rows = `<section class="tdc-list" aria-label="Written">
<h3 class="tdc-gh" data-status="${r.allOk ? 'ok' : 'alert'}" data-nofold><span>${r.noteType === 'addendum' ? 'Addendum' : 'Group note'}</span></h3>
<div class="tdc-row" data-status="${r.ok ? 'ok' : 'alert'}">
  <div class="tdc-row-main">
    <p class="tdc-row-title">${r.noteType === 'addendum' ? `Added to the note on ProcNum ${esc(r.procNum)}` : `Group note covering ${plural(r.covered.length, 'procedure')}`}</p>
    <div class="tdc-row-chips"><span class="tdc-chip">ProcNum ${esc(r.procNum)}</span>${r.ok ? '<span class="tdc-chip" data-status="ok">Read back</span>' : '<span class="tdc-chip" data-status="alert">Check in Open Dental</span>'}<span class="tdc-chip" data-status="warn">Unsigned</span></div>
  </div>
</div>
</section>`;
  }
  const head = r.allOk ? 'Written to Open Dental' : 'Written. Please check it in Open Dental';
  return layout(who, { title: 'Written', ...opts }, `${pagehead({ icon: r.allOk ? 'check' : 'alert', title: head, status: r.allOk ? 'ok' : 'warn', count: patient ? patientName(patient) : `#${patNum}`, help: 'What Open Dental has now, read back right after writing. Nothing was signed: sign the notes and plan in Open Dental as usual.' })}
${r.readBackError ? callout('warn', 'Read-back failed', `${esc(r.readBackError)}`) : ''}
${callout('info', 'Not signed', 'Sign it in Open Dental as usual.')}
${rows}
<div class="tdc-btn-row">
  <a class="tdc-btn tdc-btn-primary" href="${b}/?pat=${esc(patNum)}">New dictation for this patient</a>
  <a class="tdc-btn" href="${b}/">New dictation</a>
</div>`);
}

// ---------------------------------------------------------------- history
function historyPage(who, opts, { entries, nameOf, all }) {
  const b = esc(who.base);
  const groups = new Map();
  for (const e of entries) {
    const k = rowDate(e.time);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(e);
  }
  const list = entries.length
    ? [...groups].map(([day, es]) => `<h3 class="tdc-gh"><span>${esc(day)}</span><span class="tdc-gcount">${es.length}</span></h3>
${es.map((e) => `<div class="tdc-row" data-status="${e.result === 'written' ? 'ok' : e.result === 'discarded' ? 'new' : 'alert'}">
  <div class="tdc-row-main">
    <p class="tdc-row-title">${esc(nameOf(e.patNum))} <span class="tdc-id">#${esc(e.patNum)}</span></p>
    <div class="tdc-row-chips"><span class="tdc-chip">${e.kind === 'plan' ? 'Treatment plan' : 'Note'}</span>${e.noteSource ? `<span class="tdc-chip">${esc(SOURCE_NAMES[e.noteSource.type] || '')}${e.noteSource.names && e.noteSource.names.length ? `: ${esc(e.noteSource.names.join(', '))}` : ''}</span>` : ''}${e.noteEdited === false ? '<span class="tdc-chip">Used as drafted</span>' : ''}${e.textSource === 'mic' ? '<span class="tdc-chip">Office mic</span>' : ''}${typeof e.draftSeconds === "number" ? `<span class="tdc-chip">Drafted in ${esc(String(e.draftSeconds))} s</span>` : ''}${(e.lines || []).slice(0, 8).map((l) => `<span class="tdc-chip tdc-mono">${esc(l.procCode)}${l.tooth ? ` #${esc(T(l.tooth))}` : ''}${l.surfaces ? ` ${esc(l.surfaces)}` : ''}</span>`).join('')}${e.result === 'written' ? '<span class="tdc-chip" data-status="ok">Written</span>' : e.result === 'discarded' ? '<span class="tdc-chip" data-status="new">Discarded</span>' : '<span class="tdc-chip" data-status="alert">Partly written</span>'}</div>
    <div class="tdc-row-sub">Dictated by <strong>${esc(e.dictatedBy?.name || '')}</strong>${e.confirmedBy ? ` · confirmed by <strong>${esc(e.confirmedBy.name)}</strong>` : ''}${e.discardedBy ? ` · discarded by <strong>${esc(e.discardedBy.name)}</strong>` : ''}</div>
  </div>
  <div class="tdc-row-side"><div>${esc(rowTime(e.time))}</div></div>
</div>`).join('\n')}`).join('\n')
    : '<div class="tdc-empty"><p>No history yet</p>Confirmed and discarded drafts show up here.</div>';
  const seg = who.roles.includes('owner')
    ? `<div class="tdc-groupby"><span class="tdc-seg-label">Show</span><form class="tdc-seg" role="group" aria-label="Show" method="get" action="${b}/history"><button class="tdc-btn" type="submit" aria-pressed="${!all}">Mine</button><button class="tdc-btn" type="submit" name="all" value="1" aria-pressed="${!!all}">Everyone</button></form></div>`
    : '';
  return layout(who, { title: 'History', current: '/history', ...opts }, `${pagehead({ icon: 'history', title: 'History', count: plural(entries.length, 'entry', 'entries'), help: 'What was written to Open Dental from Smart Notes: who dictated, who confirmed, and the codes and teeth. Note text is not kept here; it is in the chart.' })}
${seg}
<section class="tdc-list" aria-label="History">${list}</section>`);
}

// ---------------------------------------------------------------- settings
/** One line about the office mic for Settings. */
function micText(m) {
  if (!m || m.status === 'off') return 'A mic button on the dictation page that turns speech into text on the office server: no audio leaves the building and nothing is kept. Choosing Fast or Accurate downloads the speech model once.';
  if (m.status === 'downloading') return `Downloading the speech model… ${m.progress}%`;
  if (m.status === 'starting') return 'Starting the speech server…';
  if (m.status === 'ready') return `Ready (${m.model}, ${m.threads} processor threads). The mic button shows on the dictation page.`;
  return `Not working: ${m.error}`;
}

function settingsPage(who, opts, { mic = null, micTest = null, sourceStats = null, threadChoices = [], claudeTest = null, noteStats = {}, settings, defaultModel, openDental = null, demoOnly = false, writePatNums, saved, words, keys = [], numbering = { system: 'universal', source: 'fallback' } }) {
  const pref = settings.numbering || 'match';
  const usedNow = `${teeth.SYSTEMS[numbering.system].name}${numbering.source === 'opendental' ? ', from Open Dental' : ''}`;
  const b = esc(who.base);
  return layout(who, { title: 'Settings', current: '/settings', ...opts }, `${pagehead({ icon: 'settings', title: 'Settings', help: 'Which Claude model drafts, and office words that help Claude understand dictation.' })}
${saved ? callout('ok', 'Saved') : ''}
${micTest ? callout(micTest.ok ? 'ok' : 'alert', micTest.ok ? 'Office mic works' : 'Office mic test failed', esc(micTest.text)) : ''}
${claudeTest ? callout(claudeTest.ok ? 'ok' : 'alert', claudeTest.ok ? 'Claude works' : 'Claude test failed', esc(claudeTest.text)) : ''}
<form class="tdc-card tdc-form" method="post" action="${b}/settings">
  <label>Tooth numbers
    <select name="numbering">
      <option value="match"${pref === 'match' ? ' selected' : ''}>Match Open Dental${pref === 'match' ? ` (now: ${esc(usedNow)})` : ''}</option>
      <option value="universal"${pref === 'universal' ? ' selected' : ''}>Universal (1–32, A–T)</option>
      <option value="fdi"${pref === 'fdi' ? ' selected' : ''}>FDI (11–48, 51–85)</option>
    </select>
  </label>
  <p class="tdc-muted">How teeth are shown, typed and dictated here. Open Dental always gets them in its own form, so the chart is right either way.${pref === 'match' && numbering.note ? ` ${esc(numbering.note)}` : ''}</p>
  <label>Notes start from
    <select name="noteStart">${NOTE_STARTS.map((k) => `<option value="${k}"${k === (settings.noteStart || 'autonote') ? ' selected' : ''}>${esc(NOTE_START_NAMES[k])}</option>`).join('')}</select>
  </label>
  <p class="tdc-muted">The usual starting point for a dictated note. Claude fills in the Auto Note's prompts or the procedure default notes from what was said, and leaves ___(blanks) for anything not said. It can be changed for each note on the dictation page.</p>
  <label>Office mic
    <select name="mic">${MIC_CHOICES.map((k) => `<option value="${k}"${k === (settings.mic || 'off') ? ' selected' : ''}>${esc(k === 'off' ? 'Off (Wispr Flow or typing only)' : MODELS[k].label)}</option>`).join('')}</select>
  </label>
  <label>Processor threads for the mic
    <select name="micThreads">${threadChoices.map((n) => `<option value="${n}"${n === (settings.micThreads || (mic && mic.threads)) ? ' selected' : ''}>${n}${n === 8 ? ' (default on the office server)' : ''}</option>`).join('')}</select>
  </label>
  <p class="tdc-muted" id="mic-state" data-status-url="${b}/mic" data-state="${esc(mic ? mic.status : 'off')}">${esc(micText(mic))}</p>
  <label>Claude model<input name="model" value="${esc(settings.model)}" placeholder="${esc(defaultModel)}" maxlength="80" class="tdc-mono"></label>
  <p class="tdc-muted">Leave empty for the default (${esc(defaultModel)}).</p>
  <label>Office words<textarea name="words" rows="10" maxlength="3000" placeholder="One per line, e.g. &#10;Blue Sky Bio = implant brand&#10;KATANA = zirconia block">${esc(settings.words)}</textarea></label>
  <p class="tdc-muted">Claude reads these with every dictation. Add brand names, shorthand and anything it keeps getting wrong.</p>
  <label>Code bundles<textarea name="bundles" rows="6" maxlength="3000" class="tdc-mono" placeholder="One per line, e.g.&#10;D2740 -> N4119&#10;D6010 -> D6056, D6058">${esc(settings.bundles || '')}</textarea></label>
  <p class="tdc-muted">When the main code is planned, Smart Notes adds these codes on the same tooth with the same priority. They show in the draft marked “with D2740” (for example), so they can be removed before Confirm. Codes are checked against Open Dental when you save.</p>
  <label>Finding codes<textarea name="findings" rows="5" maxlength="2000" placeholder="One per line, e.g.&#10;decay = 15105&#10;fracture = ...">${esc(settings.findings || '')}</textarea></label>
  <p class="tdc-muted">The condition codes to chart for findings such as decay. Findings are charted as conditions on the tooth, never planned and never on a treatment plan.</p>
  <div class="tdc-btn-row"><button class="tdc-btn tdc-btn-primary" type="submit">Save</button></div>
</form>
${mic && mic.status === 'ready' ? `<form class="tdc-card tdc-form" method="post" action="${b}/settings">
  <h3>Test the office mic</h3>
  <p class="tdc-muted">Turns a built-in 11-second recording (a public sample, no patient audio) into text and shows how long it took.</p>
  <button class="tdc-btn" type="submit" name="action" value="test-mic">Test the office mic</button>
</form>` : ''}
${sourceStats ? `<div class="tdc-card">
  <h3>Office mic or typing/Wispr</h3>
  <p class="tdc-muted">Last 30 days, everyone. "Changed before Draft" means the mic's text was edited in the box first. No audio or text is kept.</p>
  <div class="tdc-table-wrap" tabindex="0" role="region" aria-label="Office mic or typing"><table class="tdc-table"><thead><tr><th>Dictated with</th><th>Drafts</th><th>Written</th><th>Changed before Draft</th><th>Speech to text (avg)</th></tr></thead><tbody>
    <tr><th>Office mic</th><td>${sourceStats.mic.count}</td><td>${sourceStats.mic.written}</td><td>${sourceStats.mic.edited}</td><td>${sourceStats.mic.count ? `${Math.round((sourceStats.mic.micSeconds / sourceStats.mic.count) * 10) / 10} s` : '—'}</td></tr>
    <tr><th>Typing or Wispr Flow</th><td>${sourceStats.typed.count}</td><td>${sourceStats.typed.written}</td><td>—</td><td>—</td></tr>
  </tbody></table></div>
</div>` : ''}
<div class="tdc-card">
  <h3>Which notes work better</h3>
  <p class="tdc-muted">Last 90 days, everyone. "Used as drafted" means Confirmed without changing Claude's text. No note text is kept.</p>
  <div class="tdc-table-wrap" tabindex="0" role="region" aria-label="Which notes work better"><table class="tdc-table"><thead><tr><th>Started from</th><th>Written</th><th>Used as drafted</th><th>Discarded</th></tr></thead><tbody>
    ${['auto_note', 'default_notes', 'dictation'].map((k) => { const r = noteStats[k] || { written: 0, asDrafted: 0, discarded: 0 }; return `<tr><th>${esc(SOURCE_NAMES[k])}</th><td>${r.written}</td><td>${r.asDrafted}</td><td>${r.discarded}</td></tr>`; }).join('')}
  </tbody></table></div>
</div>
<div class="tdc-card">
  <h3>Safety</h3>
  <table class="tdc-table"><tbody>
    <tr><th>Open Dental</th><td>${openDental === 'demo' ? '<span class="tdc-badge-ok">Demo database</span>' : openDental === 'real' ? '<span class="tdc-badge-alert">The practice\'s Open Dental</span>' : '<span class="tdc-badge">Not connected</span>'}${demoOnly ? ' <span class="tdc-badge">test setup: demo only</span>' : ''}</td></tr>
    <tr><th>Writes allowed to</th><td class="tdc-mono">${openDental === 'demo' ? 'Any patient (demo data)' : writePatNums === 'all' ? 'Any patient (after Confirm)' : `PatNum ${esc(writePatNums.join(', '))} only (testing)`}</td></tr>
    <tr><th>Who can Confirm</th><td>Doctor, hygienist, owner</td></tr>
    <tr><th>Signing</th><td>Never. Notes and plans are signed in Open Dental.</td></tr>
  </tbody></table>
</div>
<form class="tdc-card tdc-form" method="post" action="${b}/settings">
  <h3>Test Claude</h3>
  <p class="tdc-muted">Sends one short test message with the Anthropic key and model above, the same way a Draft does. No patient data.</p>
  <button class="tdc-btn" type="submit" name="action" value="test-claude">Test Claude</button>
</form>
${keys.length ? `<div class="tdc-card">
  <h3>Keys</h3>
  <p class="tdc-muted">The module secret and gateway key are added automatically when Smart Notes is switched on in Dashboard → Settings → Modules. The Anthropic key is entered in Dashboard → Settings → Connections. Never shown here.</p>
  <table class="tdc-table"><tbody>
    ${keys.map((k) => `<tr><th>${esc({ MODULE_SECRET: 'Module secret', GATEWAY_KEY: 'Gateway key', GATEWAY_URL: 'Gateway address', ANTHROPIC_API_KEY: 'Anthropic key' }[k.name] || k.name)}</th><td>${k.set ? `<span class="tdc-badge-ok">Set ✓</span> <span class="tdc-muted">from ${esc(k.from)}</span>` : k.name === 'GATEWAY_URL' ? '<span class="tdc-muted">Default (this computer)</span>' : '<span class="tdc-badge-alert">Not set</span>'}</td></tr>`).join('')}
  </tbody></table>
</div>` : ''}
<div class="tdc-card"><h3>Dental words</h3><p class="tdc-muted">The office mic is given the first of these (after your Office words) with every recording; it can only read about 90 words at a time, so add anything it keeps getting wrong to Office words above. Add the ones Wispr Flow gets wrong in Wispr Flow → Dictionary.</p>
${(WORD_GROUPS || []).map(([name, list]) => `<details><summary>${esc(name)} (${list.length})</summary><p class="tdc-mono">${esc(list.join(' · '))}</p></details>`).join('\n')}</div>`);
}

function messagePage(who, opts, { title, status = 'alert', text }) {
  return layout(who, { title, ...opts }, `${pagehead({ icon: status === 'ok' ? 'check' : 'alert', title, status })}
${callout(status, title, `${esc(text)}`)}
<div class="tdc-btn-row"><a class="tdc-btn" href="${esc(who.base)}/">New dictation</a></div>`);
}

module.exports = { layout, homePage, draftPage, donePage, historyPage, settingsPage, pausedPage, messagePage, patientName, esc, rowDate, setTimeZone, getTimeZone, setNumbering };
