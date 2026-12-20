// galley/concepts.js - does the Abstract cover what the title names? (Galley Proof Checklist point "title-abstract")
// Matched by meaning, not by the same word: a title saying "efficacy", "individually", "pain", "management" or
// "investigation" is covered by an abstract saying "effective", "alone", "analgesic", "treatment" or "study aimed to
// evaluate" (20 Dec 2026: the literal word count failed well-written PJPS abstracts that used these scientific synonyms).
// The equivalents run one way: a title's "animals" is covered by "rats", but a title's "rats" needs rats (not "mice"),
// so a real mismatch of species, population, design or disease still fails.

// title words that name no concept of the study (descriptors of the paper itself): never asked to be in the abstract
const GENERIC = new Set(('the of and in on for with to a an by from at as its their among between using based via versus vs against into '
  + 'study studies effect effects role evaluation evaluating analysis analyses assessment assessing investigation investigating '
  + 'comprehensive comparative comparison novel new potential possible various different certain selected current recent preliminary '
  + 'emerging insight insights perspective perspectives approach approaches overview update updated toward towards under through '
  + 'impact influence implications importance significance their its this these those some approach based utility usefulness').split(' '));

// title stem -> abstract stems that express the same concept (each stem matches the start of an abstract word)
const EQUIV = [
  [['effica', 'effectiv'], ['effica', 'effect', 'efficien', 'potent', 'therapeut', 'benefi', 'activit', 'improv', 'reduc', 'success', 'outcome', 'respon']],
  [['efficien'], ['efficien', 'effica', 'effect', 'yield', 'perform']],
  [['therap', 'treatment', 'treat'], ['therap', 'treat', 'manag', 'intervention', 'administ', 'regimen', 'dose', 'drug', 'medicat', 'cure', 'curat']],
  [['manag'], ['manag', 'treat', 'therap', 'control', 'intervention', 'care', 'alleviat', 'reliev', 'relief', 'prevent', 'reduc', 'attenuat', 'ameliorat']],
  [['pain', 'ache'], ['pain', 'analges', 'nocicept', 'antinocicept', 'algesi', 'hyperalges', 'allodyn', 'ache', 'discomfort', 'tender', 'vas', 'neuropath', 'migrain', 'headach']],
  [['analges'], ['analges', 'pain', 'nocicept', 'antinocicept', 'algesi', 'opioid', 'nsaid']],
  [['nocicept', 'antinocicept'], ['nocicept', 'antinocicept', 'analges', 'pain', 'algesi', 'writhing', 'hot plate', 'tail']],
  [['inflam'], ['inflam', 'edema', 'oedema', 'swelling', 'cytokin', 'interleukin', 'tnf', 'il-', 'cox', 'carrageenan', 'arthrit']],
  [['diabet', 'antidiabet', 'hyperglyc', 'glycem', 'glycaem'], ['diabet', 'glyc', 'glucose', 'insulin', 'hyperglyc', 'hypoglyc', 'streptozotocin', 'stz', 'alloxan', 'hba1c']],
  [['hypertens', 'antihypertens'], ['hypertens', 'blood pressure', 'antihypertens', 'systolic', 'diastolic']],
  [['cancer', 'tumor', 'tumour', 'carcinom', 'neoplas', 'malignan', 'anticancer', 'antitumor', 'antitumour', 'oncolog'], ['cancer', 'tumor', 'tumour', 'carcinom', 'neoplas', 'malignan', 'oncolog', 'metasta', 'anticancer', 'antitumor', 'antitumour', 'antiprolif', 'cytotox', 'mcf', 'hela', 'leukemi', 'leukaemi', 'lymphom', 'sarcom', 'melanom']],
  [['antimicrob', 'antibacter', 'antibiot'], ['antimicrob', 'antibacter', 'antibiot', 'bacteri', 'microb', 'inhibition zone', 'zone of inhibition', 'mic', 'pathogen', 'staphylococc', 'escherichia', 'coli', 'pseudomonas', 'resistan']],
  [['antifung'], ['antifung', 'fung', 'candida', 'aspergill', 'yeast']],
  [['antivir'], ['antivir', 'vir', 'replicat']],
  [['antioxid', 'oxidat'], ['antioxid', 'oxidat', 'dpph', 'abts', 'radical', 'scaveng', 'ros', 'superoxide', 'catalase', 'glutathione', 'malondialdehyde', 'mda', 'frap']],
  [['hepat', 'liver'], ['hepat', 'liver', 'alt', 'ast', 'bilirubin', 'transaminase']],
  [['nephr', 'renal', 'kidney'], ['nephr', 'renal', 'kidney', 'creatinin', 'urea', 'glomerul']],
  [['cardi', 'heart', 'myocard', 'coronar'], ['cardi', 'heart', 'myocard', 'coronar', 'vascular']],
  [['neur', 'brain', 'cerebr', 'cognit', 'memory'], ['neur', 'brain', 'cerebr', 'cognit', 'memory', 'hippocamp', 'cortex', 'alzheimer', 'parkinson']],
  [['wound', 'heal'], ['wound', 'heal', 'closure', 'epitheli', 're-epitheli', 'skin', 'scar', 'contraction']],
  [['individually', 'alone', 'separately', 'singly', 'monotherap'], ['individual', 'alone', 'separate', 'single', 'singly', 'mono', 'each', 'independent', 'only', 'either']],
  [['combin', 'together'], ['combin', 'together', 'plus', 'along with', 'adjunct', 'concomitant', 'co-administ', 'coadminist', 'co-deliver', 'both', 'dual', 'synerg', 'add-on', 'integrat', 'joint']],
  [['patient', 'subject', 'participant', 'human', 'individuals', 'people', 'adult', 'population'], ['patient', 'subject', 'participant', 'human', 'individual', 'people', 'adult', 'volunteer', 'men', 'women', 'children', 'respondent', 'case', 'population', 'cohort']],
  [['animal', 'rodent', 'in vivo', 'vivo'], ['animal', 'rodent', 'rat', 'mice', 'mouse', 'rabbit', 'wistar', 'sprague', 'albino', 'guinea', 'vivo', 'zebrafish']],
  [['mice', 'mouse', 'murine'], ['mice', 'mouse', 'murine', 'balb', 'swiss']],
  [['extract'], ['extract', 'fraction', 'ethanol', 'methanol', 'aqueous', 'hydroalcohol', 'decoction', 'infusion']],
  [['formulat', 'dosage form', 'deliver'], ['formulat', 'tablet', 'capsule', 'gel', 'cream', 'patch', 'nano', 'emulsion', 'liposom', 'suspension', 'film', 'microsphere', 'dosage', 'deliver', 'carrier', 'prepar', 'develop']],
  [['drug', 'medicin', 'medicat', 'pharmac', 'agent', 'compound'], ['drug', 'medic', 'pharmac', 'agent', 'compound', 'molecul', 'tablet', 'dose']],
  [['toxic', 'safety', 'adverse'], ['toxic', 'safe', 'adverse', 'side effect', 'ld50', 'lethal', 'histopatholog', 'tolera']],
  [['preval', 'frequen', 'incidence', 'occurren', 'burden'], ['preval', 'frequen', 'incidence', 'proportion', 'occurr', 'rate', 'percent', 'burden', 'common']],
  [['associat', 'correlat', 'relation', 'link', 'predict', 'determinant', 'factor', 'risk'], ['associat', 'correlat', 'relat', 'link', 'predict', 'determin', 'factor', 'risk', 'odds', 'regression']],
  [['knowledge', 'awareness', 'attitude', 'practice', 'perception', 'kap'], ['knowledge', 'aware', 'attitude', 'practice', 'percept', 'kap', 'questionnaire', 'survey', 'understanding', 'belief']],
  [['infect', 'pathogen'], ['infect', 'pathogen', 'bacteri', 'vir', 'fung', 'sepsis', 'septic']],
  [['dependen', 'consumption', 'intake', 'usage', 'reliance', 'utiliz', 'utilis'], ['dependen', 'consum', 'intake', 'use', 'usage', 'reliance', 'requir', 'need', 'utiliz', 'utilis', 'dose', 'administ']],
  [['reduc', 'decreas', 'lower', 'declin', 'diminish', 'attenuat', 'inhibit', 'suppress', 'alleviat', 'ameliorat', 'mitigat'], ['reduc', 'decreas', 'lower', 'declin', 'diminish', 'attenuat', 'inhibit', 'suppress', 'alleviat', 'ameliorat', 'mitigat', 'less', 'fall', 'drop', 'protect', 'prevent', 'improv']],
  [['increas', 'elevat', 'enhanc', 'improv', 'augment', 'promot', 'boost'], ['increas', 'elevat', 'enhanc', 'improv', 'augment', 'promot', 'boost', 'higher', 'greater', 'rais', 'better', 'gain']],
  [['protect', 'prevent', 'prophyla'], ['protect', 'prevent', 'prophyla', 'attenuat', 'ameliorat', 'reduc', 'restor', 'reversed', 'normaliz', 'normalis']],
  [['outcome', 'response', 'result'], ['outcome', 'respons', 'result', 'improv', 'effect', 'score', 'endpoint']],
  [['chronic', 'long-term', 'persistent'], ['chronic', 'long-term', 'long term', 'persistent', 'month', 'year', 'recurrent']],
  [['acute'], ['acute', 'sudden', 'single dose', 'hour']],
  [['synerg', 'adjunct', 'adjuvant', 'concomitant', 'co-administ', 'coadminist', 'dual'], ['synerg', 'adjunct', 'adjuvant', 'concomitant', 'co-administ', 'coadminist', 'combin', 'together', 'plus', 'along with', 'dual', 'co-deliver', 'codeliver', 'add-on', 'both']],
  [['characteriz', 'characteris'], ['characteriz', 'characteris', 'ftir', 'xrd', 'sem', 'tem', 'dls', 'zeta', 'size', 'morpholog', 'spectr', 'dsc']],
  [['synthes'], ['synthes', 'prepar', 'obtain', 'produc', 'fabricat', 'derivat']],
  [['docking', 'in silico', 'silico', 'computational'], ['docking', 'silico', 'computational', 'molecular dynamic', 'simulation', 'admet', 'binding']],
  [['in vitro', 'vitro'], ['vitro', 'cell', 'assay', 'culture', 'line']],
  [['clinical', 'trial'], ['clinic', 'trial', 'patient', 'random', 'hospital', 'outpatient', 'participant']],
  [['randomiz', 'randomis', 'rct'], ['randomiz', 'randomis', 'random', 'rct', 'allocat', 'control']],
  [['phytochem', 'constituent', 'bioactive'], ['phytochem', 'constituent', 'bioactive', 'flavonoid', 'phenol', 'alkaloid', 'terpen', 'saponin', 'tannin', 'gc-ms', 'hplc', 'compound']],
  [['exercise', 'training', 'physiotherap', 'rehabilit'], ['exercis', 'train', 'physiotherap', 'rehabilit', 'physical therap', 'program', 'session', 'stretch', 'strengthen']]
];

