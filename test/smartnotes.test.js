'use strict';
// Smart Notes: today's patients, a note drafted with nothing dictated, "Update the note",
// completeness checks, and writes limited to notes. MADE-UP DATA ONLY.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp, fakeGateway, fakeClaude, formState, jsonResponse, TODAY, GW_KEY } = require('./helpers');
const { checkNote } = require('../lib/checks');
const { createOd } = require('../lib/od');

test('checks: a crown and buildup note without anesthetic, consent or reasons lists them; a complete note lists nothing', () => {
  const ids = checkNote(['D2740', 'D2950'], 'Crown prep on 30, temporized.').map((c) => c.id);
  assert.deepEqual(ids.sort(), ['anesthetic', 'buildup-reason', 'consent', 'crown-reason'].sort());
  const full = 'PARQ given, consent signed. 2 carpules articaine 4% with epi 1:100,000. Tooth 30 fractured cusp with large failing MOD; buildup needed for retention. Crown prep, temporized.';
  assert.deepEqual(checkNote(['D2740', 'D2950'], full), []);
  assert.ok(checkNote(['D4341'], 'SRP UR, 2 carps lidocaine 2% epi, consent given.').some((c) => c.id === 'srp-pockets'));
  assert.ok(!checkNote(['D4341'], 'SRP UR, pockets 5-6 mm, 2 carps lidocaine 2% epi, consent given.').some((c) => c.id === 'srp-pockets'));
  assert.ok(checkNote(['D0150'], 'Comp exam.').some((c) => c.id === 'history'));
  assert.ok(!checkNote(['D2391'], 'No anesthetic needed, consent given. O composite on 19.').some((c) => c.id === 'anesthetic'));
});

test('Smart Notes writes notes only: planning and charting tools are refused', async () => {
  const od = createOd({ url: 'https://gw.invalid', key: GW_KEY, fetch: async () => { throw new Error('should not be called'); } });
  await assert.rejects(() => od.write('od_plan_procedure', { pat_num: 8133, proc_code: 'D2740', tooth: '30' }), /Not a writing tool/);
  await assert.rejects(() => od.write('od_chart_procedure', { pat_num: 8133, proc_code: '15105', status: 'condition' }), /Not a writing tool/);
});

test("today's patients: listed by time; one tap drafts the note from today's planned work with nothing dictated", async () => {
  const gateway = fakeGateway();
  gateway.appointments = [
    { AptNum: 70, PatNum: 8133, AptDateTime: `${TODAY} 13:30:00`, AptStatus: 'Scheduled', ProcDescript: 'Crn #30' },
    { AptNum: 71, PatNum: 101, AptDateTime: `${TODAY} 08:00:00`, AptStatus: 'Complete', ProcDescript: 'Pro, PerEx' },
    { AptNum: 72, PatNum: 101, AptDateTime: '2026-11-17 08:00:00', AptStatus: 'Scheduled', ProcDescript: 'tomorrow' },
  ];
  let seen = '';
  const claude = fakeClaude((kind, req) => {
    seen = JSON.stringify(req.messages[0].content);
    return { draft: { note_text: 'Tooth 30: crown prep. ___(Anesthetic: name, carpules, strength). Temporized.', started_from: 'dictation', template_names: [], warnings: ["Drafted from today's planned work; nothing is marked complete yet."] } };
  });
  const t = await startApp({ gateway, claude });
  try {
    const home = await t.request('GET', '/', t.as.doctor);
    assert.match(home.text, /Today(&#39;|')s patients/);
    assert.ok(home.text.indexOf('08:00') < home.text.indexOf('13:30'), 'soonest first');
    assert.doesNotMatch(home.text, /tomorrow/);
    const r = await t.request('POST', '/draft', { ...t.as.doctor, body: { pat: '8133', kind: 'note' } });
    assert.equal(r.status, 303, r.text);
    assert.match(seen, /nothing dictated yet/);
    assert.match(seen, /todays_appointments/);
    const id = r.location.split('/').pop();
    const page = await t.request('GET', `/draft/${id}`, t.as.doctor);
    assert.match(page.text, /Blanks to fill in/);
    assert.match(page.text, /Update the note/);
    const again = await t.request('GET', '/', t.as.doctor);
    assert.match(again.text, new RegExp(`/draft/${id}`), 'the started note opens from the list');
  } finally { await t.close(); }
});

test('Update the note: what was said fills the blanks; nothing said is stored', async () => {
  const base = fakeClaude(() => ({ draft: { note_text: 'Tooth 30: crown prep. ___(Anesthetic: name, carpules, strength). Temporized.', started_from: 'dictation', template_names: [], warnings: [] } }));
  const claude = {
    fetch: async (url, init) => {
      const req = JSON.parse(init.body);
      if (req.tools.some((x) => x.name === 'submit_note')) {
        assert.match(req.messages[0].content, /two carps articaine/);
        return jsonResponse(200, { content: [{ type: 'tool_use', id: 'n1', name: 'submit_note', input: { note_text: 'Tooth 30: crown prep. 2 carpules articaine 4% with epi 1:100,000. Temporized.', warnings: [] } }] });
      }
      return base.fetch(url, init);
    },
  };
  const t = await startApp({ claude });
  try {
    const r = await t.request('POST', '/draft', { ...t.as.doctor, body: { pat: '8133', kind: 'note' } });
    const id = r.location.split('/').pop();
    let page = await t.request('GET', `/draft/${id}`, t.as.doctor);
    const { version } = formState(page.text);
    const noteText = page.text.match(/<textarea id="note-text"[^>]*>([^<]*)</)[1].replace(/&#39;/g, "'").replace(/&amp;/g, '&');
    const u = await t.request('POST', `/draft/${id}`, { ...t.as.doctor, body: new URLSearchParams({ version, noteText, noteType: 'group', action: 'revise', additions: 'two carps articaine four percent with epi' }) });
    assert.equal(u.status, 303);
    page = await t.request('GET', `/draft/${id}`, t.as.doctor);
    assert.match(page.text, /articaine 4%/);
    assert.doesNotMatch(page.text, /Blanks to fill in/);
    const fs = require('node:fs'); const path = require('node:path');
    for (const f of ['drafts.json', 'history.json']) {
      const file = path.join(t.dir, f);
      if (fs.existsSync(file)) assert.ok(!fs.readFileSync(file, 'utf8').includes('two carps'), `${f} keeps no dictation`);
    }
  } finally { await t.close(); }
});
