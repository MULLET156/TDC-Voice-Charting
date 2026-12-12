'use strict';
// Test helpers: a fake Open Dental gateway and a fake Claude, both as `fetch`
// functions (no network), plus a signed-request client. MADE-UP DATA ONLY.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { tdcSignature } = require('../lib/tdc-verify');
const { createApp } = require('../lib/app');
const { createOd } = require('../lib/od');
const { createClaude } = require('../lib/claude');
const { createStore } = require('../lib/store');

const SECRET = 'ab'.repeat(32);
const GW_KEY = 'odg_test_voice_key_0003';
const TODAY = '2026-11-16';

function jsonResponse(status, body, headers = {}) {
  return new Response(body === undefined ? '' : JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
}

/** A made-up dental office behind a fake gateway. */
function fakeGateway({ stage = 'design', fake = true, opendental } = {}) {
  const o = {
    health: { ok: true, version: 'test', stage, fake, ...(opendental ? { opendental } : {}) },
    patients: [
      { PatNum: 101, LName: 'Applewood', FName: 'Dana', Preferred: '', Birthdate: '1980-01-02', PatStatus: 'Patient' },
      { PatNum: 102, LName: 'Applegate', FName: 'Sam', Preferred: 'Sammy', Birthdate: '1975-03-04', PatStatus: 'Patient' },
      { PatNum: 8133, LName: 'Testpatient', FName: 'Rae', Preferred: '', Birthdate: '1990-05-06', PatStatus: 'Patient' },
    ],
    autoNotes: [
      { AutoNoteNum: 1, AutoNoteName: 'Crown prep', MainText: 'Crown prep #[Prompt:"Tooth"]. Shade [Prompt:"Shade"]. Temp cemented with [Prompt:"Temp cement"].', Category: 0 },
      { AutoNoteNum: 2, AutoNoteName: 'Adult prophy', MainText: 'Adult prophy. Home care: [Prompt:"Home care"].', Category: 0 },
    ],
    autoNoteControls: [
      { AutoNoteControlNum: 1, Descript: 'Tooth', ControlType: 'Text', ControlLabel: 'Tooth', ControlOptions: '' },
      { AutoNoteControlNum: 2, Descript: 'Shade', ControlType: 'OneResponse', ControlLabel: 'Shade', ControlOptions: 'A1\r\nA2\r\nA3' },
      { AutoNoteControlNum: 3, Descript: 'Temp cement', ControlType: 'OneResponse', ControlLabel: 'Temp cement', ControlOptions: 'TempBond\r\nIntegrity' },
      { AutoNoteControlNum: 4, Descript: 'Home care', ControlType: 'OneResponse', ControlLabel: 'Home care', ControlOptions: 'Good\r\nFair\r\nPoor' },
    ],
    codes: [
      { CodeNum: 1, ProcCode: 'D2740', Descript: 'crown - porcelain/ceramic', TreatArea: 'Tooth', Fee: 1200, DefaultNote: 'Crown seated. Shade ___. Cement: ___.' },
      { CodeNum: 2, ProcCode: 'D2393', Descript: 'resin-based composite - three surfaces, posterior', TreatArea: 'Surf', Fee: 250 },
      { CodeNum: 3, ProcCode: 'D0274', Descript: 'bitewings - four radiographic images', TreatArea: 'Mouth', Fee: 75 },
      { CodeNum: 4, ProcCode: 'D6010', Descript: 'surgical placement of implant body: endosteal implant', TreatArea: 'Tooth', Fee: 2000 },
      { CodeNum: 5, ProcCode: 'D2391', Descript: 'resin-based composite - one surface, posterior', TreatArea: 'Surf', Fee: 150, DefaultNote: 'Composite placed. Shade ___. Occlusion checked.' },
      { CodeNum: 9, ProcCode: '~GRP~', Descript: 'Group Note', TreatArea: 'None', Fee: 0 },
      { CodeNum: 10, ProcCode: 'N4119', Descript: 'All Cer Crn Seat', TreatArea: 'Tooth', Fee: 0 },
      { CodeNum: 11, ProcCode: '15105', Descript: 'Caries/decay', TreatArea: 'Surf', Fee: 0 },
      { CodeNum: 12, ProcCode: 'D2392', Descript: 'resin-based composite - two surfaces, posterior', TreatArea: 'Surf', Fee: 200 },
    ],
    defs: [
      { DefNum: 501, Category: 20, ItemName: '1' }, { DefNum: 502, Category: 20, ItemName: '2' },
      { DefNum: 503, Category: 20, ItemName: '3' }, { DefNum: 504, Category: 20, ItemName: 'Urgent' },
      { DefNum: 600, Category: 16, ItemName: 'None' }, { DefNum: 601, Category: 16, ItemName: 'Caries' },
      { DefNum: 602, Category: 16, ItemName: 'Cracked Tooth' },
    ],
    procs: [
      { ProcNum: 900, PatNum: 101, CodeNum: 5, ProcStatus: 'C', ProcDate: TODAY, ToothNum: '19', Surf: 'O', Priority: 0, ProcFee: 150 },
      { ProcNum: 901, PatNum: 101, CodeNum: 3, ProcStatus: 'C', ProcDate: TODAY, ToothNum: '', Surf: '', Priority: 0, ProcFee: 75 },
      { ProcNum: 902, PatNum: 8133, CodeNum: 5, ProcStatus: 'C', ProcDate: TODAY, ToothNum: '30', Surf: 'O', Priority: 0, ProcFee: 150 },
    ],
    notes: [],
    plans: [{ TreatPlanNum: 1, PatNum: 101, Heading: 'Active Treatment Plan', TPStatus: 'Active' }],
    attaches: [],
    calls: [], // every call: { method, path }
    failPlanAfter: Infinity, // make od_plan_procedure fail after this many POSTs
    // Like Open Dental, save surfaces in a fixed order: '' keeps them as sent, or a string of the
    // surface letters in the order to keep (Open Dental: 'MOIDBFLV5').
    surfOrder: '',
    planPosts: 0,
    down: false,
  };
  let nextProc = 1000; let nextNote = 1; let nextPlan = 10; let nextAttach = 1;
  const code = (n) => o.codes.find((c) => c.CodeNum === n);
  const procOut = (p) => ({ ...p, procCode: code(p.CodeNum).ProcCode, descript: code(p.CodeNum).Descript, priority: (o.defs.find((d) => d.DefNum === p.Priority) || {}).ItemName || '', ProcFee: String(p.ProcFee) });

  async function fetchImpl(url, init = {}) {
    if (o.down) throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
    const u = new URL(url);
    const method = init.method || 'GET';
    const q = Object.fromEntries(u.searchParams);
    const body = init.body ? JSON.parse(init.body) : {};
    o.calls.push({ method, path: u.pathname });
    if (u.pathname === '/health') return jsonResponse(200, o.health);
    if ((init.headers || {}).Authorization !== `Bearer ${GW_KEY}`) return jsonResponse(401, { error: { message: 'bad key' } });
    let m;
    if ((m = u.pathname.match(/^\/v1\/reports\/(\w+)$/))) {
      const p = body.params || {};
      if (m[1] !== 'unsigned_notes') return jsonResponse(403, { error: { message: 'not allowed' } });
      const rows = [{ ProcNum: 900, PatNum: 101, LName: 'Applewood', FName: 'Dana', ProcDate: TODAY, ProcCode: 'D2391', Provider: 'DOC' }];
      return jsonResponse(200, { rows: p.count_only === 'true' ? [{ UnsignedNotes: rows.length }] : rows, truncated: false });
    }
    const p = u.pathname.replace(/^\/v1\/od/, '');
    if (p === '/patients' && method === 'GET') {
      const l = String(q.LName || '').toLowerCase(); const f = String(q.FName || '').toLowerCase();
      return jsonResponse(200, o.patients.filter((x) => (!l || x.LName.toLowerCase().startsWith(l)) && (!f || x.FName.toLowerCase().startsWith(f))));
    }
    if ((m = p.match(/^\/patients\/(\d+)$/))) {
      const x = o.patients.find((r) => r.PatNum === Number(m[1]));
      return x ? jsonResponse(200, { ...x, SSN: '000-00-0000' }) : jsonResponse(404, { error: { message: 'Patient not found' } });
    }
    if (p === '/appointments' && method === 'GET') {
      // Made-up appointments (o.appointments), filtered like Open Dental by PatNum and date.
      return jsonResponse(200, (o.appointments || []).filter((a) => (!q.PatNum || a.PatNum === Number(q.PatNum))
        && (!q.date || String(a.AptDateTime).slice(0, 10) === q.date)));
    }
    if (p === '/procedurecodes') return jsonResponse(200, o.codes);
    if (p === '/autonotes' && method === 'GET') return jsonResponse(200, o.autoNotes);
    if (p === '/autonotecontrols' && method === 'GET') return jsonResponse(200, o.autoNoteControls);
    if (p === '/definitions') return jsonResponse(200, o.defs.filter((d) => !q.Category || String(d.Category) === q.Category));
    if (p === '/procedurelogs' && method === 'GET') {
      return jsonResponse(200, o.procs.filter((x) => (!q.PatNum || String(x.PatNum) === q.PatNum) && (!q.ProcStatus || x.ProcStatus === q.ProcStatus)).map(procOut));
    }
    if (p === '/procedurelogs' && method === 'POST') {
      o.planPosts += 1;
      if (o.planPosts > o.failPlanAfter) return jsonResponse(400, { error: { message: 'Fake failure for the test' } });
      const c = o.codes.find((x) => x.ProcCode === body.procCode);
      if (!c) return jsonResponse(400, { error: { message: 'procCode not found' } });
      const surf = o.surfOrder ? [...String(body.Surf || '')].sort((a, b) => o.surfOrder.indexOf(a) - o.surfOrder.indexOf(b)).join('') : body.Surf || '';
      const rec = { ProcNum: nextProc++, PatNum: Number(body.PatNum), CodeNum: c.CodeNum, ProcStatus: body.ProcStatus, ProcDate: body.ProcDate, ToothNum: body.ToothNum || '', Surf: surf, ToothRange: body.ToothRange || '', Priority: Number(body.Priority) || 0, Dx: Number(body.Dx) || 0, ProcFee: c.Fee };
      o.procs.push(rec);
      return jsonResponse(201, procOut(rec));
    }
    if (p === '/procedurelogs/GroupNote' && method === 'POST') {
      const rec = { ProcNum: nextProc++, PatNum: Number(body.PatNum), CodeNum: 9, ProcStatus: 'EC', ProcDate: TODAY, ToothNum: '', Surf: '', Priority: 0, ProcFee: 0 };
      o.procs.push(rec);
      o.notes.push({ ProcNoteNum: nextNote++, PatNum: rec.PatNum, ProcNum: rec.ProcNum, Note: body.Note, isSigned: 'false' });
      return jsonResponse(201, { ...procOut(rec), Note: body.Note, isSigned: body.isSigned });
    }
    if ((m = p.match(/^\/procedurelogs\/(\d+)$/))) {
      const x = o.procs.find((r) => r.ProcNum === Number(m[1]));
      if (!x) return jsonResponse(404, { error: { message: 'Procedure not found' } });
      if (method === 'PUT') Object.assign(x, body);
      return jsonResponse(200, procOut(x));
    }
    if (p === '/procnotes' && method === 'GET') return jsonResponse(200, o.notes.filter((n) => (!q.PatNum || String(n.PatNum) === q.PatNum) && (!q.ProcNum || String(n.ProcNum) === q.ProcNum)));
    if (p === '/procnotes' && method === 'POST') {
      const prev = o.notes.filter((n) => n.ProcNum === Number(body.ProcNum)).pop();
      const n = { ProcNoteNum: nextNote++, PatNum: Number(body.PatNum), ProcNum: Number(body.ProcNum), Note: body.doAppendNote === 'true' && prev ? `${prev.Note}\r\n${body.Note}` : body.Note, isSigned: 'false' };
      o.notes.push(n);
      return jsonResponse(201, n);
    }
    if (p === '/treatplans' && method === 'GET') return jsonResponse(200, o.plans.filter((t) => !q.PatNum || String(t.PatNum) === q.PatNum));
    if (p === '/treatplans' && method === 'POST') {
      const t = { TreatPlanNum: nextPlan++, PatNum: Number(body.PatNum), Heading: body.Heading, TPStatus: 'Inactive' };
      o.plans.push(t);
      return jsonResponse(201, t);
    }
    if (p === '/treatplanattaches' && method === 'GET') return jsonResponse(200, o.attaches.filter((a) => !q.TreatPlanNum || String(a.TreatPlanNum) === q.TreatPlanNum));
    if (p === '/treatplanattaches' && method === 'POST') {
      const a = { TreatPlanAttachNum: nextAttach++, TreatPlanNum: Number(body.TreatPlanNum), ProcNum: Number(body.ProcNum), Priority: Number(body.Priority) || 0 };
      o.attaches.push(a);
      return jsonResponse(201, a);
    }
    return jsonResponse(404, { error: { message: `fake gateway has no ${method} ${p}` } });
  }
  o.fetch = fetchImpl;
  o.writes = () => o.calls.filter((c) => c.method !== 'GET' && !c.path.startsWith('/v1/reports'));
  return o;
}

/**
 * A fake Claude. `script(kind, request)` returns the list of content blocks for
 * the next answer. Default: look up each code once, then submit `answer`.
 */
function fakeClaude(answerFor) {
  const c = { requests: [] };
  c.fetch = async (url, init) => {
    const req = JSON.parse(init.body);
    c.requests.push({ url, headers: init.headers, body: req });
    const isPlan = req.tools.find((t) => t.name === 'submit_draft').input_schema.properties.items;
    const answer = answerFor(isPlan ? 'plan' : 'note', req);
    const toolResults = req.messages.filter((m) => m.role === 'user' && Array.isArray(m.content));
    if (!toolResults.length && answer.lookup) {
      return jsonResponse(200, { content: [{ type: 'tool_use', id: 'tu1', name: 'lookup_procedure_code', input: { query: answer.lookup } }, { type: 'tool_use', id: 'tu2', name: 'list_priorities', input: {} }] });
    }
    return jsonResponse(200, { content: [{ type: 'tool_use', id: 'tu9', name: 'submit_draft', input: answer.draft }] });
  };
  return c;
}

const PLAN_ANSWER = {
  lookup: 'D2740',
  draft: { items: [{ proc_code: 'D2740', tooth: '30', priority: '2', diagnosis: 'Cracked Tooth' }, { proc_code: 'd2393', tooth: '3', surfaces: 'm o d', priority: '2', diagnosis: 'caries' }], warnings: [] },
};

async function startApp({ gateway = fakeGateway(), claude = fakeClaude(() => PLAN_ANSWER), stage = 'design', demoOnly, writePatNums = [8133], od: givenOd, today = () => TODAY, claudeClient, mic } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'voice-test-'));
  const logs = [];
  const od = givenOd || createOd({ url: 'http://127.0.0.1:8787', key: GW_KEY, fetch: gateway.fetch });
  const app = createApp({
    secret: SECRET, stage, demoOnly, od, claude: claudeClient || createClaude({ apiKey: 'sk-test-not-real', fetch: claude.fetch }),
    store: createStore({ dir }), writePatNums, mic, log: (l) => logs.push(l), today,
  });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  await app.checkStage();
  const port = app.server.address().port;

  async function request(method, pathAndQuery, { user = 'drsmith', name = 'Dr Smith', roles = 'doctor', body, raw, type, sign = true, time = Date.now(), headers = {} } = {}) {
    const h = { ...headers };
    if (sign) {
      Object.assign(h, { 'X-TDC-User': user, 'X-TDC-Name': name, 'X-TDC-Roles': roles, 'X-TDC-Base': '/m/voice', 'X-TDC-Time': String(time) });
      h['X-TDC-Sig'] = tdcSignature(SECRET, String(time), method, pathAndQuery, user, roles, '/m/voice');
    }
    let payload;
    if (raw !== undefined) { payload = raw; h['Content-Type'] = type || 'application/octet-stream'; } else if (body !== undefined) {
      payload = body instanceof URLSearchParams ? body.toString() : new URLSearchParams(body).toString();
      h['Content-Type'] = 'application/x-www-form-urlencoded';
    }
    const res = await fetch(`http://127.0.0.1:${port}${pathAndQuery}`, { method, headers: h, body: payload, redirect: 'manual' });
    const text = await res.text();
    return { status: res.status, text, location: res.headers.get('location'), json: () => JSON.parse(text) };
  }
  const as = {
    doctor: { user: 'drsmith', name: 'Dr Smith', roles: 'doctor' },
    hygienist: { user: 'hyg1', name: 'Hy Gienist', roles: 'hygienist' },
    assistant: { user: 'asst1', name: 'Ann Assistant', roles: 'assistant' },
    owner: { user: 'owner1', name: 'O Wner', roles: 'owner,doctor' },
    front: { user: 'front1', name: 'Fran Front', roles: 'front' },
    admin: { user: 'admin1', name: 'Ad Min', roles: 'admin' },
  };
  async function close() { app.stop(); await new Promise((r) => app.server.close(r)); fs.rmSync(dir, { recursive: true, force: true }); }
  return { app, request, as, gateway, claude, logs, dir, close, port };
}

