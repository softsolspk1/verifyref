// review/sheet.js - the PJPS Preliminary Review Sheet, filled from the uploaded manuscript: the scope / novelty /
// suitability boxes, the article type with its reporting guideline (followed, checklist, flow diagram) and the checks
// of the Authors' Instructions (structured abstract of at most 300 words, separate headings, trial registration,
// ethical approval, PJPS reference format, figures as separate 600 dpi TIFF files), and the outcome: peer review, or
// resubmission after correction. Every answer carries the evidence it was read from; the editor can change any of
// them. Written back into the journal's own Word form (preliminary-review-sheet.docx). The article type is read by a
// Cloudflare Workers AI model when REVIEW_AI_MODEL is set ("@cf/..."; 30 Nov 2026, 80 published articles: about 77
// right against 49 for the rules below, which took cell-line studies and reviews mentioning rats or "in vivo" for
// animal studies); the rules decide when it is not set or does not answer.
const fs = require('fs');
const path = require('path');
const JSZip = require('jszip');
const P = require('../parse');
const { titleSimilarity } = require('../text');

const TEMPLATE = path.join(__dirname, 'preliminary-review-sheet.docx');

// ------------------------------------------------------------------ the form: article types and their guidelines

const TYPES = [
  { key: 'rct', label: 'Randomized Trial (RCT) or Interventional study', guideline: 'CONSORT', clinical: true, human: true },
  { key: 'observational', label: 'Observational Study (Cohort / Case-control / Cross-sectional)', guideline: 'STROBE or RECORD', human: true },
  { key: 'case-report', label: 'Case Report', guideline: 'CARE', human: true },
  { key: 'retrospective', label: 'Retrospective Study', guideline: 'STROBE', human: true },
  { key: 'systematic-review', label: 'Systematic Review', guideline: 'PRISMA' },
  { key: 'scoping-review', label: 'Scoping Review', guideline: 'PRISMA-ScR' },
  { key: 'animal', label: 'Animal study', guideline: 'ARRIVE', animal: true },
  { key: 'nonrandomized', label: 'Nonrandomized / quasi-experimental intervention studies', guideline: 'TREND', clinical: true, human: true },
  { key: 'other', label: 'Others', guideline: null }
];
const GUIDELINE_RE = {
  rct: /\bCONSORT\b/, observational: /\bSTROBE\b|\bRECORD\b(?= (?:statement|guideline|checklist|reporting))/, 'case-report': /\bCARE\b(?= (?:guideline|checklist|statement|reporting))|\bCARE guidelines?\b/,
  retrospective: /\bSTROBE\b|\bRECORD\b(?= (?:statement|guideline|checklist))/, 'systematic-review': /\bPRISMA\b(?!-ScR)/, 'scoping-review': /\bPRISMA-ScR\b|\bPRISMA extension for scoping/i,
  animal: /\bARRIVE\b/, nonrandomized: /\bTREND\b(?= (?:statement|guideline|checklist))|\bTREND statement\b/
};

// the other guidelines of PJPS's Instructions for Authors, for an article of the "Others" type, by its design
const OTHER_GUIDES = [
  { name: 'STARD / TRIPOD', kind: 'Diagnostic accuracy / prediction model study', design: /\bdiagnostic (?:accuracy|performance|test)\b|\bsensitivity and specificity\b|\breceiver operating characteristic\b|\b(?:prediction|prognostic) models?\b/i, re: /\bSTARD\b|\bTRIPOD\b/ },
  { name: 'COREQ', kind: 'Qualitative study', design: /\bqualitative (?:study|research|design|interviews?)\b|\bfocus group\w*|\bthematic analysis\b|\bsemi-structured interviews?\b|\bin-depth interviews?\b/i, re: /\bCOREQ\b/ },
  { name: 'CHEERS', kind: 'Economic evaluation', design: /\bcost[- ](?:effectiveness|utility|benefit|minimi[sz]ation)\b|\beconomic evaluation\b|\bpharmacoeconomic\w*|\bbudget impact\b/i, re: /\bCHEERS\b/ },
  { name: 'STREGA', kind: 'Genetic association study', design: /\bgenetic association\b|\bpolymorphisms?\b|\bgenotyp\w+|\bgenetic variants?\b/i, re: /\bSTREGA\b/ },
  { name: 'MOOSE', kind: 'Meta-analysis of observational studies', design: /\bmeta-analys[ie]s of observational\b/i, re: /\bMOOSE\b/ }
];

const ITEMS = [
  { key: 'abstract', short: 'Abstract', label: 'Abstract contains: Background, Objectives, Methods, Results, and Conclusion. (Structured and ≤ 300 words)' },
  { key: 'introduction', short: 'Introduction', label: 'Introduction' },
  { key: 'methods', short: 'Materials and Methods', label: 'Materials and Method' },
  { key: 'registration', short: 'Trial registration', label: 'The clinical study is registered and the registration number and registration date are provided' },
  { key: 'ethics', short: 'Ethical approval', label: 'Ethical Approval (For animal and human study)' },
  { key: 'results', short: 'Results heading', label: 'Results (should be a separate heading)' },
  { key: 'discussion', short: 'Discussion heading', label: 'Discussion (should be a separate heading)' },
  { key: 'references', short: 'References (PJPS format)', label: 'References (within the manuscript and in the reference section as per PJPS Format)' },
  { key: 'figures', short: 'Figures (600 dpi TIFF files)', label: 'Figures (Submitted as a separate file with 600 dpi in TIFF format)' }
];

// ------------------------------------------------------------------ reading the manuscript

const words = s => (String(s).match(/\S+/g) || []).length;
const clip = (s, n = 160) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };
/** The sentence around a match, as evidence */
function around(text, re) {
  const m = re.exec(text);
  return m ? aroundAt(text, m) : null;
}

