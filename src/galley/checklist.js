// galley/checklist.js - the PJPS Galley Proof Checklist (the journal's own form, galley-proof-checklist.docx): 40
// questions in 15 sections, answered from the accepted manuscript before it is typeset. Each answer is Yes / No / NA
// with the evidence it was read from and the places to correct; the editor can change any answer. Read from the Word
// file itself (italic "p" and "et al.", tables and their footnotes, the figures in it), the figure files the authors
// sent, the reporting checklist they attached, and - when the editor picks one - the manuscript's Full Screening Report
// (similarity, AI-writing and integrity results). Questions that need the figures looked at (values drawn in a graph,
// panel letters, axis labels) are marked for the editor. A Workers AI model (GALLEY_AI_MODEL, else Llama 4 Scout)
// reads three judgement questions (title vs abstract, the Introduction's gap and aim, limitations); rules answer them
// when it is not set or does not answer. Web platform and desktop alike.
const fs = require('fs');
const path = require('path');
const JSZip = require('jszip');
const P = require('../parse');
const RS = require('../review/sheet');

const TEMPLATE = path.join(__dirname, 'galley-proof-checklist.docx');

// ------------------------------------------------------------------ the form

const SECTIONS = [
  ['title', 'Title Page', [
    ['title-complete', "Are the title, authors' names, and affiliations accurate and complete?"],
    ['email', "Is the corresponding author's email address present in a valid format?"],
    ['title-abstract', 'Is the title aligned with the Abstract?']]],
  ['abstract', 'Abstract', [
    ['abs-headings', 'Are required structural subheadings (Background, Objectives, Methods, Results, Conclusion) present?'],
    ['abs-words', 'Does the total Abstract word count comply strictly with the journal’s maximum character/word limit (e.g., ≤ 300 words)?'],
    ['abs-numbers', 'Do the numerical data in the abstract results subsection match the main Results section?'],
    ['p-values', 'Is the symbol for p-values formatted strictly as lowercase, italicized "p" throughout the text, tables, and figure legends?'],
    ['abbreviations', 'Are all abbreviations spelled out in full upon their first appearance?']]],
  ['keywords', 'Keywords', [
    ['keywords', 'Are 3 to 5 keywords provided, with the first word capitalized, alphabetized, and separated by semicolons?']]],
  ['introduction', 'Introduction', [
    ['intro-gap', 'Does it identify knowledge gaps and objectives? (Manual)']]],
  ['methods', 'Materials and Methods', [
    ['chemicals', 'Are chemical/drug names, purity percentages, CAS numbers, Catalog numbers, trade names, and manufacturer locations (City, Country) fully specified?'],
    ['criteria', 'Are inclusion and exclusion criteria clearly present?'],
    ['cell-lines', 'Are cell line authentication criteria included for cell studies?'],
    ['computational', 'Are database/tool names, version/release numbers, access dates, cutoffs, software/packages, and reproducibility details provided for computational studies?'],
    ['stat-software', 'Are the full statistical software name, version number, publisher, and country provided?']]],
  ['results', 'Results', [
    ['brackets', 'Are back-to-back bracketed expressions combined into a single set of brackets separated by a semicolon (;) rather than placed side-by-side?'],
    ['variation', 'Are data variations reported consistently as Mean ± SD, Mean ± SEM, or Median (Range or IQR) across the text, tables, and figures?'],
    ['results-figures', 'Do the numerical values in the Results text match the data shown in the figures?'],
    ['results-tables', 'Do the numerical values in the Results text match the data shown in the tables?']]],
  ['figures', 'Figures', [
    ['fig-order', 'Are all figures cited in sequential numerical order (Fig. 1, Fig. 2...) without missing or misordered callouts in the text?'],
    ['fig-tiff', 'Are all figures high-resolution images in TIFF format at 600 DPI?'],
    ['fig-panels', 'Are panel labels (uppercase or lowercase letters: A/a, B/b, C/c, etc.) bold and placed in the top-left corner of each figure?'],
    ['fig-captions', 'Does each figure caption define all abbreviations used and state the data format (e.g., mean ± SD), sample size, statistical test(s), and meaning of significance symbols?'],
    ['fig-axes', 'Do all figure Y-axis labels and units match the figure legends and main text?'],
    ['fig-scale', 'Do microscopy images include both scale bars and magnification?']]],
  ['tables', 'Tables', [
    ['table-order', 'Are all tables cited in sequential numerical order (Table 1, Table 2...) without missing or misordered callouts in the text?'],
    ['table-footnotes', 'Does each table footnote define all abbreviations used and state the data format (e.g., mean ± SD), sample size, statistical test(s), and meaning of significance symbols?'],
    ['decimals', 'Is a consistent number of decimal places used within each given variable?']]],
  ['discussion', 'Discussion', [
    ['limitations', 'Are limitations & future directions provided at the end of the discussion?']]],
  ['declarations', 'Declarations', [
    ['declarations', 'Are Acknowledgments, Authors’ contributions, Funding, Data availability statement, Ethical approval, & Conflict of interest provided?'],
    ['screening', 'Do screening scores meet journal thresholds (Artificial Intelligence [AI] NMT 30%, Overall Similarity Index [SI] NMT 19%, and Individual SI NMT 5%)?'],
    ['paper-list', 'Do all author names match the Paper List exactly?']]],
  ['language', 'Language and Style', [
    ['pronouns', 'Have personal pronouns (I, we, our, us) been removed?'],
    ['duplicates', 'Has the text been checked to eliminate duplicate headings, repetitive text, or unfilled placeholders?'],
    ['word-count', 'Does the main text word count (excluding the abstract and bibliography) comply with PJPS article limits: original research (≤ 8,000 words), review (≤ 12,000 words), mini-review (≤ 4,000 words), case report (≤ 2,000 words), or perspective (≤ 4,000 words)?']]],
  ['checklist', 'Checklist', [
    ['reporting-checklist', 'Is the required reporting checklist attached with valid page numbers indicated?']]],
  ['supporting', 'Supporting Information', [
    ['supplementary', 'Are supplementary files, figures, and tables consistently cited (e.g., Fig. S1, Table S1)?']]],
  ['references', 'References', [
    ['journal-abbrev', 'Are the journal abbreviations correct according to PJPS guidelines?'],
    ['et-al', 'Is the Latin term "et al." italicized consistently?']]],
  ['integrity', 'Data integrity software', [
    ['integrity', 'Are the data integrity software results satisfactory?']]]
];
const ITEMS = SECTIONS.flatMap(([sec, , items]) => items.map(([key, label]) => ({ key, label, section: sec })));

// ------------------------------------------------------------------ helpers

const words = s => (String(s || '').match(/\S+/g) || []).length;
const clip = (s, n = 160) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };
const uniq = a => [...new Set(a)];
const listOf = (a, n = 8) => `${a.slice(0, n).join('; ')}${a.length > n ? ` … and ${a.length - n} more` : ''}`;
/** The sentence around position i, as evidence */
function around(text, i, len = 0, max = 180) {
  const a = Math.max(0, text.lastIndexOf('.', i - 1) + 1, text.lastIndexOf('\n', i - 1) + 1, i - max / 2);
  const b = Math.min(text.length, i + len + max / 2);
  return clip(text.slice(a, b), max);
}
const ans = (value, evidence, details = [], how = 'auto') => ({ value, auto: value, evidence: clip(evidence, 600), details: details.slice(0, 25).map(d => clip(d, 300)), how });
const COUNTRIES = /\b(?:USA|U\.S\.A\.?|United States|UK|U\.K\.|United Kingdom|England|Germany|France|Italy|Spain|Switzerland|Netherlands|Belgium|Sweden|Denmark|Norway|Finland|Austria|Ireland|Poland|Czech Republic|Hungary|Portugal|Greece|Turkey|T[üu]rkiye|Israel|Iran|Iraq|Saudi Arabia|UAE|United Arab Emirates|Qatar|Kuwait|Egypt|Nigeria|South Africa|Kenya|India|Pakistan|Bangladesh|Sri Lanka|Nepal|China|P\.?\s?R\.?\s?China|Japan|Korea|Republic of Korea|Taiwan|Hong Kong|Singapore|Malaysia|Thailand|Indonesia|Vietnam|Philippines|Australia|New Zealand|Canada|Mexico|Brazil|Argentina|Chile|Colombia|Russia|Ukraine)\b/;

// ------------------------------------------------------------------ the Word file: runs with their formatting, tables

const decodeXml = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
/** A paragraph's text with an italic flag per character */
function paraOf(xml) {
  let text = '', ital = [];
  for (const r of xml.match(/<w:r[ >][\s\S]*?<\/w:r>/g) || []) {
    const pr = (r.match(/<w:rPr>[\s\S]*?<\/w:rPr>/) || [''])[0];
    const it = /<w:i(?:\s+w:val="(?:1|true|on)")?\s*\/>/.test(pr) || /<w:i>/.test(pr);
    const notIt = /<w:i\s+w:val="(?:0|false|off)"/.test(pr);
    for (const m of r.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:tab\/>|<w:br\/>/g)) {
      const t = m[1] !== undefined ? decodeXml(m[1]) : ' ';
      text += t;
      for (let k = 0; k < t.length; k++) ital.push(it && !notIt);
    }
  }
  return { text, ital };
}
/** Paragraphs (in order, tables marked) and tables of a .docx: { paras: [{ text, ital, table? }], tables: [{ rows, before, after }] } */
async function readDocx(buffer, filename = '') {
  if (!buffer || !(/\.docx$/i.test(filename) || (buffer[0] === 0x50 && buffer[1] === 0x4b))) return null;
  try {
    const z = await JSZip.loadAsync(buffer);
    const xml = await z.file('word/document.xml')?.async('string');
    if (!xml) return null;
    const body = (xml.match(/<w:body>([\s\S]*)<\/w:body>/) || [])[1] || xml;
    const paras = [], tables = [];
    // top level: paragraphs and tables in order
    const re = /<w:tbl>[\s\S]*?<\/w:tbl>|<w:p[ >][\s\S]*?<\/w:p>/g;
    for (const m of body.matchAll(re)) {
      if (m[0].startsWith('<w:tbl>')) {
        const rows = (m[0].match(/<w:tr[ >][\s\S]*?<\/w:tr>/g) || []).map(tr => (tr.match(/<w:tc>[\s\S]*?<\/w:tc>/g) || []).map(tc => (tc.match(/<w:p[ >][\s\S]*?<\/w:p>/g) || []).map(p => paraOf(p).text).join(' ').trim()));
        tables.push({ rows, at: paras.length });
        // the cells' paragraphs count for the formatting checks too (p-values and "et al." in tables)
        for (const p of m[0].match(/<w:p[ >][\s\S]*?<\/w:p>/g) || []) { const q = paraOf(p); if (q.text.trim()) paras.push({ ...q, table: tables.length }); }
      } else {
        const q = paraOf(m[0]);
        paras.push(q);
      }
    }
    // the caption before a table and its footnotes after it (the short paragraphs up to the next caption or heading)
    for (const t of tables) {
      const own = paras.findIndex(p => p.table === tables.indexOf(t) + 1);
      const before = paras.slice(Math.max(0, own - 3), own).filter(p => !p.table && p.text.trim()).map(p => p.text.trim());
      t.caption = [...before].reverse().find(x => /^table\s*\d+/i.test(x)) || before[before.length - 1] || '';
      const after = [];
      for (let i = own; i < paras.length; i++) {
        const p = paras[i];
        if (p.table) continue;
        const x = p.text.trim();
        if (!x) { if (after.length) break; continue; }
        if (/^(?:table|fig(?:ure)?\.?)\s*\d+/i.test(x) || (x.length < 60 && /^[A-Z][A-Za-z ]+$/.test(x) && after.length) || after.length >= 4 || x.length > 700) break;
        after.push(x);
      }
      t.footnote = after.join(' ');
      t.number = +(t.caption.match(/^table\s*(\d+)/i) || [])[1] || tables.indexOf(t) + 1;
    }
    return { paras, tables };
  } catch (e) { return null; }
}