const stemsOf = w => {
  const out = [];
  for (const [title, abs] of EQUIV) if (title.some(t => w.startsWith(t) || (t.includes(' ') && w === t.replace(/^in /, '')))) out.push(...abs);
  return out;
};

// singular form for comparing ("leaves" / "leaf", "studies" / "study", "rats" / "rat")
const base = w => w.replace(/ies$/, 'y').replace(/ves$/, 'f').replace(/(ss|us|is)$/, '$1#').replace(/e?s$/, '').replace(/#$/, '');
const words = s => (String(s || '').toLowerCase().replace(/[‐‑–—]/g, '-').match(/[a-z][a-z0-9-]{2,}/g) || []);

/**
 * title, abstract -> { terms: [title concept words], covered: [{ word, by }], missing: [word], ratio }
 * by: the abstract word that covers it (the same word, another form of it, or a synonym)
 */
function titleCoverage(title, abstract) {
  const absWords = words(abstract);
  const absText = ` ${absWords.join(' ')} `;
  const absSet = new Set(absWords);
  const terms = [...new Set(words(title).filter(w => w.length >= 4 && !GENERIC.has(w) && !/^\d/.test(w)))];
  const covered = [], missing = [];
  for (const w of terms) {
    // the same word, or another form of it (plural, -ic / -ia, -ed / -ing): the first letters of the word
    const root = w.slice(0, Math.max(5, w.length - 3));
    let by = absSet.has(w) ? w : absWords.find(a => a.startsWith(root) || base(a) === base(w) || (a.length >= 5 && w.startsWith(a.slice(0, Math.max(5, a.length - 3)))));
    // each part of a hyphenated title word ("lipid-coated", "dose-dependent")
    if (!by && w.includes('-')) {
      const parts = w.split('-').filter(p => p.length >= 4 && !GENERIC.has(p));
      if (parts.length && parts.every(p => absWords.some(a => a.startsWith(p.slice(0, Math.max(4, p.length - 2)))))) by = parts.join(' ');
    }
    // a synonym or a narrower term of the same concept
    if (!by) {
      for (const s of stemsOf(w)) {
        const hit = s.includes(' ') ? (absText.includes(` ${s}`) ? s : null) : absWords.find(a => a.startsWith(s));
        if (hit) { by = hit; break; }
      }
    }
    if (by) covered.push({ word: w, by }); else missing.push(w);
  }
  return { terms, covered, missing, ratio: terms.length ? covered.length / terms.length : 1 };
}

module.exports = { titleCoverage, GENERIC, EQUIV };