/** Make a draft as `who` for patNum and return its id. */
async function makeDraft(t, { who, patNum = 8133, kind = 'plan', dictation = 'Crown on thirty, MOD composite on three, phase two.', noteStart }) {
  const r = await t.request('POST', '/draft', { ...who, body: { pat: String(patNum), kind, dictation, ...(noteStart ? { noteStart } : {}) } });
  if (r.status !== 303) throw new Error(`draft failed ${r.status}: ${r.text.slice(0, 500)}`);
  return r.location.split('/').pop();
}

/** The draft page's plan form as sent back, plus `extra` fields. */
function editForm(html, extra = {}) {
  const { version, ids } = formState(html);
  const f = new URLSearchParams({ version });
  for (const { i, id } of ids) {
    f.set(`l${i}.id`, id);
    for (const k of ['procCode', 'tooth', 'surfaces', 'toothRange', 'note']) {
      const m = html.match(new RegExp(`name="l${i}\\.${k}" value="([^"]*)"`));
      if (m) f.set(`l${i}.${k}`, m[1]);
    }
    const sel = html.match(new RegExp(`name="l${i}\\.priorityDefNum"[^>]*>([\\s\\S]*?)</select>`));
    if (sel) { const s = sel[1].match(/value="(\d+)" selected/); f.set(`l${i}.priorityDefNum`, s ? s[1] : '0'); }
    const dx = html.match(new RegExp(`name="l${i}\\.dxDefNum"[^>]*>([\\s\\S]*?)</select>`));
    const dxHidden = html.match(new RegExp(`name="l${i}\\.dxDefNum" value="(\\d+)"`));
    if (dx) { const s = dx[1].match(/value="(\d+)" selected/); f.set(`l${i}.dxDefNum`, s ? s[1] : '0'); } else if (dxHidden) f.set(`l${i}.dxDefNum`, dxHidden[1]);
  }
  f.set('target', 'none');
  for (const [k, v] of Object.entries(extra)) f.set(k, v);
  return f;
}

/** Read the hidden version and line ids from a draft page. */
function formState(html) {
  const version = (html.match(/name="version" value="(\d+)"/) || [])[1];
  const ids = [...html.matchAll(/name="l(\d+)\.id" value="([^"]+)"/g)].map((m) => ({ i: m[1], id: m[2] }));
  return { version, ids };
}

module.exports = { SECRET, GW_KEY, TODAY, fakeGateway, fakeClaude, PLAN_ANSWER, startApp, makeDraft, formState, editForm, jsonResponse };
