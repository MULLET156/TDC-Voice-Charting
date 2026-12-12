'use strict';
// Confirm: the ONLY place this module writes to Open Dental. It runs the
// shared core/ clinical tools (which check the patient, validate every input,
// never sign, and read back what they wrote), then reads the result back again
// for the person who confirmed. Progress is saved after every step so a retry
// never writes the same line twice.
const { normalizeLines, sameSurfaces, PLAN, NOTE, FINDING } = require('./drafting');

const CONFIRM_ROLES = ['owner', 'doctor', 'hygienist'];

class ConfirmError extends Error {}

/**
 * Who may be written to right now.
 * - The shared demo Open Dental ("opendental": "demo"): any invented patient.
 * - The practice's real Open Dental: any patient (Ryan, 2026-12-02, #22), unless WRITE_PATNUMS
 *   lists patient numbers (e.g. 8133 while testing a new write change).
 * Anything not known to be demo counts as real.
 */
function writeAllowed({ openDental, gatewayFake, writePatNums }, patNum) {
  if (openDental === 'demo' || (openDental === undefined && gatewayFake === true)) return { ok: true };
  if (writePatNums === 'all') return { ok: true };
  if (Array.isArray(writePatNums) && writePatNums.includes(Number(patNum))) return { ok: true };
  const list = Array.isArray(writePatNums) ? writePatNums : [];
  return { ok: false, why: `Testing: writes go only to the test patient${list.length > 1 ? 's' : ''} (PatNum ${list.join(', ')}). This draft is for PatNum ${patNum}, so nothing was written. Make a draft for the test patient to try Confirm.` };
}

/** WRITE_PATNUMS: "all", or patient numbers separated by commas. Empty means all (#22). */
function parseWritePatNums(text) {
  const t = String(text ?? '').trim();
  if (!t) return 'all';
  if (t.toLowerCase() === 'all') return 'all';
  const nums = t.split(/[\s,]+/).filter(Boolean).map(Number);
  if (nums.some((n) => !Number.isInteger(n) || n <= 0)) throw new Error('WRITE_PATNUMS must be patient numbers (e.g. 8133) or "all".');
  return nums;
}

const norm = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

async function todaysCompleted(od, patNum, today) {
  const r = await od.read('od_get_procedures', { pat_num: patNum, status: 'C', date: today, max_rows: 100 });
  return (r.results || []).filter((p) => String(p.ProcDate || '').slice(0, 10) === today && String(p.procCode || p.ProcCode || '') !== '~GRP~');
}

/** This patient's planned procedures and findings (any date). */
async function plannedAndFindings(od, patNum) {
  const out = [];
  for (const status of ['TP', 'Cn']) {
    const r = await od.read('od_get_procedures', { pat_num: patNum, status, max_rows: 1000 });
    out.push(...(r.results || []));
  }
  return out;
}