// ------------------------------------------------------------------ the manuscript's parts

function sectionsOf(text) {
  const heads = RS.headings(text);
  const at = key => heads.find(h => h.key === key);
  const part = key => {
    const h = at(key);
    if (!h) return '';
    const next = heads.find(x => x.start > h.start && x.key !== key);
    return text.slice(h.start + h.line.length, next ? next.start : text.length).trim();
  };
  return { heads, at, part };
}
/** The captions of the figures: paragraphs starting "Fig. n" / "Figure n" */
function figureCaptions(lines) {
  const out = [];
  for (const l of lines) {
    const m = l.match(/^\s*(?:Fig(?:ure)?\.?)\s*(\d+)\s*[.:–\-)]?\s*(.*)$/i);
    if (m && m[2].length > 8 && !/^(?:shows?|illustrates?|demonstrates?|presents?|depicts?)\b/i.test(m[2])) out.push({ n: +m[1], text: l.trim() });
  }
  // one caption per number (the first, a figure's later mention in a sentence is not a caption)
  const seen = new Set();
  return out.filter(c => !seen.has(c.n) && seen.add(c.n));
}
/** The numbers called out in the text, in the order of their first mention ("Fig. 1", "Figs. 2 and 3", "Fig. 4A-C", "Figures 5-7") */
function callouts(text, kind) {
  const re = kind === 'fig'
    ? /\bFig(?:ure)?s?\.?\s*((?:\d+[A-Za-z]?(?:\s*[-–]\s*[A-Za-z])?(?:\s*(?:,|and|&|[-–]|to)\s*)?)+)/g
    : /\bTables?\s*((?:\d+(?:\s*(?:,|and|&|[-–]|to)\s*)?)+)/g;
  const order = [];
  for (const m of text.matchAll(re)) {
    const s = m[1];
    const nums = [];
    for (const r of s.matchAll(/(\d+)[A-Za-z]?\s*(?:([-–]|to)\s*(\d+))?/g)) {
      const a = +r[1], b = r[3] ? +r[3] : a;
      if (b >= a && b - a < 20) for (let k = a; k <= b; k++) nums.push(k); else nums.push(a);
    }
    for (const n of nums) if (!order.includes(n)) order.push(n);
  }
  return order;
}
function orderCheck(order, numbered, kind) {
  const label = kind === 'fig' ? 'Fig.' : 'Table';
  const problems = [];
  let max = 0;
  for (const n of order) {
    if (n > max + 1) problems.push(`${label} ${n} is first cited before ${label} ${max + 1}`);
    max = Math.max(max, n);
  }
  const missingCallouts = numbered.filter(n => !order.includes(n));
  const noCaption = order.filter(n => numbered.length && !numbered.includes(n));
  if (missingCallouts.length) problems.push(`never cited in the text: ${missingCallouts.map(n => `${label} ${n}`).join(', ')}`);
  if (noCaption.length) problems.push(`cited but no ${kind === 'fig' ? 'figure caption' : 'table'} found: ${noCaption.map(n => `${label} ${n}`).join(', ')}`);
  const all = uniq([...order, ...numbered]).sort((a, b) => a - b);
  const gaps = [];
  for (let k = 1; k <= (all[all.length - 1] || 0); k++) if (!all.includes(k)) gaps.push(k);
  if (gaps.length) problems.push(`numbers skipped: ${gaps.map(n => `${label} ${n}`).join(', ')}`);
  return problems;
}

// abbreviations everyone knows, units and chemical symbols: not asked to be spelled out
const ELEMENTS = new Set('H He Li Be B C N O F Ne Na Mg Al Si P S Cl Ar K Ca Sc Ti V Cr Mn Fe Co Ni Cu Zn Ga Ge As Se Br Kr Rb Sr Y Zr Nb Mo Tc Ru Rh Pd Ag Cd In Sn Sb Te I Xe Cs Ba La Ce Pt Au Hg Pb Bi Gd'.split(' '));
/** A chemical formula (ZnO, NaCl, CO2, Fe3O4, Zn-O): element symbols only, with a two-letter element or a digit in it */
function isFormula(t) {
  const s = t.replace(/[-–]/g, '');
  const p = s.match(/[A-Z][a-z]?\d*/g) || [];
  return p.join('') === s && p.every(x => ELEMENTS.has(x.replace(/\d+/, ''))) && (/\d/.test(s) || p.some(x => /[a-z]/.test(x)));
}
/** An abbreviation as written, without a plural "s" or a hyphenated word after it ("PT-based" -> "PT") */
const abbrToken = t => t.replace(/-[a-z].*$/, '').replace(/s$/, '');
const COMMON_ABBR = new Set(('DNA RNA mRNA miRNA cDNA PCR USA UK EU WHO FDA ANOVA SPSS SD SEM SE CI OR HR IQR BMI HIV AIDS COVID UV IR NMR LC MS GC ' +
  'ISO IUPAC USP BP NaCl HCl NaOH KCl KOH CO2 O2 H2O H2O2 ATP ADP NADH NADPH NAD AM PM II III IV VI VII VIII IX XI XII PJPS CAS ' +
  'RPM ID CEO MD PhD MSc BSc DMSO EDTA PBS DPPH MTT ELISA HPLC TLC FTIR XRD SEM-EDX TEM IC50 EC50 LD50 ED50 MIC MBC ' +
  'ALT AST ALP LDH HDL LDL VLDL TG TC SOD CAT GSH GPx MDA ROS TNF IL NF TGF VEGF COX iNOS NO MAPK ERK JNK AKT PI3K mTOR ' +
  'SARS GraphPad IBM SAS USD PKR INR CRP ESR HbA1c FBS RBC WBC Hb Hct MCV MCH MCHC PLT DPX H&E').split(/\s+/));

function abbreviationCheck(text) {
  const defined = new Map(); // abbreviation -> position of its definition
  for (const m of text.matchAll(/([A-Za-z][A-Za-z-]+(?:\s+[A-Za-z][A-Za-z-]+){0,8})\s*\(\s*([A-Z][A-Za-z0-9-]*[A-Z0-9][A-Za-z0-9-]*s?)\s*\)/g)) {
    const ab = m[2].replace(/s$/, '');
    if (!defined.has(ab)) defined.set(ab, m.index);
  }
  // "ABC (full name)" defines it too
  for (const m of text.matchAll(/\b([A-Z][A-Z0-9-]{1,9})\s*\(\s*([a-z][a-z-]+(?:\s+[a-z][A-Za-z-]+){1,8})\s*\)/g)) if (!defined.has(m[1])) defined.set(m[1], m.index);
  const firstUse = new Map(), uses = new Map();
  for (const m of text.matchAll(/\b([A-Z][A-Za-z0-9-]*[A-Z][A-Za-z0-9-]*)\b/g)) {
    const ab = abbrToken(m[1]);
    if (ab.length < 2 || ab.length > 10 || COMMON_ABBR.has(ab) || isFormula(ab) || /^[A-Z][a-z]+[A-Z]?[a-z]+$/.test(ab) || /^(?:[IVXLC]+|[A-Z]\d*)$/.test(ab) || /\d{3,}/.test(ab)) continue;
    // a word in capitals (a heading, "RESULTS") is not an abbreviation
    if (/^[A-Z]{4,}$/.test(ab) && /\b[A-Z]{4,}\s+[A-Z]{3,}\b/.test(text.slice(Math.max(0, m.index - 20), m.index + ab.length + 20))) continue;
    uses.set(ab, (uses.get(ab) || 0) + 1);
    if (!firstUse.has(ab)) firstUse.set(ab, m.index);
  }
  const never = [], late = [];
  for (const [ab, n] of uses) {
    if (n < 2) continue;
    if (!defined.has(ab)) never.push(`${ab} (used ${n}×)`);
    else if (firstUse.get(ab) < defined.get(ab) - 2) late.push(`${ab} (used before it is spelled out: “${clip(text.slice(Math.max(0, firstUse.get(ab) - 40), firstUse.get(ab) + 40), 90)}”)`);
  }
  return { never, late };
}

// ------------------------------------------------------------------ the AI reading (three judgement questions)

async function aiJudge({ title, abstract, intro, discussion }) {
  const W = require('../workersAi');
  // Llama 4 Scout by default: the same answers as Qwen 3.8 on the test manuscripts in less than half the time (30 Nov 2026)
  const model = W.modelName(process.env.GALLEY_AI_MODEL) || '@cf/meta/llama-4-scout-17b-16e-instruct';
  if (!model || !W.enabled()) return null;
  const schema = {
    type: 'object',
    properties: {
      titleMatchesAbstract: { type: 'boolean' }, titleReason: { type: 'string' },
      gapStated: { type: 'boolean' }, objectiveStated: { type: 'boolean' }, introReason: { type: 'string' },
      limitationsStated: { type: 'boolean' }, futureDirectionsStated: { type: 'boolean' }, limitationsAtEnd: { type: 'boolean' }, discussionReason: { type: 'string' }
    },
    required: ['titleMatchesAbstract', 'titleReason', 'gapStated', 'objectiveStated', 'introReason', 'limitationsStated', 'futureDirectionsStated', 'limitationsAtEnd', 'discussionReason'],
    additionalProperties: false
  };
  const system = `You check an accepted manuscript of a pharmaceutical sciences journal before typesetting. Answer from the text only.
titleMatchesAbstract: the title names the same subject, design and main finding/aim as the abstract (not broader, narrower or different).
gapStated: the Introduction says what is not yet known (a knowledge gap). objectiveStated: it states the study's aim or objectives.
limitationsStated / futureDirectionsStated: the Discussion (or the text after it) states the study's limitations / future research directions;
limitationsAtEnd: they come at the end of the Discussion. Each reason is one short sentence quoting or naming what decided it.
Answer with JSON only, following this schema: ${JSON.stringify(schema)}`;
  const user = `Title: ${title}\n\nAbstract: ${clip(abstract, 3000)}\n\nIntroduction: ${clip(intro, 6000)}\n\nEnd of the Discussion: ${String(discussion || '').slice(-4000)}`;
  try {
    const r = await W.chat({ model, system, user, schema, maxTokens: 2000, timeout: Number(process.env.GALLEY_AI_TIMEOUT_MS) || 45000 });
    return r.json && typeof r.json.titleMatchesAbstract === 'boolean' ? { ...r.json, model } : null;
  } catch (e) { console.warn(`[galley] AI reading unavailable: ${e.message.slice(0, 160)}`); return null; }
}