/** Every sentence a pattern is found in (at most 30), in the order of the text */
function allAround(text, re, max = 220) {
  const g = new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`);
  const out = [];
  for (const m of text.matchAll(g)) { const s = aroundAt(text, m, max); if (!out.includes(s)) out.push(s); if (out.length >= 30) break; }
  return out;
}

// a sentence ends at a full stop followed by a capital - not after an abbreviation or an initial ("Ref. No. GCUF/ERC/408",
// "et al.", "Fig. 1", "J. Pharm"), or a blank line
const FULL_STOP = String.raw`(?<!\b(?:[Rr]ef|[Nn]os?|Dr|Prof|Dept|Figs?|al|vs|approx|Univ|Inst|Reg|Vol|[A-Z]))[.!?]`;
const SENTENCE_END = new RegExp(String.raw`${FULL_STOP}(?=\s+[A-Z(]|\s*$)|\n[ \t]*\n`);
const SENTENCE_START = new RegExp(String.raw`${FULL_STOP}\s+(?=[A-Z])`, 'g');
function aroundAt(text, m, max = 220) {
  const before = text.slice(Math.max(0, m.index - 140), m.index);
  let cut = before.lastIndexOf('\n') + 1;
  for (const s of before.matchAll(SENTENCE_START)) cut = Math.max(cut, s.index + s[0].length);
  const a = Math.max(0, m.index - 140) + cut;
  // the sentence ends at its full stop or a blank line, not at a line break: a PDF breaks its lines inside a sentence (the
  // ethics statement ended at "conducted in accordance with", before the approval number, until 29 Nov 2026)
  let b = text.slice(m.index).search(SENTENCE_END);
  b = b < 0 ? text.length : Math.min(m.index + b + 1, m.index + max);
  // a heading on its own line before the sentence: "Ethical approval: All experiments ..."
  return clip(text.slice(a, b).replace(/^([^\n.:]{3,40}?)[ \t]*\n/, '$1: '), max);
}

// headings: a short line naming a section, numbered or not ("2. MATERIALS AND METHODS", "Results:")
const HEADINGS = {
  abstract: /^(?:abstract|summary)\b/i,
  keywords: /^(?:key\s*words?|index terms)\b/i,
  introduction: /^(?:introduction|background)\s*:?$/i,
  methods: /^(?:materials?\s*(?:and|&)\s*methods?|methods?(?:\s*(?:and|&)\s*materials?)?|methodology|experimental(?:\s+(?:section|work|procedures?))?|patients and methods|study design and methods?)\s*:?$/i,
  results: /^(?:results?)(?:\s*(?:and|&)\s*(?:discussions?|analys[ie]s))?\s*:?$/i,
  discussion: /^(?:discussions?)\s*:?$/i,
  conclusion: /^(?:conclusions?|concluding remarks)\s*:?$/i,
  references: /^(?:references?|bibliography|literature cited)\s*:?$/i
};
function headings(text) {
  const out = [];
  let pos = 0;
  // a structured abstract ("ABSTRACT" / "Background" / "Aim of the study" / "Materials and Methods" / "Results" /
  // "Conclusion"): its headings are the abstract's own, up to the keywords or the Introduction. Until 29 Nov 2026 its
  // "Background" was taken for the Introduction, so the abstract was empty (report 319: "No abstract was found")
  let absAt = -1, structured = false;
  for (const line of text.split('\n')) {
    const l = line.trim().replace(/^(?:\d+(?:\.\d+)*\.?|[IVX]+\.)\s*/, '').replace(/[*_]+/g, '').trim();
    if (structured && (pos - absAt > 6000 || /^(?:key\s*words?|index terms|introduction)\b/i.test(l))) structured = false;
    else if (absAt >= 0 && !structured && pos - absAt < 150 && /^(?:background|introduction|objectives?|aims?|purpose|context)\b(?: of the study)?\s*:?$/i.test(l) && out[out.length - 1]?.key === 'abstract') structured = true;
    // the abstract's heading may begin its paragraph ("Abstract: Background: ...")
    if (/^(?:abstract|summary)\s*(?:[:.–-]|$)/i.test(l) && !out.some(h => h.key === 'abstract')) { out.push({ key: 'abstract', heading: l.slice(0, 40), start: pos, line: l.slice(0, 40) }); absAt = pos; }
    else if (/^(?:key\s*words?|index terms)\s*[:.–-]/i.test(l)) out.push({ key: 'keywords', heading: 'Keywords', start: pos, line: 'Keywords' });
    else if (structured) { /* a heading inside the structured abstract */ }
    else if (l && l.length < 70) {
      for (const [key, re] of Object.entries(HEADINGS)) {
        if (key !== 'abstract' && re.test(l)) { out.push({ key, heading: l, start: pos, line: line.trim() }); break; }
      }
    }
    pos += line.length + 1;
  }
  return out;
}

/** The abstract: from its heading to the keywords or the first section after it */
function abstractOf(text, heads, meta) {
  const h = heads.find(x => x.key === 'abstract');
  if (h) {
    const next = heads.find(x => x.start > h.start && x.key !== 'abstract');
    let body = text.slice(h.start, next ? next.start : Math.min(text.length, h.start + 6000));
    body = body.replace(/^\s*(?:abstract|summary)\s*[:.]?\s*/i, '');
    // a heading right after the abstract's own (read as a section) leaves it empty: the title page reader's abstract
    if (body.trim().length >= 50 || !meta.abstract) return body.trim();
  }
  return String(meta.abstract || '').trim();
}

// a part's heading followed by ":" / "." / "-", or on a line of its own ("Background" / "Aim of the study": report 319 was
// read as not structured)
const absPart = words => new RegExp(String.raw`\b(?:${words})\s*[:.–-]|(?:^|\n)[ \t]*(?:${words})[ \t]*(?:\n|$)`, 'i');
const ABSTRACT_PARTS = [
  ['Background', absPart('background|introduction|context')],
  ['Objectives', absPart('objectives?|aims?(?: and objectives?| of the study)?|purpose|goals?')],
  ['Methods', absPart('methods?|materials? and methods?|methodology|design|study design')],
  ['Results', absPart('results?|findings')],
  ['Conclusion', absPart('conclusions?|interpretation')]
];

/** Article type from the title, abstract and methods (the strongest signal first) */
function articleType(title, abstract, body) {
  const head = `${title}\n${abstract}`;
  const all = `${head}\n${body.slice(0, 60000)}`;
  const ev = (re, src = all) => around(src, new RegExp(re.source, re.flags.replace('g', '')));
  const tests = [
    ['scoping-review', /\bscoping review\b/i, head],
    ['systematic-review', /\bsystematic (?:literature )?review\b|\bmeta-analys[ie]s\b/i, head],
    ['case-report', /\bcase report\b|\bwe (?:report|present|describe) (?:a|an|the) (?:case|rare)\b|\b(?:a|an) \d{1,3}[- ]year[- ]old (?:male|female|man|woman|boy|girl|patient|child)\b/i, head],
    ['rct', /\brandomi[sz]ed(?:,)? (?:controlled |clinical |double-blind(?:ed)? |placebo-controlled |single-blind(?:ed)? |open-label |parallel[- ]group )*(?:trial|study)\b|\bRCT\b/i, head],
    ['nonrandomized', /\bquasi-experimental\b|\bnon-?randomi[sz]ed (?:controlled |clinical )?(?:trial|intervention|study)\b|\bpre-? ?(?:and|\/) ?post-?(?:test|intervention)\b|\bbefore[- ]and[- ]after (?:study|intervention)\b/i, head],
    ['retrospective', /\bretrospective(?:ly)?\b/i, head],
    ['observational', /\bcross-sectional\b|\bcase-control\b|\b(?:prospective |retrospective )?cohort (?:study|of)\b|\bobservational (?:study|design)\b|\bsurvey\b|\bquestionnaire\b/i, head],
    ['animal', /\b(?:wistar|sprague[- ]dawley|albino) (?:rats?|mice)\b|\b(?:rats|mice|rabbits|guinea pigs|zebrafish|hamsters)\b|\bin vivo\b|\banimal (?:model|study|experiments?)\b/i, all]
  ];
  for (const [key, re, src] of tests) {
    // the animal study needs the animals in the title / abstract, or in the methods several times
    if (key === 'animal') {
      const n = (src.match(new RegExp(re.source, 'gi')) || []).length;
      if (!re.test(head) && n < 3) continue;
    } else if (!re.test(src)) continue;
    return { key, evidence: ev(re, src) };
  }
  // others: what kind of study it is, in a word for the "Specify" line
  const other = [
    [/\bin silico\b|\bmolecular docking\b|\bmolecular dynamics\b|\bnetwork pharmacology\b/i, 'In silico / computational study'],
    [/\b(?:narrative |literature )?review\b/i, 'Narrative review'],
    [/\bformulat(?:ed|ion)\b|\btablets?\b|\bnanoparticles?\b|\bhydrogels?\b|\bemulsions?\b/i, 'Formulation / pharmaceutical development'],
    [/\bHPLC\b|\bmethod validation\b|\bspectrophotometric\b|\bchromatograph/i, 'Analytical method development'],
    [/\bsynthes[ie]s\b|\bsynthesi[sz]ed\b|\bderivatives\b/i, 'Synthesis / medicinal chemistry (in vitro)'],
    [/\bin vitro\b|\bcell lines?\b|\bantimicrobial\b|\bantioxidant\b|\bextracts?\b|\bphytochemical\b/i, 'In vitro / laboratory study']
  ].find(([re]) => re.test(head));
  return { key: 'other', specify: other ? other[1] : 'Laboratory / other study', evidence: other ? ev(other[0], head) : null };
}

const AI_TYPE_SYSTEM = `You classify manuscripts for a pharmaceutical sciences journal's preliminary review sheet. Choose the ONE
article type that decides which reporting guideline applies:
- rct: randomized trial or randomized interventional study in humans (CONSORT)
- observational: cohort, case-control or cross-sectional study in humans, surveys (STROBE)
- case-report: one or a few patients described (CARE)
- retrospective: retrospective analysis of human records or patients (STROBE)
- systematic-review: systematic review or meta-analysis (PRISMA)
- scoping-review: scoping review (PRISMA-ScR)
- animal: the main experiments are on live animals (ARRIVE), including studies that combine cell work with animal models
- nonrandomized: non-randomized or quasi-experimental intervention in humans (TREND)
- other: anything else - in vitro / cell-line studies, chemistry, formulation, analytical methods, bioinformatics,
  narrative reviews, economic models
"specify": for "other", the kind of study in 2-5 words (e.g. "In vitro / laboratory study", "Narrative review"); else "".
"reason": one short sentence naming what in the text decided it.
Answer with JSON only: {"type": "<one key>", "specify": "<text>", "reason": "<text>"}`;

/** The article type read by a Workers AI model (REVIEW_AI_MODEL), or null: { key, specify, evidence } */
async function aiArticleType(title, abstract, body) {
  const W = require('../workersAi');
  // since 3.2.17 on by default with Qwen 3.8 whenever Workers AI is set up; REVIEW_AI_MODEL=off switches it off
  const set = String(process.env.REVIEW_AI_MODEL || '').trim();
  const model = /^off$/i.test(set) ? '' : W.modelName(set) || '@cf/qwen/qwen3.8-27b';
  if (!model || !W.enabled()) return null;
  const methods = (body.match(/(?:materials and methods|methods)\s([\s\S]{0,3000})/i) || [])[1] || body.slice(0, 2000);
  const keys = TYPES.map(t => t.key);
  const schema = { type: 'object', properties: { type: { type: 'string', enum: keys }, specify: { type: 'string' }, reason: { type: 'string' } }, required: ['type', 'specify', 'reason'], additionalProperties: false };
  try {
    const r = await W.chat({ model, system: AI_TYPE_SYSTEM, user: `Title: ${title}

Abstract: ${abstract}

Methods (start): ${methods}`.slice(0, 12000), schema, maxTokens: 1500, timeout: 45000 });
    if (!keys.includes(r.json?.type)) return null;
    return { key: r.json.type, specify: r.json.type === 'other' ? clip(r.json.specify || '', 60) : undefined, evidence: clip(`${r.json.reason || ''} (read by AI)`, 220) };
  } catch (e) {
    console.warn(`[review sheet] article type by AI unavailable: ${e.message.slice(0, 160)}`);
    return null;
  }
}

// the journal's scope as pjps.pk/aims-scope lists it (read 29 Nov 2026; the 18 areas used until then were not the
// journal's list): a manuscript is within the scope when it falls under at least one of these areas. The two broad areas
// (Biological, Pharmaceutical) are named only when no particular area is found (re: case-insensitive words; cs:
// case-sensitive acronyms)
const SCOPE_AREAS = [
  { name: 'Drug Delivery and Novel Drug Delivery Systems', re: /\bdrug delivery\b|\b(?:controlled|sustained|extended|modified|targeted)[- ]release\b|\bformulat\w*|\btablets?\b|\bcapsules?\b|\bhydrogels?\b|\bmicrospheres?\b|\btransdermal\b|\bmucoadhesive\b|\bliposom\w*|\bniosom\w*|\b(?:nano|micro)?emulsions?\b|\bdosage forms?\b|\bpatch(?:es)?\b|\bin ?situ gel\w*|\bfilms?\b|\bdressings?\b/gi },
  { name: 'Pharmacy Management', re: /\bpharmacy (?:management|practice|services?|education)\b|\bpharmacists?\b|\bcommunity pharmac\w*|\bhospital pharmac\w*|\bmedication (?:adherence|errors?|safety|management)\b|\bdrug (?:supply|procurement|pricing|regulation)\b|\bsupply chain\b|\bdispensing\b|\bself-?medication\b/gi },
  { name: 'Molecular Biology', re: /\bmolecular biology\b|\bgene expression\b|\bm?RNA\b|\bDNA\b|\bprotein expression\b|\bwestern blot\w*|\bsignal(?:l?ing)? pathways?\b|\bapoptosis\b|\btranscription\w*|\bgenes?\b|\bcell (?:cycle|proliferation|migration)\b|\bmicro-?RNAs?\b/gi, cs: /\b(?:RT-)?q?PCR\b|\bCRISPR\b|\bNF-κB\b|\bPI3K\b|\bAkt\b|\bMAPK\b|\bmiR-\d+/g },
  { name: 'Biopharmaceutics', re: /\bbiopharmaceutic\w*|\bdissolution\b|\bbioequivalen\w*|\bpermeability\b|\bpermeation\b|\bsolubility\b|\b(?:in vitro|drug) release\b|\brelease kinetics\b|\bbiowaiver\b|\bbioavailability\b/gi, cs: /\bBCS\b/g },
  { name: 'Biochemical Pharmacology', re: /\bbiochemi\w*|\benzym\w*|\bantioxidants?\b|\boxidative stress\b|\blipid profile\b|\bglucose\b|\bmetabol\w*|\bserum (?:levels?|markers?)\b|\bliver enzymes?\b|\bmalondialdehyde\b|\bglutathione\b|\bsuperoxide dismutase\b|\bcatalase\b|\bcholesterol\b|\binsulin\b|\bhormon\w*|\bbiomarkers?\b|\bfree radicals?\b/gi, cs: /\bALT\b|\bAST\b|\bMDA\b|\bSOD\b|\bGSH\b|\bDPPH\b/g },
  { name: 'Natural Chemistry', re: /\bnatural (?:products?|compounds?|chemistry)\b|\bplant extracts?\b|\bextracts?\b|\bessential oils?\b|\bphytochemi\w*|\bherbal\b|\bmedicinal plants?\b|\bflavonoids?\b|\balkaloids?\b|\bpolyphenol\w*|\bsaponins?\b|\bterpen\w*|\bhoney\b|\bseeds?\b|\bleaves\b|\broots?\b|\bfractions?\b/gi },
  { name: 'Pharmaceutical Analysis', re: /\bchromatograph\w*|\bspectrophotometr\w*|\bmethod validation\b|\bvalidated (?:method|assay)\b|\bstability[- ]indicating\b|\bimpurit\w*|\bquantification\b|\bquantitative (?:analysis|determination)\b|\bsimultaneous (?:determination|estimation)\b|\bquality control\b|\bpharmacopoei\w*|\blimit of (?:detection|quantification)\b|\bassay\b/gi, cs: /\b(?:U?HPLC|UPLC|HPTLC|TLC|LC-MS(?:\/MS)?|GC-MS|NMR|ICH)\b/g },
  { name: 'Pharmaceutical Biotechnology', re: /\bbiotechnolog\w*|\brecombinant\b|\bfermentation\b|\bcloning\b|\bcloned\b|\benzyme production\b|\btransgenic\b|\bbioprocess\w*|\bbiosimilar\w*|\bmonoclonal\b|\bcell culture\b|\bprobiotic\w*|\bbiosynthes\w*|\bvaccin\w*|\bbiologics?\b/gi },
  { name: 'Pharmaceutical Microbiology', re: /\bantibacterial\b|\bantimicrobial\b|\bantifungal\b|\bantiviral\b|\bbacteri\w*|\bmicrob\w*|\bstaphylococc\w*|\bescherichia\b|\bpseudomonas\b|\bcandida\b|\bbiofilms?\b|\bpathogens?\b|\binfections?\b|\bantibiotics?\b|\bmulti-?drug resistan\w*|\bfung(?:i|al)\b|\bzone of inhibition\b/gi, cs: /\bMIC\b|\bMRSA\b|\bE\. ?coli\b|\bS\. ?aureus\b/g },
  { name: 'Pharmaceutical Technology', re: /\bpharmaceutical technology\b|\bexcipients?\b|\bgranulat\w*|\bdirect compression\b|\bcompressibility\b|\bcoating\b|\bmanufactur\w*|\bstability (?:studies|study|testing)\b|\bquality by design\b|\bspray[- ]dr\w*|\bfreeze[- ]dr\w*|\blyophili\w*|\bscale[- ]up\b|\bparticle size\b|\bzeta potential\b|\bsolid dispersions?\b|\bco-?crystals?\b|\bthermal analysis\b/gi, cs: /\bQbD\b|\bFTIR\b|\bFT-IR\b|\bP?XRD\b|\bSEM\b|\bTEM\b|\bDSC\b|\bTGA\b/g },
  { name: 'Medicinal Chemistry', re: /\bmedicinal chemistry\b|\bsynthes[ie]s\b|\bsynthesi[sz]ed\b|\bderivatives?\b|\bdrug design\b|\bstructure[- ]activity\b|\banalogu?es\b|\bschiff bases?\b|\bheterocycl\w*|\bcomplexes\b|\bmolecular (?:docking|dynamics|modell?ing)\b|\bdocking\b|\bin[- ]silico\b|\bpharmacophore\b|\bvirtual screening\b/gi, cs: /\bSAR\b|\bQSAR\b|\bDFT\b|\bADMET\b/g },
  { name: 'Pharmacokinetics', re: /\bpharmacokinetic\w*|\bhalf[- ]life\b|\bplasma concentrations?\b|\babsorption,? distribution\b|\btoxicokinetic\w*|\bclearance\b/gi, cs: /\bC ?max\b|\bAUC\b|\bADME\b|\bT ?max\b/g },
  { name: 'Pharmacology', re: /\bpharmacolog\w*|\btherapeutic\w*|\btreatment\b|\btherapy\b|\befficacy\b|\bpatients?\b|\bclinical (?:trials?|stud(?:y|ies)|outcomes?)\b|\btoxic\w*|\bsafety (?:evaluation|profile|assessment)\b|\banti-?inflammatory\b|\binflammat\w*|\bimmun\w*|\bcytokines?\b|\banalges\w*|\bnocicept\w*|\banxi\w*|\bdepress\w*|\bepilep\w*|\banticonvulsant\b|\bneuroprotect\w*|\bneur\w*|\bcognit\w*|\bantihypertensive\b|\bantidiabetic\b|\bhypoglyc\w*|\bdiabet\w*|\bhypertens\w*|\bchemotherap\w*|\banticancer\b|\bcancers?\b|\btumou?rs?\b|\bhepatoprotective\b|\bcardioprotective\b|\bnephroprotective\b|\bwound healing\b|\bgastroprotective\b|\banti-?ulcer\b|\bdrug[- ]drug interactions?\b|\bdrug interactions?\b/gi, cs: /\bLD ?50\b|\bIL-\d+|\bTNF-?α|\bTNF\b|\bCNS\b/g },
  { name: 'Pharmacovigilance and Pharmacoeconomics', re: /\bpharmacovigilance\b|\badverse (?:drug )?(?:reactions?|events?)\b|\bpharmacoeconom\w*|\bcost[- ]effective\w*|\bcost[- ]utility\b|\bcost[- ]benefit\b|\beconomic evaluation\b|\bdrug utili[sz]ation\b|\bprescri\w*|\bmedication use\b/gi, cs: /\bADRs?\b/g },
  { name: 'Polymer Sciences', re: /\bpolymer\w*|\bcopolymer\w*|\bbiopolymer\w*|\bchitosan\b|\bcellulose\b|\bpectin\b|\balginate\b|\bcarbopol\b|\bscaffolds?\b|\bcross-?link\w*|\bbiomaterials?\b/gi, cs: /\bPLGA\b|\bPEG\b|\bPVA\b|\bPVP\b|\bHPMC\b/g },
  { name: 'Pharmacogenomics', re: /\bpharmacogen\w*|\bpolymorphisms?\b|\bgenotyp\w*|\bgenetic variants?\b|\ballele\w*|\bgenome-wide\b|\bpersonali[sz]ed medicine\b|\bprecision medicine\b/gi, cs: /\bCYP2[A-Z]\d+|\bSNPs?\b/g },
  { name: 'Ethnopharmacy', re: /\bethnopharm\w*|\bethnobotan\w*|\bethnomedicin\w*|\btraditional (?:medicine|use|uses|healers?|remed\w*)\b|\bfolk medicine\b|\bfolkloric\b|\bindigenous (?:medicine|knowledge)\b|\bunani\b|\bayurved\w*/gi, cs: /\bTCM\b/g },
  { name: 'Genomic Pharmacognosy (Metabonomic Pharmacognosy)', re: /\bpharmacogno\w*|\bmetabonom\w*|\bmetabolom\w*|\bcrude drugs?\b|\bherbal drugs?\b|\bstandardi[sz]ation\b|\bmacroscop\w*|\bpowder microscopy\b|\bDNA barcod\w*|\bfingerprint\w*|\bash values?\b|\bphysicochemical (?:parameters|evaluation)\b/gi },
  { name: 'Bioactive-compound Discovery', re: /\bbioactive\b|\bbioactiv\w*|\bbioassay[- ]guided\b|\bisolat(?:ed|ion) (?:of|from)\b|\blead compounds?\b|\bdrug discovery\b|\bdrug candidates?\b|\bnovel compounds?\b|\bhit compounds?\b|\bscreening of\b/gi },
  { name: 'Nanotechnology', re: /\bnano\w*/gi },
  { name: 'AI associated innovations in pharmacy', re: /\bartificial intelligence\b|\bmachine learning\b|\bdeep learning\b|\bneural networks?\b|\bgenerative (?:AI|models?)\b|\bdrug[- ]target interactions?\b|\bpredictive models?\b|\brandom forest\b|\bsupport vector\b/gi, cs: /\bAI\b|\bANNs?\b|\bCNNs?\b|\bLLMs?\b/g },
  { name: 'Biological Sciences', broad: true, re: /\bbiolog\w*|\bin vivo\b|\bin vitro\b|\bcell lines?\b|\bphysiolog\w*|\bhistolog\w*|\bhistopatholog\w*|\banimals?\b|\brats?\b|\bmice\b|\bplants?\b/gi },
  { name: 'Pharmaceutical Sciences', broad: true, re: /\bpharmac\w*|\bdrugs?\b|\bmedicines?\b|\bmedicinal\b/gi }
];
const SCOPE_NAMES = SCOPE_AREAS.map(a => a.name);
const hits = (a, s) => (s ? (s.match(a.re) || []).length + (a.cs ? (s.match(a.cs) || []).length : 0) : 0);

/** Within the scope: the journal's scope areas the manuscript falls under, read from its title (weighted most), keywords
 *  and abstract, else the first part of its text -> { yes, areas: [name], subjects } */
function scope(title, abstract, keywords, body = '') {
  const kw = (keywords || []).join(', ');
  let scored = SCOPE_AREAS.map(a => ({ name: a.name, score: hits(a, title) * 3 + hits(a, kw) * 2 + hits(a, abstract) }));
  // no abstract or keywords read: the opening of the text (Introduction and Methods) counts at half weight
  if (!abstract && !kw && body) scored = scored.map((x, i) => ({ ...x, score: x.score + Math.floor(hits(SCOPE_AREAS[i], body.slice(0, 15000)) / 2) }));
  scored = scored.filter(x => x.score > 0).sort((a, b) => b.score - a.score);
  // the particular areas first: Biological / Pharmaceutical only for a manuscript under none of them
  const broad = new Set(SCOPE_AREAS.filter(a => a.broad).map(a => a.name));
  if (scored.some(x => !broad.has(x.name))) scored = scored.filter(x => !broad.has(x.name));
  // the clear areas (two or more mentions), or the one area mentioned once
  const areas = (scored.filter(x => x.score >= 2).length ? scored.filter(x => x.score >= 2) : scored.slice(0, 1)).slice(0, 5).map(x => x.name);
  return { yes: areas.length > 0, areas, subjects: areas };
}

/** The scope answer of a sheet: the areas found are shown; within the scope only under one of them */
function scopeAnswer(sc) {
  return ans(sc.yes ? 'yes' : 'no', sc.yes ? `Scope: ${sc.areas.join(', ')}` : `Not under any of the journal's scope areas (${SCOPE_NAMES.join(', ')})`, { areas: sc.areas });
}

/**
 * A sheet filled before the scope areas: its scope read again (from the manuscript text when it is kept, else the title)
 * and, unless the editor changed the answer, set by the areas; the outcome follows. Returns true when it changed.
 */
function upgradeScope(sheet, text = '') {
  if (!sheet?.scope || Array.isArray(sheet.scope.areas)) return false;
  let sc;
  if (text) {
    const t = String(text).replace(/\r\n?/g, '\n');
    const sec = P.findReferenceSection(t);
    const body = sec.found ? sec.body : t;
    const meta = P.extractManuscriptMeta(body);
    sc = scope(sheet.title || meta.title || '', abstractOf(t, headings(t), meta), meta.keywords, body);
  } else {
    sc = scope(sheet.title || '', '', []);
    if (!sc.yes) return false;     // the title alone is not enough to say the manuscript is outside the scope
  }
  const edited = sheet.scope.value !== sheet.scope.auto;
  const a = scopeAnswer(sc);
  sheet.scope = edited ? { ...sheet.scope, evidence: a.evidence, areas: a.areas } : a;
  finish(sheet);
  return true;
}

// ------------------------------------------------------------------ figures: separate files, TIFF, 600 dpi

/** dpi of an image file: TIFF (XResolution), JPEG (JFIF / EXIF density), PNG (pHYs) -> { format, dpi } */
function imageInfo(buf, name = '') {
  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
  // TIFF
  if (b.length > 8 && ((b[0] === 0x49 && b[1] === 0x49) || (b[0] === 0x4d && b[1] === 0x4d))) {
    const le = b[0] === 0x49;
    const u16 = o => (le ? b.readUInt16LE(o) : b.readUInt16BE(o)), u32 = o => (le ? b.readUInt32LE(o) : b.readUInt32BE(o));
    try {
      const ifd = u32(4), n = u16(ifd);
      let x = null, unit = 2;
      for (let i = 0; i < n; i++) {
        const e = ifd + 2 + i * 12, tag = u16(e);
        if (tag === 282) { const off = u32(e + 8); x = u32(off) / (u32(off + 4) || 1); }
        if (tag === 296) unit = u16(e + 8);
      }
      return { format: 'TIFF', dpi: x == null ? null : Math.round(unit === 3 ? x * 2.54 : x) };
    } catch { return { format: 'TIFF', dpi: null }; }
  }
  // PNG
  if (b.length > 24 && b.readUInt32BE(0) === 0x89504e47) {
    const i = b.indexOf('pHYs');
    if (i > 0) { const ppu = b.readUInt32BE(i + 4); return { format: 'PNG', dpi: b[i + 12] === 1 ? Math.round(ppu * 0.0254) : null }; }
    return { format: 'PNG', dpi: null };
  }
  // JPEG
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
    const j = b.indexOf('JFIF');
    if (j > 0 && j < 64) { const unit = b[j + 7], d = b.readUInt16BE(j + 8); return { format: 'JPEG', dpi: unit === 1 ? d : unit === 2 ? Math.round(d * 2.54) : null }; }
    return { format: 'JPEG', dpi: null };
  }
  return { format: (path.extname(name).slice(1) || 'unknown').toUpperCase(), dpi: null };
}

