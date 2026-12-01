'use strict';
// Note templates from Open Dental: Auto Notes and procedure default notes.
// Templates hold no patient data. Pure functions; Open Dental is read in od.js.

/** Where a note draft starts. 'both' lets Claude pick per visit. */
const NOTE_STARTS = ['autonote', 'default', 'both', 'dictation'];
const NOTE_START_NAMES = {
  autonote: 'Auto Notes',
  default: 'Procedure default notes',
  both: 'Either (Claude picks)',
  dictation: 'Only the dictation',
};
// What the finished draft says it started from.
const SOURCE_NAMES = { auto_note: 'Auto Note', default_notes: 'Procedure default notes', dictation: 'Dictation only' };

const PROMPT_RE = /\[Prompt:"([^"\]]{1,100})"\]/g;
// Blanks left for the reviewer: ___(Shade), a leftover [Prompt:"..."], or a bare ___.
const BLANK_LABELED_RE = /_{3,}\(([^()\n]{1,60})\)/g;
const BLANK_BARE_RE = /_{3,}(?!\()/;

function splitOptions(s) {
  return String(s || '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean).slice(0, 40);
}

/**
 * Auto Notes with their prompts. `controls` are Open Dental's autonotecontrols;
 * a prompt [Prompt:"Shade"] matches the control whose Descript is "Shade".
 */
function parseAutoNotes(notes, controls) {
  const byName = new Map((Array.isArray(controls) ? controls : []).map((c) => [String(c.Descript || '').trim().toLowerCase(), c]));
  return (Array.isArray(notes) ? notes : [])
    .filter((n) => n && String(n.AutoNoteName || '').trim())
    .map((n) => {
      const text = String(n.MainText || '').slice(0, 8000);
      const seen = new Set();
      const prompts = [];
      for (const m of text.matchAll(PROMPT_RE)) {
        const label = m[1].trim();
        if (seen.has(label.toLowerCase())) continue;
        seen.add(label.toLowerCase());
        const c = byName.get(label.toLowerCase());
        prompts.push({
          label,
          question: c ? String(c.ControlLabel || label) : label,
          type: c ? String(c.ControlType || 'Text') : 'Text',
          options: c ? splitOptions(c.ControlOptions) : [],
        });
      }
      return { num: Number(n.AutoNoteNum), name: String(n.AutoNoteName).trim().slice(0, 200), text, prompts };
    });
}

/** Blanks still to fill in a note: labels, in order, without repeats. */
function noteBlanks(text) {
  const s = String(text || '');
  const out = [];
  const add = (x) => { if (!out.includes(x)) out.push(x); };
  for (const m of s.matchAll(BLANK_LABELED_RE)) add(m[1].trim());
  for (const m of s.matchAll(PROMPT_RE)) add(m[1].trim());
  if (BLANK_BARE_RE.test(s.replace(BLANK_LABELED_RE, ''))) add('a blank (___)');
  return out;
}

function cleanNoteStart(v, fallback = 'autonote') {
  return NOTE_STARTS.includes(v) ? v : fallback;
}

module.exports = { NOTE_STARTS, NOTE_START_NAMES, SOURCE_NAMES, parseAutoNotes, noteBlanks, cleanNoteStart, splitOptions };
