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
/** The numbers of a text by value ("1,547" -> 1547), for comparing values written differently */
function numbersIn(text) {
  const out = [];
  for (const m of String(text || '').matchAll(/(?<![\w.])\d{1,3}(?:,\d{3})+(?:\.\d+)?(?![\d])|(?<![\w.])\d+(?:\.\d+)?/g)) out.push(m[0].replace(/,/g, ''));
  return out;
}
/** x ("60.0%", "45.2") is among the numbers: the same value, or the same when rounded to the less precise of the two
 * ("45.23" in a table, "45.2" in the text) */
function hasNumber(x, nums) {
  const s = x.replace(/[%\s]/g, '');
  const v = Number(s), d = (s.split('.')[1] || '').length;
  return nums.some(n => {
    const w = Number(n), e = (n.split('.')[1] || '').length;
    if (w === v) return true;
    const p = Math.min(d, e);
    return p < Math.max(d, e) && p >= 1 && Math.abs(w - v) <= 0.5 * 10 ** -p + 1e-9;
  });
}
const ans = (value, evidence, details = [], how = 'auto') => ({ value, auto: value, evidence: clip(evidence, 600), details: details.slice(0, 25).map(d => clip(d, 300)), how });
const COUNTRIES = /\b(?:USA|U\.S\.A\.?|United States|UK|U\.K\.|United Kingdom|England|Germany|France|Italy|Spain|Switzerland|Netherlands|Belgium|Sweden|Denmark|Norway|Finland|Austria|Ireland|Poland|Czech Republic|Hungary|Portugal|Greece|Turkey|T[üu]rkiye|Israel|Iran|Iraq|Saudi Arabia|UAE|United Arab Emirates|Qatar|Kuwait|Egypt|Nigeria|South Africa|Kenya|India|Pakistan|Bangladesh|Sri Lanka|Nepal|China|P\.?\s?R\.?\s?China|Japan|Korea|Republic of Korea|Taiwan|Hong Kong|Singapore|Malaysia|Thailand|Indonesia|Vietnam|Philippines|Australia|New Zealand|Canada|Mexico|Brazil|Argentina|Chile|Colombia|Russia|Ukraine)\b/;

// ------------------------------------------------------------------ the Word file: runs with their formatting, tables

const decodeXml = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
// Symbol-font characters (<w:sym w:char="F0B1"/>): ± ≤ ≥ × and the Greek letters written with the Symbol font
const SYMBOL = { B1: '±', A3: '≤', B3: '≥', B4: '×', 61: 'α', 62: 'β', 63: 'χ', 64: 'δ', 67: 'γ', '6B': 'κ', '6D': 'μ', 70: 'π', 73: 'σ' };
const symChar = c => SYMBOL[String(c || '').toUpperCase().replace(/^F0/, '')] || ' ';
/** A paragraph's text with an italic flag per character */
function paraOf(xml) {
  let text = '', ital = [];
  for (const r of xml.match(/<w:r[ >][\s\S]*?<\/w:r>/g) || []) {
    const pr = (r.match(/<w:rPr>[\s\S]*?<\/w:rPr>/) || [''])[0];
    const it = /<w:i(?:\s+w:val="(?:1|true|on)")?\s*\/>/.test(pr) || /<w:i>/.test(pr);
    const notIt = /<w:i\s+w:val="(?:0|false|off)"/.test(pr);
    for (const m of r.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:tab\/>|<w:br\/>|<w:sym\b[^>]*?w:char="([0-9A-Fa-f]+)"[^>]*\/>/g)) {
      const t = m[1] !== undefined ? decodeXml(m[1]) : m[2] ? symChar(m[2]) : ' ';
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
    // the caption before a table (or, failing that, right after it) and its footnotes after it
    for (const [k, t] of tables.entries()) {
      const own = paras.findIndex(p => p.table === k + 1);
      const end = own < 0 ? -1 : paras.findIndex((p, i) => i > own && p.table !== k + 1);
      const before = paras.slice(Math.max(0, own - 3), own).filter(p => !p.table && p.text.trim()).map(p => p.text.trim());
      const nextText = end > 0 ? paras.slice(end, end + 2).filter(p => !p.table).map(p => p.text.trim()) : [];
      t.caption = [...before].reverse().find(x => TABLE_CAP.test(x)) || nextText.find(x => TABLE_CAP.test(x)) || before[before.length - 1] || '';
      const after = [];
      for (let i = end; i > 0 && i < paras.length; i++) {
        const p = paras[i];
        if (p.table) break;
        const x = p.text.trim();
        if (!x) { if (after.length) break; continue; }
        if (x === t.caption) continue;
        if (!isFootnote(x) || after.length >= 4) break;
        after.push(x);
      }
      t.footnote = after.join(' ');
      // the number from its caption: "Table S1" is supplementary, a box without a "Table n" caption (abbreviations) has none
      const cm = t.caption.match(TABLE_CAP);
      t.supplementary = !!(cm && cm[1]);
      t.number = cm && !cm[1] ? +cm[2] : null;
    }
    // e-mail addresses in the footnotes, end notes and page headers (a title-page footnote "*Corresponding author: ...")
    const notes = [];
    for (const f of Object.keys(z.files).filter(n => /^word\/(?:footnotes|endnotes|header\d*|footer\d*)\.xml$/.test(n))) {
      for (const p of (await z.file(f).async('string')).match(/<w:p[ >][\s\S]*?<\/w:p>/g) || []) { const q = paraOf(p).text.trim(); if (q) notes.push(q); }
    }
    return { paras, tables, notes };
  } catch (e) { return null; }
}
const TABLE_CAP = /^table\s*(S)?\s*(\d+)\b/i;
/** A table's footnote: a short note under it ("Values are mean ± SD", "*p < 0.05", "ALT: alanine aminotransferase"),
 * not the next paragraph of the text or a heading ("2.4 Selection of ...", "Molecular docking against MexB ...") */
