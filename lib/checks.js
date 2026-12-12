'use strict';
// Completeness checks before Confirm (design doc, plan #398). Plain rules, not AI guesses: each
// rule looks at today's procedure codes and the note text and says what's missing. They never
// block Confirm (blanks ___(X) do, in app.js); they point at what the board or insurers expect.
//
// Board items: Oregon OAR 818-012-0070 (patient records). Insurance items: common reasons
// claims come back. Wording is for the provider, short.

const ANESTHETIC_NAMES = /lido|lidocaine|xylocaine|articaine|septocaine|orabloc|ubistesin|mepivacaine|carbocaine|polocaine|scandonest|bupivacaine|marcaine|vivacaine|prilocaine|citanest|oraverse/i;
const AMOUNT = /\b\d+(\.\d+)?\s*(carp|carps|carpules?|cartridges?|ml|cc)\b|\b(one|two|three|four|five|half)\s+(carp|carps|carpules?|cartridges?)\b/i;
const STRENGTH = /\d+(\.\d+)?\s*%|1\s*:\s*\d{2,3},?\d{3}|\bepi(nephrine)?\b|\bplain\b/i;

const has = (text, re) => re.test(text);
const any = (codes, test) => codes.some(test);

// Procedures that usually need local anesthetic.
const needsAnesthetic = (c) => /^D2[1-9]\d\d$/.test(c) && !['D2920', 'D2940', 'D2941'].includes(c)
  || /^D3\d{3}$/.test(c) || ['D4341', 'D4342', 'D4210', 'D4211', 'D4249', 'D4266'].includes(c)
  || /^D6(010|011|104)$/.test(c) || /^D7\d{3}$/.test(c);
const isTreatment = (c) => /^D[2-79]\d{3}/.test(c) && !/^D9(2[0-9]|31|43|44|99)/.test(c);
const isXray = (c) => /^D0(2[0-9]\d|3[0-9]\d)$/.test(c);
const isExam = (c) => ['D0120', 'D0140', 'D0150', 'D0180', 'D0160'].includes(c);
const isSurgery = (c) => /^D7\d{3}$/.test(c) || /^D6(010|011|104)$/.test(c) || c === 'D9244';

/**
 * @param {string[]} codes today's completed (or planned) procedure codes
 * @param {string} note the note text
 * @returns {{ id, group: 'board'|'insurance', text }[]} what's missing, empty when complete
 */
function checkNote(codes, note) {
  const text = String(note || '');
  const c = [...new Set((codes || []).map((x) => String(x || '').toUpperCase()))];
  const out = [];
  const miss = (id, group, msg) => out.push({ id, group, text: msg });

  if (any(c, needsAnesthetic)) {
    const name = has(text, ANESTHETIC_NAMES);
    const noneGiven = /\b(no|without)\s+(local\s+)?(anesthetic|anesthesia)\b/i.test(text);
    if (!noneGiven && !(name && has(text, AMOUNT) && has(text, STRENGTH))) {
      miss('anesthetic', 'board', 'Local anesthetic: name, amount (carpules) and strength, or "no anesthetic".');
    }
  }
  if (/\b(rx|prescri\w+|amoxicillin|clindamycin|ibuprofen|hydrocodone|acetaminophen|chlorhexidine|peridex|triazolam|halcion|valium|diazepam)\b/i.test(text) && !/\d+\s*(mg|ml|%)/i.test(text)) {
    miss('drug', 'board', 'Medication given or prescribed: add the strength and quantity.');
  }
  if (any(c, isTreatment) && !/consent|PARQ|risks?,? benefits|alternatives|questions (were )?answered/i.test(text)) {
    miss('consent', 'board', 'Informed consent: note that consent (PARQ) was given.');
  }
  if (any(c, isSurgery) && !/risk|complication|post-?op|instructions/i.test(text)) {
    miss('complications', 'board', 'Complications: note the risks discussed and post-op instructions given.');
  }
  if (any(c, isXray) && !/x-?ray|radiograph|BWX?|bitewing|FMX|full mouth|pano|panoramic|\bPA\b|periapical|CBCT|cone beam/i.test(text)) {
    miss('xrays', 'board', 'Radiographs taken today: name them and what they showed.');
  }
  if (c.some((x) => x === 'N0012' || x === 'D0180') && !/perio|pocket|probing/i.test(text)) {
    miss('perio', 'board', 'Periodontal charting: note it was done.');
  }
  if ((c.some(isExam) || c.includes('N0011')) && !/medical history|health history|med(ical)? hx|\bHHX?\b|meds? (were )?reviewed|medications reviewed/i.test(text)) {
    miss('history', 'board', 'Health history: note it was reviewed or updated.');
  }
  if (c.some(isExam) && !/diagnos|findings?|impression|\bdx\b|caries|decay|WNL|within normal/i.test(text)) {
    miss('diagnosis', 'board', 'Exam: findings and diagnosis.');
  }

  if (c.some((x) => /^D27\d\d$|^D2740$|^D6(058|065|066)$/.test(x)) && !/fractur|crack|caries|decay|failing|large|cusp|broken|endodontic|root canal|RCT|recurrent|wear|missing tooth structure/i.test(text)) {
    miss('crown-reason', 'insurance', 'Crown: why a crown (fracture, cracked cusp, large failing restoration, after RCT).');
  }
  if (c.includes('D2950') && !/insufficient|retention|support|missing (tooth )?structure|less than half|lost (tooth )?structure/i.test(text)) {
    miss('buildup-reason', 'insurance', 'Buildup: that the remaining tooth structure can\'t retain the crown without it.');
  }
  if (c.some((x) => x === 'D4341' || x === 'D4342') && !(/\b([4-9]|1[0-2])\s*(-\s*\d+\s*)?mm\b/i.test(text) && /pocket|probing|PD/i.test(text))) {
    miss('srp-pockets', 'insurance', 'SRP: pocket depths of 4 mm or more by quadrant, and the perio charting date.');
  }
  if (c.some((x) => /^D7(140|210|220|230|240|250)$/.test(x)) && !/non-?restorable|caries|decay|fractur|perio|infection|abscess|impact|mobil|ortho|pain|crack/i.test(text)) {
    miss('ext-reason', 'insurance', 'Extraction: the reason (non-restorable, fracture, infection, perio, impacted).');
  }
  if (c.includes('D6010') && !/missing|extract|edentulous|lost|since/i.test(text)) {
    miss('implant-reason', 'insurance', 'Implant: when and why the tooth was lost.');
  }
  return out;
}

module.exports = { checkNote };
