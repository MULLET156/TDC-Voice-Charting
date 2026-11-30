'use strict';
// Tooth numbers. Open Dental always STORES teeth in Universal numbering
// (1-32, primary A-T, supernumerary 51-82); its "UseInternationalToothNumbers"
// setting only changes how they are shown. So this module keeps and sends
// Universal, and shows and accepts the numbering the office uses:
//   universal  1-32, A-T
//   fdi        FDI / ISO 3950: 11-18 21-28 31-38 41-48, primary 51-55 61-65 71-75 81-85
const UNIVERSAL_RE = /^([1-9]|[12][0-9]|3[0-2]|5[1-9]|[67][0-9]|8[0-2]|[A-T]|[A-T]S)$/;
const FDI_RE = /^([1-4][1-8]|[5-8][1-5])$/;

const U2F = {};
const F2U = {};
// Permanent: Universal 1-8 = FDI 18..11, 9-16 = 21..28, 17-24 = 38..31, 25-32 = 41..48.
for (let i = 1; i <= 32; i++) {
  let f;
  if (i <= 8) f = 19 - i;
  else if (i <= 16) f = 12 + i;
  else if (i <= 24) f = 55 - i;
  else f = 16 + i;
  U2F[String(i)] = String(f);
}
// Primary: A-E = 55..51, F-J = 61..65, K-O = 75..71, P-T = 81..85.
'ABCDEFGHIJKLMNOPQRST'.split('').forEach((c, i) => {
  let f;
  if (i < 5) f = 55 - i;
  else if (i < 10) f = 56 + i;
  else if (i < 15) f = 85 - i;
  else f = 66 + i;
  U2F[c] = String(f);
});
for (const [u, f] of Object.entries(U2F)) F2U[f] = u;

const SYSTEMS = {
  universal: { name: 'Universal', hint: '1–32 or A–T' },
  fdi: { name: 'FDI', hint: '11–48, or 51–85 for baby teeth' },
};

/** Universal (as stored) -> what the office reads. Unknown values come back as they are. */
function show(universal, system) {
  const t = String(universal ?? '').trim().toUpperCase();
  if (!t || system !== 'fdi') return t;
  return U2F[t] || t;
}

/** What someone typed or said -> Universal, or null if it isn't a tooth in that numbering. */
function toUniversal(input, system) {
  const t = String(input ?? '').trim().toUpperCase().replace(/^#/, '');
  if (!t) return '';
  if (system === 'fdi') return F2U[t] || null;
  return UNIVERSAL_RE.test(t) ? t : null;
}

const showRange = (range, system) => String(range || '').split(',').filter(Boolean).map((t) => show(t, system)).join(',');

/** "3,4,5" in the office's numbering -> { range: Universal "3,4,5", bad: [] }. */
function rangeToUniversal(input, system) {
  const parts = String(Array.isArray(input) ? input.join(',') : input ?? '').toUpperCase().split(/[\s,]+/).map((x) => x.replace(/^#/, '')).filter(Boolean);
  const out = []; const bad = [];
  for (const p of parts) { const u = toUniversal(p, system); if (u) out.push(u); else bad.push(p); }
  return { range: out.join(','), bad };
}

/** Open Dental's UseInternationalToothNumbers: 0 Universal, 1 FDI, 2 Haderup, 3 Palmer. */
function fromOpenDental(value) {
  const n = Number(value);
  if (n === 0) return { system: 'universal' };
  if (n === 1) return { system: 'fdi' };
  if (n === 2 || n === 3) return { system: 'universal', note: `Open Dental shows ${n === 2 ? 'Haderup' : 'Palmer'} numbers, which this page can't show yet, so it uses Universal.` };
  return null;
}

module.exports = { show, showRange, toUniversal, rangeToUniversal, fromOpenDental, SYSTEMS, UNIVERSAL_RE, FDI_RE };