function isFootnote(x) {
  if (x.length > 600 || /^(?:table|fig(?:ure)?\.?)\s*S?\d+/i.test(x) || /^\d+(?:\.\d+)+\.?\s+[A-Z]/.test(x)) return false;
  if (/^(?:notes?|abbreviations?|key|source|legend|data (?:are|were|is)|values?|results? (?:are|were)|each value|all values|mean|n\s*=|[*#†‡§¶]|[a-e]\s*[,:]|\(?[a-e]\)?\s+[A-Z]|significan|p\s*[<≤=]|statistic|NS\b|ND\b|\w{1,10}\s*[:=]\s*\w)/i.test(x)) return true;
  // a run of definitions ("ALT, alanine aminotransferase; AST, ...") or the statistics the note explains
  return x.length < 300 && ((x.match(/;/g) || []).length >= 2 || /±|\bSD\b|\bSEM\b|\bp\s*[<≤]|\bn\s*=\s*\d|ANOVA|t-test|significant/i.test(x)) && !/\b(?:Table|Fig(?:ure)?\.?)\s*\d+\b/.test(x);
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
    // "Fig. 1.", "Figure 2:", "Fig. 3c-6f." (one caption for Figs. 3-6), "Figures 7-9."
    const m = l.match(/^\s*(?:[Ff]ig(?:ure)?s?|FIG(?:URE)?S?)\.?\s*(\d+)([a-z]{0,2}|[A-Z](?=[\s.:–-]))(?:\s*[-–]\s*(\d+)[A-Za-z]{0,2})?\s*[.:–\-)|]?\s*(.*)$/);
    if (!m) continue;
    const rest = m[4];
    // a sentence of the text that starts with the figure ("Fig. 10j illustrates the interaction ...") is not its caption
    if (rest.length <= 8 || /^(?:shows?|showed|illustrates?|demonstrates?|presents?|depicts?|displays?|summari[sz]es?|compares?|indicates?|reveals?|represents?|provides?|confirms?|highlights?|was|were|is|are|also|further|clearly|in|and)\b/i.test(rest)) continue;
    const a = +m[1], b = m[3] ? +m[3] : a;
    out.push({ n: a, to: b >= a && b - a < 20 ? b : a, text: l.trim(), body: rest });
  }
  // one caption per number (the first, a figure's later mention in a sentence is not a caption)
  const seen = new Set();
  return out.filter(c => !seen.has(c.n) && seen.add(c.n));
}
/** The numbers called out in the text, in the order of their first mention ("Fig. 1", "Figs. 2 and 3", "Fig. 4A-C",
 * "Figures 5-7", "table 1"); "Supplementary Figure 1" / "Fig. S1" are the supplementary material's, not counted here */
function callouts(text, kind) {
  const re = kind === 'fig'
    ? /(?<!Supplementary\s|Suppl\.\s|Supplemental\s)\b[Ff]ig(?:ure)?s?\.?\s*((?:\d+[A-Za-z]?(?:\s*[-–]\s*[A-Za-z])?(?:\s*(?:,|and|&|[-–]|to)\s*)?)+)/g
    : /(?<!Supplementary\s|Suppl\.\s|Supplemental\s)\b[Tt]ables?\s*((?:\d+(?:\s*(?:,|and|&|[-–]|to)\s*)?)+)/g;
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
/** groups: the numbers sharing one caption ("Fig. 3c-6f": [3, 4, 5, 6]): citing one of them cites the group */
function orderCheck(order, numbered, kind, groups = []) {
  const label = kind === 'fig' ? 'Fig.' : 'Table';
  const groupOf = n => groups.find(g => g.includes(n));
  // a cited figure stands for its whole group: the group's numbers count as cited, in order, at that point
  const seq = [];
  for (const n of order) for (const k of groupOf(n) || [n]) if (!seq.includes(k)) seq.push(k);
  order = seq;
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
/** An abbreviation as written, without a plural "s" ("RBCs" -> "RBC", not "UV-Vis" -> "UV-Vi") or a hyphenated word after
 * it ("PT-based" -> "PT") */
const abbrToken = t => t.replace(/-[a-z].*$/, '').replace(/(?<=[A-Z0-9])s$/, '');
const COMMON_ABBR = new Set(('DNA RNA mRNA miRNA cDNA PCR USA UK EU WHO FDA ANOVA SPSS SD SEM SE CI OR HR IQR BMI HIV AIDS COVID UV IR NMR LC MS GC ' +
  'ISO IUPAC USP BP NaCl HCl NaOH KCl KOH CO2 O2 H2O H2O2 ATP ADP NADH NADPH NAD AM PM II III IV VI VII VIII IX XI XII PJPS CAS ' +
  'RPM ID CEO MD PhD MSc BSc DMSO EDTA PBS DPPH ABTS MTT ELISA HPLC TLC FTIR XRD SEM-EDX TEM IC50 EC50 LD50 ED50 MIC MBC ' +
  'ALT AST ALP LDH HDL LDL VLDL TG TC SOD CAT GSH GPx MDA ROS TNF IL NF TGF VEGF COX iNOS NO MAPK ERK JNK AKT PI3K mTOR ' +
  'SARS GraphPad IBM SAS USD PKR INR CRP ESR HbA1c FBS RBC WBC Hb Hct MCV MCH MCHC PLT DPX H&E GC-MS LC-MS UV-Vis HPLC-MS UPLC ' +
  'FITC DAPI CID CLSI ATCC CONSORT STROBE PRISMA ARRIVE CARE TREND STARD NIST NCBI BLAST USA SPF IACUC IRB GmbH LLC NY CA MA MO MD NJ PA TX').split(/\s+/));
// English words, company and software names written in capitals: not abbreviations to spell out
const CAPS_WORDS = new Set(('AND OR THE OF IN ON FOR WITH NOT TO BY AT AS IS ARE WAS BE FROM ALL NO YES NA NS ND MERCK SIGMA ALDRICH FLUKA ' +
  'BDH OXOID DIFCO HIMEDIA MEGA MOE PYMOL ORIGIN PRISM EXCEL STATA MINITAB MATLAB JMP FEI ZEISS NIKON OLYMPUS LEICA BRUKER AGILENT SHIMADZU ' +
  'WATERS THERMO').split(/\s+/));
const escRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** A capitalised token that is an abbreviation to spell out: not a gene, strain, compound or accession code with digits
 * ("TRIM29", "PA01", "MG132", "GSE87473"), a hyphenated name ("Xian-Hua", "Stat-Ease", "Chi-Square"), a chemical group
 * ("CO", "NH", "CH"), a word in capitals, nor a software or company name */
function abbrCandidate(ab, text, at) {
  if (ab.length < 2 || ab.length > 10 || COMMON_ABBR.has(ab) || CAPS_WORDS.has(ab) || isFormula(ab) || /^[A-Z][a-z]+[A-Z]?[a-z]+$/.test(ab)) return false;
  // ... a gene or protein name (MexB, MexAB-OprM) or a letter code glued to a word in a table (CEthanol)
  // ... a unit (MPa, kDa), a bond (O-H, N-H), a dye after its protein letter ("Annexin V-FITC")
  if (/^(?:MPa|kPa|GPa|kDa|MHz|GHz|kHz|mAU|kV|mV|mA|kcal|kJ)$/.test(ab) || /^[A-Z][a-z]?-[A-Z][a-z]?$/.test(ab) || (/^[A-Z]-/.test(ab) && COMMON_ABBR.has(ab.slice(2)))) return false;
  if (/^(?:[IVXLC]+|[A-Z]\d*)$/.test(ab) || /\d/.test(ab) || /^[A-Z][a-z]{2,}[A-Z]/.test(ab) || /^[A-Z]{2}[a-z]{3,}$/.test(ab) || /^[A-Z][a-z]+-[A-Z]/.test(ab) || /^[A-Z]-[A-Z][a-z]/.test(ab) || /^[CHNOS]{2,3}$/.test(ab)) return false;
  if (at != null) {
    const before = text.slice(Math.max(0, at - 3), at), after = text.slice(at + ab.length, at + ab.length + 25);
    if (/\d-$/.test(before) || /\w\.$/.test(before) || /^[.](?:LIB|lib|exe|txt)\b/.test(after) || /^\s*(?:software|program(?:me)?|package|suite|version|v\s?\d|\d+(?:\.\d+)*\s*(?:software|\())/i.test(after)) return false;
    // a word in capitals among others (a heading, "SKIN AND SUBCUTANEOUS TISSUE DISORDERS")
    if (/^[A-Z]+$/.test(ab) && /\b[A-Z]{2,}\s+[A-Z]{2,}\b/.test(text.slice(Math.max(0, at - 25), at + ab.length + 25)) && ab.length >= 3) return false;
    // factor codes of a design ("AB, AC, AD, BC"): three or more two-letter codes of A-H in the sentence
    if (/^[A-H]{2}$/.test(ab) && (text.slice(Math.max(0, at - 120), at + 120).match(/\b[A-H]{2}\b/g) || []).length >= 3) return false;
  }
  return true;
}
/** Where each abbreviation is spelled out: "full name (ABC)", "(ABC; ...)", "(ABC, ...)", "ABC (full name)", and the
 * glossaries of the abbreviation lists and table notes ("ABC: full name", "ABC, full name;", "ABC = full name") */
function definitionsIn(text) {
  const defined = new Map();
  const add = (ab, at) => { ab = ab.replace(/(?<=[A-Z0-9])s$/, ''); if (!defined.has(ab) || defined.get(ab) > at) defined.set(ab, at); };
  for (const m of text.matchAll(/([\p{L}\p{N}][\p{L}\p{N}'’-]*(?:\s+[\p{L}\p{N}][\p{L}\p{N}'’-]*){0,8})\s*\(\s*([A-Z][A-Za-z0-9-]*[A-Z0-9][A-Za-z0-9-]*s?)\s*[),;]/gu)) add(m[2], m.index);
  for (const m of text.matchAll(/\b([A-Z][A-Za-z0-9-]{1,9})\s*\(\s*([A-Za-z][a-z-]+(?:\s+[A-Za-z][A-Za-z-]+){1,8})\s*\)/g)) add(m[1], m.index);
  for (const m of text.matchAll(/(?:^|[\n;.]\s*|\bAbbreviations?\s*:\s*)([A-Z][A-Za-z0-9-]{1,9})\s*(?:[:=]|,(?=\s*[a-z]))\s*[A-Za-z][a-z]/g)) add(m[1], m.index);
  return defined;
}

/** text: the part checked (from the abstract on); defsText: the whole manuscript's text, where the definitions are looked
 * for (an affiliation's "(SZABIST)" counts) */
function abbreviationCheck(text, defsText = text) {
  const offset = Math.max(0, defsText.indexOf(text.slice(0, 60)));
  const defined = definitionsIn(defsText);
  const firstUse = new Map(), uses = new Map();
  for (const m of text.matchAll(/\b([A-Z][A-Za-z0-9-]*[A-Z][A-Za-z0-9-]*)\b/g)) {
    const ab = abbrToken(m[1]);
    if (!abbrCandidate(ab, text, m.index)) continue;
    uses.set(ab, (uses.get(ab) || 0) + 1);
    if (!firstUse.has(ab)) firstUse.set(ab, m.index + offset);
  }
  const never = [], late = [];
  for (const [ab, n] of uses) {
    if (n < 2) continue;
    if (!defined.has(ab)) never.push(`${ab} (used ${n}×)`);
    else if (firstUse.get(ab) < defined.get(ab) - 2) late.push(`${ab} (used before it is spelled out: “${clip(defsText.slice(Math.max(0, firstUse.get(ab) - 40), firstUse.get(ab) + 40), 90)}”)`);
  }
  return { never, late, defined };
}
/** The abbreviations of a caption or table that it does not define itself (genes and codes with digits only when the
 * manuscript spells them out somewhere, i.e. they are abbreviations) */
function undefinedIn(t, own, defined) {
  const out = [];
  for (const m of t.matchAll(/\b([A-Z][A-Za-z0-9-]*[A-Z][A-Za-z0-9-]*)\b/g)) {
    const a = abbrToken(m[1]);
    if (out.includes(a) || /^(?:Fig|Table)$/i.test(a) || a.length < 2 || a.length > 10 || COMMON_ABBR.has(a) || CAPS_WORDS.has(a) || isFormula(a)) continue;
    if (!abbrCandidate(a, t, m.index) && !(defined.has(a) && !/^[A-Z][a-z]+-[A-Z]/.test(a) && !/^[A-Z][a-z]+[A-Z]?[a-z]+$/.test(a))) continue;
    const e = escRe(a);
    if (new RegExp(`\\b${e}s?\\s*(?:[:=,]|\\(\\s*[a-z])|\\(\\s*${e}s?\\s*[),;]|${e}s?\\s*[-–]\\s*[a-z]`).test(own)) continue;
    out.push(a);
  }
  return out;
}

// ------------------------------------------------------------------ the Introduction and Discussion's statements

// a knowledge gap: "remains unclear", "has not been thoroughly evaluated", "remain conspicuously scarce", "a notable dearth of"
const GAP_RE = new RegExp(String.raw`[^.]*\b(?:(?:remains?|remained) (?:\w+ly )?(?:unclear|unknown|limited|elusive|poorly understood|scarce|unexplored|uncertain|controversial|unresolved|to be (?:determined|elucidated|clarified|explored|established|investigated))` +
  String.raw`|little (?:is|has been) (?:known|reported|studied)|(?:limited|scarce|insufficient|sparse|lack of|no|few) (?:data|information|studies|research|evidence|reports?|investigations?)` +
  String.raw`|(?:not|never) (?:been |yet (?:been )?)?(?:\w+ly )?(?:explored|investigated|studied|elucidated|reported|evaluated|assessed|examined|characteri[sz]ed|established|understood|addressed|determined|documented|defined|clear)` +
  String.raw`|has (?:yet|still) to be|have (?:yet|still) to be|yet to be|dearth|paucity|understudied|under-?explored|scarcity|knowledge gap|research gap|\bgap\b[^.]{0,30}\b(?:knowledge|literature|research)|unanswered|unknown whether|it is unclear|does not (?:directly )?(?:prove|establish|explain|address)|is (?:still )?(?:poorly|incompletely|not well) understood[^.]*`
  + String.raw`)\b[^.]*\.`, 'i');
// the aim: "aimed to", "The objective of this study", "This study therefore combined ... to evaluate whether", "Here, we ..."
const AIM_RE = new RegExp(String.raw`[^.]*\b(?:aim(?:ed|s)?\b|objectives? (?:of|was|were|is|are)|the purpose of (?:this|the present|our)|this (?:study|work|research|investigation|paper|article)[^.]{0,320}\b(?:to (?:evaluate|investigate|assess|determine|explore|examine|compare|characteri[sz]e|identify|develop|establish|test|analy[sz]e|elucidate|study))` +
  String.raw`|(?:we|this study|the present study|the current study) (?:therefore |thus |hence )?(?:\w+ly )?(?:aimed|sought|set out|investigated|evaluated|examined|assessed|explored|compared|hypothesi[sz]ed|determined|analy[sz]ed|developed|characteri[sz]ed)|the (?:present|current) (?:study|work|investigation|research) (?:was|is|has|therefore|thus|aims?|aimed|evaluated|investigated|examined|assessed|explored|sought|adopted|designed)|here,? we\b|in this (?:study|work),? we\b|hypothesi[sz]ed that)[^.]*\.`, 'i');
const LIM_RE = /[^.\n]*\b(?:limitations?|limited by|shortcomings?|drawbacks?|a weakness|caveats?|small sample size|sample size was (?:small|limited)|should be interpreted with caution|cannot (?:be )?(?:fully )?(?:rule[sd]? out|exclude[sd]?|discriminate|determine[sd]?|establish(?:ed)?|generali[sz]ed?)|was not (?:assessed|measured|evaluated|possible)|were not (?:assessed|measured|evaluated|available)|lacks? (?:of )?(?:a |an )?(?:control|clinical|validation|long-term|in vivo|follow-up|data|replication|randomi[sz]ation|blinding))\b[^.\n]*(?:\.|$)/im;
const FUT_RE = /[^.\n]*\b(?:future (?:studies|research|work|investigations?|trials?|directions?|perspectives?|experiments?)|in the future|for further (?:studies|research|work)|further (?:studies|research|investigations?|work|trials?|experiments?|validation|evaluation)|warrants? (?:further|future)|(?:should|could|will|need to|needs to|must) be (?:explored|investigated|studied|examined|evaluated|validated|confirmed|tested|conducted|addressed)|remains? to be (?:determined|explored|investigated|elucidated))\b[^.\n]*(?:\.|$)/im;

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
  // a part of the text without the tables' cells and captions (the Word file's text holds them where they stand)
  const cellLines = new Set(tables.flatMap(t => t.rows.flat()).map(c => c.replace(/\s+/g, ' ').trim()).filter(Boolean));
  const withoutTables = t => String(t || '').split('\n').filter(l => !cellLines.has(l.replace(/\s+/g, ' ').trim()) && !/^\s*table\s*S?\d+\s*[.:]/i.test(l)).join('\n');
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
  // a heading on the title page is not an author ("Key Highlights"); "Prof. Dr. Kashif Ali" is "Kashif Ali" again
  meta.authors = (meta.authors || []).map(a => ({ ...a, name: a.name.replace(/^(?:(?:dr|prof|professor)\.?\s+)+/i, '') }))
    .filter((a, k, all) => !/\b(?:highlights?|graphical|abstract|keywords?|summary|running|orcid|contributing|corresponding)\b/i.test(a.name) && all.findIndex(b => b.name.toLowerCase() === a.name.toLowerCase()) === k);
  {
    const missing = [];
    if (!meta.title) missing.push('title');
    if (!meta.authors?.length) missing.push("authors' names");
    if (!meta.affiliations?.length) missing.push('affiliations');
    // the corresponding author's address repeats part of an affiliation ("University of Karachi"): not one of its own
    meta.affiliations = (meta.affiliations || []).filter((a, k, all) => !all.some((b, j) => j !== k && b.length > a.length && b.includes(a.replace(/[.,;\s]+$/, ''))));
    const incomplete = meta.affiliations.filter(a => !COUNTRIES.test(a) && a.split(',').length < 3);
    const det = [];
    if (meta.authors?.length) det.push(`${meta.authors.length} author(s): ${listOf(meta.authors.map(a => a.name), 12)}`);
    if (meta.affiliations?.length) det.push(...meta.affiliations.slice(0, 8).map(a => `Affiliation: ${a}`));
    if (incomplete.length) det.push(...incomplete.map(a => `Affiliation without city / country: ${a}`));
    items['title-complete'] = ans(missing.length ? 'no' : incomplete.length ? 'no' : 'yes',
      missing.length ? `Not found on the title page: ${missing.join(', ')}` : incomplete.length ? `${incomplete.length} affiliation(s) without the city and country` : `Title, ${meta.authors.length} author(s) and ${meta.affiliations.length} affiliation(s) found; check the spelling against the submission system`, det);
  }
  {
    // the corresponding author's address may be a title-page footnote, which the Word file places after the Introduction's
    // first paragraph or in its footnotes (checklists 4 and 5, 2 Dec 2026: "No e-mail address" for an address that was there)
    const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
    const where = [body.slice(0, Math.min(body.length, (S.at('introduction')?.start || 6000) + 500)), ...(docx?.notes || [])].join('\n');
    const elsewhere = [...body.matchAll(/[^\n]{0,160}\bcorrespond\w*[^\n]{0,200}/gi)].map(m => m[0]).filter(l => l.includes('@')).join('\n');
    const all = `${where}\n${elsewhere}`;
    const emails = uniq(all.match(EMAIL) || []);
    // the corresponding author: the address after a "Corresponding author" / "Correspondence" label (or one marked "*")
    const corrMails = uniq([...all.matchAll(/(?:correspond\w*|\*)[^\n@]{0,80}?([A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,})/gi)].map(m => m[1]));
    // a "Corresponding author" label, or the corresponding author marked "*" on the author line
    const corr = /correspond/i.test(all) || (emails.length > 0 && /[A-Za-z][\d,\s]*\*/.test(body.slice(0, 1500)));
    const bad = (all.match(/\S+@\S+/g) || []).map(x => x.replace(/^[(<[“"']+|[.,;:)>\]”"']+$/g, '')).filter(x => !/^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/.test(x) && !/^https?:/i.test(x));
    const shown = corrMails.length ? corrMails : emails;
    items.email = ans(emails.length && !bad.length ? (corr ? 'yes' : 'no') : 'no',
      emails.length ? `${corr ? 'Corresponding author' : 'No “Corresponding author” label;'} e-mail: ${shown.slice(0, 3).join(', ')}` : 'No e-mail address on the title page or in its footnotes', bad.map(b => `Not a valid e-mail address: ${b}`));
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
    // an abstract without a "Results:" part: its numbers after the methods (an unstructured abstract states the
    // results without a heading)
    const rm = abstract.match(/\b(?:results?|findings)\s*[:.]\s*([\s\S]*?)(?=\b(?:conclusions?|interpretation)\s*[:.]|$)/i) || abstract.match(/(?:^|\n)\s*(?:results?|findings)\s*\n([\s\S]*?)(?=\n\s*conclusions?\b|$)/i);
    const structured = !!rm;
    const absRes = rm ? rm[1] : abstract.replace(/\b(?:conclusions?|interpretation)\s*[:.][\s\S]*$/i, '');
    const tableText = tables.map(t => t.rows.flat().join(' ')).join(' ');
    const where = `${results} ${discussion} ${conclusion} ${tableText}${structured ? '' : ` ${methods}`}`;
    const nums = uniq((absRes.match(/(?<![\w.,−-])\d+(?:\.\d+)?(?:\s*%)?/g) || []).map(x => x.replace(/\s+/g, ''))
      .filter(x => /\.|%/.test(x) && !/^0\.0[15]$|^0\.001$/.test(x)));
    // found with or without its %, and at its value ("72.84%" in the abstract, "72.84 ± 0.65%" in the Results; "60.0%" and "60%")
    const have = numbersIn(where);
    const missing = nums.filter(x => !hasNumber(x, have));
    const part = structured ? 'the abstract’s Results' : 'the abstract';
    items['abs-numbers'] = !absRes.trim() ? ans('na', 'No abstract to compare') : !nums.length ? ans('na', `No numerical data in ${part}`) :
      ans(missing.length ? 'no' : 'yes', missing.length ? `${missing.length} of ${nums.length} numbers in ${part} are not in the Results section or its tables` : `All ${nums.length} numbers of ${part} are in the Results section or its tables`,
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
    const absStart = S.at('abstract')?.start ?? 0;
    // from the abstract to the declarations (institutions named in the acknowledgments are not the text's abbreviations)
    const { never, late } = abbreviationCheck(cutDecl(body.slice(absStart)), body);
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
    const gap = intro.match(GAP_RE);
    const aim = intro.match(AIM_RE);
    if (ai) items['intro-gap'] = ans(ai.gapStated && ai.objectiveStated ? 'yes' : 'no', `${ai.introReason} (read by AI; the editor confirms)`, [gap ? `Gap: “${clip(gap[0], 200)}”` : 'No sentence stating a knowledge gap was found', aim ? `Aim: “${clip(aim[0], 200)}”` : 'No sentence stating the aim was found'], 'ai');
    else items['intro-gap'] = ans(!intro ? 'no' : gap && aim ? 'yes' : 'no', !intro ? 'No Introduction heading was found' : `${gap ? 'A knowledge gap' : 'No knowledge gap'} and ${aim ? 'an aim' : 'no aim'} found in the Introduction (the editor confirms)`,
      [gap ? `Gap: “${clip(gap[0], 200)}”` : 'No sentence stating a knowledge gap', aim ? `Aim: “${clip(aim[0], 200)}”` : 'No sentence stating the aim'], 'manual');
  }

  // ---- Materials and Methods
  const M = methods || body;
  const type0 = RS.articleType(title, abstract, body);
  const humanType = !!RS.TYPES.find(t => t.key === type0.key)?.human;
  {
    const SUPPLIER = /Sigma|Aldrich|Merck|Thermo|Fisher|Invitrogen|Gibco|Bio-?Rad|Abcam|Cell Signaling|Santa Cruz|Roche|BDH|Fluka|Qiagen|Promega|Millipore|Beyotime|Solarbio|Elabscience|R&D Systems|BD Biosciences|Becton|Difco|Oxoid|HiMedia|Corning|Lonza|Shimadzu|Agilent|Waters|Bruker|Macklin|Aladdin|Sinopharm|TCI|Alfa Aesar|Acros|Cayman|MedChemExpress|MCE|Selleck|Proteintech|Servicebio|Dojindo|Takara|Vazyme|Yeasen|Biosharp|Jiancheng|Beyotime|Wako|Fujifilm|Tocris|Calbiochem|Biolegend|eBioscience|Cusabio|Novus|Affinity|ABclonal|Zen-?Bio|Life Technologies|Applied Biosystems|Illumina|PeproTech|Hyclone|Biological Industries|Leica|Zeiss|Olympus|Nikon|Sysmex|[A-Z][A-Za-z]+ (?:Co\.|Ltd\.?|Inc\.?|GmbH|Corporation|Company|Pharma(?:ceuticals)?|Laborator(?:y|ies)|Scientific|Chemicals?|Biotech(?:nology)?)/;
    // (statistical and modelling software is the software point's, not a chemical's manufacturer)
    const SOFTWARE = /SPSS|GraphPad|SAS Institute|StataCorp|Minitab|MathWorks|OriginLab|Stat-Ease|Chemical Computing|Schr[öo]dinger|Microsoft|Design-?Expert/i;
    const sup = [...M.matchAll(/\(([^()]{3,160}?)\)/g)].map(m => m[1].trim()).filter(s => SUPPLIER.test(s) && !SOFTWARE.test(s))
      // "purchased from Sigma-Aldrich (St. Louis, MO, USA)": the company before the brackets, its place in them
      .concat([...M.matchAll(/\b(?:purchased|obtained|procured|supplied|bought|provided|gifted|donated|received)\b[^.()]{0,60}?\b(?:from|by)\s+([A-Z][\w&.'-]*(?:\s+[A-Z][\w&.'-]*){0,3})\s*\(([^()\d]{2,80})\)/g)].map(m => `${m[1]}, ${m[2].trim()}`));
    // each company once: its place may be given at its first mention only ("Abcam (Cambridge, UK)" ... "(1:5000; Abcam, Cat# ab6789)")
    const company = s => (s.match(SUPPLIER) || [s])[0].toLowerCase().replace(/[^a-z]/g, '').slice(0, 12);
    const byCompany = new Map();
    for (const s of sup) { const k = company(s); byCompany.set(k, [...(byCompany.get(k) || []), s]); }
    const lab = /\b(?:chemicals?|reagents?|solvents?|kits?|antibod(?:y|ies)|media|reference standards?|purchased|procured|obtained from|supplied by|were (?:of )?analytical grade)\b/i.test(M);
    if (!sup.length && !lab) items.chemicals = ans('na', 'No chemicals, drugs or reagents described');
    else {
      const placed = s => COUNTRIES.test(s);
      const noCountry = [...byCompany.values()].filter(v => !v.some(placed)).map(v => v[0]);
      const noCity = [...byCompany.values()].filter(v => v.some(placed) && !v.some(s => placed(s) && s.split(',').length >= 3)).map(v => v.find(placed));
      const purity = /\bpurity\b|\d{2}(?:\.\d+)?\s*%\s*pure|\bpure\s*\(?\s*(?:≥|>)?\s*\d{2}|(?:≥|>)\s*\d{2}(?:\.\d+)?\s*%\s*(?:purity|pure|\(HPLC\))|analytical(?:\s+reagent)?\s+grade|HPLC grade|\bAR grade|reagent grade|pharmaceutical grade|\bUSP grade/i.test(M);
      const cas = /\bCAS(?:\s*(?:No\.?|number|RN))?\s*[:#]?\s*\d{2,7}-\d{2}-\d\b/i.test(M);
      const cat = /\b(?:Cat(?:alog(?:ue)?)?\.?\s*(?:No\.?|number|#)|Product\s*No\.?|Lot\s*No\.?|Art\.?\s*No\.?)\s*[:#]?\s*[A-Z0-9-]{3,}|\bCat#\s*[A-Z0-9-]{3,}/i.test(M);
      const gaps = [];
      if (!sup.length) gaps.push('No manufacturer given in brackets for the chemicals / drugs');
      if (noCountry.length) gaps.push(...noCountry.slice(0, 8).map(s => `Manufacturer without country: (${s})`));
      if (noCity.length) gaps.push(...noCity.slice(0, 8).map(s => `Manufacturer without city: (${s})`));
      // purity, CAS and catalogue numbers are asked of laboratory chemicals, not of the medicines of a clinical study
      if (!humanType || lab && /\breagents?|chemicals?\b/i.test(M)) {
        if (!purity) gaps.push('No purity (%) or grade stated');
        if (!cas) gaps.push('No CAS numbers');
        if (!cat) gaps.push('No catalogue numbers');
      }
      items.chemicals = ans(gaps.length ? 'no' : 'yes', `${byCompany.size} manufacturer(s) named; purity ${purity ? 'stated' : 'not stated'}, CAS numbers ${cas ? 'given' : 'not given'}, catalogue numbers ${cat ? 'given' : 'not given'}`, gaps);
    }
  }
  {
    // human participants: a clinical / observational study, or patients enrolled or recruited (not "No patient identifiers"
    // in a study of bacterial isolates)
    // ("Only one isolate per patient was included" is about isolates)
    const enrolled = /\b(?:patients|participants|volunteers|subjects|respondents|individuals|women|men|children)\b(?:(?!isolates?|samples?|specimens?|strains?|cultures?)[^.]){0,100}\bwere (?:enrolled|recruited|included|selected|randomi[sz]ed|screened|interviewed|surveyed)\b|\b(?:enrolled|recruited) (?:\d+ )?(?:patients|participants|volunteers|subjects)\b/i.test(M);
    const human = (humanType && type0.key !== 'case-report') || enrolled || /\b(?:inclusion|exclusion|eligibility) criteria\b/i.test(M);
    if (!human) items.criteria = ans('na', 'No human participants (no inclusion / exclusion criteria needed)');
    else {
      // the stated criteria first ("Inclusion criteria: ..."), else a sentence including participants
      const inc = M.match(/[^.]*\b(?:inclusion|eligibility) criteria\b[^.]*\./i) || M.match(/[^.]*\b(?:inclusion criteria|eligibility criteria|were included if|eligible if|included (?:patients|participants|subjects|individuals|cases|those) (?:who|with|aged)|(?:patients|participants|subjects|individuals|cases)[^.]{0,80}\bwere (?:included|eligible))\b[^.]*\./i);
      const exc = M.match(/[^.]*\b(?:exclusion criteria|were excluded if|excluded (?:patients|participants|subjects|individuals|cases|those)|(?:patients|participants|subjects|individuals|cases|those|women|men|children)[^.]{0,120}\bwere excluded)\b[^.]*\./i);
      items.criteria = ans(inc && exc ? 'yes' : 'no', `Inclusion criteria ${inc ? 'found' : 'not found'}; exclusion criteria ${exc ? 'found' : 'not found'}`, [inc && `Inclusion: “${clip(inc[0], 200)}”`, exc && `Exclusion: “${clip(exc[0], 200)}”`].filter(Boolean));
    }
  }
  {
    const lines0 = M.match(/\b(?:HeLa|MCF-?7|MDA-MB-?\d+|A549|HepG-?2|Huh-?7|HEK-?293T?|RAW\s?264\.7|Caco-?2|PC-?3|PC12|SH-SY5Y|HCT-?116|HT-?29|SW480|Vero|L929|NIH[- ]?3T3|THP-1|Jurkat|U87(?:MG)?|U251|K562|HUVECs?|LNCaP|DU145|BEAS-2B|H9c2|HaCaT|B16(?:F10)?|4T1|SiHa|C-33A|MC3T3-E1|BV-?2|HL-?60|Hep3B|SK-OV-3|A2780|SGC-?7901|MGC-?803|HCT-?8|LoVo|T24|U2OS|MG-?63|Saos-?2|ARPE-?19|bEnd\.3|IEC-?6|L02|LO2)\b|\bcell lines?\b/gi) || [];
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
      const tools = uniq((body.match(TOOLS) || []).filter(t => !/^GSE\d+$/.test(t)));
      // a version is asked of software; a database (KEGG, PubChem, GEO, PDB ...) is dated by its access date instead
      const DATABASE = /^(?:STRING|KEGG|DAVID|Metascape|GeneCards|TCMSP|DisGeNET|OMIM|PubChem|UniProt|PDB|Protein Data Bank|TCGA|GEO|GEPIA|UALCAN|SwissADME|SwissTargetPrediction|pkCSM|ProTox)$/;
      const noVersion = tools.filter(t => !DATABASE.test(t) && t !== 'R package').filter(t => !new RegExp(`${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[^.;\\n]{0,40}?(?:v(?:ersion)?\\.?\\s*\\d|\\b\\d+\\.\\d+|release\\s*\\d|\\(\\s*\\d{4}\\s*\\))`, 'i').test(body));
      const access = /\b(?:accessed|access(?:ed)? on|date of access|retrieved|downloaded) (?:on )?[^.]{0,30}\d{4}/i.test(body);
      const cutoff = /\b(?:cut-?off|threshold|score\s*[>≥]|\|?log2?\s*FC\|?|FDR|adj(?:usted)?\.?\s*p|q-?value|binding (?:energy|affinity)\s*[<≤])/i.test(body);
      const repro = /\b(?:grid box|exhaustiveness|random seed|parameters? (?:were|was) set|default parameters|code (?:is )?available|GitHub|supplementary (?:code|script))/i.test(body);
      const gaps = [];
      if (noVersion.length) gaps.push(`No version / release number: ${noVersion.join(', ')}`);
      if (!access && tools.some(t => DATABASE.test(t))) gaps.push(`No access dates for the databases (${tools.filter(t => DATABASE.test(t)).join(', ')})`);
      if (!cutoff) gaps.push('No cut-off values stated');
      if (!repro) gaps.push('No parameters / settings for reproducing the analysis');
      items.computational = ans(gaps.length ? 'no' : 'yes', `Tools and databases: ${listOf(tools, 12)}`, gaps);
    }
  }
  {
    const SW = /\b(?:IBM SPSS(?: Statistics)?|SPSS|GraphPad Prism|GraphPad|Prism|SAS|Stata|Minitab|R software|R version|R \(version|RStudio|MATLAB|OriginPro|Origin|JMP|Statistica|MedCalc|Microsoft Excel|Excel|Jamovi|JASP|Design-?Expert|EViews)\b/;
    // every passage naming the software (a sentence split at "version 8." lost the rest); the Statistical analysis
    // paragraph first (a manuscript naming R for its gene lists and SPSS for its statistics is judged on SPSS)
    const statAt = body.search(/\n\s*(?:\d+(?:\.\d+)*\.?\s*)?statistic(?:al|s)(?: analys[ie]s| methods?)?\s*\n/i);
    const SWg = new RegExp(SW.source, 'g');
    const passages = [...body.matchAll(SWg)].map(x => ({ at: x.index, s: body.slice(Math.max(0, body.lastIndexOf('.', x.index - 1) + 1, x.index - 120), Math.min(body.length, x.index + 220)).replace(/\s+/g, ' ') }))
      .sort((a, b) => (statAt >= 0 && a.at > statAt && a.at < statAt + 3000 ? 0 : 1) - (statAt >= 0 && b.at > statAt && b.at < statAt + 3000 ? 0 : 1) || a.at - b.at);
    const stats = /\b(?:ANOVA|t-?test|chi-?square|Mann|Kruskal|Wilcoxon|regression|statistical(?:ly)? (?:analysis|significan))\b/i.test(body);
    if (!passages.length) items['stat-software'] = stats ? ans('no', 'Statistics are reported but no statistical software is named') : ans('na', 'No statistical analysis');
    else {
      const judge = s => {
        const version = /\b(?:version|ver\.?|v\.?)\s*\d|\b(?:SPSS|Prism|Stata|Minitab|SAS|Origin(?:Pro)?|JMP|Excel|Statistica|MedCalc|Design-?Expert)\s+(?:Statistics\s+)?\d+(?:\.\d+)*|\bR\s+\d\.\d|\b\d+\.\d+(?:\.\d+)?\s*(?:software|\()/i.test(s);
        const publisher = /\b(?:IBM|GraphPad Software|GraphPad|SAS Institute|StataCorp|Minitab(?: Inc| LLC)|R Core Team|R Foundation|MathWorks|OriginLab|Microsoft|StatSoft|MedCalc Software|Posit|RStudio|Stat-Ease|Inc\.?|Corp\.?|Corporation|LLC|Ltd\.?|GmbH)\b/.test(s);
        return [!version && 'version number', !publisher && 'publisher', !COUNTRIES.test(s) && 'country'].filter(Boolean);
      };
      const judged = passages.slice(0, 6).map(p => ({ ...p, gaps: judge(p.s) }));
      const best = judged.find(p => !p.gaps.length) || judged[0];
      items['stat-software'] = ans(best.gaps.length ? 'no' : 'yes', `“${clip(best.s.trim(), 260)}”`, best.gaps.length ? [`Missing: ${best.gaps.join(', ')}`] : []);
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
      // numbers in Results sentences that cite a table must be in that table. The tables' own text (the text of the
      // Word file holds them too) is left out, and a sentence whose values are none of the table's (an equation, a
      // value from elsewhere that cites the table for context) is not a quotation of it
      const R1 = withoutTables(results || main);
      const bad = [];
      let checked = 0;
      const sentences = R1.split(/(?<=[.!?])\s+(?=[A-Z(])/);
      for (const s of sentences) {
        // a table row, or an equation citing the table ("Y = 3.8868 + 0.0255A − 0.0538B ...")
        if ((s.match(/\t/g) || []).length >= 3 || /\bequation\b/i.test(s) || (s.match(/\d\s*[A-Z]{0,2}\s*[+−–-]\s*\d+\.\d+/g) || []).length >= 3) continue;
        // each number belongs to the citation that follows it ("45.2 U/L (Table 1) ... 32.5% (Fig. 2)")
        let from = 0;
        for (const c of s.matchAll(/\bTables?\s*(\d+)|\bFig(?:ure)?s?\.?\s*\d+/gi)) {
          const seg = s.slice(from, c.index);
          from = c.index + c[0].length;
          if (!c[1]) continue;
          const n = +c[1];
          const tt = tables.filter(t => t.number === n).map(t => t.rows.flat().join(' | ')).join(' | ');
          if (!tt) continue;
          const have = numbersIn(tt);
          // p-values and test statistics are not table values ("p = 0.601", "χ² = 8.78", "r = 0.554")
          const xs = uniq([...seg.matchAll(/(?<![\w.])\d+\.\d+(?:\s*%)?|(?<![\w.])\d+\s*%/g)].filter(v => !/(?:\bp|\bP|[χtFrZ]²?|df)\s*[=<>≤≥]\s*$/.test(seg.slice(Math.max(0, v.index - 6), v.index))).map(v => v[0].replace(/\s+/g, '')))
            .filter(x => !/^0\.0[15]$|^0\.001$/.test(x));
          const miss = xs.filter(x => !hasNumber(x, have));
          if (xs.length >= 3 && miss.length >= xs.length * 0.7) continue;
          checked += xs.length;
          for (const x of miss) bad.push(`${x} (Table ${n}): “${clip(s, 160)}”`);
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
  const absDefs = abbreviationCheck(body.slice(S.at('abstract')?.start ?? 0), body).defined;
  let figCited = [];
  {
    const order = callouts(textNoCaps.slice(mainStart > 0 ? Math.max(0, textNoCaps.indexOf(main.slice(0, 40))) : 0), 'fig');
    // a caption for a range ("Fig. 3c-6f") numbers each figure of it
    const numbered = uniq(caps.flatMap(c => Array.from({ length: c.to - c.n + 1 }, (x, k) => c.n + k)));
    const groups = caps.filter(c => c.to > c.n).map(c => Array.from({ length: c.to - c.n + 1 }, (x, k) => c.n + k));
    figCited = order;
    if (!order.length && !numbered.length) items['fig-order'] = ans('na', 'The manuscript has no figures');
    else {
      const problems = orderCheck(order, numbered, 'fig', groups);
      if (!numbered.length) problems.push(`cited but the manuscript has no figure captions: ${order.map(n => `Fig. ${n}`).join(', ')}`);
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
      items['fig-tiff'] = ans(bad.length ? 'no' : 'yes', `${list.length} figure${figInfo.length ? ' file' : ''}(s): ${list.length - bad.length} TIFF at 600 dpi${figInfo.length ? '' : ' (pictures inside the Word file; upload the figure files for their own resolution)'}`, bad.map(f => `Not TIFF at 600 dpi: ${named(f)}`));
    } else if (caps.length || figCited.length) items['fig-tiff'] = ans('no', fc?.reason === 'pdf' ? 'The manuscript is a PDF: upload the figure files to check their format and resolution' : `${caps.length ? `${caps.length} figure caption(s)` : `${figCited.length} figure(s) cited`} but no figure files or pictures in the Word file to check: upload the figure files`);
    else items['fig-tiff'] = ans('na', 'The manuscript has no figures');
  }
  // figures cited in the text without captions in the file are still figures to look at
  const hasFigs = caps.length > 0 || figCited.length > 0;
  if (!hasFigs) items['results-figures'] = ans('na', 'The manuscript has no figures');
  items['fig-panels'] = ans(hasFigs ? null : 'na', hasFigs ? 'Panel letters are drawn inside the figures: the editor checks that they are bold and in the top-left corner of each panel' : 'The manuscript has no figures', [], hasFigs ? 'manual' : 'auto');
  const TESTS = /ANOVA|analysis of variance|t-?test|Tukey|Dunnett|Bonferroni|Sidak|Šidák|Newman|Duncan|chi-?square|χ2|χ²|Mann|Kruskal|Wilcoxon|Fisher|Student|LSD|post[- ]hoc|log-?rank|Mantel|Friedman|Holm|Scheff|Pearson|Spearman|regression|Games-Howell/i;
  {
    if (!caps.length) items['fig-captions'] = figCited.length ? ans('no', `${figCited.length} figure(s) cited in the text but no figure captions in the manuscript`, [`Add the captions of ${figCited.map(n => `Fig. ${n}`).join(', ')}`]) : ans('na', 'No figure captions found');
    else {
      const det = [];
      for (const c of caps) {
        const t = c.body;
        // what the caption must state depends on what the figure shows: a graph of means needs its format and n, a
        // comparison marked significant its test and symbols; a scheme, structure, photograph or count needs neither
        const summary = /±|\bmeans?\b|\bSD\b|\bSEM\b|\bS\.E\.M|standard (?:deviation|error)|error bars?|\bmedian\b/i.test(t);
        const symbols = /(?:^|[\s(])(?:\*{1,4}|#{1,3}|†|‡|§)(?=[\s,;)]|p\b|P\b|$)|[a-z]\d*\s*[*#]+\s*p/.test(t) || /\bp\s*[<≤]\s*0?\.\d/i.test(t);
        const signif = symbols || /\bsignifican/i.test(t);
        const miss = [];
        if (summary && !/±|mean\s*(?:±|\+\/-)|\bSD\b|\bSEM\b|\bS\.E\.M|\bSE\b|median|standard (?:deviation|error)|\bIQR\b|\b95%\s*CI\b/i.test(t)) miss.push('data format (mean ± SD / SEM)');
        if (summary && !/\bn\s*=\s*\d|\(\s*n\s*=|\b\d+\s*(?:rats|mice|animals|patients|participants|replicates|independent experiments|experiments|samples|isolates|wells|biological replicates|per group)\b|\bin (?:triplicate|duplicate)\b|\btriplicates?\b/i.test(t)) miss.push('sample size (n)');
        if (signif && !TESTS.test(t)) miss.push('statistical test');
        if (symbols && !/[*#†‡§]+\s*(?:,\s*[*#†‡§]+\s*)*(?:and\s+[*#†‡§]+\s*)?(?:p|P|indicates?|denotes?|represents?|show|means?|:|=)?[^.;]{0,40}?(?:p|P)\s*[<≤=]|[*#†‡§][^.;]{0,60}(?:p\s*[<≤]|signific|compared|vs\.?|versus)/.test(t)) miss.push('meaning of the significance symbols');
        const und = undefinedIn(t, t, absDefs);
        if (und.length) miss.push(`abbreviations not defined in the caption: ${und.slice(0, 8).join(', ')}`);
        if (miss.length) det.push(`Fig. ${c.n}${c.to > c.n ? `–${c.to}` : ''}: missing ${miss.join('; ')}`);
      }
      items['fig-captions'] = ans(det.length ? 'no' : 'yes', det.length ? `${det.length} of ${caps.length} figure caption(s) incomplete` : `All ${caps.length} figure captions define their abbreviations and state the data format, n, test and symbols where the figure needs them`, det);
    }
  }
  items['fig-axes'] = ans(hasFigs ? null : 'na', hasFigs ? 'Axis labels are drawn inside the figures: the editor compares them with the legends and the text' : 'The manuscript has no figures', [], hasFigs ? 'manual' : 'auto');
  {
    // the caption's text after its label ("Fig. 24x ABTS⁺ ...": the panel letter "x" is not a magnification)
    const micro = caps.filter(c => /microscop|micrograph|histolog|histopatholog|\bH\s*&\s*E\b|\bstain(?:ed|ing)\b|immunohisto|immunofluoresc|confocal|\bTEM\b|\bSEM\b(?= (?:image|micrograph|analysis|of))|magnification|(?:^|\s)[×x]\s?\d{2,4}\b|\b\d{2,4}\s?[×x](?=[\s,.;)])/i.test(c.body));
    if (!micro.length) items['fig-scale'] = ans('na', 'No microscopy images among the figures');
    else {
      const det = [];
      for (const c of micro) {
        const mag = /magnification|(?:^|\s)[×x]\s?\d{2,4}\b|\b\d{2,4}\s?[×x](?=[\s,.;)])/i.test(c.body);
        const bar = /scale bars?|bars?\s*(?:=|:|represents?|indicates?|shows?)|\d+(?:\.\d+)?\s*(?:µm|μm|um|nm|mm)\b/i.test(c.body);
        if (!mag || !bar) det.push(`Fig. ${c.n}: ${[!mag && 'no magnification', !bar && 'no scale bar'].filter(Boolean).join(' and ')} in the caption`);
      }
      items['fig-scale'] = ans(det.length ? 'no' : 'yes', `${micro.length} microscopy figure(s)${det.length ? '' : ': magnification and scale bar stated in every caption (check that the bars are drawn in the images)'}`, det);
    }
  }

  // ---- Tables (the main text's: "Table S1" is supplementary, an abbreviation box has no number)
  const mainTables = tables.filter(t => t.number != null);
  const tName = t => (t.number != null ? `Table ${t.number}` : `Table “${clip(t.caption || t.rows[0]?.join(' ') || '', 40)}”`);
  {
    const CAPLINE = /^\s*Table\s*\d+\s*[.:–-]/i;
    const numbered = uniq([...mainTables.map(t => t.number), ...lines.filter(l => CAPLINE.test(l)).map(l => +l.match(/\d+/)[0])]);
    const order = callouts(lines.filter(l => !CAPLINE.test(l)).join('\n').slice(Math.max(0, body.indexOf(main.slice(0, 40)))), 'table');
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
      for (const t of tables.filter(x => !/^\s*abbreviations?\b/i.test(x.rows[0]?.[0] || '') && !/^\s*abbreviations?\b/i.test(x.caption))) {
        const cells = t.rows.flat().join(' ');
        const head = (t.rows[0] || []).join(' ');
        const foot = t.footnote || '';
        const explained = `${foot} ${t.caption} ${head}`;
        const miss = [];
        // what needs explaining: a summary (± / mean / SD), significance marks, superscript letters; a table of counts or
        // of single measurements needs no n or test
        // ("Mean square" is a column of an ANOVA table, not a summary of the data)
        const summary = /±|\bmeans?\b(?!\s*squares?)|\bSD\b|\bSEM\b|\bmedian\b/i.test(cells + t.caption);
        const marks = /\d\s*[*#†‡§]+(?=\s|$|[,;)])|(?:^|\s)[*#†‡§]{1,3}(?=\s|$)/.test(cells);
        const pvals = /\bp\s*[<≤=]|\bp[- ]?values?\b|\bsignific/i.test(cells);
        if (summary && /±/.test(cells) && !/\bSD\b|\bSEM\b|\bSE\b|standard (?:deviation|error)|S\.D\.|S\.E\.M|\bIQR\b|\bCI\b/i.test(explained)) miss.push('data format (mean ± SD / SEM)');
        if (summary && !/\bn\s*=\s*\d|\(\s*n\s*=|\bn\s*\(%\)|\b\d+\s*(?:rats|mice|animals|patients|participants|replicates|experiments|samples|isolates)\b|\bin (?:triplicate|duplicate)\b|\btriplicates?\b/i.test(`${explained} ${cells}`)) miss.push('sample size (n)');
        if ((marks || pvals) && !TESTS.test(explained) && !TESTS.test(cells)) miss.push('statistical test');
        if (marks && !/[*#†‡§][^.;]{0,60}(?:p\s*[<≤=]|signific|compared|vs\.?|versus|differ)/i.test(foot)) miss.push('meaning of the significance symbols');
        if (/\d\s?[a-e]{1,2}(?=\s|$|[,;)])/.test(cells) && summary && !/superscript|different letters|letters? (?:indicate|denote|show|within|in the same)|values? with (?:different|the same) letters?|same letter/i.test(foot)) miss.push('meaning of the superscript letters');
        const und = undefinedIn(cells, explained, absDefs);
        if (und.length) miss.push(`abbreviations not defined in the footnote: ${und.slice(0, 8).join(', ')}`);
        if (!foot && miss.length) miss.unshift('no footnote under the table');
        const line = `${tName(t)}: ${miss.join('; ')}`;
        if (miss.length && !det.includes(line)) det.push(line);
      }
      items['table-footnotes'] = ans(det.length ? 'no' : 'yes', det.length ? `${det.length} of ${tables.length} table(s) with an incomplete footnote` : `All ${tables.length} table footnotes explain what the tables need (abbreviations, data format, n, test, symbols)`, det);
    }
  }
  {
    if (!tables.length) items.decimals = docx ? ans('na', 'The manuscript has no tables') : ans(null, 'Tables can only be read from a Word file: the editor checks the decimal places', [], 'manual');
    else {
      const det = [];
      const dp = v => (v.split('.')[1] || '').length;
      const numIn = c => (String(c).match(/(?<![\w.])\d+(?:\.\d+)?(?![\w.])/g) || []);
      // a column of test results or p-values is not a variable ("t", "χ²", "F", "p", "OR (95% CI)")
      const STAT = /^\s*(?:p(?:[- ]?values?)?|sig\.?|t|t[- ]?values?|z|f|f[- ]?values?|χ2|χ²|chi[- ]?squares?|x2|df|statistics?|test(?: statistic)?|or|hr|rr|95%\s*ci|or\s*\(95%\s*ci\)|hr\s*\(95%\s*ci\)|r|r2|r²|cohen.?s d|effect size)\s*(?:\(.*\))?\s*$/i;
      const inconsistent = series => series.map(s => {
        const firsts = s.vals.map(v => numIn(v)[0]).filter(x => x && x.includes('.'));
        const seconds = s.vals.map(v => (String(v).match(/±\s*(\d+(?:\.\d+)?)/) || [])[1]).filter(Boolean);
        const a = uniq(firsts.map(dp)), b = uniq(seconds.map(dp));
        return firsts.length >= 2 && (a.length > 1 || b.length > 1) ? { name: s.name, a, b } : null;
      }).filter(Boolean);
      for (const t of tables) {
        const rows = t.rows.filter(r => r.length > 1);
        if (rows.length < 3) continue;
        const header = rows[0];
        // an ANOVA / regression output table (sums of squares, df, F, p): its numbers are not a variable's values
        if ((header.join(' | ').match(/sum of squares|\bSS\b|mean squares?|\bMS\b|\bdf\b|F[- ]?value|prob\s*>|p[- ]?value|coefficient|standard error/gi) || []).length >= 2) continue;
        const statCol = new Set(header.map((h, j) => (STAT.test(h) || /prob\s*>/i.test(h) ? j : -1)).filter(j => j >= 0));
        const body0 = rows.slice(1).filter(r => !STAT.test(r[0] || ''));
        // the variable is a row (its name in the first column) or a column (its name in the header): of the two readings
        // the one in which the values agree more is the table's own (an ANOVA table's columns are SS, df, F, p)
        const byRow = inconsistent(body0.map(r => ({ name: r[0], vals: r.slice(1).filter((x, j) => !statCol.has(j + 1)) })));
        const byCol = inconsistent(header.map((h, j) => ({ name: h, vals: body0.map(r => r[j] || '') })).filter((s, j) => j > 0 && !statCol.has(j)));
        const found = byCol.length < byRow.length ? byCol : byRow;
        for (const s of found) det.push(`${tName(t)}, “${clip(s.name, 40)}”: ${s.a.length > 1 ? `values with ${s.a.sort().join(' and ')} decimals` : ''}${s.a.length > 1 && s.b.length > 1 ? '; ' : ''}${s.b.length > 1 ? `SD / SEM with ${s.b.sort().join(' and ')} decimals` : ''}`);
      }
      items.decimals = ans(det.length ? 'no' : 'yes', det.length ? `${det.length} variable(s) with mixed decimal places` : `Each variable uses the same number of decimal places in all ${tables.length} table(s)`, det);
    }
  }

  // ---- Discussion
  {
    // (a "Results and Discussion" holds the tables: their cells are not the Discussion's sentences)
    const disc = withoutTables(discussion);
    const D = disc + (conclusion ? `\n${withoutTables(conclusion)}` : '');
    // the limitations paragraph (a heading of its own, "Limitations of the study"), else the last statement naming them
    const limHead = disc.match(/(?:^|\n)\s*(?:\d+(?:\.\d+)*\.?\s*)?(?:study )?limitations?\b[^\n]{0,60}\n([^\n]+)/i);
    // (a heading such as "Limitations and future directions" is not the statement)
    const lims = [...D.matchAll(new RegExp(LIM_RE.source, 'gim'))].filter(m => m[0].trim().length > 40);
    const named = lims.filter(m => /\blimitations?\b|shortcomings?|drawbacks?|weakness/i.test(m[0]));
    const lim = limHead ? [limHead[1].match(/[^.]*\./)?.[0] || limHead[1]] : named[named.length - 1] || lims[lims.length - 1] || null;
    const fut = [...D.matchAll(new RegExp(FUT_RE.source, 'gim'))].find(m => m[0].trim().length > 40) || null;
    // at the end of the Discussion (the Conclusion after it does not count against it): in its last 40%, among its
    // last four sentences, or in the Conclusion
    const limAt = lim ? D.indexOf(lim[0]) : -1;
    const limEnd = limAt + (lim ? lim[0].length : 0);
    const end = lim ? limAt >= disc.length || limEnd >= disc.length * 0.6 || disc.slice(limEnd).split(/(?<=[.!?])\s+/).filter(x => x.trim().length > 20).length <= 3 : false;
    if (ai) items.limitations = ans(ai.limitationsStated && ai.futureDirectionsStated && ai.limitationsAtEnd ? 'yes' : 'no', `${ai.discussionReason} (read by AI)`, [lim ? `Limitation: “${clip(lim[0], 200)}”` : 'No limitation stated', fut ? `Future: “${clip(fut[0], 200)}”` : 'No future direction stated'], 'ai');
    else items.limitations = ans(!D ? 'no' : lim && fut && end ? 'yes' : 'no', !D ? 'No Discussion heading was found' : `${lim ? (end ? 'Limitations at the end of the Discussion' : 'Limitations stated, but not at the end of the Discussion') : 'No limitations stated'}; ${fut ? 'future directions stated' : 'no future directions'}`,
      [lim && `“${clip(lim[0], 200)}”`, fut && `“${clip(fut[0], 200)}”`].filter(Boolean));
  }

  // ---- Declarations
  {
    const all = `${body}\n${refsText.slice(0, 2000)}`;
    const need = [
      // "Author’s contributions" (one apostrophe-s) and "Authorship contribution" too
      ['Acknowledgments', /\backnowledge?ments?\b/i], ['Authors’ contributions', /\b(?:authors?['’]?s?['’]?\s*contributions?|authorship contributions?|contribution of (?:the )?authors|contributors(?:hip)?\b|CRediT|author statement)\b/i],
      ['Funding', /\bfunding\b|\bfinancial (?:support|disclosure)\b|\bgrant (?:no|number)|\bsources? of support\b/i], ['Data availability statement', /\bdata (?:availability|sharing|access)\b|\bavailability of (?:data|materials)\b/i],
      ['Ethical approval', /\bethic(?:al|s) (?:approval|statement|committee|clearance|review|board)|\binstitutional review board\b|\bIRB\b|\bIACUC\b|\bethical considerations?\b|\bapproved by the [^.]{0,80}\b(?:ethic|review board|animal care)/i], ['Conflict of interest', /\bconflicts? of interests?\b|\bcompeting interests?\b|\bdeclaration of interests?\b|\bdisclosure of interests?\b/i]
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
      // a list of abbreviations under each figure or table ("IL-6: Interleukin-6; TNF-α: ...") is repeated on purpose
      if ((s.match(/\b[A-Z][\w-]{0,9}\s*[:=]\s*[A-Za-z]/g) || []).length >= 3) continue;
      if (seen.has(k)) { if (seen.get(k) === 1) det.push(`Sentence repeated: “${clip(s, 140)}”`); seen.set(k, 2); } else seen.set(k, 1);
    }
    // "[]" is left by an empty superscript (an affiliation mark, a citation number) when the Word file is read: not a placeholder
    for (const m of main.matchAll(/\[(?:insert|author|citation|cite|ref|reference|xx+|tbd|todo|add|name|year)[^\]]{0,30}\]|\bX{3,}\b|\bTBD\b|\bTODO\b|lorem ipsum|Error! (?:Reference source not found|Bookmark not defined)|\?\?\?+|<\s*insert[^>]*>|\(\s*\)|\bxx\.xx\b/gi)) det.push(`Placeholder: “${around(main, m.index, m[0].length, 100)}”`);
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