async function confirmPlan({ od, draft, save, today, numbering = 'universal', requireDx = true }) {
  const patNum = draft.patNum;
  const priorities = await od.priorities();
  // Check everything again against Open Dental before writing anything.
  // Teeth in the draft are already Universal ("stored"), which is what Open Dental takes.
  draft.plan.items = await normalizeLines(od, draft.plan.items, priorities, () => Math.random().toString(36).slice(2, 10), { from: 'stored', system: numbering, requireDx });
  const blocked = draft.plan.items.filter((l) => !l.written && l.problems.length);
  if (blocked.length) throw new ConfirmError(`Fix ${blocked.length === 1 ? 'the line' : `${blocked.length} lines`} marked in red first. Nothing was written.`);
  if (!draft.plan.items.some((l) => !l.written)) throw new ConfirmError('There are no lines left to write.');

  let planNum = null;
  const t = draft.plan.target || { type: 'none' };
  if (t.type === 'existing') {
    planNum = Number(t.treatPlanNum);
  } else if (t.type === 'new') {
    if (draft.plan.writtenPlanNum) planNum = draft.plan.writtenPlanNum;
    else {
      const r = await od.write('od_create_treatment_plan', { pat_num: patNum, heading: t.heading });
      planNum = Number(r.results && r.results.TreatPlanNum);
      if (!planNum) throw new ConfirmError('Open Dental did not return the new treatment plan. Check the chart before trying again.');
      draft.plan.writtenPlanNum = planNum;
      await save(draft);
    }
  }

  // What this patient already had planned or charted as findings, before anything from this draft
  // was written. A line that
  // failed part-way (Open Dental saved it but the check after saving said no, #38) is found again
  // among the NEW procedures on the next try, so it is never written twice.
  if (!Array.isArray(draft.plan.before)) {
    draft.plan.before = (await plannedAndFindings(od, patNum)).map((p) => Number(p.ProcNum));
    await save(draft);
  }

  for (const line of draft.plan.items) {
    if (line.written) continue;
    if (line.trying && await adopt(line)) continue;
    const args = { pat_num: patNum, proc_code: line.procCode };
    if (line.tooth) args.tooth = line.tooth;
    if (line.surfaces) args.surfaces = line.surfaces;
    if (line.toothRange) args.tooth_range = line.toothRange;
    if (line.note) args.note = line.note;
    line.trying = true;
    await save(draft);
    let r;
    try {
      if (line.kind === FINDING) {
        // Findings are charted as conditions, never planned and never on a treatment plan.
        r = await od.write('od_chart_procedure', { ...args, status: 'condition' });
      } else {
        if (planNum) args.treat_plan_num = planNum;
        if (line.priorityDefNum) {
          // The core tool sends Open Dental the priority's definition number (DefNum).
          const d = priorities.find((x) => x.defNum === line.priorityDefNum);
          args.priority = d.name;
        }
        if (line.dxDefNum) {
          const dx = (await od.diagnoses()).find((x) => x.defNum === line.dxDefNum);
          if (dx) args.diagnosis = dx.name;
        }
        r = await od.write('od_plan_procedure', args);
      }
    } catch (e) {
      if (await adopt(line)) continue;
      throw e;
    }
    const procNum = Number(r.results && r.results.procedure && r.results.procedure.ProcNum);
    if (!procNum) throw new ConfirmError(`Open Dental did not return the procedure number for ${line.procCode}. Check the chart before trying again.`);
    line.written = { procNum };
    line.trying = false;
    await save(draft);
  }

  /**
   * Looks for a procedure this draft already made for the line (new since the first Confirm, same code, tooth and
   * surfaces in any order, not claimed by another line). If found, the line counts as written and,
   * for planned work, it is put on the plan. Returns true when found.
   */
  async function adopt(line) {
    let rows;
    try { rows = await plannedAndFindings(od, patNum); } catch { return false; }
    const before = new Set(draft.plan.before);
    const claimed = new Set(draft.plan.items.filter((l) => l.written).map((l) => l.written.procNum));
    const want = line.kind === FINDING ? 'Cn' : 'TP';
    const hit = rows.find((p) => !before.has(Number(p.ProcNum)) && !claimed.has(Number(p.ProcNum))
      && p.ProcStatus === want
      && String(p.procCode || p.ProcCode || '').toUpperCase() === line.procCode
      && String(p.ToothNum || '').toUpperCase() === (line.tooth || '')
      && sameSurfaces(p.Surf, line.surfaces));
    if (!hit) return false;
    line.written = { procNum: Number(hit.ProcNum) };
    line.trying = false;
    await save(draft);
    if (line.kind !== FINDING && planNum) {
      const a = { pat_num: patNum, treat_plan_num: planNum, proc_nums: [line.written.procNum] };
      const d = line.priorityDefNum && priorities.find((x) => x.defNum === line.priorityDefNum);
      if (d) a.priority = d.name;
      await od.write('od_add_to_treatment_plan', a);
    }
    return true;
  }

  // Read back from Open Dental for the person who confirmed.
  let tp = new Map();
  let attached = null;
  let readBackError = '';
  try {
    const r = await od.read('od_get_procedures', { pat_num: patNum, status: 'TP', max_rows: 500 });
    tp = new Map((r.results || []).map((p) => [Number(p.ProcNum), p]));
    if (draft.plan.items.some((l) => l.kind === FINDING)) {
      const c = await od.read('od_get_procedures', { pat_num: patNum, status: 'Cn', max_rows: 500 });
      for (const p of c.results || []) tp.set(Number(p.ProcNum), p);
    }
    if (planNum) {
      const plans = await od.read('od_get_treatment_plans', { pat_num: patNum });
      const plan = (plans.results || []).find((p) => Number(p.TreatPlanNum) === planNum);
      attached = new Set((Array.isArray(plan?.items) ? plan.items : []).map((i) => Number(i.ProcNum)));
    }
  } catch (e) {
    readBackError = `Everything was sent, but reading it back failed (${e.message}). Check the chart in Open Dental.`;
  }
  const readBack = draft.plan.items.map((line) => {
    const p = tp.get(line.written.procNum);
    const pri = priorities.find((d) => d.defNum === Number(p?.Priority));
    const finding = line.kind === FINDING;
    const ok = !!p && String(p.procCode || p.ProcCode).toUpperCase() === line.procCode
      && p.ProcStatus === (finding ? 'Cn' : 'TP')
      && (!line.tooth || String(p.ToothNum).toUpperCase() === line.tooth)
      && (!line.surfaces || sameSurfaces(p.Surf, line.surfaces))
      && (finding || !line.priorityDefNum || Number(p.Priority) === line.priorityDefNum)
      && (finding || !line.dxDefNum || Number(p.Dx) === line.dxDefNum)
      && (finding || !attached || attached.has(line.written.procNum));
    return {
      procNum: line.written.procNum, ok, procCode: line.procCode, descript: line.descript,
      tooth: p ? p.ToothNum : line.tooth, surfaces: p ? p.Surf : line.surfaces, toothRange: line.toothRange,
      priority: pri && !finding ? pri.name : '', fee: p && !finding ? Number(p.ProcFee) : null,
      kind: line.kind, bundleOf: line.bundleOf || '',
    };
  });
  return { kind: PLAN, planNum, planHeading: t.type === 'new' ? t.heading : '', lines: readBack, readBackError, allOk: !readBackError && readBack.every((l) => l.ok) };
}