// ------------------------------------------------------------------ the analysis

/**
 * text: the manuscript's text; buffer / filename: the file (formatting, tables, figures); figures: [{ name, buffer }]
 * (figure files); checklists: [{ name, text }] (the reporting checklist sent with it); screening: a Full Screening
 * result (or null); scores: { ai, si, single } typed by the editor (percent); paperList: the authors as on the Paper
 * List. -> the checklist { msNo, title, items: { key: answer }, summary, ... }
 */
async function analyse(text, { filename = '', buffer = null, figures = [], checklists = [], screening = null, scores = {}, paperList = '', manuscriptNo = '' } = {}) {
  text = String(text || '').replace(/\r\n?/g, '\n');
  const sec = P.findReferenceSection(text);
  const body = sec.found ? sec.body : text;
  const refsText = sec.found ? sec.references || '' : '';
  const meta = P.extractManuscriptMeta(body);
  const S = sectionsOf(body);
  const abstract = RS.abstractOf(body, S.heads, meta);
  const intro = S.part('introduction');
  const methods = S.part('methods');
  const resultsHead = S.at('results');
  const results = S.part('results');
  // the Discussion ends at the declarations (Acknowledgments, Funding, ... are not section headings of their own)
  const declStart = /\n\s*(?:acknowledge?ments?|authors?['’]?\s*contributions?|funding|conflicts? of interests?|competing interests?|data availability|ethic(?:al|s) (?:approval|statement)|declarations?)\b[^\n]{0,40}\n/i;
  const cutDecl = t => { const m = t.match(declStart); return m ? t.slice(0, m.index) : t; };
  const discussion = cutDecl(S.part('discussion') || (resultsHead && /discussion/i.test(resultsHead.heading) ? results : ''));
  const conclusion = S.part('conclusion');
  const title = clip(meta.title || filename.replace(/\.[^.]+$/, ''), 400);
  const lines = body.split('\n');
  const docx = await readDocx(buffer, filename);
  const tables = docx?.tables || [];
  // the main text: from the Introduction (or the end of the abstract) to the references, without the captions
  const mainStart = S.at('introduction')?.start ?? (S.at('keywords')?.start ?? S.at('abstract')?.start ?? 0);
  const main = body.slice(mainStart);
  const items = {};
  // the slow parts start at once and run while the rules work: the AI reading and the journal-abbreviation lookup
  const aiP = aiJudge({ title, abstract, intro, discussion: discussion + (conclusion ? `\n${conclusion}` : '') });
  const refs = refsText ? P.splitReferences(refsText).entries.filter(P.looksLikeReference).map((e, i) => P.parseReferenceEntry(e, i + 1)) : [];
  const C = require('../checks/compliance');
  const nlmP = refs.length ? C.nlmForRefs(refs, []).catch(() => []) : Promise.resolve([]);
  const ai = await aiP;

  // ---- Title page
  {
    const missing = [];
    if (!meta.title) missing.push('title');
    if (!meta.authors?.length) missing.push("authors' names");
    if (!meta.affiliations?.length) missing.push('affiliations');
    const incomplete = (meta.affiliations || []).filter(a => !COUNTRIES.test(a) && a.split(',').length < 3);
    const det = [];
    if (meta.authors?.length) det.push(`${meta.authors.length} author(s): ${listOf(meta.authors.map(a => a.name), 12)}`);
    if (meta.affiliations?.length) det.push(...meta.affiliations.slice(0, 8).map(a => `Affiliation: ${a}`));
    if (incomplete.length) det.push(...incomplete.map(a => `Affiliation without city / country: ${a}`));
    items['title-complete'] = ans(missing.length ? 'no' : incomplete.length ? 'no' : 'yes',
      missing.length ? `Not found on the title page: ${missing.join(', ')}` : incomplete.length ? `${incomplete.length} affiliation(s) without the city and country` : `Title, ${meta.authors.length} author(s) and ${meta.affiliations.length} affiliation(s) found; check the spelling against the submission system`, det);
  }
  {
    const head = body.slice(0, Math.min(body.length, (S.at('introduction')?.start || 6000) + 500));
    const emails = uniq(head.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) || []);
    const corr = head.match(/correspond[a-z]*/i);
    const bad = (head.match(/\S+@\S+/g) || []).map(x => x.replace(/[.,;:)]+$/, '')).filter(x => !/^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(x) && !/^https?:/i.test(x));
    items.email = ans(emails.length && !bad.length ? (corr ? 'yes' : 'no') : 'no',
      emails.length ? `${corr ? 'Corresponding author' : 'No “Corresponding author” label;'} e-mail: ${emails.slice(0, 3).join(', ')}` : 'No e-mail address on the title page', bad.map(b => `Not a valid e-mail address: ${b}`));
  }
  {
    const stop = new Set('the of and in on for with to a an by from at as its their among between using based study effect effects role evaluation analysis assessment'.split(' '));
    const tw = uniq((title.toLowerCase().match(/[a-z][a-z-]{3,}/g) || []).filter(w => !stop.has(w)));
    const aw = abstract.toLowerCase();
    const shared = tw.filter(w => aw.includes(w.slice(0, Math.max(5, w.length - 2))));
    const ratio = tw.length ? shared.length / tw.length : 0;
    if (ai) items['title-abstract'] = ans(ai.titleMatchesAbstract ? 'yes' : 'no', `${ai.titleReason} (read by AI)`, [`Title words found in the abstract: ${shared.length} of ${tw.length}`], 'ai');
    else items['title-abstract'] = ans(!abstract ? 'no' : ratio >= 0.6 ? 'yes' : 'no', !abstract ? 'No abstract was found' : `${shared.length} of ${tw.length} title words appear in the abstract${ratio < 0.6 ? `; not in it: ${tw.filter(w => !shared.includes(w)).join(', ')}` : ''}`);
  }

  // ---- Abstract
  {
    const parts = RS.ABSTRACT_PARTS.filter(([, re]) => re.test(abstract)).map(([n]) => n);
    const missing = RS.ABSTRACT_PARTS.map(([n]) => n).filter(n => !parts.includes(n));
    items['abs-headings'] = ans(!abstract ? 'no' : missing.length ? 'no' : 'yes', !abstract ? 'No abstract was found' : missing.length ? `Missing: ${missing.join(', ')} (found: ${parts.join(', ') || 'none'})` : 'Background, Objectives, Methods, Results and Conclusion found');
    const n = words(abstract.replace(/^(?:background|objectives?|aims?|methods?|results?|conclusions?)\s*[:.]/gim, ''));
    items['abs-words'] = ans(!abstract ? 'no' : n <= 300 ? 'yes' : 'no', abstract ? `${n} words (at most 300)` : 'No abstract was found');
  }
  {
    // the numbers of the abstract's Results part must be in the Results section (its text or its tables)
    const rm = abstract.match(/\b(?:results?|findings)\s*[:.]?\s*([\s\S]*?)(?=\b(?:conclusions?|interpretation)\s*[:.]|$)/i);
    const absRes = rm ? rm[1] : '';
    const tableText = tables.map(t => t.rows.flat().join(' ')).join(' ');
    const where = `${results} ${discussion} ${tableText}`;
    const nums = uniq((absRes.match(/(?<![\w.])\d+(?:\.\d+)?(?:\s*%)?/g) || []).map(x => x.replace(/\s+/g, ''))
      .filter(x => /\.|%/.test(x) && !/^0\.0[15]$|^0\.001$/.test(x)));
    // found with or without its % ("72.84%" in the abstract, "72.84 ± 0.65%" in the Results)
    const missing = nums.filter(x => !new RegExp(`(?<![\\d.])${x.replace('%', '').replace('.', '\\.')}(?!\\d)`).test(where));
    items['abs-numbers'] = !absRes ? ans('na', 'The abstract has no Results part to compare') : !nums.length ? ans('na', 'No numerical data in the abstract’s Results') :
      ans(missing.length ? 'no' : 'yes', missing.length ? `${missing.length} of ${nums.length} numbers in the abstract’s Results are not in the Results section or its tables` : `All ${nums.length} numbers of the abstract’s Results are in the Results section or its tables`,
        missing.map(x => `Not found in the Results: ${x} – “${around(absRes, absRes.indexOf(x), x.length, 120)}”`));
  }
  {
    // p-values: lowercase and italic, in the text, the tables and the figure legends (the Word file's own formatting)
    const found = [], upper = [], plain = [];
    if (docx) {
      for (const p of docx.paras) {
        for (const m of p.text.matchAll(/(?<![A-Za-z])([pP])(?:\s*[-‐]?\s*values?)?\s*(?:[<>=≤≥]|&lt;|&gt;)/g)) {
          const i = m.index;
          found.push(i);
          const ctx = clip(p.text.slice(Math.max(0, i - 40), i + 30), 80);
          if (m[1] === 'P') upper.push(ctx);
          else if (!p.ital[i]) plain.push(ctx);
        }
      }
    } else {
      for (const m of body.matchAll(/(?<![A-Za-z])([pP])\s*(?:[<>=≤≥])/g)) { found.push(m.index); if (m[1] === 'P') upper.push(around(body, m.index, 2, 80)); }
    }
    const det = [...upper.map(c => `Capital P: “${c}”`), ...plain.map(c => `Not italic: “${c}”`)];
    items['p-values'] = !found.length ? ans('na', 'No p-values found') :
      ans(det.length ? 'no' : docx ? 'yes' : null, det.length ? `${found.length} p-value(s): ${upper.length} with a capital P, ${plain.length} not in italics` : docx ? `All ${found.length} p-value(s) are a lowercase italic p` : `${found.length} p-value(s) in lowercase; italics can only be checked in a Word file`, det);
  }
  {
    const { never, late } = abbreviationCheck(main);
    items.abbreviations = ans(never.length || late.length ? 'no' : 'yes', never.length || late.length ? `${never.length} abbreviation(s) never spelled out, ${late.length} used before being spelled out` : 'Every abbreviation used twice or more is spelled out at its first use (well-known ones such as DNA, PCR, ANOVA excepted)', [...never.map(x => `Not spelled out: ${x}`), ...late]);
  }

  // ---- Keywords
  {
    const kl = (body.match(/\b(?:key\s*words?|index terms)\s*[:.–-]\s*([^\n]+)/i) || [])[1] || '';
    const sep = kl.includes(';') ? ';' : kl.includes(',') ? ',' : null;
    const kws = kl ? kl.split(/[;,]/).map(s => s.trim().replace(/\.$/, '')).filter(Boolean) : [];
    const problems = [];
    if (!kl) problems.push('No Keywords line found');
    else {
      if (kws.length < 3 || kws.length > 5) problems.push(`${kws.length} keywords (3 to 5 are required)`);
      if (sep !== ';' && kws.length > 1) problems.push('Separated by commas, not semicolons');
      const lower = kws.filter(k => !/^[A-Z0-9α-ω]/.test(k));
      if (lower.length) problems.push(`Not starting with a capital: ${lower.join(', ')}`);
      const sorted = [...kws].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }));
      if (sorted.join('|') !== kws.join('|')) problems.push(`Not in alphabetical order (expected: ${sorted.join('; ')})`);
    }
    items.keywords = ans(problems.length ? 'no' : 'yes', kl ? `Keywords: ${clip(kl, 200)}` : 'No Keywords line found', problems);
  }

  // ---- Introduction (the editor confirms)
  {
    const gap = intro.match(/[^.]*\b(?:however|yet|remains? (?:unclear|unknown|limited|elusive|poorly understood)|little is known|limited (?:data|information|studies|research)|(?:no|few) (?:studies|reports|data)|not (?:been )?(?:fully )?(?:explored|investigated|studied|elucidated|reported|clear)|gap)\b[^.]*\./i);
    const aim = intro.match(/[^.]*\b(?:aim(?:ed|s)?|objectives?|purpose|this study (?:was )?(?:designed|undertaken|conducted)|we (?:aimed|investigated|evaluated|examined)|the present (?:study|work|investigation))\b[^.]*\./i);
    if (ai) items['intro-gap'] = ans(ai.gapStated && ai.objectiveStated ? 'yes' : 'no', `${ai.introReason} (read by AI; the editor confirms)`, [gap ? `Gap: “${clip(gap[0], 200)}”` : 'No sentence stating a knowledge gap was found', aim ? `Aim: “${clip(aim[0], 200)}”` : 'No sentence stating the aim was found'], 'ai');
    else items['intro-gap'] = ans(!intro ? 'no' : gap && aim ? 'yes' : 'no', !intro ? 'No Introduction heading was found' : `${gap ? 'A knowledge gap' : 'No knowledge gap'} and ${aim ? 'an aim' : 'no aim'} found in the Introduction (the editor confirms)`,
      [gap ? `Gap: “${clip(gap[0], 200)}”` : 'No sentence stating a knowledge gap', aim ? `Aim: “${clip(aim[0], 200)}”` : 'No sentence stating the aim'], 'manual');
  }

  // ---- Materials and Methods
  const M = methods || body;
  {
    const sup = [...M.matchAll(/\(([^()]{3,160}?(?:Sigma|Aldrich|Merck|Thermo|Fisher|Invitrogen|Gibco|Bio-?Rad|Abcam|Cell Signaling|Santa Cruz|Roche|BDH|Fluka|Qiagen|Promega|Millipore|Beyotime|Solarbio|Elabscience|R&D Systems|BD Biosciences|Corning|Lonza|ATCC|Shimadzu|Agilent|Waters|Bruker|[A-Z][A-Za-z]+ (?:Co\.|Ltd\.?|Inc\.?|GmbH|Corporation|Company|Pharma(?:ceuticals)?|Laborator(?:y|ies)|Scientific|Chemicals?))[^()]*?)\)/g)].map(m => m[1].trim())
      // "purchased from Sigma-Aldrich (St. Louis, MO, USA)": the company before the brackets, its place in them
      .concat([...M.matchAll(/\b(?:from|by|of)\s+([A-Z][\w&.'-]*(?:\s+[A-Z][\w&.'-]*){0,3})\s*\(([^()\d]{2,80})\)/g)].map(m => `${m[1]}, ${m[2].trim()}`));
    const chem = /\b(?:chemicals?|reagents?|drugs?|standards?|solvents?|purchased|obtained|procured|supplied)\b/i.test(M);
    if (!sup.length && !chem) items.chemicals = ans('na', 'No chemicals, drugs or reagents described');
    else {
      const noCountry = sup.filter(s => !COUNTRIES.test(s));
      const noCity = sup.filter(s => COUNTRIES.test(s) && s.split(',').length < 3);
      const purity = /\bpurity\b|(?:≥|>)\s*\d{2}(?:\.\d+)?\s*%|\d{2}(?:\.\d+)?\s*%\s*pure|analytical(?:\s+reagent)?\s+grade|HPLC grade|\bAR grade/i.test(M);
      const cas = /\bCAS(?:\s*(?:No\.?|number|RN))?\s*[:#]?\s*\d{2,7}-\d{2}-\d\b/i.test(M);
      const cat = /\b(?:Cat(?:alog(?:ue)?)?\.?\s*(?:No\.?|number|#)|Product\s*No\.?|Lot\s*No\.?)\s*[:#]?\s*[A-Z0-9-]{3,}/i.test(M);
      const gaps = [];
      if (!sup.length) gaps.push('No manufacturer given in brackets for the chemicals / drugs');
      if (noCountry.length) gaps.push(...noCountry.slice(0, 8).map(s => `Manufacturer without country: (${s})`));
      if (noCity.length) gaps.push(...noCity.slice(0, 8).map(s => `Manufacturer without city: (${s})`));
      if (!purity) gaps.push('No purity (%) or grade stated');
      if (!cas) gaps.push('No CAS numbers');
      if (!cat) gaps.push('No catalogue numbers');
      items.chemicals = ans(gaps.length ? 'no' : 'yes', `${sup.length} manufacturer mention(s); purity ${purity ? 'stated' : 'not stated'}, CAS numbers ${cas ? 'given' : 'not given'}, catalogue numbers ${cat ? 'given' : 'not given'}`, gaps);
    }
  }
  {
    const human = /\b(?:patients?|participants?|volunteers?|subjects were|respondents?|cases and controls|enrolled|recruited)\b/i.test(M) && !/\bin vitro\b/i.test(title);
    if (!human) items.criteria = ans('na', 'No human participants (no inclusion / exclusion criteria needed)');
    else {
      const inc = M.match(/[^.]*\b(?:inclusion criteria|were included if|included (?:patients|participants|subjects) (?:who|with|aged))\b[^.]*\./i);
      const exc = M.match(/[^.]*\b(?:exclusion criteria|were excluded if|excluded (?:patients|participants|subjects)|were excluded)\b[^.]*\./i);
      items.criteria = ans(inc && exc ? 'yes' : 'no', `Inclusion criteria ${inc ? 'found' : 'not found'}; exclusion criteria ${exc ? 'found' : 'not found'}`, [inc && `Inclusion: “${clip(inc[0], 200)}”`, exc && `Exclusion: “${clip(exc[0], 200)}”`].filter(Boolean));
    }
  }
  {
    const lines0 = M.match(/\b(?:HeLa|MCF-?7|MDA-MB-?\d+|A549|HepG-?2|Huh-?7|HEK-?293T?|RAW\s?264\.7|Caco-?2|PC-?3|PC12|SH-SY5Y|HCT-?116|HT-?29|SW480|Vero|L929|NIH[- ]?3T3|THP-1|Jurkat|U87(?:MG)?|U251|K562|HUVECs?|LNCaP|DU145|BEAS-2B|H9c2|HaCaT|B16(?:F10)?|4T1|SiHa|C-33A)\b|\bcell lines?\b/g) || [];
    if (!lines0.length) items['cell-lines'] = ans('na', 'No cell lines used');
    else {
      const auth = M.match(/[^.]*\b(?:authenticat\w*|STR (?:profil\w*|analysis|typing)|short tandem repeat|mycoplasma)\b[^.]*\./i);
      const source = /\b(?:ATCC|American Type Culture Collection|ECACC|DSMZ|Cell Bank|JCRB|RIKEN|CCTCC)\b/i.test(M);
      items['cell-lines'] = ans(auth ? 'yes' : 'no', `Cell lines: ${listOf(uniq(lines0), 10)}. ${auth ? 'Authentication stated' : 'No authentication (STR profiling) or mycoplasma testing stated'}${source ? '; source cell bank named' : '; no cell bank named'}`, auth ? [`“${clip(auth[0], 220)}”`] : []);
    }
  }
  {
    const TOOLS = /\b(?:AutoDock(?: Vina)?|PyMOL|Discovery Studio|Schr[öo]dinger|Maestro|GROMACS|AMBER|SwissADME|SwissTargetPrediction|pkCSM|ProTox|Cytoscape|STRING|KEGG|DAVID|Metascape|GeneCards|TCMSP|DisGeNET|OMIM|PubChem|UniProt|PDB|Protein Data Bank|TCGA|GEO|GSE\d+|GEPIA|UALCAN|R package|Bioconductor|limma|DESeq2|edgeR|ClusterProfiler|Python|scikit-learn|TensorFlow|MATLAB|Gaussian|ChemDraw|Open Babel|MOE)\b/g;
    const comp = /\b(?:molecular docking|network pharmacology|bioinformatic\w*|in silico|molecular dynamics|machine learning|ADMET)\b/i.test(body) || (body.match(TOOLS) || []).length >= 2;
    if (!comp) items.computational = ans('na', 'Not a computational study');
    else {
      const tools = uniq(body.match(TOOLS) || []);
      const noVersion = tools.filter(t => !new RegExp(`${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[^.;\\n]{0,40}?(?:v(?:ersion)?\\.?\\s*\\d|\\b\\d+\\.\\d+|release\\s*\\d|\\(\\s*\\d{4}\\s*\\))`, 'i').test(body));
      const access = /\b(?:accessed|access(?:ed)? on|date of access|retrieved|downloaded) (?:on )?[^.]{0,30}\d{4}/i.test(body);
      const cutoff = /\b(?:cut-?off|threshold|score\s*[>≥]|\|?log2?\s*FC\|?|FDR|adj(?:usted)?\.?\s*p|q-?value|binding (?:energy|affinity)\s*[<≤])/i.test(body);
      const repro = /\b(?:grid box|exhaustiveness|random seed|parameters? (?:were|was) set|default parameters|code (?:is )?available|GitHub|supplementary (?:code|script))/i.test(body);
      const gaps = [];
      if (noVersion.length) gaps.push(`No version / release number: ${noVersion.join(', ')}`);
      if (!access) gaps.push('No access dates for the databases');
      if (!cutoff) gaps.push('No cut-off values stated');
      if (!repro) gaps.push('No parameters / settings for reproducing the analysis');
      items.computational = ans(gaps.length ? 'no' : 'yes', `Tools and databases: ${listOf(tools, 12)}`, gaps);
    }
  }
  {
    const SW = /\b(?:IBM SPSS(?: Statistics)?|SPSS|GraphPad Prism|GraphPad|Prism|SAS|Stata|Minitab|R software|R version|R \(version|RStudio|MATLAB|OriginPro|Origin|JMP|Statistica|MedCalc|Microsoft Excel|Excel|Jamovi|JASP|Design-?Expert|EViews)\b/;
    // the passage around the software's name (a sentence split at "version 8." lost the rest)
    const at = body.search(SW);
    const m = at >= 0 ? [body.slice(Math.max(0, body.lastIndexOf('.', at - 1) + 1, at - 120), Math.min(body.length, at + 220)).replace(/\s+/g, ' ')] : null;
    const stats = /\b(?:ANOVA|t-?test|chi-?square|Mann|Kruskal|Wilcoxon|regression|statistical(?:ly)? (?:analysis|significan))\b/i.test(body);
    if (!m) items['stat-software'] = stats ? ans('no', 'Statistics are reported but no statistical software is named') : ans('na', 'No statistical analysis');
    else {
      const s = m[0];
      const version = /\b(?:version|ver\.?|v\.?)\s*\d|\b(?:SPSS|Prism|Stata|Minitab|SAS|Origin|JMP)\s+(?:Statistics\s+)?\d+(?:\.\d+)*|\bR\s+\d\.\d/i.test(s);
      const publisher = /\b(?:IBM|GraphPad Software|SAS Institute|StataCorp|Minitab(?: Inc| LLC)|R Core Team|R Foundation|MathWorks|OriginLab|Microsoft|StatSoft|MedCalc Software|Posit|RStudio|Stat-Ease|Inc\.?|Corp\.?|LLC|Ltd\.?)\b/.test(s);
      const country = COUNTRIES.test(s);
      const gaps = [!version && 'version number', !publisher && 'publisher', !country && 'country'].filter(Boolean);
      items['stat-software'] = ans(gaps.length ? 'no' : 'yes', `“${clip(s.trim(), 260)}”`, gaps.length ? [`Missing: ${gaps.join(', ')}`] : []);
    }
  }

  // ---- Results
  {
    const R0 = main;
    const hits = [...R0.matchAll(/\([^()\n]{1,80}\)\s*\([^()\n]{1,80}\)|\[[^[\]\n]{1,80}\]\s*\[[^[\]\n]{1,80}\]|\)\s*\[[^[\]\n]{1,80}\]|\][ \t]*\([^()\n]{1,80}\)/g)]
      .filter(m => !/^\(\s*[a-z]\s*\)\s*\(\s*[a-z]\s*\)$/i.test(m[0]));
    items.brackets = ans(hits.length ? 'no' : 'yes', hits.length ? `${hits.length} place(s) with two bracketed expressions side by side – combine them in one bracket, separated by “;”` : 'No back-to-back brackets', hits.slice(0, 15).map(m => `“${around(R0, m.index, m[0].length, 120)}”`));
  }
  {
    const all = `${main} ${tables.map(t => `${t.rows.flat().join(' ')} ${t.footnote}`).join(' ')}`;
    const count = re => (all.match(re) || []).length;
    const sd = count(/±\s*(?:SD|S\.D\.?)\b|\bmean\s*(?:±|\+\/-)\s*(?:standard deviation|SD|S\.D\.?)\b|\bstandard deviation\b/gi);
    const sem = count(/±\s*(?:SEM|S\.E\.M\.?|SE|S\.E\.?)\b|\bmean\s*(?:±|\+\/-)\s*(?:standard error|SEM|SE)\b|\bstandard error\b/gi);
    const med = count(/\bmedian\s*\(\s*(?:range|IQR|interquartile|min)/gi);
    const pm = count(/\d\s*±\s*\d/g);
    const kinds = [sd && `Mean ± SD (${sd}×)`, sem && `Mean ± SEM (${sem}×)`, med && `Median (range / IQR) (${med}×)`].filter(Boolean);
    if (!pm && !kinds.length) items.variation = ans('na', 'No mean ± variation or median values reported');
    else if (pm && !kinds.length) items.variation = ans('no', `${pm} value(s) written as “x ± y” but the text, tables and legends never say whether ± is SD or SEM`);
    else items.variation = ans(sd && sem ? 'no' : 'yes', sd && sem ? `Both SD and SEM are used: ${kinds.join(', ')} – report one consistently` : `Reported as ${kinds.join(', ')}`, []);
  }
  items['results-figures'] = ans(null, 'The values drawn in the figures cannot be read from the file: the editor compares the Results text with each figure', [], 'manual');
  {
    if (!tables.length) items['results-tables'] = docx ? ans('na', 'The manuscript has no tables') : ans(null, 'The tables can only be read from a Word file: the editor compares them with the Results', [], 'manual');
    else {
      // numbers in Results sentences that cite a table must be in that table
      const bad = [];
      let checked = 0;
      const sentences = (results || main).split(/(?<=[.!?])\s+(?=[A-Z(])/);
      for (const s of sentences) {
        // each number belongs to the citation that follows it ("45.2 U/L (Table 1) ... 32.5% (Fig. 2)")
        let from = 0;
        for (const c of s.matchAll(/\bTables?\s*(\d+)|\bFig(?:ure)?s?\.?\s*\d+/gi)) {
          const seg = s.slice(from, c.index);
          from = c.index + c[0].length;
          if (!c[1]) continue;
          const n = +c[1];
          const tt = tables.filter(t => t.number === n).map(t => t.rows.flat().join(' | ')).join(' | ');
          if (!tt) continue;
          for (const x of uniq((seg.match(/(?<![\w.])\d+\.\d+(?:\s*%)?|(?<![\w.])\d+\s*%/g) || []).map(v => v.replace(/\s+/g, '')))) {
            if (/^0\.0[15]$|^0\.001$/.test(x)) continue;
            checked++;
            if (!new RegExp(`(?<![\\d.])${x.replace('%', '').replace('.', '\\.')}(?!\\d)`).test(tt)) bad.push(`${x} (Table ${n}): “${clip(s, 160)}”`);
          }
        }
      }
      items['results-tables'] = !checked ? ans(null, `${tables.length} table(s); the Results text quotes no values from them to compare (the editor checks)`, [], 'manual')
        : ans(bad.length ? 'no' : 'yes', bad.length ? `${bad.length} of ${checked} values quoted from the tables are not in the table cited` : `All ${checked} values quoted from the tables match the table cited`, bad);
    }
  }

  // ---- Figures
  const caps = figureCaptions(lines);
  const capLines = new Set(caps.map(c => c.text));
  const textNoCaps = lines.filter(l => !capLines.has(l.trim())).join('\n');
  {
    const order = callouts(textNoCaps.slice(mainStart > 0 ? Math.max(0, textNoCaps.indexOf(main.slice(0, 40))) : 0), 'fig');
    const numbered = caps.map(c => c.n);
    if (!order.length && !numbered.length) items['fig-order'] = ans('na', 'The manuscript has no figures');
    else {
      const problems = orderCheck(order, numbered, 'fig');
      items['fig-order'] = ans(problems.length ? 'no' : 'yes', problems.length ? `Figure citations out of order or missing` : `Figures ${order.join(', ')} cited in order`, problems);
    }
  }
  {
    const figInfo = figures.map(f => ({ name: f.name, ...RS.imageInfo(f.buffer, f.name) }));
    const fc = !figInfo.length && buffer ? await RS.measureFigures(buffer, filename).catch(() => null) : null;
    const tiff600 = f => f.format === 'TIFF' && f.dpi != null && f.dpi >= 570;
    const named = f => `${f.name} (${f.format}${f.dpi ? `, ${f.dpi} dpi` : ', resolution not recorded'})`;
    const list = figInfo.length ? figInfo : fc?.checked ? fc.figures : [];
    if (list.length) {
      const bad = list.filter(f => !tiff600(f));
      items['fig-tiff'] = ans(bad.length ? 'no' : 'yes', `${list.length} figure${figInfo.length ? ' file' : ''}(s): ${list.length - bad.length} TIFF at 600 dpi`, bad.map(f => `Not TIFF at 600 dpi: ${named(f)}`));
    } else if (caps.length) items['fig-tiff'] = ans('no', fc?.reason === 'pdf' ? 'The manuscript is a PDF: upload the figure files to check their format and resolution' : `${caps.length} figure caption(s) but no figure files or pictures in the Word file to check: upload the figure files`);
    else items['fig-tiff'] = ans('na', 'The manuscript has no figures');
  }
  items['fig-panels'] = ans(caps.length ? null : 'na', caps.length ? 'Panel letters are drawn inside the figures: the editor checks that they are bold and in the top-left corner of each panel' : 'The manuscript has no figures', [], caps.length ? 'manual' : 'auto');
  {
    if (!caps.length) items['fig-captions'] = ans('na', 'No figure captions found');
    else {
      const det = [];
      for (const c of caps) {
        const t = c.text;
        const data = /±|\bmean\b|\bSD\b|\bSEM\b|\*|#|\bp\s*[<≤=]|signific|\bn\s*=|\bvalues?\b|\bdata\b|graph|chart|\blevels?\b|\bexpression\b|\bconcentration/i.test(t);
        const miss = [];
        if (data) {
          if (!/±|mean\s*(?:±|\+\/-)|\bSD\b|\bSEM\b|median|standard (?:deviation|error)/i.test(t)) miss.push('data format (mean ± SD / SEM)');
          if (!/\bn\s*=\s*\d|\(\s*n\s*=|\b\d+\s*(?:rats|mice|animals|patients|replicates|independent experiments)/i.test(t)) miss.push('sample size (n)');
          if (!/ANOVA|t-?test|Tukey|Dunnett|Bonferroni|Sidak|Newman|Duncan|chi-?square|Mann|Kruskal|Wilcoxon|Fisher|Student|LSD|post[- ]hoc/i.test(t)) miss.push('statistical test');
          if (/\*|#|†|‡/.test(t) || /signific/i.test(t)) { if (!/[*#†‡]\s*(?:p|P|indicates?|denotes?|represents?)?\s*[<≤]|[*#†‡][^.;]{0,40}p\s*[<≤]/.test(t)) miss.push('meaning of the significance symbols'); }
          else miss.push('meaning of the significance symbols (none defined)');
        }
        const { never } = abbreviationCheck(t);
        const abbrs = uniq((t.match(/\b[A-Z][A-Za-z0-9-]*[A-Z][A-Za-z0-9-]*\b/g) || []).map(abbrToken).filter(a => a.length >= 2 && a.length <= 10 && !COMMON_ABBR.has(a) && !isFormula(a) && !/^(?:[IVXLC]+|Fig)$/.test(a)));
        const undefinedHere = abbrs.filter(a => !new RegExp(`\\b${a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*(?:[:=,]|\\()|\\(\\s*${a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\)`).test(t));
        void never;
        if (undefinedHere.length) miss.push(`abbreviations not defined in the caption: ${undefinedHere.slice(0, 8).join(', ')}`);
        if (miss.length) det.push(`Fig. ${c.n}: missing ${miss.join('; ')}`);
      }
      items['fig-captions'] = ans(det.length ? 'no' : 'yes', det.length ? `${det.length} of ${caps.length} figure caption(s) incomplete` : `All ${caps.length} figure captions define their abbreviations and state the data format, n, test and symbols`, det);
    }
  }
  items['fig-axes'] = ans(caps.length ? null : 'na', caps.length ? 'Axis labels are drawn inside the figures: the editor compares them with the legends and the text' : 'The manuscript has no figures', [], caps.length ? 'manual' : 'auto');
  {
    const micro = caps.filter(c => /microscop|micrograph|histolog|histopatholog|\bH\s*&\s*E\b|stain(?:ed|ing)|immunohisto|immunofluoresc|confocal|\bSEM\b(?! ?[,;)])|\bTEM\b|magnification|×\s*\d|\d+\s*[x×]\b/i.test(c.text));
    if (!micro.length) items['fig-scale'] = ans('na', 'No microscopy images among the figures');
    else {
      const det = [];
      for (const c of micro) {
        const mag = /magnification|×\s*\d|\b\d+\s*[x×]\b|\bx\s?\d{2,4}\b/i.test(c.text);
        const bar = /scale bars?|bars?\s*(?:=|represents?|indicates?)|\d+\s*(?:µm|μm|um|nm|mm)\b/i.test(c.text);
        if (!mag || !bar) det.push(`Fig. ${c.n}: ${[!mag && 'no magnification', !bar && 'no scale bar'].filter(Boolean).join(' and ')} in the caption`);
      }
      items['fig-scale'] = ans(det.length ? 'no' : 'yes', `${micro.length} microscopy figure(s)${det.length ? '' : ': magnification and scale bar stated in every caption (check that the bars are drawn in the images)'}`, det);
    }
  }

  // ---- Tables
  {
    const numbered = uniq([...tables.map(t => t.number), ...lines.filter(l => /^\s*Table\s*\d+\s*[.:–-]/i.test(l)).map(l => +l.match(/\d+/)[0])]);
    const order = callouts(lines.filter(l => !/^\s*Table\s*\d+\s*[.:–-]/i.test(l)).join('\n').slice(Math.max(0, body.indexOf(main.slice(0, 40)))), 'table');
    if (!numbered.length && !order.length) items['table-order'] = ans('na', 'The manuscript has no tables');
    else {
      const problems = orderCheck(order, numbered, 'table');
      items['table-order'] = ans(problems.length ? 'no' : 'yes', problems.length ? 'Table citations out of order or missing' : `Tables ${order.join(', ')} cited in order`, problems);
    }
  }
  {
    if (!tables.length) items['table-footnotes'] = docx ? ans('na', 'The manuscript has no tables') : ans(null, 'Tables can only be read from a Word file: the editor checks the footnotes', [], 'manual');
    else {
      const det = [];
      for (const t of tables) {
        const cells = t.rows.flat().join(' ');
        const foot = t.footnote || '';
        const miss = [];
        const numeric = (cells.match(/\d+(?:\.\d+)?/g) || []).length > 6;
        if (numeric) {
          if (/±/.test(cells) && !/\bSD\b|\bSEM\b|\bSE\b|standard (?:deviation|error)|S\.D\.|S\.E\.M/i.test(foot + t.caption)) miss.push('data format (mean ± SD / SEM)');
          if (!/\bn\s*=\s*\d|\(\s*n\s*=|\bn\s*\d/i.test(foot + t.caption + cells)) miss.push('sample size (n)');
          if (/[*#†‡]|\bsignific|\bp\s*[<≤]/i.test(cells) && !/ANOVA|t-?test|Tukey|Dunnett|Bonferroni|chi-?square|Mann|Kruskal|Wilcoxon|Fisher|Student|post[- ]hoc|LSD|Duncan/i.test(foot + t.caption)) miss.push('statistical test');
          if (/[*#†‡]/.test(cells) && !/[*#†‡][^.;]{0,50}(?:p\s*[<≤]|signific)/i.test(foot)) miss.push('meaning of the significance symbols');
          if (/(?<=\d)\s*[a-e]{1,2}\b/.test(cells) && !/superscript|different letters|letters? (?:indicate|denote|show)|values? with (?:different|the same) letters?/i.test(foot)) miss.push('meaning of the superscript letters');
        }
        const abbrs = uniq((cells.match(/\b[A-Z][A-Za-z0-9-]*[A-Z][A-Za-z0-9-]*\b/g) || []).map(abbrToken).filter(a => a.length >= 2 && a.length <= 10 && !COMMON_ABBR.has(a) && !isFormula(a) && !/^[IVXLC]+$/.test(a)));
        const und = abbrs.filter(a => !(foot + t.caption).includes(a));
        if (und.length) miss.push(`abbreviations not defined in the footnote: ${und.slice(0, 8).join(', ')}`);
        if (!foot && numeric) miss.unshift('no footnote under the table');
        const line = `Table ${t.number}: ${miss.join('; ')}`;
        if (miss.length && !det.includes(line)) det.push(line);
      }
      items['table-footnotes'] = ans(det.length ? 'no' : 'yes', det.length ? `${det.length} of ${tables.length} table(s) with an incomplete footnote` : `All ${tables.length} table footnotes are complete`, det);
    }
  }
  {
    if (!tables.length) items.decimals = docx ? ans('na', 'The manuscript has no tables') : ans(null, 'Tables can only be read from a Word file: the editor checks the decimal places', [], 'manual');
    else {
      const det = [];
      const dp = v => (v.split('.')[1] || '').length;
      for (const t of tables) {
        const rows = t.rows.filter(r => r.length > 1);
        if (rows.length < 2) continue;
        const numIn = c => (String(c).match(/(?<![\w.])\d+(?:\.\d+)?(?![\w.])/g) || []);
        // a row is a variable when the first column names it (text) and the others are values; else a column is
        const textFirst = rows.slice(1).filter(r => !numIn(r[0]).length).length >= (rows.length - 1) * 0.6;
        const series = textFirst ? rows.slice(1).map(r => ({ name: r[0], vals: r.slice(1) })) : rows[0].map((h, j) => ({ name: h, vals: rows.slice(1).map(r => r[j] || '') }));
        for (const s of series) {
          // the first number of each cell (a mean), the second (its SD / SEM): each compared within the variable
          const firsts = s.vals.map(v => numIn(v)[0]).filter(x => x && x.includes('.'));
          const seconds = s.vals.map(v => (String(v).match(/±\s*(\d+(?:\.\d+)?)/) || [])[1]).filter(Boolean);
          const a = uniq(firsts.map(dp)), b = uniq(seconds.map(dp));
          if (a.length > 1 || b.length > 1) det.push(`Table ${t.number}, “${clip(s.name, 40)}”: ${a.length > 1 ? `values with ${a.sort().join(' and ')} decimals` : ''}${a.length > 1 && b.length > 1 ? '; ' : ''}${b.length > 1 ? `SD / SEM with ${b.sort().join(' and ')} decimals` : ''}`);
        }
      }
      items.decimals = ans(det.length ? 'no' : 'yes', det.length ? `${det.length} variable(s) with mixed decimal places` : `Each variable uses the same number of decimal places in all ${tables.length} table(s)`, det);
    }
  }

  // ---- Discussion
  {
    const D = discussion + (conclusion ? `\n${conclusion}` : '');
    const lim = D.match(/[^.]*\b(?:limitations?|limited by|shortcomings?|drawbacks?|a weakness)\b[^.]*\./i);
    const fut = D.match(/[^.]*\b(?:future (?:studies|research|work|investigations?|trials?)|further (?:studies|research|investigations?|work|trials?) (?:are|is|should|will|would|could|may)|should be (?:explored|investigated|studied))\b[^.]*\./i);
    // at the end: in the last 40% of the Discussion, or among its last four sentences
    const limEnd = lim ? D.indexOf(lim[0]) + lim[0].length : 0;
    const end = lim ? limEnd >= D.length * 0.6 || D.slice(limEnd).split(/(?<=[.!?])\s+/).filter(x => x.trim().length > 20).length <= 3 : false;
    if (ai) items.limitations = ans(ai.limitationsStated && ai.futureDirectionsStated && ai.limitationsAtEnd ? 'yes' : 'no', `${ai.discussionReason} (read by AI)`, [lim ? `Limitation: “${clip(lim[0], 200)}”` : 'No limitation stated', fut ? `Future: “${clip(fut[0], 200)}”` : 'No future direction stated'], 'ai');
    else items.limitations = ans(!D ? 'no' : lim && fut && end ? 'yes' : 'no', !D ? 'No Discussion heading was found' : `${lim ? (end ? 'Limitations at the end of the Discussion' : 'Limitations stated, but not at the end of the Discussion') : 'No limitations stated'}; ${fut ? 'future directions stated' : 'no future directions'}`,
      [lim && `“${clip(lim[0], 200)}”`, fut && `“${clip(fut[0], 200)}”`].filter(Boolean));
  }

  // ---- Declarations
  {
    const all = `${body}\n${refsText.slice(0, 2000)}`;
    const need = [
      ['Acknowledgments', /\backnowledge?ments?\b/i], ['Authors’ contributions', /\b(?:authors?['’]?\s*contributions?|contribution of authors|CRediT|author statement)\b/i],
      ['Funding', /\bfunding\b|\bfinancial support\b|\bgrant (?:no|number)/i], ['Data availability statement', /\bdata (?:availability|sharing|access)\b|\bavailability of (?:data|materials)\b/i],
      ['Ethical approval', /\bethic(?:al|s) (?:approval|statement|committee|clearance|review)|\binstitutional review board\b|\bIRB\b|\bIACUC\b|\bethical considerations?\b/i], ['Conflict of interest', /\bconflicts? of interests?\b|\bcompeting interests?\b|\bdeclaration of interests?\b/i]
    ];
    const missing = need.filter(([, re]) => !re.test(all)).map(([n]) => n);
    items.declarations = ans(missing.length ? 'no' : 'yes', missing.length ? `Missing: ${missing.join(', ')}` : 'Acknowledgments, Authors’ contributions, Funding, Data availability, Ethical approval and Conflict of interest are all present', missing.map(n => `${n}: not found`));
  }
  {
    const r = screening || null;
    const pl = r?.plagiarism && !r.plagiarism.error && !r.plagiarism.pending ? r.plagiarism.summary : null;
    const num = v => (v === '' || v == null || !Number.isFinite(Number(v)) ? null : Number(v));
    const aiPct = num(scores.ai) ?? (num(r?.papermill?.details?.aiWriting?.score) ?? null);
    const si = num(scores.si) ?? num(pl?.similarity);
    const single = num(scores.single) ?? num(pl?.largestSource);
    const parts = [], bad = [];
    if (aiPct != null) { parts.push(`AI ${aiPct}%`); if (aiPct > 30) bad.push(`AI ${aiPct}% (no more than 30%)`); }
    if (si != null) { parts.push(`overall similarity ${si}%`); if (si > 19) bad.push(`Overall similarity ${si}% (no more than 19%)`); }
    if (single != null) { parts.push(`largest single source ${single}%`); if (single > 5) bad.push(`Largest single source ${single}% (no more than 5%)`); }
    const source = num(scores.ai) != null || num(scores.si) != null || num(scores.single) != null ? 'entered by the editor' : r ? 'from the Full Screening Report' : '';
    const missing = [aiPct == null && 'AI', si == null && 'overall similarity', single == null && 'individual similarity'].filter(Boolean);
    items.screening = !parts.length ? ans(null, 'No screening scores: pick the manuscript’s Full Screening Report or type the AI and similarity percentages', [], 'manual')
      : ans(bad.length ? 'no' : missing.length ? null : 'yes', `${parts.join(', ')} (${source})${missing.length ? `; not available: ${missing.join(', ')}` : ''}`, [...bad, ...(aiPct != null && num(scores.ai) == null ? ['AI: the portal’s AI-writing indicator (vocabulary and sentence patterns), not a detector score – type the detector’s % if the journal used one'] : [])], missing.length && !bad.length ? 'manual' : 'auto');
  }
  {
    const list = String(paperList || '').trim();
    if (!list) items['paper-list'] = ans(null, 'Paste the authors as they are on the Paper List to compare them', [], 'manual');
    else {
      const norm = s => s.normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z\s.-]/g, ' ').replace(/\s+/g, ' ').trim();
      const listed = list.split(/\s*(?:;|\n|,(?!\s*(?:Jr|Sr)\b)|\band\b|&)\s*/).map(norm).filter(x => x.length > 2);
      const mine = (meta.authors || []).map(a => norm(a.name));
      const det = [];
      const nk = s => s.toLowerCase();
      mine.forEach((m, i) => { if (!listed.some(l => l === m)) det.push(`Manuscript: “${m}” – ${listed.some(l => nk(l) === nk(m)) ? 'differs in capitals' : listed[i] ? `Paper List has “${listed[i]}”` : 'not on the Paper List'}`); });
      listed.forEach(l => { if (!mine.some(m => nk(m) === nk(l))) det.push(`Paper List: “${l}” – not among the manuscript’s authors`); });
      if (mine.length === listed.length && !det.length && mine.some((m, i) => m !== listed[i])) det.push('Same names in a different order');
      items['paper-list'] = ans(det.length ? 'no' : 'yes', det.length ? `${det.length} difference(s) between the manuscript’s ${mine.length} author(s) and the Paper List’s ${listed.length}` : `All ${mine.length} author names match the Paper List exactly`, det);
    }
  }

  // ---- Language and style
  {
    const hits = [];
    const T = main.replace(/[“"][^”"]{0,300}[”"]/g, ' ');
    for (const m of T.matchAll(/\b(I|we|We|our|Our|us|Us|my|My|ours)\b/g)) {
      if (m[1] === 'I' && /\b(?:phase|type|class|grade|stage|table|fig\.?|figure|group|complex|schedule|compound|part|section|experiment|study|level|category|series|day|week|model|lane|area|zone|region|site|form|isoform|chapter|appendix|period|cycle|trial|step)\s*$/i.test(T.slice(Math.max(0, m.index - 14), m.index))) continue;
      hits.push(m);
    }
    const counts = {};
    for (const m of hits) counts[m[1].toLowerCase()] = (counts[m[1].toLowerCase()] || 0) + 1;
    items.pronouns = ans(hits.length ? 'no' : 'yes', hits.length ? `${hits.length} personal pronoun(s): ${Object.entries(counts).map(([w, n]) => `${w} ${n}×`).join(', ')}` : 'No personal pronouns in the main text', hits.slice(0, 15).map(m => `“${around(T, m.index, m[1].length, 110)}”`));
  }
  {
    const det = [];
    const hs = S.heads.filter(h => h.key !== 'abstract').map(h => h.line.trim().toLowerCase());
    for (const h of uniq(hs.filter((x, i) => hs.indexOf(x) !== i))) det.push(`Heading repeated: “${h}”`);
    const seen = new Map();
    // the legends' standard lines are repeated on purpose (each caption and table footnote states n, mean ± SD, symbols)
    const keyOf = x => x.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
    const legend = new Set([...caps.map(c => c.text), ...tables.map(t => t.footnote || '')].flatMap(x => x.split(/(?<=[.!?])\s+/)).map(keyOf));
    const capSet = new Set(caps.map(c => c.text));
    for (const s of lines.filter(l => !capSet.has(l.trim())).join('\n').slice(Math.max(0, body.indexOf(main.slice(0, 40)))).split(/(?<=[.!?])\s+/)) {
      const k = keyOf(s);
      if (k.split(' ').length < 12 || legend.has(k) || /\b(?:p\s*[<>]|mean\s*±|n\s*=\s*\d)/i.test(s) && /signific|compared/i.test(s) && s.length < 200) continue;
      if (seen.has(k)) { if (seen.get(k) === 1) det.push(`Sentence repeated: “${clip(s, 140)}”`); seen.set(k, 2); } else seen.set(k, 1);
    }
    for (const m of body.matchAll(/\[(?:insert|author|citation|cite|ref|reference|xx+|tbd|todo|add|name|year)[^\]]{0,30}\]|\bX{3,}\b|\bTBD\b|\bTODO\b|lorem ipsum|Error! (?:Reference source not found|Bookmark not defined)|\?\?\?+|\[\s*\]|<\s*insert[^>]*>|\(\s*\)|\bxx\.xx\b/gi)) det.push(`Placeholder: “${around(body, m.index, m[0].length, 100)}”`);
    items.duplicates = ans(det.length ? 'no' : 'yes', det.length ? `${det.length} problem(s): repeated headings, repeated sentences or unfilled placeholders` : 'No repeated headings, repeated sentences or placeholders', det);
  }
  {
    // review / case report / original research: the rules tell these apart reliably (no second AI call)
    const type = RS.articleType(title, abstract, body);
    const kind = /\bmini[- ]?review\b/i.test(title) ? ['mini-review', 4000] : /\b(?:perspective|commentary|viewpoint|opinion)\b/i.test(title) ? ['perspective', 4000]
      : type.key === 'case-report' ? ['case report', 2000] : (['systematic-review', 'scoping-review'].includes(type.key) || /review/i.test(type.specify || '') || /\breview\b/i.test(title)) ? ['review', 12000] : ['original research', 8000];
    const tableWords = tables.reduce((a, t) => a + words(t.rows.flat().join(' ')), 0);
    const n = Math.max(0, -tableWords + words(main.replace(new RegExp(caps.map(c => c.text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') || '$^', 'g'), '')));
    items['word-count'] = ans(n <= kind[1] ? 'yes' : 'no', `About ${n.toLocaleString('en-US')} words without the abstract and references; ${kind[0]}: at most ${kind[1].toLocaleString('en-US')}`);
    items._type = { key: type.key, kind: kind[0] };
  }

  // ---- Reporting checklist
  {
    const T = RS.TYPES.find(t => t.key === items._type.key);
    const guide = T?.guideline || null;
    const ctext = checklists.map(c => c.text).join('\n');
    if (!guide && !checklists.length) items['reporting-checklist'] = ans('na', `No reporting guideline applies to this article type (${items._type.kind}, ${T?.label || 'Others'})`);
    else if (!checklists.length) {
      const inText = /\b(?:CONSORT|STROBE|RECORD|CARE|PRISMA(?:-ScR)?|ARRIVE|TREND)\b[^.\n]{0,60}checklist/i.test(body);
      items['reporting-checklist'] = ans('no', `${T?.label}: the ${guide} checklist is required${inText ? ' (the text mentions it)' : ''} – upload the checklist file the authors sent to check it`);
    } else {
      const named = (ctext.match(/\b(?:CONSORT|STROBE|RECORD|CARE|PRISMA(?:-ScR)?|ARRIVE|TREND|STARD|TRIPOD|COREQ|CHEERS|SPIRIT|SQUIRE)\b/g) || [])[0] || null;
      const rows = ctext.split('\n').filter(l => l.trim().length > 15);
      const withPage = rows.filter(l => /\b(?:page|pg\.?|p\.)\s*\d+|\b(?:lines?|ln\.?)\s*\d+|\t\s*\d{1,3}(?:\s*[-–,]\s*\d{1,3})*\s*$|\s\d{1,3}(?:\s*[-–,]\s*\d{1,3})*\s*$/i.test(l));
      const na = rows.filter(l => /\b(?:N\/?A|not applicable)\b/i.test(l));
      const ok = named && withPage.length >= 5 && (!guide || guide.split(/\s+or\s+/).some(g => named.startsWith(g.replace(/[^A-Z-]/g, ''))));
      items['reporting-checklist'] = ans(ok ? 'yes' : 'no', `${checklists.map(c => c.name).join(', ')}: ${named ? `${named} checklist` : 'no guideline named'}; ${withPage.length} item(s) with a page or line number${na.length ? `, ${na.length} marked not applicable` : ''}${guide && named && !ok ? ` (the article type needs ${guide})` : ''}`);
    }
  }

  // ---- Supporting information
  {
    const forms = {
      'Fig. S1': /\bFig\.\s*S\d+/g, 'Figure S1': /\bFigure\s*S\d+/g, 'Supplementary Figure 1': /\bSupplementary (?:Fig(?:ure)?\.?|Figure)s?\s*\d+/gi,
      'Table S1': /\bTable\s*S\d+/g, 'Supplementary Table 1': /\bSupplementary Tables?\s*\d+/gi, 'File S1': /\b(?:File|Data(?:set)?|Material|Video)\s*S\d+/g, 'Supplementary file': /\bSupplementary (?:File|Data|Material|Information)s?\b/gi
    };
    const used = Object.entries(forms).map(([k, re]) => [k, (body.match(re) || []).length]).filter(([, n]) => n);
    if (!used.length) items.supplementary = ans('na', 'No supplementary material cited');
    else {
      const figStyles = used.filter(([k]) => /Fig/.test(k)), tabStyles = used.filter(([k]) => /Table/.test(k));
      const det = [];
      if (figStyles.length > 1) det.push(`Supplementary figures cited in ${figStyles.length} ways: ${figStyles.map(([k, n]) => `“${k}” ${n}×`).join(', ')}`);
      if (tabStyles.length > 1) det.push(`Supplementary tables cited in ${tabStyles.length} ways: ${tabStyles.map(([k, n]) => `“${k}” ${n}×`).join(', ')}`);
      if (/Supplementary (?:Fig|Table)/i.test(used.map(u => u[0]).join(' '))) det.push('PJPS form: “Fig. S1”, “Table S1”');
      const sOrder = callouts(body.replace(/\bFig(?:ure)?\.?\s*S(\d+)/g, 'Fig. $1x'), 'fig');
      void sOrder;
      items.supplementary = ans(det.length ? 'no' : 'yes', `Cited as ${used.map(([k, n]) => `“${k}” (${n}×)`).join(', ')}`, det);
    }
  }

  // ---- References
  {
    if (!refs.length) items['journal-abbrev'] = ans('no', 'No reference list was found');
    else {
      const nlm = await nlmP;
      const cp = C.checkCompliance(refs, { records: [], body, nlm });
      const bad = cp.entries.filter(e => e.deviations.some(d => d.rule === 'journal' && d.severity !== 'info'));
      const det = bad.map(e => { const d = e.deviations.find(x => x.rule === 'journal'); return `[${e.index}] ${clip(d.found || '', 70)}${d.expected ? ` → ${d.expected}` : ''}: ${d.message}`; });
      items['journal-abbrev'] = ans(bad.length ? 'no' : 'yes', bad.length ? `${bad.length} of ${refs.length} references with the journal name not abbreviated as PJPS asks (ISO / NLM abbreviation, comma after it)` : `Journal names of all ${refs.length} references abbreviated as PJPS asks`, det);
    }
  }
  {
    if (!docx) {
      const n = (body.match(/\bet\.?\s*al\b/g) || []).length;
      items['et-al'] = ans(n ? null : 'na', n ? `${n} “et al.”; italics can only be checked in a Word file` : 'No “et al.” in the text', [], n ? 'manual' : 'auto');
    } else {
      let it = 0, plain = 0;
      const ex = [], dots = [];
      for (const p of docx.paras) for (const m of p.text.matchAll(/\bet\.?\s*al\b(\.?)/g)) {
        const all = [...Array(m[0].length).keys()].filter(k => /\S/.test(m[0][k])).every(k => p.ital[m.index + k]);
        if (all) it++; else { plain++; if (ex.length < 12) ex.push(`Not italic: “${clip(p.text.slice(Math.max(0, m.index - 40), m.index + 20), 70)}”`); }
        if (!m[1] && !/^\./.test(p.text.slice(m.index + m[0].length)) && dots.length < 5) dots.push(`Without the full stop: “${clip(p.text.slice(Math.max(0, m.index - 30), m.index + 15), 60)}”`);
      }
      items['et-al'] = !(it + plain) ? ans('na', 'No “et al.” in the manuscript') : ans(plain || dots.length ? 'no' : 'yes', plain ? `${plain} of ${it + plain} “et al.” not in italics` : dots.length ? `All ${it} in italics; ${dots.length} without the full stop` : `All ${it} “et al.” in italics`, [...ex, ...dots]);
    }
  }

  // ---- Data integrity software
  {
    const r = screening;
    if (!r) items.integrity = ans(null, 'Pick the manuscript’s Full Screening Report to read the data integrity results', [], 'manual');
    else {
      const sc = r.screening || {};
      const pm = r.papermill?.risk?.level, im = r.images?.summary?.level, pl = r.plagiarism?.summary?.level;
      const det = [
        pm && `Paper mill risk: ${pm}`, im && `Image integrity: ${im}`, pl && `Similarity: ${{ good: 'acceptable', warn: 'to check', bad: 'high' }[pl] || pl}`,
        r.references?.summary && `References: ${r.references.summary.suspicious || 0} not found, ${r.references.summary.retracted || 0} retracted`,
        sc.recommendationLabel && `Recommendation: ${sc.recommendationLabel}`, ...(sc.reasons || []).slice(0, 6)
      ].filter(Boolean);
      const okay = (!pm || pm === 'LOW') && (!im || im === 'LOW') && pl !== 'bad' && !(r.references?.summary?.retracted > 0) && (!sc.recommendation || sc.recommendation === 'proceed');
      items.integrity = ans(okay ? 'yes' : 'no', `Full Screening Report${r.meta?.manuscriptCode ? ` ${r.meta.manuscriptCode}` : ''}: ${okay ? 'no integrity concern' : 'concerns to resolve before publication'}`, det);
    }
  }

  const type = items._type;
  delete items._type;
  const sheet = {
    msNo: manuscriptNo || (String(filename).match(/(?:G\.?P|PJPS|MS)[-_\s.]*(\d{4,6})/i) || String(filename).match(/\b(\d{5})\b/) || [])[1] || '',
    title, filename, articleType: type, items, comments: '',
    sources: { docx: !!docx, tables: tables.length, figureFiles: figures.length, checklists: checklists.map(c => c.name), screeningId: screening?.id || null, ai: ai?.model || null },
    checkedAt: new Date().toISOString()
  };
  return finish(sheet);
}

/** The counts and the outcome, after any answer changed */
function finish(sheet) {
  const v = ITEMS.map(i => sheet.items[i.key]?.value ?? null);
  const s = { yes: v.filter(x => x === 'yes').length, no: v.filter(x => x === 'no').length, na: v.filter(x => x === 'na').length, open: v.filter(x => x == null).length, total: ITEMS.length };
  sheet.summary = s;
  sheet.outcome = s.no ? 'corrections' : s.open ? 'to-check' : 'ready';
  return sheet;
}

/** The editor's changes: { items: { key: 'yes'|'no'|'na'|null }, msNo, title, comments, notes: { key: text } } */
function applyEdits(sheet, e = {}) {
  for (const [k, val] of Object.entries(e.items || {})) if (sheet.items[k] && ['yes', 'no', 'na', null].includes(val)) sheet.items[k].value = val;
  for (const [k, val] of Object.entries(e.notes || {})) if (sheet.items[k]) sheet.items[k].note = String(val || '').slice(0, 1000);
  if (e.msNo !== undefined) sheet.msNo = String(e.msNo).slice(0, 40);
  if (e.title !== undefined) sheet.title = String(e.title).slice(0, 400);
  if (e.comments !== undefined) sheet.comments = String(e.comments).slice(0, 4000);
  return finish(sheet);
}

// ------------------------------------------------------------------ the journal's Word form, filled

const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const run = (t, { bold = false, size = 20 } = {}) => `<w:r><w:rPr>${bold ? '<w:b/>' : ''}<w:sz w:val="${size}"/></w:rPr><w:t xml:space="preserve">${esc(t)}</w:t></w:r>`;
const para = (t, o) => `<w:p>${run(t, o)}</w:p>`;

async function toDocx(sheet) {
  const z = await JSZip.loadAsync(fs.readFileSync(TEMPLATE));
  let xml = await z.file('word/document.xml').async('string');
  const tbl = xml.match(/<w:tbl>[\s\S]*?<\/w:tbl>/)[0];
  let k = 0;
  const filled = tbl.replace(/<w:tr[ >][\s\S]*?<\/w:tr>/g, tr => {
    const cells = tr.match(/<w:tc>[\s\S]*?<\/w:tc>/g) || [];
    if (cells.length !== 5 || !/<w:numPr>/.test(tr)) return tr;
    const item = ITEMS[k++];
    const val = item && sheet.items[item.key]?.value;
    const col = { yes: 2, no: 3, na: 4 }[val];
    if (col == null) return tr;
    const cell = cells[col];
    // the mark in the cell's paragraph (centred), keeping the cell's own properties
    const mark = `<w:r><w:rPr><w:b/><w:sz w:val="22"/></w:rPr><w:t>✓</w:t></w:r>`;
    const newCell = /<w:p\b[^>]*\/>/.test(cell) ? cell.replace(/<w:p\b([^>]*)\/>/, `<w:p$1><w:pPr><w:jc w:val="center"/></w:pPr>${mark}</w:p>`) : cell.replace(/<\/w:p>/, `${mark}</w:p>`);
    return tr.replace(cell, newCell);
  });
  const s = sheet.summary;
  const head = [
    para(`MS No: ${sheet.msNo || '—'}`, { bold: true, size: 22 }), para(`Title: ${sheet.title || ''}`, { size: 20 }),
    para(`Checked: ${new Date(sheet.checkedAt).toISOString().slice(0, 10)} · ${s.yes} Yes, ${s.no} No, ${s.na} NA${s.open ? `, ${s.open} to check by the editor` : ''}`, { size: 20 })
  ].join('');
  const findings = [para('Findings', { bold: true, size: 24 })];
  let n = 0;
  for (const [, label, list] of SECTIONS) {
    for (const [key, q] of list) {
      n++;
      const a = sheet.items[key];
      if (!a) continue;
      const v = a.value === 'yes' ? 'Yes' : a.value === 'no' ? 'No' : a.value === 'na' ? 'NA' : 'To check';
      findings.push(para(`${n}. ${label} – ${clip(q, 120)}: ${v}`, { bold: true, size: 20 }));
      if (a.evidence) findings.push(para(a.evidence, { size: 18 }));
      for (const d of (a.value === 'no' ? a.details : a.details.slice(0, 3)) || []) findings.push(para(`• ${d}`, { size: 18 }));
      if (a.note) findings.push(para(`Editor: ${a.note}`, { size: 18 }));
    }
  }
  if (sheet.comments) findings.push(para('Comments', { bold: true, size: 22 }), para(sheet.comments, { size: 20 }));
  xml = xml.replace(tbl, `${head}${filled}${findings.join('')}`);
  z.file('word/document.xml', xml);
  return z.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

module.exports = { analyse, finish, applyEdits, toDocx, readDocx, SECTIONS, ITEMS };