/** Width in pixels of a PNG, JPEG, TIFF, GIF or BMP image, or null */
function pixelWidth(b) {
  try {
    if (b.readUInt32BE(0) === 0x89504e47) return b.readUInt32BE(16);
    if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return b.readUInt16LE(6);
    if (b[0] === 0x42 && b[1] === 0x4d) return Math.abs(b.readInt32LE(18));
    if (b[0] === 0xff && b[1] === 0xd8) {
      for (let i = 2; i < b.length - 9;) {
        if (b[i] !== 0xff) { i++; continue; }
        const m = b[i + 1];
        if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return b.readUInt16BE(i + 7);
        i += 2 + b.readUInt16BE(i + 2);
      }
      return null;
    }
    if ((b[0] === 0x49 && b[1] === 0x49) || (b[0] === 0x4d && b[1] === 0x4d)) {
      const le = b[0] === 0x49, u16 = o => (le ? b.readUInt16LE(o) : b.readUInt16BE(o)), u32 = o => (le ? b.readUInt32LE(o) : b.readUInt32BE(o));
      const ifd = u32(4), n = u16(ifd);
      for (let i = 0; i < n; i++) { const e = ifd + 2 + i * 12; if (u16(e) === 256) return u16(e + 2) === 3 ? u16(e + 8) : u32(e + 8); }
    }
  } catch { /* unreadable */ }
  return null;
}