async function confirmNote({ od, draft, today, save }) {
  const patNum = draft.patNum;
  const text = String(draft.note.text || '').trim();
  if (!text) throw new ConfirmError('The note is empty.');
  if (text.length > 20000) throw new ConfirmError('The note is too long.');
  let noteProcNum;
  let covered = [];
  if (draft.note.written) {
    // Already written on an earlier try; only read back.
    noteProcNum = draft.note.written.procNum;
    covered = draft.note.written.covered || [];
  } else if (draft.note.type === 'addendum') {
    noteProcNum = Number(draft.note.procNum);
    if (!noteProcNum) throw new ConfirmError('Pick the procedure the addendum goes on.');
    await od.write('od_append_procedure_note', { pat_num: patNum, proc_num: noteProcNum, note: text });
  } else {
    const done = await todaysCompleted(od, patNum, today);
    const available = new Set(done.map((p) => Number(p.ProcNum)));
    const chosen = (Array.isArray(draft.note.procNums) ? draft.note.procNums : [...available]).map(Number).filter((n) => available.has(n));
    if (!chosen.length) throw new ConfirmError("This patient has no completed procedures today, so there is nothing for a group note to cover. Set today's procedures complete in Open Dental first, then Confirm.");
    const r = await od.write('od_add_group_note', { pat_num: patNum, proc_nums: chosen, note: text });
    noteProcNum = Number(r.results && r.results.ProcNum);
    covered = chosen;
  }
  if (!draft.note.written) {
    draft.note.written = { procNum: noteProcNum || null, covered };
    await save(draft);
  }
  // Read back: the newest note on that procedure must contain the text, unsigned.
  let ok = false; let signed = null; let readBackError = '';
  try {
    if (!noteProcNum) throw new Error('Open Dental did not return the note\'s procedure number.');
    const r = await od.read('od_get_procedure_notes', { pat_num: patNum, proc_num: noteProcNum });
    const notes = (Array.isArray(r.results) ? r.results : []).sort((a, b) => Number(b.ProcNoteNum || 0) - Number(a.ProcNoteNum || 0));
    const latest = notes[0];
    ok = !!latest && norm(latest.Note).includes(norm(text));
    signed = latest ? String(latest.isSigned) === 'true' : null;
  } catch (e) {
    readBackError = `The note was sent, but reading it back failed (${e.message}). Check the chart in Open Dental.`;
  }
  return { kind: NOTE, noteType: draft.note.type, procNum: noteProcNum, covered, ok, signed, readBackError, allOk: ok && signed !== true };
}

/** Runs Confirm. `save` persists progress. Returns the read-back. */
async function confirmDraft({ od, draft, who, policy, save, today, numbering = 'universal', requireDx = true }) {
  if (!who.roles.some((r) => CONFIRM_ROLES.includes(r))) throw new ConfirmError('Only a doctor, hygienist or owner can Confirm. The draft is waiting for them.');
  const allowed = writeAllowed(policy, draft.patNum);
  if (!allowed.ok) throw new ConfirmError(allowed.why);
  if (draft.kind === PLAN) return confirmPlan({ od, draft, save, today, numbering, requireDx });
  if (draft.kind === NOTE) return confirmNote({ od, draft, today, save });
  throw new ConfirmError('Unknown draft type.');
}

module.exports = { confirmDraft, writeAllowed, parseWritePatNums, todaysCompleted, ConfirmError, CONFIRM_ROLES };
