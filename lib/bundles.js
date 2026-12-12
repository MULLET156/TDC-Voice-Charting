'use strict';
// Code bundles (Settings): "when this code is planned, also plan these codes", e.g.
//   D2740 -> N4119
//   D6010 -> D6056, D6058
// One bundle per line. "->", "→", ":" or "=" between the main code and the added codes.

const CODE_RE = /^[A-Z0-9.\-]{1,15}$/;
const MAX_TEXT = 3000;

/** Returns { bundles: [{ code, add: [codes] }], problems: [text] }. */
function parseBundles(text) {
  const bundles = [];
  const problems = [];
  const lines = String(text ?? '').slice(0, MAX_TEXT).split(/\r?\n/);
  lines.forEach((raw, i) => {
    const line = raw.replace(/#.*$/, '').trim();
    if (!line) return;
    const m = line.match(/^([^\s:=→>-][^:=→>]*?)\s*(?:->|→|=>|:|=)\s*(.+)$/);
    if (!m) { problems.push(`Line ${i + 1}: write it as "main code -> added codes", e.g. D2740 -> N4119.`); return; }
    const code = m[1].trim().toUpperCase();
    const add = [...new Set(m[2].split(/[\s,;]+/).map((c) => c.trim().toUpperCase()).filter(Boolean))];
    const bad = [code, ...add].filter((c) => !CODE_RE.test(c));
    if (bad.length) { problems.push(`Line ${i + 1}: "${bad[0].slice(0, 20)}" is not a procedure code.`); return; }
    if (add.includes(code)) { problems.push(`Line ${i + 1}: ${code} can't add itself.`); return; }
    if (add.length > 6) { problems.push(`Line ${i + 1}: at most 6 added codes.`); return; }
    const same = bundles.find((b) => b.code === code);
    if (same) same.add = [...new Set([...same.add, ...add])].slice(0, 6);
    else bundles.push({ code, add });
  });
  return { bundles: bundles.slice(0, 50), problems };
}

/** Codes in the bundles that the office's Open Dental doesn't have. */
async function unknownCodes(od, bundles) {
  const all = [...new Set(bundles.flatMap((b) => [b.code, ...b.add]))];
  const missing = [];
  for (const c of all) if (!(await od.lookupCode(c))) missing.push(c);
  return missing;
}

module.exports = { parseBundles, unknownCodes, MAX_TEXT };