/**
 * The figures of the manuscript as PJPS asks for them (Instructions for Authors, 29 Nov 2026: one Word file with the
 * figures in it, TIFF or PNG, at least 600 dpi). A Word picture's resolution is its width in pixels over the width it is
 * printed at in the document, whatever the file records. Icons and equations (under 1 inch or 80 px) are left out.
 * -> { checked: true, figures: [{ name, format, dpi }] } for a Word file; { checked: false, reason } otherwise
 */
async function measureFigures(buffer, filename = '') {
  if (!buffer) return { checked: false, reason: 'no file' };
  const word = /\.docx$/i.test(filename) || (buffer[0] === 0x50 && buffer[1] === 0x4b);
  if (!word) return { checked: false, reason: /\.pdf$/i.test(filename) || buffer.slice(0, 4).toString() === '%PDF' ? 'pdf' : 'other' };
  const z = await JSZip.loadAsync(buffer);
  const doc = await z.file('word/document.xml')?.async('string');
  const rels = await z.file('word/_rels/document.xml.rels')?.async('string');
  if (!doc || !rels) return { checked: true, figures: [] };
  const target = {};
  for (const m of rels.matchAll(/<Relationship\b[^>]*>/g)) {
    const id = (m[0].match(/\bId="([^"]+)"/) || [])[1], t = (m[0].match(/\bTarget="([^"]+)"/) || [])[1];
    if (id && t) target[id] = t.replace(/^\/?(?:word\/)?/, '');
  }
  const figures = [], seen = new Set();
  // a picture's printed width in inches: DrawingML (EMU), or an older VML shape ("width:415.5pt")
  const UNIT = { pt: 1 / 72, in: 1, cm: 1 / 2.54, mm: 1 / 25.4, px: 1 / 96 };
  const pictures = [
    ...(doc.match(/<w:drawing\b[^>]*>[\s\S]*?<\/w:drawing>/g) || []).map(d => ({ id: (d.match(/<a:blip\b[^>]*\br:embed="([^"]+)"/) || [])[1], inches: +((d.match(/<wp:extent\b[^>]*\bcx="(\d+)"/) || [])[1] || 0) / 914400 })),
    ...(doc.match(/<w:pict\b[^>]*>[\s\S]*?<\/w:pict>/g) || []).map(d => { const w = d.match(/\bwidth:\s*([\d.]+)\s*(pt|in|cm|mm|px)/); return { id: (d.match(/<v:imagedata\b[^>]*\br:id="([^"]+)"/) || [])[1], inches: w ? +w[1] * UNIT[w[2]] : 0 }; })
  ];
  for (const { id, inches } of pictures) {
    const file = id && target[id] ? z.file(`word/${target[id]}`) : null;
    if (!file || inches < 1 || seen.has(target[id])) continue;
    seen.add(target[id]);
    const b = await file.async('nodebuffer');
    const px = pixelWidth(b);
    if (px != null && px < 80) continue;
    const { format } = imageInfo(b, target[id]);
    figures.push({ name: path.basename(target[id]), format, dpi: px ? Math.round(px / inches) : null });
    if (figures.length >= 60) break;
  }
  return { checked: true, figures };
}

/** Pictures inside the manuscript file itself (Word media, PDF images) */
async function embeddedPictures(buffer, filename) {
  if (!buffer) return 0;
  try {
    if (/\.docx$/i.test(filename) || (buffer[0] === 0x50 && buffer[1] === 0x4b)) {
      const z = await JSZip.loadAsync(buffer);
      return Object.keys(z.files).filter(n => /^word\/media\/.+\.(?:png|jpe?g|gif|bmp|tiff?|emf|wmf)$/i.test(n)).length;
    }
    if (/\.pdf$/i.test(filename) || buffer.slice(0, 4).toString() === '%PDF') return (buffer.toString('latin1').match(/\/Subtype\s*\/Image/g) || []).length;
  } catch { /* unreadable: counted as none */ }
  return 0;
}

// ------------------------------------------------------------------ the sheet

// the published PJPS titles (the same-title check for novelty), read once an hour
let titles = { at: 0, list: [] };
async function pjpsTitles() {
  if (Date.now() - titles.at < 3600000) return titles.list;
  const db = require('../db');
  const rows = await db.all("SELECT title FROM corpus_docs WHERE source_key LIKE 'pjps:%' AND title IS NOT NULL").catch(() => []);
  titles = { at: Date.now(), list: rows.map(r => r.title) };
  return titles.list;
}

/**
 * The sheet of a Full Screening: filled from its text and from what the screening found (Modules 1-5, novelty, the
 * published PJPS version), saved for the editor to correct. -> { id, outcome, outcomeNote, failed, sheet summary }
 */
async function fromScreening(result, { text, userId = null, save = true, figureCheck = null } = {}) {
  const meta = result.meta || {};
  const sheet = await analyse(text, { filename: meta.fileName || '', figureCheck: cleanFigureCheck(figureCheck), manuscriptNo: String(meta.manuscriptCode || '').trim().slice(0, 40), pjpsTitles: await pjpsTitles(), screening: result });
  if (meta.title && meta.title.length > 10) sheet.title = clip(meta.title, 400);
  let id = null;
  if (save && userId) {
    const db = require('../db');
    const row = await db.one('INSERT INTO review_sheets(user_id, ms_no, title, filename, outcome, data) VALUES($1, $2, $3, $4, $5, $6) RETURNING id',
      [userId, sheet.msNo, sheet.title, meta.fileName || null, sheet.outcome, JSON.stringify({ ...sheet, screeningId: result.id || null })]).catch(() => null);
    id = row?.id || null;
  }
  return summaryOf(sheet, id);
}

/** The figure measurements the browser sends with a Full Screening (made by POST /api/extract), kept to what they can hold */
function cleanFigureCheck(fc) {
  if (!fc || typeof fc !== 'object') return null;
  if (!fc.checked) return { checked: false, reason: ['pdf', 'other', 'no file'].includes(fc.reason) ? fc.reason : 'other' };
  const figures = (Array.isArray(fc.figures) ? fc.figures : []).slice(0, 60).map(f => ({ name: String(f?.name || 'figure').slice(0, 80), format: String(f?.format || '').slice(0, 10).toUpperCase(), dpi: Number.isFinite(+f?.dpi) && f?.dpi !== null ? Math.round(+f.dpi) : null }));
  return { checked: true, figures };
}

/** The manuscript text a saved Full Screening Report keeps (its similarity report's text and the reference list), or '' */
function reportText(result) {
  const bodyText = (result?.plagiarism?.document || []).map(d => d.t).join('');
  if (bodyText.split(/\s+/).length < 200) return '';
  return [bodyText, (result.references?.results || []).map(x => x.raw).join('\n')].join('\n');
}

/**
 * A saved report filled before the scope areas (opened from the report or from the review sheets): its sheet's scope
 * read again and saved. result: the Full Screening Report (its reviewSheet summary is replaced) -> true when changed
 */
async function upgradeReport(result, checkId) {
  const rs = result?.reviewSheet;
  if (!rs || rs.error || Array.isArray(rs.scopeAreas)) return false;
  const db = require('../db');
  const row = rs.id ? await db.one('SELECT id, data FROM review_sheets WHERE id = $1', [rs.id]) : null;
  const sheet = row ? (typeof row.data === 'string' ? JSON.parse(row.data) : row.data) : rs.sheet;
  if (!sheet || !upgradeScope(sheet, reportText(result))) return false;
  if (row) await db.query('UPDATE review_sheets SET outcome = $2, data = $3 WHERE id = $1', [row.id, sheet.outcome, JSON.stringify(sheet)]);
  result.reviewSheet = summaryOf(sheet, row ? row.id : null);
  if (result.screening?.lines) result.screening = require('../pipeline').screeningSummary(result);
  await db.query('UPDATE checks SET result = $1 WHERE id = $2', [JSON.stringify(result), checkId]);
  await require('../reportStore').offload(checkId, result);
  return true;
}

/** What the Full Screening Report keeps of its sheet (the whole sheet only when it was not saved) */
function summaryOf(sheet, id = null) {
  const yes = a => a?.value;
  return {
    id, outcome: sheet.outcome, outcomeNote: sheet.outcomeNote, msNo: sheet.msNo,
    scope: yes(sheet.scope), scopeAreas: sheet.scope.areas || [], novelty: yes(sheet.novelty), suitable: yes(sheet.suitable),
    type: { key: sheet.type.key, label: (TYPES.find(t => t.key === sheet.type.key) || {}).label, specify: sheet.type.specify, guideline: (TYPES.find(t => t.key === sheet.type.key) || {}).guideline || (sheet.type.key === 'other' ? sheet.type.otherGuideline : null) || null,
      followed: yes(sheet.type.guideline.followed), checklist: yes(sheet.type.guideline.checklist), flow: yes(sheet.type.guideline.flow) },
    items: ITEMS.map(i => ({ key: i.key, label: i.short, value: yes(sheet.items[i.key]), evidence: sheet.items[i.key]?.evidence || '' })),
    notes: sheet.notes || [],
    sheet: id ? null : sheet
  };
}

const ans = (value, evidence, extra = {}) => ({ value, auto: value, evidence: evidence || null, ...extra });

/**
 * text: the manuscript text; opts: { filename, buffer (the uploaded file, for its pictures), figures: [{ name, buffer }],
 * manuscriptNo, pjpsTitles: [title] (published PJPS articles, for the same-title check) } -> sheet
 */
async function analyse(text, { filename = '', buffer = null, figures = [], figureCheck = null, manuscriptNo = '', pjpsTitles = [], screening = null } = {}) {
  text = String(text || '').replace(/\r\n?/g, '\n');
  const sec = P.findReferenceSection(text);
  const body = sec.found ? sec.body : text;
  const meta = P.extractManuscriptMeta(body);
  const heads = headings(text);
  const has = k => heads.some(h => h.key === k);
  const title = clip(meta.title || filename.replace(/\.[^.]+$/, ''), 400);
  const abstract = abstractOf(text, heads, meta);
  // (a manuscript code given as "PJPS-16692" or "G.P-16692" is its number, as when it is read from the file name)
  const msNo = (manuscriptNo.match(/^(?:G\.?P|PJPS|MS)[-_\s.]*(\d{4,6})$/i) || [])[1] || manuscriptNo || (String(filename).match(/(?:G\.?P|PJPS|MS)[-_\s.]*(\d{4,6})/i) || String(filename).match(/\b(\d{5})\b/) || text.slice(0, 3000).match(/\b(?:MS|Manuscript)\s*(?:No\.?|ID|Number)\s*[:#]?\s*([A-Z]*-?\d{4,6})/i) || [])[1] || '';

  // scope, novelty, suitability
  const sc = scope(title, abstract, meta.keywords, body);
  const samePjps = pjpsTitles.map(t => ({ t, s: titleSimilarity(title, t) })).filter(x => x.s >= 0.85).sort((a, b) => b.s - a.s)[0] || null;
  const own = articleType(title, abstract, body);
  const ai = await aiArticleType(title, abstract, body);
  const type = ai ? { ...ai, specify: ai.key === 'other' ? ai.specify || own.specify || 'Laboratory / other study' : undefined } : own;
  const T = TYPES.find(t => t.key === type.key);

  // reporting guideline: named, its checklist, its flow diagram
  // each type's guideline answers (the editor may change the type: its guideline's answers are ready)
  const checklist = around(text, /\bchecklist\b/i);
  const anyGuide = /\b(?:CONSORT|STROBE|RECORD|CARE|PRISMA(?:-ScR)?|ARRIVE|TREND|SPIRIT|STARD|TRIPOD|SQUIRE|COREQ|CHEERS|STREGA|MOOSE)\b/;
  const flow = around(text, /\bflow[- ]?(?:diagram|chart)\b|\b(?:PRISMA|CONSORT) (?:flow|diagram)\b|\bparticipant flow\b|\bstudy selection (?:process|flow)\b/i);
  // the "Others" type: the guideline PJPS's Instructions for Authors name for its design (diagnostic accuracy, qualitative,
  // economic evaluation, genetic association), written in the form's "Others (Specify if applicable)" box
  const otherGuide = type.key === 'other' ? OTHER_GUIDES.find(g => g.design.test(`${title}\n${abstract}`)) || null : null;
  const guidelineFor = key => {
    const t = TYPES.find(x => x.key === key);
    const name = key === 'other' ? otherGuide?.name : t?.guideline;
    const gre = key === 'other' ? otherGuide?.re : GUIDELINE_RE[key] || null;
    if (!name || !gre) return { followed: ans(null, 'No reporting guideline applies to this article type'), checklist: ans(null, null), flow: ans(null, null) };
    const named = around(body, gre);
    const own = checklist && (gre.test(checklist) || anyGuide.test(checklist)) ? checklist
      : /\b(?:supplementary|appendix|additional file)[^.\n]{0,80}checklist|checklist[^.\n]{0,80}(?:supplementary|appendix|additional file)/i.test(text) ? checklist : null;
    return {
      followed: ans(named ? 'yes' : 'no', named || `${name} is not named in the manuscript`),
      checklist: ans(own ? 'yes' : 'no', own || `No ${name} checklist is mentioned`),
      flow: ans(flow ? 'yes' : 'no', flow || 'No flow diagram is mentioned')
    };
  };
  const guidelines = Object.fromEntries(TYPES.map(t => [t.key, guidelineFor(t.key)]));
  const guideline = guidelines[type.key];

  // Authors' Instructions
  const absWords = words(abstract);
  const parts = ABSTRACT_PARTS.filter(([, re]) => re.test(abstract)).map(([n]) => n);
  const missingParts = ABSTRACT_PARTS.map(([n]) => n).filter(n => !parts.includes(n));
  const absOk = abstract && missingParts.length === 0 && absWords <= 300;
  const items = {};
  items.abstract = ans(!abstract ? 'no' : absOk ? 'yes' : 'no', !abstract ? 'No abstract was found' : `${absWords} words including the headings; ${parts.length ? `headings found: ${parts.join(', ')}` : 'not structured (no headings)'}${missingParts.length && parts.length ? `; missing: ${missingParts.join(', ')}` : ''}${absWords > 300 ? '; over the 300-word limit' : ''}`, { words: absWords, parts, missing: missingParts });
  const hd = k => heads.find(h => h.key === k);
  items.introduction = ans(has('introduction') ? 'yes' : 'no', has('introduction') ? `Heading “${hd('introduction').line}”` : 'No Introduction heading was found');
  // a case report is written as "Case presentation" and a narrative review by topic: neither has Materials and Methods or
  // Results headings to ask for (report 602, a case report, was returned for both; 598 and 592, narrative reviews)
  const caseReport = type.key === 'case-report';
  const narrative = type.key === 'other' && /\breview\b/i.test(type.specify || '') && !/\bsystematic\b|\bscoping\b|\bmeta-analys/i.test(type.specify || '');
  const casePart = caseReport ? (text.match(/^\s*(?:\d+\.?\s*)?(case (?:presentation|report|description|history|details)|clinical (?:presentation|case))\s*:?\s*$/im) || [])[1] : null;
  items.methods = has('methods') ? ans('yes', `Heading “${hd('methods').line}”`)
    : caseReport ? ans(casePart ? 'yes' : 'no', casePart ? `Case report: heading “${casePart}”` : 'Case report: no Case presentation heading was found')
    : narrative ? ans('na', 'Narrative review: no Materials and Methods section is expected')
    : ans('no', 'No Materials and Methods heading was found');
  // a review of published studies, and a study on cells only, has no participants or animals of its own: its ethical
  // approval does not apply, however often it speaks of patients or mice (reports 621 and 613, 24 Dec 2026: their
  // "Ethical approval: Not applicable" was answered "no")
  const ta = `${title}\n${abstract}`;
  // a cell study on primary cells taken from animals or patients still needs their approval (galley 74, report 631: "In vitro /
  // cell culture study" of neurons from Sprague Dawley rats, "approved by the Institutional Animal Care and Use Committee
  // (2012-0031)", answered N/A)
  const ownSubjects = /\b(?:rats|mice|rabbits|animals|pups|embryos|patients|donors|volunteers)\b[^.\n]{0,40}\b(?:were|was)\s+(?:provided|purchased|obtained|housed|maintained|kept|bred|sacrificed|euthanized|euthanised|anaesthetized|anesthetized|killed|decapitated|recruited|enrolled)\b|\b(?:Sprague[- ]Dawley|Wistar|BALB\/c|C57BL|Kunming|ICR mice)\b|\b(?:animal|experimental) procedures were\b|\binstitutional animal care\b|\bIACUC\b|\banimal (?:ethics|care|welfare) (?:and use )?committee\b|\binformed consent was obtained\b/i.test(body.slice(0, 60000));
  const noSubjects = ['systematic-review', 'scoping-review'].includes(type.key) || /\breview\b/i.test(type.specify || '')
    || (/\bin vitro\b|\bcell[- ]lines?\b|\bin silico\b|\bcomputational\b/i.test(type.specify || '') && !ownSubjects)
    // a laboratory study whose title and abstract speak of cells and of no patients or animals
    || (type.key === 'other' && /\bin vitro\b|\bcell[- ]lines?\b|\bcells\b/i.test(ta) && !/\b(?:rats?|mice|mouse|rabbits?|zebrafish|in vivo|xenograft|animals?|patients|participants|volunteers|subjects)\b/i.test(ta) && !ownSubjects)
    // an analysis of a public, anonymised database ("FAERS", "SEER", "GEO") whose authors say approval does not apply (report 573)
    || (/\b(?:FAERS|VAERS|VigiBase|EudraVigilance|JADER|SEER|NHANES|MIMIC|TCGA|GEO|UK Biobank|public(?:ly available)? databases?)\b/.test(ta) && /\bethic\w*[^.]{0,40}?\b(?:not applicable|not required|exempt)\b/i.test(text));
  const human = !noSubjects && (T.human || (/\bpatients?\b|\bparticipants?\b|\bvolunteers?\b|\bsubjects were\b|\binformed consent\b/i.test(body.slice(0, 60000)) && type.key !== 'animal' && !/\bin vitro\b/i.test(title)));
  const animal = !noSubjects && (T.animal || /\b(?:rats|mice|rabbits|animals were)\b/i.test(body.slice(0, 60000)));
  // trial registration: a registry number in the text makes it a registered clinical study whatever the article type
  const REGISTRY = /\b(?:NCT\s?\d{8}|ISRCTN\d{6,}|ChiCTR[-\w]{6,}|CTRI\/\d{4}\/\d{2,3}\/\d+|IRCT\w{8,}|ACTRN\d{10,}|PACTR\d{10,}|DRKS\d{6,}|jRCT\w{6,}|UMIN\d{6,}|KCT\d{6,}|TCTR\d{6,}|SLCTR\/\d{4}\/\d+)\b/i;
  const regId = (text.match(REGISTRY) || [])[0] || null;
  // a retrospective study of records is not registered in advance (report 610: "a single-center, retrospective,
  // non-randomized controlled interventional study" was asked for its trial registration); a registration it names is still read
  // (nor an observational or quality-improvement study: "an observational study with a pre- and post-intervention design" - report 579)
  const retrospective = /\bretrospective(?:ly)?\b|\bobservational (?:study|design|cohort)\b|\bquality improvement\b/i.test(ta) && !/\bprospective(?:ly)?\b|\brandomi[sz]ed\b|\bquasi-experimental\b/i.test(ta);
  const clinical = (!!T.clinical && !retrospective) || !!regId || /\b(?:the|this) (?:clinical )?trial was registered\b|\bclinical trial registration\b/i.test(text);
  const DATE = /\b(?:\d{1,2}(?:st|nd|rd|th)?[\s/.-](?:\d{1,2}|jan\w*|feb\w*|mar\w*|apr\w*|may|jun\w*|jul\w*|aug\w*|sep\w*|oct\w*|nov\w*|dec\w*)[\s/.,-]+\d{2,4}|(?:jan\w*|feb\w*|mar\w*|apr\w*|may|jun\w*|jul\w*|aug\w*|sep\w*|oct\w*|nov\w*|dec\w*)\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4}|\d{4}[-/.]\d{1,2}[-/.]\d{1,2})\b/i;
  // the sentences about the registration: the one with the number and the date is the evidence ("registered ... on
  // April 07, 2023, under the registration number NCT05804071"), else the one with the number, else the first
  const regs = allAround(text, new RegExp(`${REGISTRY.source}|\\b(?:trial|study) (?:was )?registered\\b|\\bregistration (?:no|number|date)\\b|\\bregistered (?:at|with|in|on)\\b`, 'i'));
  const regNear = s => { const at = text.indexOf(s.replace(/…$/, '').slice(0, 40)); return at >= 0 ? text.slice(at, at + s.length + 160) : s; };
  const reg = regs.find(s => REGISTRY.test(s) && DATE.test(regNear(s))) || regs.find(s => REGISTRY.test(s)) || regs[0] || null;
  const regDateM = reg ? regNear(reg).match(DATE) : null;
  const regLabel = [regId ? `Registration number ${regId.replace(/\s+/g, '')}` : null, regDateM ? `registered ${regDateM[0]}` : null].filter(Boolean).join(', ');
  items.registration = clinical
    ? ans(reg && regId && regDateM ? 'yes' : 'no', reg ? `${regLabel ? `${regLabel}: ` : ''}“${reg}”${regId ? '' : ' (no registration number found)'}${regDateM ? '' : ' (no registration date found)'}` : 'Clinical study: no trial registration number was found')
    : ans('na', 'Not a clinical trial: registration does not apply');
  const ETH = /\bethic(?:s|al)(?: review)? (?:committee|board|approval|clearance)\b|\binstitutional (?:review board|animal care|ethics)\b|\bIRB\b|\bIACUC\b|\bapproval (?:no|number|ref|code)\b|\bethical (?:approval|permission)\b|\bERC\b|\bbioethic\w* committee\b|\bwas (?:granted|given) (?:ethical )?approval\b|\bapproved by the\b[^.\n]{0,80}\b(?:committee|board)\b/i;
  // an approval number: a reference code with a digit beside the approval ("YXLL-KY-2023(006)", "No. 45/IRB/2024")
  const APPROVAL_NO = /\b(?:(?:[Nn]o\.?|[Nn]umber|[Rr]ef(?:erence)?\.?|[Cc]ode|ID)\s*[:#.]?\s*)+([A-Z0-9][\w/().-]*\d[\w/().-]*)|\(([A-Z][A-Z0-9]*[-/][\w/().-]*\d[\w/()-]*)\)|\b([A-Z]{2,}[-/][\w/-]*\d{2,}[\w/()-]*)/;
  const withHeading = s => {
    // a heading alone ("Ethical approval"): the statement under it is the evidence
    if (s.length >= 40) return s;
    const at = text.indexOf(s);
    const next = at >= 0 ? text.slice(at + s.length).replace(/^[\s:.]+/, '') : '';
    // its first sentence, over the line breaks of a PDF
    const end = next.search(SENTENCE_END);
    return next ? clip(`${s}: ${end >= 0 ? next.slice(0, end + 1) : next.slice(0, 240)}`, 240) : s;
  };
  // whole sentences (up to 400 characters): the approval number is often at their end
  const eths = allAround(text, ETH, 400).map(withHeading).filter(s => !/\bnot applicable\b|\bnot required\b|\bN\/A\b/i.test(s) || human || animal);
  const approvalNo = s => {
    const m = s.match(APPROVAL_NO);
    let v = m && (m[1] || m[2] || m[3]);
    if (!v || REGISTRY.test(v) || /^(?:19|20)\d{2}$/.test(v)) return null;
    v = v.replace(/[.,;]+$/, '');
    // the closing bracket of the sentence, not of the number ("(Ref. No. GCUF/ERC/408)")
    while (v.endsWith(')') && (v.match(/\)/g) || []).length > (v.match(/\(/g) || []).length) v = v.slice(0, -1);
    return v;
  };
  const eth = eths.find(s => !/\bnot applicable\b|\bnot required\b/i.test(s) && approvalNo(s)) || eths.find(s => !/\bnot applicable\b|\bnot required\b/i.test(s)) || eths[0] || null;
  const ethNo = eth ? approvalNo(eth) : null;
  // the journal's template left in place of the statement ("Ethical approval: Statement required with ethical approval
  // committee name and ethical approval number." - report 596, answered "yes"): the authors must write it, or say it
  // does not apply
  const PLACEHOLDER = /\bstatement (?:is )?required\b|\bto be (?:added|provided|inserted|completed)\b|\[(?:insert|add|enter)\b|\bX{3,}\b|\bapproval number here\b/i;
  const ethTemplate = allAround(text, ETH, 400).map(withHeading).find(s => PLACEHOLDER.test(s));
  items.ethics = ethTemplate
    ? ans('no', `The template text is still in the manuscript: “${ethTemplate}” - write the ethics statement (committee and approval number), or state that it does not apply`)
    : human || animal
    ? ans(eth && !/\bnot applicable\b|\bnot required\b/i.test(eth) ? 'yes' : 'no', eth ? `${ethNo ? `Approval number ${ethNo}: ` : ''}“${eth}”${ethNo || /\bnot applicable\b|\bnot required\b/i.test(eth) ? '' : ' (no approval number found)'}` : `${animal && !human ? 'Animal' : 'Human'} study: no ethical approval statement was found`)
    : ans('na', 'No human participants or animals: ethical approval does not apply');
  const res = hd('results');
  const combined = res && /discussion/i.test(res.heading);
  items.results = !res && (caseReport || narrative) ? ans('na', caseReport ? 'Case report: the case presentation takes the place of Results' : 'Narrative review: no Results section is expected')
    : ans(res && !combined ? 'yes' : 'no', !res ? 'No Results heading was found' : combined ? `“${res.line}” – Results and Discussion are combined` : `Heading “${res.line}”`);
  items.discussion = narrative && !has('discussion') && !combined ? ans('na', 'Narrative review: the topics discussed take the place of a Discussion section') : ans(has('discussion') && !combined ? 'yes' : 'no', combined ? `“${res.line}” – no separate Discussion heading` : has('discussion') ? `Heading “${hd('discussion').line}”` : 'No Discussion heading was found');

  // references: PJPS format (Module 2's rules) and in-text citations matching the list (Module 3)
  let refNote = 'No reference list was found', refOk = false, refScore = null;
  if (sec.found && sec.references) {
    const entries = P.splitReferences(sec.references).entries.filter(P.looksLikeReference);
    const refs = entries.map((e, i) => P.parseReferenceEntry(e, i + 1));
    if (refs.length) {
      const cp = require('../checks/compliance').checkCompliance(refs, { records: [], body, nlm: [] });
      const ct = require('../checks/citation').checkCitations(body, refs);
      refScore = cp.summary.score;
      const miss = ct.summary?.missing || 0, unc = ct.summary?.uncited || 0;
      refOk = refScore >= 80 && miss <= 2 && unc <= 3;
      refNote = `${refs.length} references: ${refScore}% in PJPS format (${cp.summary.nonCompliant} to fix); in the text ${miss} citation(s) missing from the list, ${unc} reference(s) never cited`;
    }
  }
  // in the Full Screening: Module 2's compliance with every reference looked up in the databases, Module 3's citation
  // matching and Module 1's verdicts (references not found or retracted) are more accurate than the rules alone
  const S = screening || {};
  if (S.compliance?.summary) {
    const cp = S.compliance.summary, ct = S.citations?.summary || null, rf = S.references?.summary || {};
    const miss = ct?.missing || 0, unc = ct?.uncited || 0;
    refScore = cp.score;
    refOk = cp.score >= 80 && miss <= 2 && unc <= 3 && !(rf.suspicious >= 3) && !rf.retracted;
    refNote = `${cp.total ?? rf.total ?? '?'} references: ${cp.score}% in PJPS format (${cp.nonCompliant} to fix${cp.inTextIssues ? `, ${cp.inTextIssues} in-text problem(s)` : ''})${ct ? `; in the text ${miss} citation(s) missing from the list, ${unc} reference(s) never cited` : ''}${rf.suspicious ? `; ${rf.suspicious} not found in any database` : ''}${rf.retracted ? `; ${rf.retracted} retracted` : ''} (Full Screening, Modules 1-3)`;
  }
  items.references = ans(refOk ? 'yes' : 'no', refNote, { score: refScore });

  // figures (in the Full Screening, Module 5 counted the pictures of the uploaded file)
  const embedded = S.images?.summary ? (S.images.summary.images || S.images.summary.panels || 0) : await embeddedPictures(buffer, filename);
  const figInfo = figures.map(f => ({ name: f.name, ...imageInfo(f.buffer, f.name) }));
  const cited = (body.match(/\bFig(?:ure)?s?\.?\s*\d/gi) || []).length;
  // PJPS's Instructions for Authors (29 Nov 2026): one Word file with the figures in it, TIFF or PNG, at least 600 dpi.
  // Until then the sheet asked for separate TIFF files, as the form's old wording does, and said no to nearly every
  // manuscript. Separate files the editor adds are checked the same way; 570 dpi allows for rounding of the printed size
  const fine = f => (f.format === 'TIFF' || f.format === 'PNG') && f.dpi != null && f.dpi >= 570;
  const named = f => `${f.name} (${f.format}${f.dpi ? `, ${f.dpi} dpi` : ', resolution not recorded'})`;
  const fc = figureCheck || (buffer ? await measureFigures(buffer, filename).catch(() => null) : null);
  let figVal, figNote;
  if (figInfo.length) {
    const bad = figInfo.filter(f => !fine(f));
    figVal = bad.length ? 'no' : 'yes';
    figNote = `${figInfo.length} figure file(s): ${figInfo.map(named).join('; ')}${bad.length ? ` – ${bad.length} not TIFF / PNG at 600 dpi` : ''}`;
  } else if (fc?.checked && fc.figures.length) {
    const bad = fc.figures.filter(f => !fine(f));
    figVal = bad.length ? 'no' : 'yes';
    figNote = `${fc.figures.length} figure(s) in the Word file, ${fc.figures.length - bad.length} of them TIFF / PNG at 600 dpi or more${bad.length ? `; to replace: ${bad.slice(0, 8).map(named).join(', ')}${bad.length > 8 ? ` and ${bad.length - 8} more` : ''}` : ''}`;
  } else if (embedded || cited) {
    if (fc?.checked) { figVal = 'no'; figNote = `${cited} figure citation(s) in the text but no picture in the Word file (a chart drawn in Word, or the figures left out): PJPS asks for the figures in the file as TIFF / PNG at 600 dpi`; }
    else if (fc?.reason === 'pdf') { figVal = 'no'; figNote = 'The manuscript is a PDF: PJPS asks for one Word file with the figures in it (TIFF / PNG, at least 600 dpi), so their format and resolution could not be checked'; }
    else { figVal = null; figNote = `${embedded ? `${embedded} picture(s) in the manuscript` : `${cited} figure citation(s) in the text`}; their format and resolution could not be checked without the Word file`; }
  } else { figVal = 'na'; figNote = 'The manuscript has no figures'; }
  items.figures = ans(figVal, figNote, { files: figInfo, embedded, ...(fc?.checked ? { inFile: fc.figures } : {}) });

  // the Instructions for Authors the journal's form has no box for (pjps.pk, 29 Nov 2026): listed for the editor in the
  // comments; they do not change the outcome
  const notes = [];
  const kw = meta.keywords || [];
  if (kw.length < 3 || kw.length > 5) notes.push(`Keywords: ${kw.length ? `${kw.length} given` : 'none found'} (3 to 5 MeSH keywords are required)`);
  const review = ['systematic-review', 'scoping-review'].includes(type.key) || /review/i.test(type.specify || '');
  const limit = type.key === 'case-report' ? 2000 : review ? 12000 : 8000;
  const length = Math.max(0, words(body) - absWords);
  // tables and figure captions are in the count: 10 % over the limit before it is noted
  if (length > limit * 1.1) notes.push(`Length: about ${length.toLocaleString('en-US')} words without the abstract and references (at most ${limit.toLocaleString('en-US')} for ${type.key === 'case-report' ? 'a case report' : review ? 'a review article' : 'an original research article'})`);
  const END = [
    ['Conclusion', () => has('conclusion')],
    ['Authors’ Contributions', () => /\bauthors?[’'`]?s?[’'`]? contributions?\b|\bcontributions? of (?:the )?authors\b|\bCRediT\b/i.test(body)],
    ['Funding', () => /^\s*(?:\d+\.?\s*)?(?:funding|financial support)\b|\b(?:there was|received) no (?:specific )?funding\b|\bfunded by\b/im.test(body)],
    ['Data Availability Statement', () => /\bdata (?:availability|sharing) statement\b|\bavailability of data\b|\bdata availability\b/i.test(body)],
    ['Consent to Publication', () => /\bconsent (?:to|for) publication\b/i.test(body)],
    ['Conflict of Interest', () => /\bconflicts? of interests?\b|\bcompeting interests?\b/i.test(body)]
  ];
  const lacking = END.filter(([, found]) => !found()).map(([n]) => n);
  if (lacking.length) notes.push(`Sections the Instructions for Authors require, not found: ${lacking.join(', ')}`);

  const scopeAns = scopeAnswer(sc);
  // novelty: an already published PJPS article (the similarity report's full-text match in the Full Screening, else the
  // same title), then the Full Screening's novelty assessment against the literature
  const pub = S.publishedOnPjps || null, nv = S.novelty && !S.novelty.error && !S.novelty.pending ? S.novelty.summary : null;
  const novelty = pub
    ? ans('no', `Already published on the PJPS website (${pub.where || 'pjps.pk'}): “${clip(pub.title, 140)}”${pub.percent != null ? `; ${pub.percent}% of the text matches it` : ''}`)
    : samePjps ? ans('no', `A PJPS article with the same title is already published: “${clip(samePjps.t, 140)}”`)
    : nv ? ans(nv.band === 'low' ? 'no' : 'yes', `Novelty ${nv.score}/100 (${nv.band}); ${nv.closeRecent} close work(s) in the last 5 years (Full Screening novelty assessment)${nv.band === 'low' ? ' – close to work already published' : ''}`)
    : ans('yes', `No published PJPS article has the same title (${pjpsTitles.length.toLocaleString('en-US')} compared). Run the Full Screening for the novelty assessment against the literature.`);
  const sheet = {
    version: 1, createdAt: new Date().toISOString(), filename, msNo, title,
    scope: scopeAns, novelty,
    type: { key: type.key, auto: type.key, specify: otherGuide?.kind || type.specify || '', otherGuideline: otherGuide?.name || null, evidence: type.evidence, guideline },
    guidelines,
    items,
    notes,
    // what the sheet's own Novelty & Outlook assessment searches with (a sheet without a Full Screening)
    noveltyMeta: { abstract: clip(abstract || '', 4000), keywords: (meta.keywords || []).slice(0, 10) }
  };
  sheet.suitable = ans(null, null);
  return finish(sheet);
}

/** Suitable and the outcome follow the answers (after the editor's changes too) */
function finish(sheet) {
  // an answer that could not be read (figures without the Word file) is left to the editor, not counted against the manuscript
  const need = ITEMS.map(i => sheet.items[i.key]).filter(a => a && a.value !== 'na' && a.value != null);
  const failed = ITEMS.filter(i => sheet.items[i.key] && sheet.items[i.key].value === 'no').map(i => i.short);
  const scopeOk = sheet.scope.value === 'yes';
  const autoSuitable = scopeOk && sheet.novelty.value !== 'no' ? 'yes' : 'no';
  if (!sheet.suitable || sheet.suitable.auto === sheet.suitable.value || sheet.suitable.value == null) sheet.suitable = { ...sheet.suitable, value: autoSuitable, auto: autoSuitable, evidence: autoSuitable === 'yes' ? 'Within the scope and no same-title PJPS article' : !scopeOk ? 'Outside the scope of PJPS' : noveltyReason(sheet.novelty) };
  const peer = scopeOk && sheet.novelty.value !== 'no' && sheet.suitable.value === 'yes' && need.every(a => a.value === 'yes');
  sheet.outcome = scopeOk && sheet.suitable.value === 'yes' ? (peer ? 'peer-review' : 'resubmit') : 'reject';
  sheet.outcomeNote = sheet.outcome === 'peer-review' ? 'All checks are met: the article can be processed for peer review.'
    : sheet.outcome === 'resubmit' ? `Within the scope; to correct before peer review: ${failed.join('; ') || 'the reporting guideline items'}.`
    : rejectNote(sheet);
  return sheet;
}

/** The sheet's own Novelty & Outlook assessment (a sheet without a Full Screening): kept with the sheet, and the
 *  "Possesses Novelty" answer taken from its score while it is still the same-title answer and not changed by the editor */
function applyNovelty(sheet, nv) {
  const s = JSON.parse(JSON.stringify(sheet));
  s.noveltyReport = nv;
  const a = s.novelty, sum = nv && !nv.error ? nv.summary : null;
  if (sum && a && a.value === a.auto && /^No published PJPS article has the same title/.test(a.evidence || '')) {
    const v = sum.band === 'low' ? 'no' : 'yes';
    s.novelty = { ...a, value: v, auto: v, evidence: `Novelty ${sum.score}/100 (${sum.band}); ${sum.closeRecent} close work(s) in the last 5 years (Novelty & Outlook assessment)${sum.band === 'low' ? ' – close to work already published' : ''}` };
  }
  return finish(s);
}

/** Why the novelty answer is no: an already published PJPS article, the novelty score, or the editor's answer */
function noveltyReason(nv) {
  if (nv.value !== nv.auto) return 'Novelty not accepted by the editor';
  const ev = nv.evidence || '', score = ev.match(/^Novelty (\d+)\/100/);
  return score ? `Low novelty score (${score[1]}/100) in the ${/Novelty & Outlook/.test(ev) ? 'Novelty & Outlook' : 'Full Screening novelty'} assessment` : /^(Already published|A PJPS article with the same title)/.test(ev) ? 'Already published in PJPS' : 'Novelty not accepted';
}

/** The reject outcome with its actual reason: outside the scope, or within the scope but not suitable (and why) */
function rejectNote(sheet) {
  if (sheet.scope.value !== 'yes') return 'Not under any of the journal’s scope areas.';
  const areas = sheet.scope.areas?.length ? `Scope: ${sheet.scope.areas.join(', ')}. ` : '';
  const why = sheet.suitable.value === sheet.suitable.auto ? sheet.suitable.evidence : 'marked not suitable by the editor';
  return `${areas}Not suitable because: ${why ? why.charAt(0).toLowerCase() + why.slice(1) : 'see the answers above'}.`;
}

/** The outcome as the editor reads it: a reject is either outside the scope, or within the scope but not suitable */
const OUTCOMES = {
  'peer-review': 'The article can be processed for Peer Review',
  resubmit: 'Lies in the Scope but requires resubmission after correction as per PJPS Author’s Guidelines',
  'out-of-scope': 'Outside the scope of PJPS',
  'not-suitable': 'Within the scope but not suitable for PJPS'
};
const decision = (outcome, scope) => (outcome === 'reject' ? (scope === 'yes' ? 'not-suitable' : 'out-of-scope') : outcome);

/** A report's sheet summary filled before the two reject decisions: its note in the current wording (in memory) */
function refreshSummary(rs) {
  if (!rs || rs.error || rs.outcome !== 'reject' || !rs.outcomeNote) return rs;
  const m = rs.outcomeNote.match(/^Within the scope(?: \(([^)]*)\))?; not suitable for PJPS: (.*?)\.?$/);
  if (m) rs.outcomeNote = `${m[1] ? `Scope: ${m[1]}. ` : ''}Not suitable because: ${m[2]}.`;
  else if (/^Outside the scope of PJPS: /.test(rs.outcomeNote)) rs.outcomeNote = 'Not under any of the journal’s scope areas.';
  return rs;
}

/** The editor's changes: { scope, novelty, suitable, typeKey, specify, guideline: { followed, checklist, flow }, items: { key: value }, msNo, title, comments } */
function applyEdits(sheet, e = {}) {
  const s = JSON.parse(JSON.stringify(sheet));
  const v = x => (['yes', 'no', 'na', null].includes(x) ? x : undefined);
  for (const k of ['scope', 'novelty', 'suitable']) if (v(e[k]) !== undefined) s[k].value = e[k];
  if (e.typeKey && TYPES.some(t => t.key === e.typeKey) && e.typeKey !== s.type.key) {
    s.type.key = e.typeKey;
    if (s.guidelines?.[e.typeKey]) s.type.guideline = JSON.parse(JSON.stringify(s.guidelines[e.typeKey]));
  }
  if (e.specify !== undefined) s.type.specify = String(e.specify).slice(0, 120);
  for (const k of ['followed', 'checklist', 'flow']) if (v(e.guideline?.[k]) !== undefined) s.type.guideline[k].value = e.guideline[k];
  for (const i of ITEMS) if (v(e.items?.[i.key]) !== undefined) s.items[i.key].value = e.items[i.key];
  if (e.msNo !== undefined) s.msNo = String(e.msNo).slice(0, 40);
  if (e.title !== undefined) s.title = String(e.title).slice(0, 400);
  if (e.comments !== undefined) s.comments = String(e.comments).slice(0, 4000);
  return finish(s);
}

// ------------------------------------------------------------------ the Word form

const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const RUN = (t, bold = true) => `<w:r><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman"/>${bold ? '<w:b/>' : ''}<w:sz w:val="18"/><w:szCs w:val="18"/></w:rPr><w:t xml:space="preserve">${esc(t)}</w:t></w:r>`;
const TICK = '✓';

/** A cell's text replaced (its paragraph and cell properties kept) */
function setCell(cell, text, { bold = true, center = true } = {}) {
  return cell.replace(/(<w:p\b[^>]*>)([\s\S]*?)(<\/w:p>)/, (m, open, inner, close) => {
    const ppr = (inner.match(/<w:pPr>[\s\S]*?<\/w:pPr>/) || [''])[0];
    const p = center && !/<w:jc /.test(ppr) ? (ppr ? ppr.replace('<w:pPr>', '<w:pPr><w:jc w:val="center"/>') : '<w:pPr><w:jc w:val="center"/></w:pPr>') : ppr;
    return `${open}${p}${text ? RUN(text, bold) : ''}${close}`;
  });
}
function mapRows(table, fn) {
  let r = -1;
  return table.replace(/<w:tr[ >][\s\S]*?<\/w:tr>/g, row => {
    r++;
    let c = -1;
    const cells = [];
    row.replace(/<w:tc>[\s\S]*?<\/w:tc>/g, x => { cells.push(x); return x; });
    const out = fn(r, cells.slice()) || cells;
    return row.replace(/<w:tc>[\s\S]*?<\/w:tc>/g, () => out[++c]);
  });
}

/** The filled journal form (.docx) */
async function toDocx(sheet) {
  const z = await JSZip.loadAsync(fs.readFileSync(TEMPLATE));
  let x = await z.file('word/document.xml').async('string');
  // MS No and the title (the template's example title is replaced)
  x = x.replace('<w:t>__________</w:t>', `<w:t xml:space="preserve">${esc(sheet.msNo || '__________')}</w:t>`);
  const paras = x.match(/<w:p\b[^>]*>[\s\S]*?<\/w:p>/g) || [];
  const tp = paras.find(p => /GC-MS Analysis/.test(p));
  if (tp) {
    const ppr = (tp.match(/<w:pPr>[\s\S]*?<\/w:pPr>/) || [''])[0];
    x = x.replace(tp, `${tp.match(/^<w:p\b[^>]*>/)[0]}${ppr}${RUN(sheet.title || '')}</w:p>`);
  }
  const tables = x.match(/<w:tbl>[\s\S]*?<\/w:tbl>/g) || [];
  const mark = (cells, i, on) => { if (on) cells[i] = setCell(cells[i], TICK); else cells[i] = setCell(cells[i], ''); };
  // 1: within the scope / novelty / suitable
  if (tables[0]) x = x.replace(tables[0], mapRows(tables[0], (r, cells) => {
    if (r === 1 || r === 2) {
      const want = r === 1 ? 'yes' : 'no';
      [sheet.scope, sheet.novelty, sheet.suitable].forEach((a, k) => mark(cells, k * 2 + 1, a?.value === want));
    }
    return cells;
  }));
  // 2: article type and its guideline (rows in pairs: Yes / No; "Others" has a blank row between)
  if (tables[1]) x = x.replace(tables[1], mapRows(tables[1], (r, cells) => {
    if (r < 2) return cells;
    const pair = r >= 18 ? 8 : Math.floor((r - 2) / 2);
    const yesRow = r >= 18 ? r === 18 : (r - 2) % 2 === 0;
    const t = TYPES[pair];
    if (!t || !cells[2]) return cells;
    const isType = sheet.type.key === t.key;
    if (r === 19) return cells;
    mark(cells, 2, yesRow ? isType : !isType);
    if (yesRow) {
      const g = sheet.type.guideline;
      for (const [k, col] of [['followed', 4], ['checklist', 6], ['flow', 8]]) {
        const v = isType ? g[k]?.value : null;
        mark(cells, col, v === 'yes');
        mark(cells, col + 1, v === 'no');
      }
      if (t.key === 'other') {
        if (isType && sheet.type.specify) cells[0] = cells[0].replace(/____________/, esc(sheet.type.specify));
        // no reporting guideline applies to the other article types: said, not left blank
        if (isType && cells[3]) cells[3] = cells[3].replace(/_{4,}/, esc(sheet.type.otherGuideline || 'Not applicable'));
      }
    }
    return cells;
  }));
  // 3: Authors' Instructions (Yes / No; not applicable written in the Yes column)
  if (tables[2]) x = x.replace(tables[2], mapRows(tables[2], (r, cells) => {
    const it = ITEMS[r - 1];
    if (!it) return cells;
    const v = sheet.items[it.key]?.value;
    cells[1] = setCell(cells[1], v === 'yes' ? TICK : v === 'na' ? 'N/A' : '');
    cells[2] = setCell(cells[2], v === 'no' ? TICK : '');
    return cells;
  }));
  // 4: the outcome
  if (tables[3]) x = x.replace(tables[3], mapRows(tables[3], (r, cells) => {
    if (cells[1]) cells[1] = setCell(cells[1], (r === 0 && sheet.outcome === 'peer-review') || (r === 1 && sheet.outcome === 'resubmit') ? TICK : '');
    return cells;
  }));
  // the editor's comments and what to correct, after the outcome
  const notes = [sheet.scope?.areas?.length ? `Scope: ${sheet.scope.areas.join(', ')}` : null, sheet.outcome === 'reject' ? `${OUTCOMES[decision('reject', sheet.scope?.value)]}: ${sheet.outcomeNote.replace(/^Scope: [^.]*\. /, '')}` : null, sheet.comments || null,
    ...ITEMS.filter(i => sheet.items[i.key]?.value === 'no').map(i => `${i.short}: ${sheet.items[i.key].evidence || ''}`), ...(sheet.notes || [])].filter(Boolean);
  if (notes.length) {
    const para = t => `<w:p><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr>${RUN(t, false)}</w:p>`;
    const block = `<w:p/>${para('Comments:').replace(RUN('Comments:', false), RUN('Comments:'))}${notes.map(n => para(`• ${n}`)).join('')}`;
    const end = x.lastIndexOf('<w:sectPr');
    x = x.slice(0, end) + block + x.slice(end);
  }
  z.file('word/document.xml', x);
  return z.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

module.exports = { applyNovelty, measureFigures, OUTCOMES, decision, refreshSummary, analyse, applyEdits, finish, toDocx, imageInfo, headings, abstractOf, ABSTRACT_PARTS, embeddedPictures, articleType, aiArticleType, pjpsTitles, fromScreening, scope, upgradeScope, upgradeReport, reportText, summaryOf, TYPES, ITEMS, SCOPE_AREAS };
