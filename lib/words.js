'use strict';
// Dental words that speech-to-text often gets wrong.
//
// - The office mic (whisper.cpp) gets them as its "prompt" with every recording
//   (micPrompt below), which nudges it toward these spellings.
// - The same list is shown on the Settings page and in the README so the office can
//   add it to Wispr Flow's Dictionary.
//
// Grouped roughly by how often they come up in chart dictation. Whisper only reads about
// 200 tokens of prompt, so micPrompt puts the office's own words first, then this list
// in order, and stops at the limit: keep the most useful words near the top.
const WORDS = [
  // First: abbreviations, brand and drug names, and other words speech-to-text rarely knows.
  'MOD', 'MO', 'DO', 'OL', 'DL', 'MODL', 'BWX', 'FMX', 'Pano', 'CBCT', 'PA', 'SRP', 'RCT', 'BOP', 'PFM', 'RMGI', 'IANB', 'PRF', 'ISQ', 'Ncm', 'PARQ', 'NV', 'TMJ',
  'prophy', 'perio', 'endo', 'prep', 'temp', 'buildup', 'pulpotomy', 'pulpectomy', 'osteotomy', 'Ti-base', 'scan body', 'carpule', 'epi',
  'lidocaine', 'articaine', 'Septocaine', 'mepivacaine', 'Carbocaine', 'bupivacaine', 'Marcaine', 'benzocaine', 'Arestin',
  'CEREC', 'Primescan', 'Cercon', 'KATANA', 'zirconia', 'e.max', 'lithium disilicate', 'Vita', 'Blue Sky Bio',
  'Fuji', 'Vitrebond', 'Gluma', 'TempBond', 'RelyX', 'Panavia', 'Integrity', 'gutta-percha', 'chromic gut', 'Vicryl',
  'periapical', 'furcation', 'alveolar osteitis', 'bruxism', 'craze lines', 'calculus', 'caries',
  // Then: dental words that are usually heard right but help spelling and context.
  'buccal', 'lingual', 'occlusal', 'facial', 'incisal', 'mesial', 'distal', 'quadrant', 'sextant',
  'composite', 'amalgam', 'core buildup', 'post and core', 'onlay', 'inlay', 'veneer', 'pontic', 'abutment', 'healing abutment', 'custom abutment',
  'provisional', 'full contour', 'shade', 'infiltration', 'inferior alveolar nerve block', 'PDL injection', 'topical',
  'apex locator', 'working length', 'obturation', 'irreversible pulpitis', 'reversible pulpitis', 'necrotic pulp', 'apical periodontitis',
  'perio maintenance', 'scaling and root planing', 'gingivitis', 'periodontitis', 'probing depths', 'recession', 'mobility', 'fluoride varnish', 'sealant',
  'bitewings', 'comprehensive exam', 'periodic exam', 'limited exam', 'oral cancer screening',
  'surgical extraction', 'sectioned', 'bone graft', 'socket preservation', 'membrane', 'sutures', 'implant', 'torque', 'third molars', 'dry socket',
  'recurrent decay', 'cracked tooth', 'night guard', 'occlusal guard', 'post-op instructions', 'tolerated well', 'informed consent',
];

/** The office mic's prompt: the office's own words first, then this list, about 800 characters. */
function micPrompt(officeWords = '', limit = 800) {
  const own = String(officeWords || '').split(/[\n,=]+/).map((w) => w.trim()).filter(Boolean);
  const seen = new Set();
  let text = 'Dental chart dictation.';
  for (const w of [...own, ...WORDS]) {
    const k = w.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    const next = `${text} ${w},`;
    if (next.length > limit) break;
    text = next;
  }
  return text.replace(/,$/, '.');
}

module.exports = WORDS;
module.exports.micPrompt = micPrompt;
