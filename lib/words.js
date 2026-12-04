'use strict';
// Dental words that speech-to-text often gets wrong.
//
// - The office mic (whisper.cpp) gets them as its "prompt" with every recording
//   (micPrompt below), which nudges it toward these spellings.
// - The same list is shown on the Settings page and in the README so the office can
//   add it to Wispr Flow's Dictionary.
//
// Whisper only reads about 200 tokens of prompt, so micPrompt puts the office's own words
// first, then the groups below in order, and stops at the limit: hardest words first.
// Built 2026-12-04 from common dental terms and the office's supply list (TDC Supply Room).
// Each group: [name, words]. The mic prompt reads the groups in this order, so the words
// speech-to-text most often gets wrong (and the office's own products) come first.
const GROUPS = [
  ['Charting shorthand', ['MOD', 'MO', 'DO', 'OL', 'DL', 'MODL', 'BWX', 'FMX', 'Pano', 'CBCT', 'PA', 'SRP', 'RCT', 'BOP', 'PFM', 'RMGI', 'IANB', 'PRF', 'ISQ', 'Ncm', 'PARQ', 'NV', 'TMJ', 'CEJ', 'MB2', 'SDF', 'VPS', 'N2O', 'MRONJ']],
  ['Anesthetics and drugs (office stock)', ['lidocaine', 'articaine', 'Septocaine', 'Citanest', 'prilocaine', 'mepivacaine', 'Carbocaine', 'bupivacaine', 'Marcaine', 'Cetacaine', 'tetracaine', 'benzocaine', 'epi', 'carpule', 'nitrous oxide', 'dexamethasone', 'Decadron', 'amoxicillin', 'clindamycin', 'chlorhexidine', 'Peridex', 'Arestin', 'ibuprofen']],
  ['Office products: restorative', ['G-aenial', 'everX Flow', 'Omnichroma', 'OptiBond', 'Monobond', 'Ultra-Etch', 'Multilink', 'Telio', 'Temp-Bond NE', 'RelyX', 'Panavia', 'Fuji', 'Vitrebond', 'Gluma', 'Aquasil', 'Flexitime', 'Composi-Tight', 'Tofflemire', 'Hemodent', 'Traxodent', 'Ultrapak', 'Shofu', 'Super-Snap', 'BrioPrep', 'fiber post', 'Liquid Strip']],
  ['Office products: CAD/CAM and implants', ['CEREC', 'Primescan', 'Primemill', 'Omnicam', 'CEREC MTL', 'Cercon 4D', 'KATANA', 'Zirconia ONE', 'e.max', 'IPS e.max CAD', 'Tetric CAD', 'lithium disilicate', 'zirconia', 'Dialite', 'Blue Sky Bio', 'BioMax', 'BioForte', 'SKY-Base', 'TruBase', 'NobelActive', 'Straumann', 'Rosetta', 'Ti-base', 'scan body', 'cover screw', 'healing abutment', 'emergence profile']],
  ['Office products: surgery and hygiene', ['Comprecap', 'Luxator', 'periotome', 'Curagen', 'collagen plug', 'OsteoGen', 'OsseoSeal', 'Epi-Guide', 'OraSoothe', 'SOCKIT', 'chromic gut', 'Vicryl', 'Cavitron', 'Clinpro', 'Curodont', 'FluoriMax', 'CariFree', 'CloSYS', 'Opalescence', 'Gracey', 'Barnhart', "O'Hehir", 'UNC 12', 'Nupro']],
  ['Dental words', ['prophy', 'perio', 'endo', 'prep', 'temp', 'buildup', 'pulpotomy', 'pulpectomy', 'osteotomy', 'gutta-percha', 'obturation', 'periapical', 'furcation', 'alveolar osteitis', 'bruxism', 'craze lines', 'calculus', 'caries',
    'composite', 'amalgam', 'core buildup', 'post and core', 'onlay', 'inlay', 'veneer', 'pontic', 'abutment', 'custom abutment', 'provisional', 'full contour', 'shade', 'Vita',
    'infiltration', 'inferior alveolar nerve block', 'PDL injection', 'topical', 'apex locator', 'working length', 'irreversible pulpitis', 'reversible pulpitis', 'necrotic pulp', 'apical periodontitis', 'symptomatic', 'asymptomatic',
    'perio maintenance', 'scaling and root planing', 'gingivitis', 'periodontitis', 'probing depths', 'recession', 'mobility', 'fluoride varnish', 'sealant', 'silver diamine fluoride',
    'bitewings', 'comprehensive exam', 'periodic exam', 'limited exam', 'oral cancer screening', 'surgical extraction', 'sectioned', 'elevated', 'bone graft', 'socket preservation', 'ridge preservation', 'membrane', 'sutures', 'implant', 'torque', 'third molars', 'dry socket',
    'retraction cord', 'bite registration', 'sectional matrix', 'articulating paper', 'occlusion adjusted', 'contacts', 'margins', 'recurrent decay', 'cracked tooth', 'night guard', 'occlusal guard', 'post-op instructions', 'tolerated well', 'informed consent']],
  ['Oral pathology', ['leukoplakia', 'erythroplakia', 'lichen planus', 'candidiasis', 'thrush', 'angular cheilitis', 'aphthous ulcer', 'herpes labialis', 'herpetic', 'traumatic ulcer', 'mucocele', 'ranula', 'sialolith',
    'fibroma', 'irritation fibroma', 'pyogenic granuloma', 'papilloma', 'hemangioma', 'varix', 'torus palatinus', 'torus mandibularis', 'tori', 'exostosis', 'geographic tongue', 'fissured tongue', 'hairy tongue',
    'linea alba', 'leukoedema', 'Fordyce granules', 'amalgam tattoo', 'nicotine stomatitis', 'squamous cell carcinoma', 'biopsy', 'xerostomia', 'abscess', 'cellulitis', 'fistula', 'sinus tract', 'osteonecrosis',
    'radiolucency', 'radiopacity', 'condensing osteitis', 'periapical cyst', 'dentigerous cyst', 'keratocyst', 'ameloblastoma', 'attrition', 'abrasion', 'erosion', 'abfraction', 'hypoplasia', 'fluorosis',
    'internal resorption', 'external resorption', 'ankylosis', 'impacted', 'supernumerary', 'dens invaginatus', 'pericoronitis']],
  ['Anatomy', ['maxilla', 'mandible', 'maxillary sinus', 'mental foramen', 'inferior alveolar nerve', 'lingual nerve', 'mylohyoid', 'retromolar pad', 'tuberosity', 'incisive papilla', 'frenum', 'frenectomy', 'vestibule',
    'mucogingival junction', 'attached gingiva', 'keratinized tissue', 'alveolar crest', 'buccal plate', 'lingual plate', 'lamina dura', 'cementoenamel junction', 'interproximal', 'embrasure', 'cusp', 'marginal ridge', 'cingulum', 'mamelon',
    'pulp chamber', 'canal', 'mesiobuccal', 'distobuccal', 'mesiolingual', 'distolingual', 'palatal', 'apex', 'periodontal ligament', 'hard palate', 'soft palate', 'uvula', 'floor of mouth', 'oropharynx', 'tonsillar pillars',
    'parotid', "Stensen's duct", "Wharton's duct", 'submandibular', 'sublingual', 'condyle', 'masseter', 'temporalis', 'Class I', 'Class II', 'Class III', 'overjet', 'overbite', 'crossbite', 'open bite', 'centric relation']],
];
const WORDS = GROUPS.flatMap(([, w]) => w);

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
module.exports.GROUPS = GROUPS;
