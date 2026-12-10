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
    ['abs-numbers', 'Do the data in the abstract results subsection match the main Results section?'],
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
    ['table-captions', 'Does each table have a numbered, descriptive title (Table 1: …), a header row naming its columns, and no empty columns or rows?'],
    ['table-footnotes', 'Does each table footnote define all abbreviations used and state the data format (e.g., mean ± SD), sample size, statistical test(s), and meaning of significance symbols?'],
    ['decimals', 'Is a consistent number of decimal places used within each given variable?']]],
  ['discussion', 'Discussion', [
    ['limitations', 'Are limitations & future directions provided at the end of the discussion?']]],
  ['novelty', 'Novelty', [
    ['novelty', 'Is what is new in the conclusion clear against the five closest published papers (summarised in one or two sentences), and is the same conclusion not already published?']]],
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
// the 40 rows of the journal's printed form (galley-proof-checklist.docx), in its order; the points added since (table
// titles, novelty) are added to the downloaded form as rows of their own
const FORM_KEYS = ['title-complete', 'email', 'title-abstract', 'abs-headings', 'abs-words', 'abs-numbers', 'p-values', 'abbreviations', 'keywords', 'intro-gap',
  'chemicals', 'criteria', 'cell-lines', 'computational', 'stat-software', 'brackets', 'variation', 'results-figures', 'results-tables', 'fig-order', 'fig-tiff',
  'fig-panels', 'fig-captions', 'fig-axes', 'fig-scale', 'table-order', 'table-footnotes', 'decimals', 'limitations', 'declarations', 'screening', 'paper-list',
  'pronouns', 'duplicates', 'word-count', 'reporting-checklist', 'supplementary', 'journal-abbrev', 'et-al', 'integrity'];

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
/** Italic set in run properties: true, false (switched off) or undefined (not said) */
const italicOf = pr => (/<w:i\s+w:val="(?:0|false|off)"/.test(pr) ? false : /<w:i(?:\s+w:val="(?:1|true|on)")?\s*\/>|<w:i>/.test(pr) ? true : undefined);
/**
 * The italics of the Word styles (word/styles.xml): { char: styleId -> bool, para: styleId -> bool, def: bool }, each
 * style with what it inherits (w:basedOn). A reference list or a citation style ("Emphasis") italicises "et al." without
 * any italic in the run itself (G.P-15809, 4 Dec 2026: 19 italic "et al." reported as not italic)
 */
function stylesOf(xml) {
  const out = { char: {}, para: {}, def: italicOf((String(xml || '').match(/<w:rPrDefault>[\s\S]*?<\/w:rPrDefault>/) || [''])[0]) || false };
  const raw = {};
  for (const m of String(xml || '').matchAll(/<w:style\b([^>]*)>([\s\S]*?)<\/w:style>/g)) {
    const id = (m[1].match(/w:styleId="([^"]+)"/) || [])[1];
    if (!id) continue;
    raw[id] = { type: (m[1].match(/w:type="([^"]+)"/) || [])[1], based: (m[2].match(/<w:basedOn\s+w:val="([^"]+)"/) || [])[1], it: italicOf((m[2].match(/<w:rPr>[\s\S]*?<\/w:rPr>/) || [''])[0]) };
  }
  const resolve = (id, depth = 0) => { const s = raw[id]; if (!s || depth > 10) return undefined; return s.it !== undefined ? s.it : resolve(s.based, depth + 1); };
  for (const [id, s] of Object.entries(raw)) { const v = resolve(id); if (v !== undefined) (s.type === 'character' ? out.char : out.para)[id] = v; }
  return out;
}
/** A paragraph's text with an italic flag per character (direct formatting, else the run's character style, else the
 * paragraph's style, else the document default) */
function paraOf(xml, styles = null) {
  let text = '', ital = [];
  const pStyle = (xml.match(/<w:pPr>[\s\S]*?<w:pStyle\s+w:val="([^"]+)"/) || [])[1];
  const fromPara = styles ? styles.para[pStyle] ?? styles.def : false;
  for (const r of xml.match(/<w:r[ >][\s\S]*?<\/w:r>/g) || []) {
    const pr = (r.match(/<w:rPr>[\s\S]*?<\/w:rPr>/) || [''])[0];
    const rStyle = (pr.match(/<w:rStyle\s+w:val="([^"]+)"/) || [])[1];
    const it = italicOf(pr) ?? (styles && rStyle ? styles.char[rStyle] : undefined) ?? fromPara;
    for (const m of r.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:tab\/>|<w:br\/>|<w:noBreakHyphen\/>|<w:sym\b[^>]*?w:char="([0-9A-Fa-f]+)"[^>]*\/>/g)) {
      const t = m[1] !== undefined ? decodeXml(m[1]) : m[2] ? symChar(m[2]) : m[0] === '<w:noBreakHyphen/>' ? '-' : ' ';
      text += t;
      for (let k = 0; k < t.length; k++) ital.push(!!it);
    }
  }
  return { text, ital };
}
/**
 * A Word chart (word/charts/chartN.xml, or a newer chartEx): its kind, title, axis titles and every series with the
 * values Word keeps with it (the cache of the chart's data sheet), error bars and data labels. -> { kind, title,
 * xTitle, yTitle, series: [{ name, cats, vals, errs }], labels } or null
 */
function readChart(xml) {
  if (!xml) return null;
  const txt = s => decodeXml((String(s || '').match(/<a:t>[^<]*<\/a:t>|<c:v>[^<]*<\/c:v>|<cx:v>[^<]*<\/cx:v>/g) || []).map(t => t.replace(/<[^>]+>/g, '')).join('')).replace(/\s+/g, ' ').trim();
  const pts = s => {
    const out = [];
    for (const m of String(s || '').matchAll(/<c:pt\b[^>]*\bidx="(\d+)"[^>]*>\s*<c:v>([^<]*)<\/c:v>|<cx:pt\b[^>]*\bidx="(\d+)"[^>]*>([^<]*)<\/cx:pt>/g)) out[+(m[1] ?? m[3])] = decodeXml(m[2] ?? m[4]).trim();
    return Array.from(out, v => v ?? '');
  };
  const titleOf = s => { const t = (String(s || '').match(/<(?:c|cx):title>([\s\S]*?)<\/(?:c|cx):title>/) || [])[1]; return t ? txt(t) : ''; };
  const plot = (xml.match(/<c:plotArea>([\s\S]*?)<\/c:plotArea>/) || [])[1] || xml;
  const kind = ((plot.match(/<c:(bar|bar3D|line|line3D|scatter|pie|pie3D|doughnut|area|area3D|radar|bubble|stock)Chart>/) || [])[1] || (/<cx:chart/.test(xml) ? 'chartex' : 'chart')).replace(/3D$/, '');
  const bar = (plot.match(/<c:barDir val="(\w+)"/) || [])[1];
  const series = (plot.match(/<c:ser>[\s\S]*?<\/c:ser>|<cx:series\b[\s\S]*?<\/cx:series>/g) || []).map(s => {
    const name = txt((s.match(/<(?:c|cx):tx>([\s\S]*?)<\/(?:c|cx):tx>/) || [])[1]);
    const cats = pts((s.match(/<c:(?:cat|xVal)>([\s\S]*?)<\/c:(?:cat|xVal)>/) || [])[1]);
    const vals = pts((s.match(/<c:(?:val|yVal)>([\s\S]*?)<\/c:(?:val|yVal)>/) || [])[1] || (/<cx:series/.test(s) ? s : ''));
    const eb = (s.match(/<c:errBars>([\s\S]*?)<\/c:errBars>/) || [])[1] || '';
    const errs = pts((eb.match(/<c:plus>([\s\S]*?)<\/c:plus>/) || [])[1]);
    const fixed = (eb.match(/<c:val val="([\d.]+)"/) || [])[1];
    return { name, cats, vals: vals.filter(v => v !== ''), errs: errs.length ? errs : fixed ? [fixed] : [] };
  });
  // the axes' titles: the value axis is the Y axis of a column chart, the X axis of a bar chart (bars drawn sideways)
  const axes = (plot.match(/<c:(?:valAx|catAx|dateAx|serAx)>[\s\S]*?<\/c:(?:valAx|catAx|dateAx|serAx)>/g) || []).map(a => ({ val: a.startsWith('<c:valAx'), pos: (a.match(/<c:axPos val="(\w)"/) || [])[1], title: titleOf(a) }));
  const vertical = axes.find(a => a.pos === 'l' || a.pos === 'r'), horizontal = axes.find(a => a.pos === 'b' || a.pos === 't');
  const yTitle = vertical?.title || (bar === 'bar' ? axes.find(a => !a.val)?.title : axes.find(a => a.val)?.title) || '';
  const xTitle = horizontal?.title || (bar === 'bar' ? axes.find(a => a.val)?.title : axes.find(a => !a.val)?.title) || '';
  const chartTitle = titleOf((xml.match(/<c:chart>([\s\S]*?)<c:plotArea>/) || [])[1]);
  const labels = /<c:showVal val="1"\/>/.test(plot);
  return series.length ? { kind: bar === 'bar' ? 'bar' : kind === 'bar' ? 'column' : kind, title: chartTitle, xTitle, yTitle, series, labels } : null;
}
/** Paragraphs (in order, tables marked) and tables of a .docx: { paras: [{ text, ital, table? }], tables: [{ rows, before, after }] } */
async function readDocx(buffer, filename = '') {
  if (!buffer || !(/\.docx$/i.test(filename) || (buffer[0] === 0x50 && buffer[1] === 0x4b))) return null;
  try {
    const z = await JSZip.loadAsync(buffer);
    const xml = await z.file('word/document.xml')?.async('string');
    if (!xml) return null;
    // a text box's paragraphs and tables (the title page's "*Corresponding author" box, a table or caption placed in a
    // frame) are read where the box stands; its VML copy for old Word versions (mc:Fallback) is left out
    const body = ((xml.match(/<w:body>([\s\S]*)<\/w:body>/) || [])[1] || xml)
      .replace(/<mc:Fallback>[\s\S]*?<\/mc:Fallback>/g, '')
      .replace(/<w:txbxContent>([\s\S]*?)<\/w:txbxContent>/g, '</w:p>$1<w:p>');
    const styles = stylesOf(await z.file('word/styles.xml')?.async('string'));
    // the pictures: each one's file (word/media/...) and printed width, at the paragraph it stands in
    const rels = (await z.file('word/_rels/document.xml.rels')?.async('string')) || '';
    const target = {};
    for (const m of rels.matchAll(/<Relationship\b[^>]*>/g)) {
      const id = (m[0].match(/\bId="([^"]+)"/) || [])[1], t = (m[0].match(/\bTarget="([^"]+)"/) || [])[1];
      if (id && t && !/TargetMode="External"/.test(m[0])) target[id] = `word/${t.replace(/^\/?(?:word\/)?/, '')}`;
    }
    const pics = [];
    const picsOf = (x, at) => {
      // DrawingML pictures (each picture of a group: a figure's panels grouped into one drawing), older VML pictures,
      // embedded objects (a chart or graph pasted as an object: its preview) and Word's own charts (their data)
      const UNIT = { pt: 1 / 72, in: 1, cm: 1 / 2.54, mm: 1 / 25.4, px: 1 / 96 };
      for (const d of x.match(/<w:drawing\b[^>]*>[\s\S]*?<\/w:drawing>|<w:pict\b[^>]*>[\s\S]*?<\/w:pict>|<w:object\b[^>]*>[\s\S]*?<\/w:object>/g) || []) {
        const cx = +((d.match(/<wp:extent\b[^>]*\bcx="(\d+)"/) || [])[1] || 0);
        const w = d.match(/\bwidth:\s*([\d.]+)\s*(pt|in|cm|mm|px)/);
        const whole = cx ? cx / 914400 : w ? +w[1] * UNIT[w[2]] : null;
        const parts = d.match(/<pic:pic\b[\s\S]*?<\/pic:pic>/g) || [];
        if (parts.length > 1) {
          for (const p of parts) {
            const id = (p.match(/<a:blip\b[^>]*\br:embed="([^"]+)"/) || [])[1];
            const pcx = +((p.match(/<a:ext\b[^>]*\bcx="(\d+)"/) || [])[1] || 0);
            if (id && target[id]) pics.push({ at, file: target[id], inches: pcx ? pcx / 914400 : whole });
          }
          continue;
        }
        const chart = (d.match(/<(?:c|cx):chart\b[^>]*\br:id="([^"]+)"/) || [])[1];
        if (chart && target[chart]) { pics.push({ at, file: target[chart], inches: whole, chart: true }); continue; }
        const id = (d.match(/<a:blip\b[^>]*\br:embed="([^"]+)"/) || d.match(/<v:imagedata\b[^>]*\br:id="([^"]+)"/) || [])[1];
        if (id && target[id]) pics.push({ at, file: target[id], inches: whole });
      }
    };
    const paras = [], tables = [];
    // top level: paragraphs and tables in order
    const re = /<w:tbl>[\s\S]*?<\/w:tbl>|<w:p[ >][\s\S]*?<\/w:p>/g;
    for (const m of body.matchAll(re)) {
      if (m[0].startsWith('<w:tbl>')) {
        // a merged cell (w:gridSpan) keeps the columns under it: its text, then empty cells it covers (spans: its width),
        // so a header "No | Factor" over five columns stands over them (10 Dec 2026: headers shifted left)
        const spans = [];
        const rows = (m[0].match(/<w:tr[ >][\s\S]*?<\/w:tr>/g) || []).map(tr => {
          const row = [], span = [];
          for (const tc of tr.match(/<w:tc>[\s\S]*?<\/w:tc>/g) || []) {
            const n = Math.min(20, Math.max(1, +((tc.match(/<w:gridSpan\s+w:val="(\d+)"/) || [])[1] || 1)));
            row.push((tc.match(/<w:p[ >][\s\S]*?<\/w:p>/g) || []).map(p => paraOf(p, styles).text).join(' ').trim());
            span.push(n);
            for (let k = 1; k < n; k++) { row.push(''); span.push(0); }
          }
          spans.push(span);
          return row;
        });
        tables.push({ rows, spans: spans.some(s => s.some(n => n !== 1)) ? spans : null, at: paras.length });
        // the cells' paragraphs count for the formatting checks too (p-values and "et al." in tables); a figure placed in
        // a table cell is a picture there
        for (const p of m[0].match(/<w:p[ >][\s\S]*?<\/w:p>/g) || []) { picsOf(p, paras.length); const q = paraOf(p, styles); if (q.text.trim()) paras.push({ ...q, table: tables.length }); }
      } else {
        picsOf(m[0], paras.length);
        paras.push(paraOf(m[0], styles));
      }
    }
    describeTables(paras, tables);
    // e-mail addresses in the footnotes, end notes and page headers (a title-page footnote "*Corresponding author: ...")
    const notes = [];
    for (const f of Object.keys(z.files).filter(n => /^word\/(?:footnotes|endnotes|header\d*|footer\d*)\.xml$/.test(n))) {
      for (const p of (await z.file(f).async('string')).match(/<w:p[ >][\s\S]*?<\/w:p>/g) || []) { const q = paraOf(p, styles).text.trim(); if (q) notes.push(q); }
    }
    return { paras, tables, notes, pics, media: file => z.file(file)?.async('nodebuffer'), formatting: true };
  } catch (e) { return null; }
}
/** An old Word file (.doc): its text, its text boxes (the title page's corresponding-author box, tables and captions in
 * frames: 3 Dec 2026, G.P-16273 answered "no e-mail", "no captions" and found none of its 7 tables) and its notes. Each
 * table row comes as "cell⇥cell⇥" (the cell marks); a cell's second paragraph as a line of its own before the rest of
 * the row. No formatting: italics are not known here */
async function readDoc(buffer) {
  if (!buffer || !(buffer[0] === 0xd0 && buffer[1] === 0xcf && buffer[2] === 0x11 && buffer[3] === 0xe0)) return null;
  try {
    const WordExtractor = require('word-extractor');
    const d = await new WordExtractor().extract(buffer);
    const norm = s => String(s || '').replace(/[\u001e‑]/g, '-').replace(/[\u0000-\u0008\u001f]/g, '').replace(/\r\n?/g, '\n');
    const bodyLines = norm(d.getBody()).split('\n');
    const boxes = norm(d.getTextboxes({ includeHeadersAndFooters: false }));
    const isRow = l => /\t[  ]*$/.test(l);
    const paras = [], tables = [];
    let cur = null;
    const close = () => {
      if (!cur) return;
      // a table of one row or one column is a layout box, not a table: its lines are text
      if (cur.rows.length >= 2 && cur.rows.some(r => r.length >= 2)) { tables.push({ rows: cur.rows, at: cur.at, inBody: cur.inBody, glued: !!cur.glued }); for (const i of cur.paras) paras[i].table = tables.length; }
      cur = null;
    };
    const lines = [...bodyLines.map(text => ({ text, inBody: true })), { text: '', inBody: false }, ...boxes.split('\n').map(text => ({ text, inBody: false }))];
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i].text;
      if (!isRow(l)) {
        // the paragraphs of a cell that goes on in a later line ("Surgery" ⏎ "⇥"; "A⇥first line" ⏎ "second⇥B⇥"), and a
        // merged cell's paragraphs and blank lines between two rows ("…⇥" ⏎ "" ⏎ "0.01*" ⏎ "⇥" ⏎ "⇥⇥PR⇥…⇥"): up to three
        // short lines before the next row belong to it
        const frag = x => !TABLE_CAP.test(x.trim()) && (x.length < 120 || (x.includes('\t') && x.length < 300));
        if ((cur || l.includes('\t')) && frag(l)) {
          let j = i + 1;
          while (j < lines.length && j <= i + 3 && !isRow(lines[j].text) && frag(lines[j].text)) j++;
          if (j < lines.length && j <= i + 3 && isRow(lines[j].text)) {
            lines[j].text = [...lines.slice(i, j).map(x => x.text), lines[j].text].filter(x => x.trim()).join(' ');
            i = j - 1;
            continue;
          }
        }
        // rows that came out glued together, the footnote after the last cell ("…⇥⇥Low⇥3⇥…⇥⇥TILs: Tumor-infiltrating …"):
        // the table is kept for its title and footnote, its rows are not split (glued: no checks of its values)
        if (cur && (l.match(/\t/g) || []).length >= 8) {
          const cut = l.lastIndexOf('\t');
          const cells = l.slice(0, cut).split('\t').map(c => c.trim());
          cur.rows.push(cells);
          cur.glued = true;
          cur.paras.push(paras.length);
          paras.push({ text: cells.join(' ').trim(), ital: [] });
          close();
          if (l.slice(cut + 1).trim()) paras.push({ text: l.slice(cut + 1), ital: [] });
          continue;
        }
        close();
        paras.push({ text: l, ital: [] });
        continue;
      }
      const cells = l.replace(/\t[  ]*$/, '').split('\t').map(c => c.trim());
      if (!cur) cur = { rows: [], paras: [], at: paras.length, inBody: lines[i].inBody };
      cur.rows.push(cells);
      cur.paras.push(paras.length);
      paras.push({ text: cells.join(' ').trim(), ital: [] });
    }
    close();
    describeTables(paras, tables);
    const notes = [d.getFootnotes(), d.getEndnotes(), d.getHeaders(), boxes, d.getTextboxes({ includeBody: false })]
      .map(norm).join('\n').split('\n').map(s => s.replace(/\t/g, ' ').trim()).filter(Boolean);
    return { paras, tables, notes, formatting: false };
  } catch (e) { return null; }
}
/** The caption before each table (or, failing that, right after it), its footnotes after it and its number */
function describeTables(paras, tables) {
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
  for (const [i, l] of lines.entries()) {
    // "Fig. 1.", "Figure 2:", "Fig. 3c-6f." (one caption for Figs. 3-6), "Figures 7-9."
    const m = l.match(/^\s*(?:[Ff]ig(?:ure)?s?|FIG(?:URE)?S?)\.?\s*(\d+)([a-z]{0,2}|[A-Z](?=[\s.:–-]))(?:\s*[-–]\s*(\d+)[A-Za-z]{0,2})?\s*[.:–\-)|]?\s*(.*)$/);
    if (!m) continue;
    let rest = m[4];
    // the label on a line of its own ("Figure 1" ⏎ "Effect of ..."): the caption is the next line
    if (!rest.trim()) {
      const next = lines.slice(i + 1, i + 3).map(x => String(x || '').trim()).find(Boolean) || '';
      if (next.length > 15 && !/^(?:fig(?:ure)?s?\.?|table)\s*S?\d/i.test(next)) rest = next;
    }
    // a sentence of the text that starts with the figure ("Fig. 10j illustrates the interaction ...") is not its caption
    if (rest.length <= 8 || /^(?:shows?|showed|illustrates?|demonstrates?|presents?|depicts?|displays?|summari[sz]es?|compares?|indicates?|reveals?|represents?|provides?|confirms?|highlights?|was|were|is|are|also|further|clearly|in|and)\b/i.test(rest)) continue;
    const a = +m[1], b = m[3] ? +m[3] : a;
    out.push({ n: a, to: b >= a && b - a < 20 ? b : a, text: l.trim(), body: rest.trim() });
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
/**
 * The study's own subject: abbreviations in the title or the keywords ("SLP-2", "CCBE1") and those whose words the title
 * spells out ("PTC" for "papillary thyroid carcinoma"). They run through every table and figure of the paper, and a
 * legend is not asked to define them again (G.P-15809, 4 Dec 2026: every footnote and caption failed for SLP-2, CCBE1, PTC)
 */
function subjectAbbreviations(title, keywords = '') {
  const out = new Set();
  for (const m of `${title} ${keywords}`.matchAll(/\b([A-Z][A-Za-z0-9-]*[A-Z0-9][A-Za-z0-9-]*)\b/g)) out.add(abbrToken(m[1]));
  // initials of every run of 2 to 6 title words ("of", "and", "the" skipped, as abbreviations do)
  const w = String(title).split(/[\s/,:;()-]+/).filter(x => x && !/^(?:of|and|the|in|on|for|with|by|to|a|an)$/i.test(x));
  for (let i = 0; i < w.length; i++) for (let n = 2; n <= 6 && i + n <= w.length; n++) out.add(w.slice(i, i + n).map(x => x[0].toUpperCase()).join(''));
  return out;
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

/** A sentence the AI quoted, when it really stands in the text (its letters, ignoring spacing and punctuation), else '' */
function quoted(q, text) {
  const k = s => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
  const qk = k(q);
  return qk.length >= 25 && k(text).includes(qk.slice(0, Math.min(qk.length, 80))) ? clip(q, 400) : '';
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
      limitationsStated: { type: 'boolean' }, futureDirectionsStated: { type: 'boolean' }, limitationsAtEnd: { type: 'boolean' }, discussionReason: { type: 'string' },
      gapSentence: { type: 'string' }, aimSentence: { type: 'string' }, limitationSentence: { type: 'string' }, futureSentence: { type: 'string' }
    },
    required: ['titleMatchesAbstract', 'titleReason', 'gapStated', 'objectiveStated', 'introReason', 'limitationsStated', 'futureDirectionsStated', 'limitationsAtEnd', 'discussionReason', 'gapSentence', 'aimSentence', 'limitationSentence', 'futureSentence'],
    additionalProperties: false
  };
  const system = `You check an accepted manuscript of a pharmaceutical sciences journal before typesetting. Answer from the text only.
titleMatchesAbstract: the title names the same subject, design and main finding/aim as the abstract (not broader, narrower or different).
gapStated: the Introduction says what is not yet known (a knowledge gap). objectiveStated: it states the study's aim or objectives.
limitationsStated / futureDirectionsStated: the Discussion (or the text after it) states the study's limitations / future research directions;
limitationsAtEnd: they come at the end of the Discussion. Each reason is one short sentence quoting or naming what decided it.
gapSentence / aimSentence / limitationSentence / futureSentence: the sentence of the text that states the knowledge gap / the aim / a limitation / a future direction, copied word for word; "" when the text has none.
Answer with JSON only, following this schema: ${JSON.stringify(schema)}`;
  const user = `Title: ${title}\n\nAbstract: ${clip(abstract, 3000)}\n\nIntroduction: ${clip(intro, 6000)}\n\nEnd of the Discussion: ${String(discussion || '').slice(-4000)}`;
  try {
    const r = await W.chat({ model, system, user, schema, maxTokens: 2000, timeout: Number(process.env.GALLEY_AI_TIMEOUT_MS) || 45000 });
    return r.json && typeof r.json.titleMatchesAbstract === 'boolean' ? { ...r.json, model } : null;
  } catch (e) { console.warn(`[galley] AI reading unavailable: ${e.message.slice(0, 160)}`); return null; }
}

// ------------------------------------------------------------------ novelty: the conclusion against the closest papers

// the authors' own statement of what is new ("for the first time", "to our knowledge, no study has ...", "novel")
const NOVELTY_CLAIM = /[^.\n]*\b(?:for the first time|(?:is|was|being) the first\b|first (?:study|report|investigation|attempt|evidence|demonstration)|to (?:the best of )?(?:our|the authors['’]?) knowledge|novel(?:ty)?\b|unlike (?:previous|earlier|prior|other)|in contrast to (?:previous|earlier|prior)|(?:adds?|extends?|expands?|contributes?) (?:to )?(?:the )?(?:current |existing |limited )?(?:knowledge|literature|evidence|understanding)|new (?:evidence|insights?|findings?|approach|perspective)|(?:has|have) not (?:been )?(?:previously )?(?:reported|investigated|studied|explored))\b[^.\n]*\./gi;
/** The conclusion of an abstract (after "Conclusion:"), else its last two sentences */
function conclusionOf(text) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  const m = t.match(/\b(?:conclusions?|interpretation|significance)\s*[:.]\s*(.{40,})$/i);
  return m ? m[1] : t.split(/(?<=[.!?])\s+(?=[A-Z])/).slice(-2).join(' ');
}
/** Two or three literature searches for the manuscript, written by the Workers AI model (the study's intervention,
 * population or model and outcome), else the title's specific words and the keywords */
async function searchQueries({ title, abstract, keywords }) {
  const N = require('../checks/novelty');
  const own = [N.tokens(title).slice(0, 8).join(' '), ...(keywords?.length >= 2 ? [keywords.slice(0, 4).join(' ')] : [])].filter(x => x.trim());
  const W = require('../workersAi');
  if (!W.enabled()) return own;
  const model = W.modelName(process.env.GALLEY_AI_MODEL) || '@cf/meta/llama-4-scout-17b-16e-instruct';
  const schema = { type: 'object', properties: { queries: { type: 'array', items: { type: 'string' } } }, required: ['queries'], additionalProperties: false };
  try {
    const r = await W.chat({ model, schema, maxTokens: 300, timeout: 30000,
      system: `Write three short literature search queries (4 to 8 words each, no quotes, no operators) that would find published papers reaching the same conclusion as this manuscript: its intervention or exposure, its population or model, and its main outcome. Answer with JSON only, following this schema: ${JSON.stringify(schema)}`,
      user: `Title: ${title}\n\nAbstract: ${clip(abstract, 2500)}` });
    const q = (r.json?.queries || []).map(x => String(x).replace(/["“”]/g, '').trim()).filter(x => x.length > 8 && x.length < 120).slice(0, 3);
    return q.length ? uniq([...q, own[0]]) : own;
  } catch (e) { return own; }
}
/**
 * The five published papers closest to the manuscript, with their abstracts, or { error }: Google search (the web search
 * the Similarity Report uses: Google Programmable Search or Brave, never the SerpApi searches kept for Google Scholar)
 * and Europe PMC (the PubMed literature, free) find them; Workers AI embeddings (else the word overlap) rank them.
 */
async function closestPapers(meta) {
  if (/^(?:off|0|false|no)$/i.test(process.env.GALLEY_NOVELTY || '')) return { error: 'off' };
  const timeout = Number(process.env.GALLEY_NOVELTY_TIMEOUT_MS) || 90000;
  let timer;
  const late = new Promise(r => { timer = setTimeout(() => r({ error: 'The search for the closest published papers took too long' }), timeout); });
  try { return await Promise.race([findClosest(meta), late]); } catch (e) { return { error: e.message }; } finally { clearTimeout(timer); }
}
async function findClosest(meta) {
  const N = require('../checks/novelty');
  const { titleSimilarity } = require('../text');
  const title = String(meta.title || '').trim(), abstract = String(meta.abstract || '').trim();
  if (title.length < 15) return { error: 'The manuscript title was not found' };
  const queries = await searchQueries({ title, abstract, keywords: meta.keywords });
  const WS = require('../webSearch');
  const web = WS.enabled() && WS.provider() !== 'SerpApi (Google)';
  const [epmc, google] = await Promise.all([
    Promise.all([title.replace(/[^\p{L}\p{N}\s-]/gu, ' '), ...queries].map(q => N.epmcSearch(q, 15, true))),
    web ? Promise.all(queries.map(q => WS.phraseSearch(q, 10, '', { quoted: false }).catch(() => ({ ok: false })))) : Promise.resolve([])
  ]);
  const seen = new Set();
  const key = t => decodeXml(String(t || '')).toLowerCase().replace(/<[^>]+>/g, '').replace(/[^a-z0-9]/g, '').slice(0, 120);
  const cands = [];
  const own = key(title).slice(0, 60);
  const add = c => {
    c.title = decodeXml(String(c.title || '')).replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
    const k = key(c.title);
    if (!k || k.length < 15 || seen.has(k) || k.startsWith(own) || titleSimilarity(c.title, title) >= 0.9) return;
    seen.add(k);
    cands.push(c);
  };
  for (const x of epmc.flat()) if (x.abstractText) add({ title: String(x.title).replace(/<[^>]+>/g, '').replace(/\.$/, ''), abstract: String(x.abstractText).replace(/<[^>]+>/g, ' '), year: +x.pubYear || null, journal: x.journalInfo?.journal?.title || x.journalTitle || null, doi: x.doi || null, url: x.doi ? `https://doi.org/${x.doi}` : x.pmid ? `https://pubmed.ncbi.nlm.nih.gov/${x.pmid}/` : null, via: 'Europe PMC' });
  // Google's results: the page title and snippet; a paper Europe PMC also has gets its abstract from there
  const hits = google.flatMap(r => (r.ok ? r.results || [] : [])).filter(h => h.title && !/\b(?:pdf|scholar\.google|wikipedia|youtube)\b/i.test(h.url || ''));
  const enrich = await Promise.all(hits.slice(0, 12).filter(h => !seen.has(key(h.title))).map(h => N.epmcSearch(`TITLE:"${String(h.title).replace(/["|]/g, ' ').replace(/\s*[-|–]\s*[^-|–]*$/, '').slice(0, 150)}"`, 1, true).then(r => [h, r[0]])));
  for (const [h, x] of enrich) {
    if (x?.abstractText && titleSimilarity(x.title, h.title) >= 0.7) add({ title: String(x.title).replace(/<[^>]+>/g, '').replace(/\.$/, ''), abstract: String(x.abstractText).replace(/<[^>]+>/g, ' '), year: +x.pubYear || null, journal: x.journalInfo?.journal?.title || x.journalTitle || null, doi: x.doi || null, url: h.url, via: 'Google' });
    else add({ title: h.title, abstract: h.snippet || '', year: null, journal: (h.url || '').replace(/^https?:\/\/(?:www\.)?([^/]+).*$/, '$1'), doi: null, url: h.url, via: 'Google' });
  }
  if (cands.length < 3) return { error: 'Too few related papers were found' };
  // ranked by meaning (Workers AI embeddings), else by the specific words shared (TF-IDF over words and word pairs)
  const mineText = `${title}. ${abstract}`;
  const pool = cands.slice(0, 80);
  const E = require('../tools/embed');
  const model = W_EMBED();
  const vecs = model ? await E.embedWith(model, [mineText, ...pool.map(c => `${c.title}. ${c.abstract}`)].map(t => t.slice(0, 2000))) : null;
  if (vecs) pool.forEach((c, i) => { c.similarity = Math.round(E.dot(vecs[0], vecs[i + 1]) * 1000) / 1000; });
  else {
    const terms = t => { const w = N.tokens(t); return [...w, ...w.slice(1).map((x, i) => `${w[i]}_${x}`)]; };
    const v = N.tfidf([terms(`${title} ${title} ${abstract}`), ...pool.map(c => terms(`${c.title} ${c.title} ${c.abstract}`))]);
    pool.forEach((c, i) => { c.similarity = Math.round(N.cosine(v[0], v[i + 1]) * 1000) / 1000; });
  }
  pool.sort((a, b) => b.similarity - a.similarity);
  return { papers: pool.slice(0, 5), checked: cands.length, ranking: vecs ? 'meaning' : 'words', sources: web ? `Google (${WS.provider()}) and Europe PMC` : 'Europe PMC (no web search key set)', queries };
}
// the embedding model of the Workers AI ranking (the Similarity Report's paraphrase model): off when Workers AI is not set up
const W_EMBED = () => (require('../workersAi').enabled() ? (require('../workersAi').modelName(process.env.GALLEY_EMBED_MODEL) || '@cf/baai/bge-large-en-v1.5') : null);
const CONCLUSION_WORDS = new Set(('observed found showed suggest suggests suggested indicate indicates indicated demonstrate demonstrated revealed given containing finding findings period design regimen ' +
  'significant significantly higher lower increased decreased improved reduced compared patients group groups further future potential promising effective associated association').split(' '));
/** The conclusion compared with each paper's: shared specific words (TF-IDF cosine over words and word pairs) */
function conclusionOverlap(mine, papers, study = '') {
  const N = require('../checks/novelty');
  const terms = t => { const w = N.tokens(t); return [...w, ...w.slice(1).map((x, i) => `${w[i]}_${x}`)]; };
  const vec = N.tfidf([terms(mine), ...papers.map(p => terms(conclusionOf(p.abstract)))]);
  // the conclusion's specific words that none of the five papers' titles and abstracts contain: the study's own subject
  // words (in its title or twice in its abstract), not the wording of a conclusion ("observed", "given", "period")
  const studyWords = N.tokens(study);
  const subject = w => studyWords.filter(x => x === w).length >= 2 && !CONCLUSION_WORDS.has(w);
  const theirs = new Set(papers.flatMap(p => N.tokens(`${p.title} ${p.abstract || ''}`)));
  const fresh = uniq(N.tokens(mine).filter(w => w.length >= 5 && !theirs.has(w) && subject(w)));
  return { overlap: papers.map((p, i) => Math.round(N.cosine(vec[0], vec[i + 1]) * 100) / 100), fresh };
}
async function aiNovelty({ title, conclusion, papers }) {
  const W = require('../workersAi');
  const model = W.modelName(process.env.GALLEY_AI_MODEL) || '@cf/meta/llama-4-scout-17b-16e-instruct';
  if (!W.enabled()) return null;
  const schema = {
    type: 'object',
    properties: { sameConclusionAs: { type: 'integer' }, whatIsNew: { type: 'string' } },
    required: ['sameConclusionAs', 'whatIsNew'], additionalProperties: false
  };
  const system = `You compare the conclusion of a manuscript in pharmaceutical sciences with the five closest published papers.
sameConclusionAs: the number (1-5) of a paper that already reached the same conclusion (same intervention or exposure, same population or model, same main finding), else 0.
whatIsNew: one or two sentences saying what the manuscript's conclusion adds to the five papers (new population, model, method, combination, comparison or finding), or, when a paper already reached it, which paper and what is the same. Name papers by number and first title words.
Answer with JSON only, following this schema: ${JSON.stringify(schema)}`;
  const user = `Manuscript: ${title}\nConclusion: ${clip(conclusion, 1500)}\n\n${papers.map((p, i) => `${i + 1}. ${p.title} (${[p.journal, p.year].filter(Boolean).join(', ')})\nConclusion: ${clip(conclusionOf(p.abstract), 700)}`).join('\n\n')}`;
  try {
    const r = await W.chat({ model, system, user, schema, maxTokens: 800, timeout: Number(process.env.GALLEY_AI_TIMEOUT_MS) || 45000 });
    const j = r.json;
    return j && Number.isInteger(j.sameConclusionAs) && typeof j.whatIsNew === 'string' && j.whatIsNew.trim() ? { ...j, model } : null;
  } catch (e) { console.warn(`[galley] AI novelty reading unavailable: ${e.message.slice(0, 160)}`); return null; }
}

// ------------------------------------------------------------------ the figures of the Word file, for review

/**
 * Each figure with the pictures the Word file holds for it: a picture belongs to the nearest figure caption, the one
 * under it or, when that is nearer, the one above it (captions placed above their figures). -> [{ n, caption, pics:
 * [{ name, format, width, height, dpi, thumb: Buffer | null }] }] (n null: pictures near no caption). Logos and symbols
 * (narrower than an inch in print or 80 pixels) are left out.
 */
async function figuresOf(word, caps, { readable = false } = {}) {
  if (!word?.pics?.length || !word.media) return [];
  let sharp = null;
  try { sharp = require('sharp'); } catch (e) { /* no thumbnails */ }
  // a caption matched by its letters and digits: the Word paragraph has non-breaking spaces and hyphens where the text
  // has plain ones (G.P manuscript, 10 Dec 2026: every picture listed "near no figure caption")
  const capKey = s => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
  const capAt = [];
  word.paras.forEach((p, i) => { const t = capKey(p.text); const c = t && caps.find(x => capKey(x.text) === t); if (c && !capAt.some(x => x.n === c.n)) capAt.push({ at: i, n: c.n, caption: c.text }); });
  const out = new Map(caps.map(c => [c.n, { n: c.n, to: c.to, caption: clip(c.text, 400), pics: [] }]));
  const loose = { n: null, caption: '', pics: [] };
  const seen = new Set(), kept = [];
  for (const pic of word.pics.slice(0, 80)) {
    // (the same picture used again elsewhere is shown there too; a picture and its copy in one paragraph once)
    if (seen.has(`${pic.file}@${pic.at}`)) continue;
    seen.add(`${pic.file}@${pic.at}`);
    const buf = await word.media(pic.file).catch(() => null);
    if (!buf) continue;
    if (pic.chart) {
      const chart = readChart(buf.toString('utf8'));
      if (!chart) continue;
      const info = { name: path.basename(pic.file), format: 'Word chart', width: null, height: null, dpi: null, thumb: null, chart, at: pic.at };
      if (sharp) info.thumb = await sharp(Buffer.from(chartSvg(chart))).jpeg({ quality: 80 }).toBuffer().catch(() => null);
      kept.push(info);
      continue;
    }
    const info = { name: path.basename(pic.file), format: path.extname(pic.file).slice(1).toUpperCase().replace('JPEG', 'JPG'), width: null, height: null, dpi: null, thumb: null };
    if (sharp) {
      try {
        const md = await sharp(buf, { failOn: 'none' }).metadata();
        info.width = md.width || null; info.height = md.height || null;
        info.thumb = await sharp(buf, { failOn: 'none' }).flatten({ background: '#ffffff' }).resize({ width: 520, height: 520, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 72 }).toBuffer();
        // a larger copy for the AI reading of the figure (panel letters, axis labels, printed values): not stored
        if (readable) info.full = await sharp(buf, { failOn: 'none' }).flatten({ background: '#ffffff' }).resize({ width: 1280, height: 1280, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 85 }).toBuffer();
      } catch (e) { /* EMF / WMF and unreadable pictures: listed without a thumbnail */ }
    }
    if ((pic.inches != null && pic.inches < 1) || (info.width != null && info.width < 80)) continue;
    if (info.width && pic.inches) info.dpi = Math.round(info.width / pic.inches);
    info.at = pic.at;
    kept.push(info);
    if (seen.size >= 40) break;
  }
  // the document's way: captions under their pictures (most captions have a picture just before them) or above them
  const near = (c, dir) => kept.some(x => (dir < 0 ? x.at < c.at && c.at - x.at <= 3 : x.at > c.at && x.at - c.at <= 3));
  const under = capAt.filter(c => near(c, -1)).length >= capAt.filter(c => near(c, 1)).length;
  for (const info of kept) {
    const below = capAt.find(c => c.at >= info.at), above = [...capAt].reverse().find(c => c.at < info.at);
    const c = under ? below || above : above || below;
    delete info.at;
    (c ? out.get(c.n) : loose).pics.push(info);
  }
  return [...[...out.values()].sort((a, b) => a.n - b.n), ...(loose.pics.length ? [loose] : [])];
}

/** A Word chart drawn as a picture for the review (its data, not Word's look): columns, bars, lines or points with the
 * axis titles. -> SVG text */
function chartSvg(c) {
  const W = 520, H = 360, L = 64, R = 14, T = c.title ? 30 : 14, B = 70;
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const ser = c.series.map(s => ({ ...s, v: s.vals.map(Number) }));
  const all = ser.flatMap(s => s.v.map((v, i) => v + (Number(s.errs[i] ?? s.errs[0]) || 0))).filter(Number.isFinite);
  // columns and bars stand on zero; lines and points use the data's own range (0.029-0.033 was drawn as a flat line)
  const fin = ser.flatMap(s => s.v).filter(Number.isFinite);
  const bars = /column|bar|chartex/.test(c.kind);
  const dmin = fin.length ? Math.min(...fin) : 0, dmax = all.length ? Math.max(...all) : 1;
  const pad = (dmax - dmin) * 0.1 || Math.abs(dmax) * 0.1 || 1;
  const lo = bars ? Math.min(0, dmin) : dmin - pad, hi = bars ? Math.max(dmax, lo + 1) : dmax + pad;
  const y = v => T + (H - T - B) * (1 - (v - lo) / (hi - lo));
  const COL = ['#2563eb', '#dc2626', '#16a34a', '#d97706', '#7c3aed', '#0891b2', '#db2777', '#4b5563'];
  const cats = (ser.find(s => s.cats.length)?.cats || ser[0].v.map((x, i) => String(i + 1)));
  const n = Math.max(1, ...ser.map(s => s.v.length));
  const slot = (W - L - R) / n;
  let g = '';
  ser.forEach((s, k) => {
    if (/column|bar|chartex/.test(c.kind)) {
      const bw = slot * 0.8 / ser.length;
      s.v.forEach((v, i) => {
        if (!Number.isFinite(v)) return;
        const x = L + i * slot + slot * 0.1 + k * bw, e = Number(s.errs[i] ?? s.errs[0]) || 0;
        g += `<rect x="${x}" y="${Math.min(y(v), y(0))}" width="${bw * 0.9}" height="${Math.abs(y(0) - y(v))}" fill="${COL[k % 8]}"/>`;
        if (e) g += `<line x1="${x + bw * 0.45}" x2="${x + bw * 0.45}" y1="${y(v + e)}" y2="${y(v - e)}" stroke="#111"/>`;
      });
    } else {
      const p = s.v.map((v, i) => (Number.isFinite(v) ? `${L + (i + 0.5) * slot},${y(v)}` : null)).filter(Boolean);
      if (c.kind !== 'scatter') g += `<polyline points="${p.join(' ')}" fill="none" stroke="${COL[k % 8]}" stroke-width="2"/>`;
      g += p.map(q => `<circle cx="${q.split(',')[0]}" cy="${q.split(',')[1]}" r="3" fill="${COL[k % 8]}"/>`).join('');
    }
  });
  const ticks = [0, 0.25, 0.5, 0.75, 1].map(f => lo + (hi - lo) * f).map(v => `<text x="${L - 6}" y="${y(v) + 4}" text-anchor="end" font-size="11">${+v.toPrecision(3)}</text>`).join('');
  const labs = cats.slice(0, n).map((t, i) => `<text x="${L + (i + 0.5) * slot}" y="${H - B + 14}" text-anchor="end" font-size="10" transform="rotate(-35 ${L + (i + 0.5) * slot} ${H - B + 14})">${esc(String(t).slice(0, 18))}</text>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" font-family="Arial, sans-serif"><rect width="100%" height="100%" fill="#fff"/>
    ${c.title ? `<text x="${W / 2}" y="18" text-anchor="middle" font-size="13" font-weight="bold">${esc(c.title.slice(0, 70))}</text>` : ''}
    <line x1="${L}" y1="${T}" x2="${L}" y2="${H - B}" stroke="#333"/><line x1="${L}" y1="${y(lo)}" x2="${W - R}" y2="${y(lo)}" stroke="#333"/>${ticks}${labs}${g}
    ${c.yTitle ? `<text x="14" y="${(T + H - B) / 2}" text-anchor="middle" font-size="12" transform="rotate(-90 14 ${(T + H - B) / 2})">${esc(c.yTitle.slice(0, 50))}</text>` : ''}
    ${c.xTitle ? `<text x="${(L + W) / 2}" y="${H - 6}" text-anchor="middle" font-size="12">${esc(c.xTitle.slice(0, 60))}</text>` : ''}</svg>`;
}

/**
 * The pictures of the figures read by a vision model (Workers AI): each picture's panel letters (where and whether
 * bold), axis titles and the numbers printed in it. Nothing is spent when Workers AI is not set up. Mutates each
 * picture: pic.read = { kind, panels: [{ label, corner, bold }], yAxis, xAxis, values } ; and removes pic.full.
 */
async function readFigures(figs) {
  const pics = figs.filter(f => f.n != null).flatMap(f => f.pics.filter(p => p.full).map(p => ({ f, p })));
  const W = require('../workersAi');
  const model = W.modelName(process.env.GALLEY_VISION_MODEL) || W.modelName(process.env.GALLEY_AI_MODEL) || '@cf/meta/llama-4-scout-17b-16e-instruct';
  const on = W.enabled() && process.env.GALLEY_FIGURE_AI !== 'off';
  const todo = on ? pics.slice(0, Number(process.env.GALLEY_FIGURE_AI_MAX) || 30) : [];
  const schema = { type: 'object', additionalProperties: false, required: ['kind', 'panels', 'yAxis', 'xAxis', 'values'], properties: {
    kind: { type: 'string', enum: ['graph', 'photo', 'micrograph', 'diagram', 'structure', 'network', 'table', 'other'] },
    panels: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['label', 'corner', 'bold'], properties: { label: { type: 'string' }, corner: { type: 'string', enum: ['top-left', 'top-right', 'bottom-left', 'bottom-right', 'top-centre', 'elsewhere'] }, bold: { type: 'boolean' } } } },
    yAxis: { type: 'string' }, xAxis: { type: 'string' }, values: { type: 'array', items: { type: 'string' } } } };
  const system = 'You read one figure of a scientific manuscript for a journal\'s galley proof. Report only what is drawn in the picture; never guess. '
    + 'panels: the panel letters drawn in the picture (A, B, a, b, (A) ...), with the corner of its own panel each one stands in, and bold: true only when its strokes are clearly thicker than the tick numbers and other text; [] when none is drawn. '
    + 'yAxis / xAxis: the axis titles exactly as written, with their units; the Y-axis title is usually written vertically (rotated 90 degrees) along the left axis: read it too. "" only when the picture has no axes or truly no title on that axis; with several panels give the first panel\'s. '
    + 'values: the numbers printed inside the plot as data labels or annotations (not the axis tick numbers, not panel letters); [] when none.';
  const deadline = Date.now() + (Number(process.env.GALLEY_FIGURE_AI_TIMEOUT_MS) || 120000);
  let next = 0, failed = 0;
  const work = async () => {
    while (next < todo.length && Date.now() < deadline && failed < 3) {
      const { f, p } = todo[next++];
      try {
        const r = await W.chat({ model, system, schema, maxTokens: 700, timeout: 45000, reasoning: null,
          user: [{ type: 'text', text: `Figure ${f.n} of the manuscript. Its caption: ${clip(f.caption, 600)}` }, { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${p.full.toString('base64')}` } }] });
        const j = r.json;
        if (j && Array.isArray(j.panels)) p.read = { kind: j.kind, panels: j.panels.slice(0, 12).map(x => ({ label: String(x.label || '').replace(/[^A-Za-z]/g, '').slice(0, 2), corner: x.corner, bold: !!x.bold })).filter(x => x.label), yAxis: clip(String(j.yAxis || ''), 120), xAxis: clip(String(j.xAxis || ''), 120), values: (j.values || []).map(String).filter(v => /\d/.test(v)).slice(0, 60), model };
      } catch (e) { failed++; console.warn(`[galley] figure reading unavailable: ${e.message.slice(0, 160)}`); }
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, todo.length) }, work));
  for (const { p } of pics) delete p.full;
  for (const f of figs) for (const p of f.pics) delete p.full;
  return todo.filter(x => x.p.read).length;
}

/** The sentences of a text: split at sentence ends and paragraph ends, without the figure and table captions (a paragraph
 * without a full stop was read as one "sentence" with the captions after it, 10 Dec 2026) */
const sentencesOf = text => String(text || '').split(/(?<=[.!?])\s+(?=[A-Z(])|\n+/).map(s => s.trim())
  .filter(s => s && !/^(?:fig(?:ure)?s?\.?|table)\s*S?\d+[A-Za-z]{0,2}(?:\s*[-–]\s*\d+[A-Za-z]{0,2})?\s*[.:]/i.test(s));

/**
 * What the Results text says about each figure or table: per number, the sentences citing it and the values quoted with
 * it (a number belongs to the citation after it; a sentence's only citation at its start takes the values after it).
 * p-values, test statistics and the usual significance levels are not values. -> Map(n -> { sentences, values: [{ x, s }] })
 */
function quotesOf(text, kind) {
  const out = new Map();
  const at = n => { if (!out.has(n)) out.set(n, { sentences: [], values: [] }); return out.get(n); };
  for (const s of sentencesOf(text)) {
    if ((s.match(/\t/g) || []).length >= 3 || /\bequation\b/i.test(s) || (s.match(/\d\s*[A-Z]{0,2}\s*[+−–-]\s*\d+\.\d+/g) || []).length >= 3) continue;
    const cites = [...s.matchAll(/\bTables?\s*(\d+)|\bFig(?:ure)?s?\.?\s*(\d+)/gi)];
    let from = 0;
    cites.forEach((c, ci) => {
      let seg = s.slice(from, c.index);
      from = c.index + c[0].length;
      const n = kind === 'table' ? c[1] : c[2];
      if (!n) return;
      if (!/\d\.\d|\d\s*%/.test(seg) && ci === cites.length - 1) seg = s.slice(from);
      const q = at(+n);
      if (!q.sentences.includes(s)) q.sentences.push(s);
      for (const v of seg.matchAll(/(?<![\w.])\d+\.\d+(?:\s*%)?|(?<![\w.])\d+\s*%/g)) {
        if (/(?:\bp|\bP|[χtFrZ]²?|df|R²?|r)\s*[=<>≤≥]\s*$/.test(seg.slice(Math.max(0, v.index - 6), v.index))) continue;
        const x = v[0].replace(/\s+/g, '');
        if (/^0\.0[15]$|^0\.001$/.test(x) || q.values.some(y => y.x === x)) continue;
        q.values.push({ x, s });
      }
    });
  }
  return out;
}

const UNIT_OF = s => (String(s || '').match(/[([]\s*([^()[\]]{1,30}?)\s*[)\]]\s*$/) || String(s || '').match(/,\s*([^,]{1,20})$/) || [])[1] || '';
const normUnit = u => String(u || '').toLowerCase().replace(/\s+/g, '').replace(/μ|µ/g, 'u').replace(/[·⋅]/g, '.').replace(/litre|liter/g, 'l');
const CONTENT = w => w.length >= 4 && !/^(?:with|from|that|this|than|were|each|after|time|value|values|level|levels|rate|unit|units|total|mean|data)$/.test(w);

/**
 * The three figure points answered from the figures' data: Word charts' own values and axis titles, and the vision
 * reading of the pictures. figs: figuresOf() with readFigures() done; results: the Results text; caps: the captions;
 * main: the main text. -> { values, panels, axes } answers, each null when nothing could be read for it
 */
function figureChecks(figs, { results, caps, main, withoutTables }) {
  const capOf = n => caps.find(c => n >= c.n && n <= c.to)?.body || '';
  const out = { values: null, panels: null, axes: null };
  const numbered = figs.filter(f => f.n != null && f.pics.length);
  const charts = numbered.filter(f => f.pics.some(p => p.chart));
  const read = numbered.filter(f => f.pics.some(p => p.read));
  if (!charts.length && !read.length) return out;
  const ai = read.length > 0;
  const tag = n => `Fig. ${n}`;
  // ---- the values the Results quote from each figure: a Word chart's data, or the numbers printed in a picture
  {
    const known = new Map();
    for (const f of numbered) {
      const vals = f.pics.flatMap(p => (p.chart ? p.chart.series.flatMap(s => [...s.vals, ...s.errs, ...s.cats.filter(c => /^\s*-?\d+(?:\.\d+)?\s*$/.test(c))]) : p.read?.values || []));
      const nums = numbersIn(vals.join(' | '));
      if (nums.length) for (let k = f.n; k <= (f.to || f.n); k++) known.set(k, { nums, chart: f.pics.some(p => p.chart) });
    }
    const R1 = withoutTables(results || main);
    const bad = [], good = [], seen = new Set();
    let checked = 0;
    for (const s of sentencesOf(R1)) {
      let from = 0;
      const cites = [...s.matchAll(/\bFig(?:ure)?s?\.?\s*(\d+)|\bTables?\s*\d+/gi)];
      cites.forEach((c, ci) => {
        let seg = s.slice(from, c.index);
        from = c.index + c[0].length;
        if (!c[1]) return;
        const n = +c[1], k = known.get(n);
        if (!k) return;
        // "As shown in Fig. 3, the yield was 4.52%": the values after the only citation of the sentence
        if (!/\d/.test(seg) && ci === cites.length - 1) seg = s.slice(from);
        const xs = uniq([...seg.matchAll(/(?<![\w.])\d+\.\d+(?:\s*%)?|(?<![\w.])\d+\s*%/g)].filter(v => !/(?:\bp|\bP|[χtFrZ]²?|df|R²?|r)\s*[=<>≤≥]\s*$/.test(seg.slice(Math.max(0, v.index - 6), v.index))).map(v => v[0].replace(/\s+/g, '')))
          .filter(x => !/^0\.0[15]$|^0\.001$/.test(x));
        // a percentage drawn as a fraction ("82.4%" in the text, 0.824 in the chart's data, "55%" on a 0.55 axis)
        const asFraction = x => /%$/.test(x) && hasNumber(String(+(parseFloat(x) / 100).toFixed(6)), k.nums);
        const miss = xs.filter(x => !hasNumber(x, k.nums) && !asFraction(x));
        // a sentence whose values are none of the figure's cites it for context; a picture shows only some of its values
        if (!xs.length || (xs.length >= 2 && miss.length === xs.length)) return;
        checked += k.chart ? xs.length : xs.length - miss.length;
        seen.add(n);
        if (k.chart) for (const x of miss) bad.push(`${x} (${tag(n)}): not among the chart’s values – “${clip(s, 150)}”`);
        const hit = xs.filter(x => !miss.includes(x));
        if (hit.length) good.push(`${tag(n)}: ${hit.join(', ')} found in the ${k.chart ? 'chart’s data' : 'values printed in the figure'}`);
      });
    }
    const noVals = numbered.filter(f => ![...Array((f.to || f.n) - f.n + 1)].some((x, i) => known.has(f.n + i))).map(f => f.n);
    if (checked) out.values = ans(bad.length ? 'no' : 'yes', `${bad.length ? `${bad.length} of ${checked}` : `All ${checked}`} value(s) the Results quote from ${[...seen].map(tag).join(', ')} ${bad.length ? 'are not in the figure’s data' : 'match the figure’s data'}${noVals.length ? `; ${noVals.map(tag).join(', ')} print no values: the editor compares them` : ''}`, [...bad, ...good], charts.length && !ai ? 'auto' : 'ai');
    else if (known.size) out.values = ans(null, `Values read from ${[...known.keys()].map(tag).join(', ')}${charts.length ? ' (Word chart data)' : ''}; the Results text quotes none of them${noVals.length ? `; ${noVals.map(tag).join(', ')} print no values` : ''} – the editor compares the text with the figures`, [], 'manual');
  }
  // ---- panel letters: bold and in the top-left corner of each panel
  if (read.length) {
    const det = [];
    let withPanels = 0;
    const seenLetters = [];
    for (const f of read) {
      const cap = capOf(f.n);
      const inCap = uniq([...cap.matchAll(/\(([A-Ha-h])\)|(?:^|[\s;,.])([A-H])[:.)]\s/g)].map(m => (m[1] || m[2])));
      const ps = f.pics.filter(p => p.read).flatMap(p => p.read.panels);
      if (!ps.length && !inCap.length) continue;
      withPanels++;
      if (!ps.length) { if (inCap.length >= 2 && f.pics.filter(p => p.read).length < inCap.length) det.push(`${tag(f.n)}: the caption names panels ${inCap.join(', ')} but no panel letters are drawn in the figure`); continue; }
      // (bold is not judged: on 8 Dec 2026 the vision models called a plainly bold "A" not bold - the editor looks)
      const off = ps.filter(p => p.corner !== 'top-left');
      if (off.length) det.push(`${tag(f.n)}: panel letter(s) ${off.map(p => `${p.label} (${p.corner})`).join(', ')} not in the top-left corner`);
      const drawn = uniq(ps.map(p => p.label));
      const cases = (a => [a.some(x => /[A-Z]/.test(x)), a.some(x => /[a-z]/.test(x))]);
      const [dU, dL] = cases(drawn), [cU, cL] = cases(inCap);
      if (dU && dL) det.push(`${tag(f.n)}: panel letters in mixed case (${drawn.join(', ')}) – use one case`);
      else if (inCap.length && ((dU && cL && !cU) || (dL && cU && !cL))) det.push(`${tag(f.n)}: letters drawn as ${drawn.join(', ')} but the caption writes ${inCap.join(', ')} – use one case`);
      seenLetters.push(`${tag(f.n)}: ${drawn.join(', ')}`);
    }
    out.panels = !withPanels ? ans('na', `No panel letters in the ${read.length} figure(s) read (read by AI)`, [], 'ai')
      : det.length ? ans('no', `${det.length} panel-letter problem(s) in ${withPanels} figure(s) with panels (read by AI; the editor confirms)`, det, 'ai')
        : ans(null, `Panel letters in the top-left corner and in one case in all ${withPanels} figure(s) with panels (read by AI); the editor checks only that they are bold`, seenLetters, 'ai');
  }
  // ---- axis titles and units against the legend and the text
  {
    const det = [], ok = [];
    const text = String(main || '').toLowerCase();
    for (const f of numbered) {
      const cap = capOf(f.n).toLowerCase();
      for (const p of f.pics) {
        const ax = p.chart ? { y: p.chart.yTitle, x: p.chart.xTitle, graph: true, how: 'chart' } : p.read ? { y: p.read.yAxis, x: p.read.xAxis, graph: p.read.kind === 'graph', how: 'AI' } : null;
        if (!ax || !ax.graph) continue;
        // (a title the vision model did not see is not reported missing: it misses some titles written vertically)
        if (!ax.y) { if (p.chart) det.push(`${tag(f.n)} (${p.name}): no Y-axis title in the chart`); continue; }
        const unit = UNIT_OF(ax.y);
        const words = (ax.y.replace(/[([][^)\]]*[)\]]/g, ' ').toLowerCase().match(/[a-z][a-z-]+/g) || []).filter(CONTENT);
        const inLegend = words.filter(w => cap.includes(w.slice(0, -1))), inText = words.filter(w => text.includes(w.slice(0, -1)));
        const u = normUnit(unit);
        const unitUsed = !u || u === '%' ? true : [cap, text].some(t => normUnit(t).includes(u));
        const probs = [];
        if (words.length && !inLegend.length && !inText.length) probs.push('its quantity is named neither in the legend nor in the text');
        if (!unitUsed) probs.push(`the unit “${unit}” is used neither in the legend nor in the text`);
        if (!unit && /\b(?:concentration|content|yield|dose|weight|time|temperature|volume|activity|level)\b/i.test(ax.y)) probs.push('no unit');
        if (probs.length) det.push(`${tag(f.n)} Y axis “${ax.y}” (${ax.how}): ${probs.join('; ')}`);
        else ok.push(`${tag(f.n)} Y axis “${ax.y}” (${ax.how})`);
      }
    }
    if (det.length || ok.length) out.axes = ans(det.length ? 'no' : 'yes', det.length ? `${det.length} Y-axis title(s) not matching the legends or the text${ai ? ' (read by AI; the editor confirms)' : ''}` : `All ${ok.length} Y-axis titles name a quantity and unit used in the legends and the text${ai ? ' (read by AI)' : ''}`, [...det, ...ok.slice(0, 10)], ai ? 'ai' : 'auto');
  }
  return out;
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
  // docx: a Word file with its formatting (italics); word: that or an old Word file (.doc), for its tables, text boxes
  // and notes
  const docx = await readDocx(buffer, filename);
  const word = docx || await readDoc(buffer);
  const tables = word?.tables || [];
  // a part of the text without the tables' cells and captions (the Word file's text holds them where they stand; an old
  // Word file's rows are "cell⇥cell⇥" lines)
  const cellLines = new Set(tables.flatMap(t => t.rows.flat()).map(c => c.replace(/\s+/g, ' ').trim()).filter(Boolean));
  const withoutTables = t => String(t || '').split('\n').filter(l => !cellLines.has(l.replace(/\s+/g, ' ').trim()) && !/^\s*table\s*S?\d+\s*[.:]/i.test(l) && !(!docx && word && /\t[  ]*$/.test(l))).join('\n');
  // the main text: from the Introduction (or the end of the abstract) to the references, without the captions
  const mainStart = S.at('introduction')?.start ?? (S.at('keywords')?.start ?? S.at('abstract')?.start ?? 0);
  const main = body.slice(mainStart);
  const items = {};
  // the slow parts start at once and run while the rules work: the AI reading and the journal-abbreviation lookup
  const aiP = aiJudge({ title, abstract, intro, discussion: discussion + (conclusion ? `\n${conclusion}` : '') });
  // the closest published papers (the slowest part: OpenAlex, Europe PMC and PubMed), read for the novelty point
  const closestP = closestPapers({ ...meta, title: meta.title || title, abstract });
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
    const where = [body.slice(0, Math.min(body.length, (S.at('introduction')?.start || 6000) + 500)), ...(word?.notes || [])].join('\n');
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
    items['abs-numbers'] = !absRes.trim() ? ans('na', 'No abstract to compare') : !nums.length ? ans('na', `No data in ${part}`) :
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
    // the sentence the rules found, else the one the AI quoted (only when it is really in the text): a Yes always shows
    // the gap and the aim it rests on (10 Dec 2026: "Yes" with "No sentence stating a knowledge gap was found")
    const gap = intro.match(GAP_RE)?.[0] || quoted(ai?.gapSentence, intro);
    const aim = intro.match(AIM_RE)?.[0] || quoted(ai?.aimSentence, intro);
    if (ai) {
      const yes = ai.gapStated && ai.objectiveStated;
      // the AI said Yes but no gap or aim sentence could be shown: the editor decides
      const shown = !yes || (gap && aim);
      items['intro-gap'] = ans(yes ? (shown ? 'yes' : null) : 'no', `${ai.introReason} (read by AI; the editor confirms)${shown ? '' : ` – the ${!gap ? 'knowledge gap' : 'aim'} could not be pointed to in the text`}`, [gap ? `Gap: “${clip(gap, 200)}”` : 'No sentence stating a knowledge gap was found', aim ? `Aim: “${clip(aim, 200)}”` : 'No sentence stating the aim was found'], 'ai');
    }
    else items['intro-gap'] = ans(!intro ? 'no' : gap && aim ? 'yes' : 'no', !intro ? 'No Introduction heading was found' : `${gap ? 'A knowledge gap' : 'No knowledge gap'} and ${aim ? 'an aim' : 'no aim'} found in the Introduction (the editor confirms)`,
      [gap ? `Gap: “${clip(gap, 200)}”` : 'No sentence stating a knowledge gap', aim ? `Aim: “${clip(aim, 200)}”` : 'No sentence stating the aim'], 'manual');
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
    if (!tables.length) items['results-tables'] = word ? ans('na', 'The manuscript has no tables') : ans(null, 'The tables can only be read from a Word file: the editor compares them with the Results', [], 'manual');
    else {
      // numbers in Results sentences that cite a table must be in that table. The tables' own text (the text of the
      // Word file holds them too) is left out, and a sentence whose values are none of the table's (an equation, a
      // value from elsewhere that cites the table for context) is not a quotation of it
      const R1 = withoutTables(results || main);
      const bad = [];
      let checked = 0;
      const context = new Set(); // sentences citing a table for context: their values are none of the table's
      const sentences = sentencesOf(R1);
      for (const s of sentences) {
        // a table row, or an equation citing the table ("Y = 3.8868 + 0.0255A − 0.0538B ...")
        if ((s.match(/\t/g) || []).length >= 3 || /\bequation\b/i.test(s) || (s.match(/\d\s*[A-Z]{0,2}\s*[+−–-]\s*\d+\.\d+/g) || []).length >= 3) continue;
        // each number belongs to the citation that follows it ("45.2 U/L (Table 1) ... 32.5% (Fig. 2)")
        let from = 0;
        const cites = [...s.matchAll(/\bTables?\s*(\d+)|\bFig(?:ure)?s?\.?\s*\d+/gi)];
        for (const [ci, c] of cites.entries()) {
          let seg = s.slice(from, c.index);
          from = c.index + c[0].length;
          if (!c[1]) continue;
          // "Table 2 shows that the yield was 4.52%", "As listed in Table 3, ...": the values after the sentence's last
          // citation (G.P isofraxidin, 8 Dec 2026: 10 tables, "the Results text quotes no values from them")
          if (!/\d\.\d|\d\s*%/.test(seg) && ci === cites.length - 1) seg = s.slice(from);
          const n = +c[1];
          const tt = tables.filter(t => t.number === n).map(t => t.rows.flat().join(' | ')).join(' | ');
          if (!tt) continue;
          const have = numbersIn(tt);
          // p-values and test statistics are not table values ("p = 0.601", "χ² = 8.78", "r = 0.554")
          const xs = uniq([...seg.matchAll(/(?<![\w.])\d+\.\d+(?:\s*%)?|(?<![\w.])\d+\s*%/g)].filter(v => !/(?:\bp|\bP|[χtFrZ]²?|df)\s*[=<>≤≥]\s*$/.test(seg.slice(Math.max(0, v.index - 6), v.index))).map(v => v[0].replace(/\s+/g, '')))
            .filter(x => !/^0\.0[15]$|^0\.001$/.test(x));
          const miss = xs.filter(x => !hasNumber(x, have));
          if (xs.length >= 3 && miss.length >= xs.length * 0.7) { context.add(s); continue; }
          checked += xs.length;
          for (const x of miss) bad.push(`${x} (Table ${n}): “${clip(s, 160)}”`);
        }
      }
      // the analysis behind the answer: each table, how the Results cite it and what they quote from it
      const Q = quotesOf(R1, 'table');
      const numbered = uniq(tables.filter(t => t.number != null).map(t => t.number)).sort((a, b) => a - b);
      const perTable = numbered.map(n => {
        const q = Q.get(n);
        if (!q) return `Table ${n}: not cited in the Results text`;
        const have = numbersIn(tables.filter(t => t.number === n).map(t => t.rows.flat().join(' | ')).join(' | '));
        const own = q.values.filter(v => !context.has(v.s));
        const vals = own.map(v => `${v.x} ${hasNumber(v.x, have) ? '(in the table)' : '(NOT in the table)'}`);
        const ctx = q.values.length - own.length;
        return `Table ${n}: cited ${q.sentences.length}× – ${vals.length ? `values quoted: ${vals.join(', ')}` : `no values quoted from it (“${clip(q.sentences[0], 110)}”)`}${ctx ? `; ${ctx} value(s) in sentences that cite it only for context` : ''}`;
      });
      // values of the Results text, cited or not, that stand in a table (the text repeating the tables' results)
      const allTable = numbersIn(tables.map(t => t.rows.flat().join(' | ')).join(' | '));
      const loose = uniq((R1.match(/(?<![\w.])\d+\.\d+(?:\s*%)?/g) || []).map(x => x.replace(/\s+/g, '')).filter(x => !/^0\.0[15]$|^0\.001$/.test(x)));
      const inTables = loose.filter(x => hasNumber(x, allTable));
      items['results-tables'] = checked ? ans(bad.length ? 'no' : 'yes', bad.length ? `${bad.length} of ${checked} values quoted from the tables are not in the table cited` : `All ${checked} values quoted from the tables match the table cited`, [...bad, ...perTable])
        : inTables.length ? ans('yes', `The Results text quotes no values next to its table citations; ${inTables.length} of its values are found in the tables (${listOf(inTables, 6)}) and none contradicts them`, perTable)
          : ans('na', `The Results text cites ${Q.size ? [...Q.keys()].sort((a, b) => a - b).map(n => `Table ${n}`).join(', ') : 'no table'} but quotes no values from the ${tables.length} table(s): there is nothing in the text to mismatch`, perTable);
    }
  }

  // ---- Figures
  // (and the Word file's paragraphs: captions in text boxes, or in the table cell under a figure)
  const caps = figureCaptions([...lines, ...(word?.paras || []).map(p => p.text)]);
  // the Word file's pictures matched to their captions, for the editor to review (with thumbnails)
  const figs = await figuresOf(docx, caps, { readable: true }).catch(() => []);
  // the pictures read by the vision model (panel letters, axis titles, printed values) while the rules go on
  const figReadP = readFigures(figs).catch(e => { console.warn(`[galley] figure reading failed: ${e.message.slice(0, 160)}`); for (const f of figs) for (const p of f.pics) delete p.full; return 0; });
  const capLines = new Set(caps.map(c => c.text));
  const textNoCaps = lines.filter(l => !capLines.has(l.trim())).join('\n');
  const subject = subjectAbbreviations(title, (body.match(/\b(?:key\s*words?|index terms)\s*[:.–-]\s*([^\n]+)/i) || [])[1] || '');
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
      items['fig-tiff'] = ans(bad.length ? 'no' : 'yes', `${list.length} ${figInfo.length ? 'figure file' : 'picture'}(s): ${list.length - bad.length} TIFF at 600 dpi${figInfo.length ? '' : ` (pictures inside the Word file${caps.length ? ` for ${caps.length} figure(s)` : ''}; upload the figure files for their own resolution)`}`, bad.map(f => `Not TIFF at 600 dpi: ${named(f)}`));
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
        const und = undefinedIn(t, t, absDefs).filter(a => !subject.has(a));
        if (und.length) miss.push(`abbreviations not defined in the caption: ${und.slice(0, 8).join(', ')}`);
        if (miss.length) det.push(`Fig. ${c.n}${c.to > c.n ? `–${c.to}` : ''}: missing ${miss.join('; ')}`);
      }
      items['fig-captions'] = ans(det.length ? 'no' : 'yes', det.length ? `${det.length} of ${caps.length} figure caption(s) incomplete` : `All ${caps.length} figure captions define their abbreviations and state the data format, n, test and symbols where the figure needs them`, det);
    }
  }
  items['fig-axes'] = ans(hasFigs ? null : 'na', hasFigs ? 'Axis labels are drawn inside the figures: the editor compares them with the legends and the text' : 'The manuscript has no figures', [], hasFigs ? 'manual' : 'auto');
  await figReadP;
  if (hasFigs && figs.length) {
    const fc = figureChecks(figs, { results, caps, main, withoutTables });
    if (fc.values) items['results-figures'] = fc.values;
    if (fc.panels) items['fig-panels'] = fc.panels;
    if (fc.axes) items['fig-axes'] = fc.axes;
  }
  // the values the Results quote with each figure, when the figures' own values could not be compared: each value
  // looked for in the tables and the figure's legend; only those shown in the figure alone are left to the editor
  if (hasFigs && items['results-figures'].how === 'manual') {
    const Q = quotesOf(withoutTables(results || main), 'fig');
    const capOf = n => caps.find(c => n >= c.n && n <= c.to)?.body || '';
    const inTables = numbersIn(tables.map(t => t.rows.flat().join(' | ')).join(' | '));
    const det = [], only = [];
    let quoted = 0;
    for (const n of [...Q.keys()].sort((a, b) => a - b)) {
      const q = Q.get(n);
      if (!q.values.length) { det.push(`Fig. ${n}: cited ${q.sentences.length}× without values (“${clip(q.sentences[0], 110)}”)`); continue; }
      const inCap = numbersIn(capOf(n));
      const vals = q.values.map(v => {
        quoted++;
        if (hasNumber(v.x, inCap)) return `${v.x} (in its legend)`;
        if (hasNumber(v.x, inTables)) return `${v.x} (in a table too)`;
        only.push(`${v.x} (Fig. ${n}): “${clip(v.s, 150)}”`);
        return `${v.x} (shown in the figure only)`;
      });
      det.push(`Fig. ${n}: values quoted: ${vals.join(', ')}`);
    }
    const figsNamed = [...Q.keys()].sort((a, b) => a - b).map(n => `Fig. ${n}`);
    items['results-figures'] = !quoted ? ans('na', `The Results text ${figsNamed.length ? `cites ${listOf(figsNamed, 10)}` : 'cites no figure'} but quotes no values from the figures: there is nothing in the text to mismatch`, det)
      : !only.length ? ans('yes', `All ${quoted} value(s) the Results quote with the figures agree with the figure legends or the tables`, det)
        : ans(null, `${only.length} of ${quoted} value(s) the Results quote with the figures are shown only in the figures (the pictures could not be read for numbers): compare these ${only.length} with the figures`, [...only, ...det], 'manual');
  }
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
  // the tables cited in the text: cited but none read from the file means tables pasted as pictures (or not a Word file)
  let tableCalls = [];
  const unread = what => (word ? ans(null, `${tableCalls.length} table(s) cited in the text but none could be read from the file (a table pasted as a picture or embedded object is not read): the editor checks ${what}`, [], 'manual')
    : ans(null, `Tables can only be read from a Word file: the editor checks ${what}`, [], 'manual'));
  {
    const CAPLINE = /^\s*Table\s*\d+\s*[.:–-]/i;
    const numbered = uniq([...mainTables.map(t => t.number), ...lines.filter(l => CAPLINE.test(l)).map(l => +l.match(/\d+/)[0])]);
    const order = callouts(lines.filter(l => !CAPLINE.test(l)).join('\n').slice(Math.max(0, body.indexOf(main.slice(0, 40)))), 'table');
    tableCalls = order;
    if (!numbered.length && !order.length) items['table-order'] = ans('na', 'The manuscript has no tables');
    else {
      const problems = orderCheck(order, numbered, 'table');
      items['table-order'] = ans(problems.length ? 'no' : 'yes', problems.length ? 'Table citations out of order or missing' : `Tables ${order.join(', ')} cited in order`, problems);
    }
  }
  {
    // each table: a numbered, descriptive title, a header row (not a row of values), no empty columns or rows
    const own = tables.filter(t => !/^\s*abbreviations?\b/i.test(t.rows[0]?.[0] || '') && !/^\s*abbreviations?\b/i.test(t.caption || ''));
    if (!tables.length) items['table-captions'] = tableCalls.length ? unread('the table titles and header rows') : ans('na', 'The manuscript has no tables');
    else {
      const det = [];
      const isValue = c => /^[-−+<>≤≥~]?\s*\d[\d.,\s±%()−–\-/*a-e]*$/i.test(c.trim());
      const seen = new Map();
      for (const t of own) {
        const miss = [];
        const cm = (t.caption || '').match(TABLE_CAP);
        if (!cm) miss.push('no numbered title (“Table n: …”) above it');
        else if (words(t.caption.replace(TABLE_CAP, '').replace(/^[\s.:–-]+/, '')) < 2) miss.push(`title not descriptive: “${clip(t.caption, 60)}”`);
        if (cm) { const k = `${cm[1] || ''}${cm[2]}`; if (seen.has(k)) miss.push(`the number ${cm[1] || ''}${cm[2]} is used for two tables`); seen.set(k, 1); }
        const head = (t.rows[0] || []).map(c => String(c || ''));
        const filled = head.slice(1).filter(c => c.trim());
        if (!head.some(c => c.trim())) miss.push('the first row is empty (no column headings)');
        else if (filled.length && filled.filter(isValue).length >= Math.ceil(filled.length / 2)) miss.push(`no header row: the first row holds values (“${clip(head.join(' | '), 60)}”)`);
        const width = t.glued ? 0 : Math.max(...t.rows.map(r => r.length));
        const emptyCols = [];
        for (let j = 0; j < width; j++) if (t.rows.length >= 2 && t.rows.every(r => !String(r[j] || '').trim())) emptyCols.push(j + 1);
        if (emptyCols.length) miss.push(`empty column(s): ${emptyCols.join(', ')}`);
        const emptyRows = t.rows.filter(r => r.every(c => !String(c || '').trim())).length;
        if (emptyRows) miss.push(`${emptyRows} empty row(s)`);
        if (miss.length) det.push(`${tName(t)}: ${miss.join('; ')}`);
      }
      items['table-captions'] = ans(det.length ? 'no' : 'yes', det.length ? `${det.length} of ${own.length} table(s) to correct` : `All ${own.length} table(s) have a numbered, descriptive title and a header row`, det);
    }
  }
  {
    if (!tables.length) items['table-footnotes'] = tableCalls.length ? unread('the footnotes') : word ? ans('na', 'The manuscript has no tables') : ans(null, 'Tables can only be read from a Word file: the editor checks the footnotes', [], 'manual');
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
        const und = undefinedIn(cells, explained, absDefs).filter(a => !subject.has(a));
        if (und.length) miss.push(`abbreviations not defined in the footnote: ${und.slice(0, 8).join(', ')}`);
        if (!foot && miss.length) miss.unshift('no footnote under the table');
        const line = `${tName(t)}: ${miss.join('; ')}`;
        if (miss.length && !det.includes(line)) det.push(line);
      }
      items['table-footnotes'] = ans(det.length ? 'no' : 'yes', det.length ? `${det.length} of ${tables.length} table(s) with an incomplete footnote` : `All ${tables.length} table footnotes explain what the tables need (abbreviations, data format, n, test, symbols)`, det);
    }
  }
  {
    if (!tables.length) items.decimals = tableCalls.length ? unread('the decimal places') : word ? ans('na', 'The manuscript has no tables') : ans(null, 'Tables can only be read from a Word file: the editor checks the decimal places', [], 'manual');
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
      for (const t of tables.filter(x => !x.glued)) {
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
    if (ai) {
      const limQ = lim?.[0] || quoted(ai.limitationSentence, D), futQ = fut?.[0] || quoted(ai.futureSentence, D);
      const yes = ai.limitationsStated && ai.futureDirectionsStated && ai.limitationsAtEnd;
      const shown = !yes || (limQ && futQ);
      items.limitations = ans(yes ? (shown ? 'yes' : null) : 'no', `${ai.discussionReason} (read by AI)${shown ? '' : ` – the ${!limQ ? 'limitation' : 'future direction'} could not be pointed to in the text: the editor confirms`}`, [limQ ? `Limitation: “${clip(limQ, 200)}”` : 'No limitation stated', futQ ? `Future: “${clip(futQ, 200)}”` : 'No future direction stated'], 'ai');
    }
    else items.limitations = ans(!D ? 'no' : lim && fut && end ? 'yes' : 'no', !D ? 'No Discussion heading was found' : `${lim ? (end ? 'Limitations at the end of the Discussion' : 'Limitations stated, but not at the end of the Discussion') : 'No limitations stated'}; ${fut ? 'future directions stated' : 'no future directions'}`,
      [lim && `“${clip(lim[0], 200)}”`, fut && `“${clip(fut[0], 200)}”`].filter(Boolean));
  }

  // ---- Novelty: the conclusion against the five closest published papers
  {
    // the Conclusion section, else the abstract's conclusion, else the end of the Discussion
    const absConcl = (abstract.match(/\b(?:conclusions?|interpretation)\s*[:.]\s*([\s\S]+)$/i) || [])[1] || '';
    const mine = clip(withoutTables(conclusion) || absConcl || String(discussion || '').slice(-1200), 2000);
    const claims = uniq([...`${conclusion}\n${abstract}\n${String(discussion || '').slice(-3000)}\n${intro.slice(-2500)}`.matchAll(NOVELTY_CLAIM)].map(m => clip(m[0].trim(), 220)).filter(x => x.length > 30)).slice(0, 3);
    const claimLines = claims.length ? claims.map(c => `Authors’ statement of novelty: “${c}”`) : ['The manuscript does not state what is new (no “for the first time”, “to our knowledge”, “unlike previous studies” …)'];
    const found = await closestP;
    const papers = found.papers || [];
    if (!mine.trim()) items.novelty = ans('no', 'No Conclusion was found to compare with the published papers', claimLines);
    else if (papers.length < 3) {
      items.novelty = ans(null, found.error === 'off' ? 'The search for the closest published papers is switched off: the editor compares the conclusion with the literature'
        : `The closest published papers could not be searched now${found.error ? ` (${clip(found.error, 120)})` : ''}: the editor compares the conclusion with the literature, or checks the checklist again later`, claimLines, 'manual');
    } else {
      const { overlap, fresh } = conclusionOverlap(mine, papers, `${title} ${title} ${abstract}`);
      // the same conclusion: a paper close to the manuscript whose own conclusion shares most of its specific words (the
      // meaning cosines of the embeddings run higher than the word overlap)
      const near = found.ranking === 'meaning' ? 0.85 : 0.55;
      const sameAt = papers.findIndex((p, i) => p.similarity >= near && overlap[i] >= 0.4);
      const aiN = await aiNovelty({ title, conclusion: mine, papers });
      const same = aiN ? (aiN.sameConclusionAs >= 1 && aiN.sameConclusionAs <= papers.length ? aiN.sameConclusionAs - 1 : -1) : sameAt;
      const name = p => `“${clip(p.title, 110)}” (${[p.journal, p.year].filter(Boolean).join(', ')})`;
      const top = papers[0];
      const summary = aiN ? clip(aiN.whatIsNew, 500)
        : same >= 0 ? `The same conclusion is already published: ${name(papers[same])} concludes “${clip(conclusionOf(papers[same].abstract), 200)}” (${Math.round(papers[same].similarity * 100)}% similar to the manuscript).`
          : `${fresh.length ? `New in the conclusion compared with the five closest published papers: ${fresh.slice(0, 6).join(', ')} (in none of their abstracts).` : 'The conclusion uses no words that the five closest published papers do not; what is new must be stated by the authors.'} The closest paper, ${name(top)}, is ${Math.round(top.similarity * 100)}% similar and concludes “${clip(conclusionOf(top.abstract), 160)}”.`;
      const det = [
        ...claimLines,
        `Searched: ${found.sources}; ${found.checked} related paper(s) ranked by ${found.ranking === 'meaning' ? 'meaning (Cloudflare Workers AI embeddings)' : 'shared words'}`,
        ...papers.map((p, i) => `${i + 1}. ${clip(p.title, 140)} (${[p.journal, p.year].filter(Boolean).join(', ')}) – ${Math.round(p.similarity * 100)}% similar, conclusion overlap ${Math.round(overlap[i] * 100)}%${p.doi ? ` – doi.org/${p.doi}` : p.url ? ` – ${p.url}` : ''}`)
      ];
      items.novelty = ans(same >= 0 ? 'no' : fresh.length || aiN ? 'yes' : null, `${summary}${aiN ? ' (read by AI; the editor confirms)' : ''}`, det, aiN ? 'ai' : fresh.length || same >= 0 ? 'auto' : 'manual');
    }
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
    // the AI score: typed by the editor, else the report's AI-text detector, its Module 4 indicator or the one next to
    // the similarity, else the same indicator worked out here from the manuscript's text (local, free): the point never
    // shows the similarity without an AI score (10 Dec 2026)
    const reportAi = num(r?.plagiarism?.external?.aiText) ?? num(r?.papermill?.details?.aiWriting?.score) ?? num(r?.plagiarism?.aiWriting?.score);
    let ownAi = null;
    if (num(scores.ai) == null && reportAi == null) { try { ownAi = num(require('../integrity/aiWriting').analyzeAiWriting(body)?.details?.score); } catch (e) { ownAi = null; } }
    const aiPct = num(scores.ai) ?? reportAi ?? ownAi;
    const aiFrom = num(scores.ai) != null ? 'entered by the editor' : reportAi != null ? (num(r?.plagiarism?.external?.aiText) != null ? 'AI-text detector of the Full Screening Report' : 'AI-writing indicator of the Full Screening Report') : ownAi != null ? 'AI-writing indicator worked out from this manuscript' : '';
    const si = num(scores.si) ?? num(pl?.similarity);
    const single = num(scores.single) ?? num(pl?.largestSource);
    const parts = [], bad = [];
    if (aiPct != null) { parts.push(`AI ${aiPct}% (${aiFrom})`); if (aiPct > 30) bad.push(`AI ${aiPct}% (no more than 30%)`); }
    const from = k => (num(scores[k]) != null ? 'entered by the editor' : 'Full Screening Report');
    if (si != null) { parts.push(`overall similarity ${si}% (${from('si')})`); if (si > 19) bad.push(`Overall similarity ${si}% (no more than 19%)`); }
    if (single != null) { parts.push(`largest single source ${single}% (${from('single')})`); if (single > 5) bad.push(`Largest single source ${single}% (no more than 5%)`); }
    const missing = [aiPct == null && 'AI', si == null && 'overall similarity', single == null && 'individual similarity'].filter(Boolean);
    // each score against its threshold, so a Yes shows what it rests on
    const each = [aiPct != null && `AI score: ${aiPct}% – limit 30% – ${aiPct > 30 ? 'above' : 'within'} (${aiFrom})`, si != null && `Overall similarity (SI): ${si}% – limit 19% – ${si > 19 ? 'above' : 'within'} (${from('si')})`,
      single != null && `Largest individual source: ${single}% – limit 5% – ${single > 5 ? 'above' : 'within'} (${from('single')})`, ...missing.map(m => `${m}: not available – pick the Full Screening Report or type it`)].filter(Boolean);
    const aiNote = aiPct != null && num(scores.ai) == null && num(r?.plagiarism?.external?.aiText) == null ? ['AI: the portal’s AI-writing indicator (vocabulary and sentence patterns), not a detector score – type the detector’s % if the journal used one'] : [];
    items.screening = !parts.length ? ans(null, 'No screening scores: pick the manuscript’s Full Screening Report or type the AI and similarity percentages', [], 'manual')
      : ans(bad.length ? 'no' : missing.length ? null : 'yes', `${parts.join(', ')}${missing.length ? `; not available: ${missing.join(', ')}` : ''}`, [...bad, ...each, ...aiNote], missing.length && !bad.length ? 'manual' : 'auto');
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
    const tableWords = tables.filter(t => t.inBody !== false).reduce((a, t) => a + words(t.rows.flat().join(' ')), 0);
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
        // the letters of "et al" (the full stop after it is often left upright; it was counted as part of it before)
        const all = [...Array(m[0].length).keys()].filter(k => /[a-z]/i.test(m[0][k])).every(k => p.ital[m.index + k]);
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
    // the tables read from the file, for the editor to review (a few rows of each)
    figures: figs,
    tables: tables.slice(0, 30).map(t => ({ number: t.number, supplementary: t.supplementary, caption: clip(t.caption, 300), footnote: clip(t.footnote, 500), size: [t.rows.length, Math.max(0, ...t.rows.map(r => r.length))], rows: t.rows.slice(0, 80).map(r => r.slice(0, 12).map(c => clip(c, 80))), ...(t.spans ? { spans: t.spans.slice(0, 80).map(r => r.slice(0, 12)) } : {}) })),
    sources: { docx: !!docx, doc: !docx && !!word, tables: tables.length, figureFiles: figures.length, checklists: checklists.map(c => c.name), screeningId: screening?.id || null, ai: ai?.model || null },
    checkedAt: new Date().toISOString()
  };
  return finish(sheet);
}

/** The counts and the outcome, after any answer changed */
function finish(sheet) {
  // (a checklist saved before a point was added is counted on the points it has)
  const v = ITEMS.filter(i => sheet.items[i.key]).map(i => sheet.items[i.key].value ?? null);
  const s = { yes: v.filter(x => x === 'yes').length, no: v.filter(x => x === 'no').length, na: v.filter(x => x === 'na').length, open: v.filter(x => x == null).length, total: v.length };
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

const TBL_RE = /<w:tbl>[\s\S]*?<\/w:tbl>/, TR_RE = /<w:tr[ >][\s\S]*?<\/w:tr>/g, TC_RE = /<w:tc>[\s\S]*?<\/w:tc>/g;
const textOf = x => (x.match(/<w:t(?:\s[^>]*)?>[^<]*/g) || []).map(t => t.replace(/<w:t[^>]*>/, '')).join('');
/** A copy of a form row with the text of its cell c replaced (a section name or a question the printed form lacks) */
function withText(tr, c, text) {
  tr = tr.replace(/\s(?:w14:paraId|w14:textId)="[^"]*"/g, '');
  const cell = (tr.match(TC_RE) || [])[c];
  const runs = cell.match(/<w:r[ >][\s\S]*?<\/w:r>/g) || [];
  const rPr = (runs[0]?.match(/<w:rPr>[\s\S]*?<\/w:rPr>/) || [''])[0];
  let done = false;
  const newCell = cell.replace(/<w:r[ >][\s\S]*?<\/w:r>/g, () => (done ? '' : (done = true, `<w:r>${rPr}<w:t xml:space="preserve">${esc(text)}</w:t></w:r>`)));
  return tr.replace(cell, newCell);
}

async function toDocx(sheet) {
  const z = await JSZip.loadAsync(fs.readFileSync(TEMPLATE));
  let xml = await z.file('word/document.xml').async('string');
  const tbl = xml.match(TBL_RE)[0];
  const rows = tbl.match(TR_RE);
  const head0 = rows[0];
  // the form's own rows: its section rows by their name, its question rows in the order of FORM_KEYS
  const secRows = new Map(), itemRows = new Map();
  let k = 0;
  for (const tr of rows.slice(1)) {
    const cells = tr.match(TC_RE) || [];
    if (cells.length === 5 && /<w:numPr>/.test(tr)) itemRows.set(FORM_KEYS[k++], tr);
    else if (cells.length === 1) secRows.set(textOf(tr).trim().toLowerCase(), tr);
  }
  const sectionModel = [...secRows.values()][0], itemModel = itemRows.get(FORM_KEYS[0]);
  const mark = '<w:r><w:rPr><w:b/><w:sz w:val="22"/></w:rPr><w:t>✓</w:t></w:r>';
  const out = [head0];
  for (const [, label, list] of SECTIONS) {
    out.push(secRows.get(label.toLowerCase()) || withText(sectionModel, 0, label));
    for (const [key, q] of list) {
      const tr = itemRows.get(key) || withText(itemModel, 1, q);
      const col = { yes: 2, no: 3, na: 4 }[sheet.items[key]?.value];
      if (col == null) { out.push(tr); continue; }
      const cell = (tr.match(TC_RE) || [])[col];
      // the mark in the cell's paragraph (centred), keeping the cell's own properties
      const newCell = /<w:p\b[^>]*\/>/.test(cell) ? cell.replace(/<w:p\b([^>]*)\/>/, `<w:p$1><w:pPr><w:jc w:val="center"/></w:pPr>${mark}</w:p>`) : cell.replace(/<\/w:p>/, `${mark}</w:p>`);
      out.push(tr.replace(cell, newCell));
    }
  }
  const filled = tbl.replace(rows.join(''), out.join(''));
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
      for (const d of (a.value === 'no' || key === 'novelty' ? a.details : a.details.slice(0, 3)) || []) findings.push(para(`• ${d}`, { size: 18 }));
      if (a.note) findings.push(para(`Editor: ${a.note}`, { size: 18 }));
    }
  }
  if (sheet.figures?.length) {
    findings.push(para('Figures in the Word file', { bold: true, size: 22 }));
    for (const f of sheet.figures) findings.push(para(`${f.n == null ? 'Pictures near no figure caption' : clip(f.caption, 160)} – ${f.pics.length ? f.pics.map(p => `${p.name} (${p.format}${p.width ? `, ${p.width}×${p.height}px` : ''}${p.dpi ? `, ${p.dpi} dpi` : ''})`).join('; ') : 'no picture found at this caption'}`, { size: 18 }));
  }
  if (sheet.tables?.length) {
    findings.push(para('Tables read from the manuscript', { bold: true, size: 22 }));
    for (const t of sheet.tables) findings.push(para(`${t.caption || '(no title)'} – ${t.size[0]} rows × ${t.size[1]} columns${t.footnote ? `; footnote: ${clip(t.footnote, 200)}` : '; no footnote'}`, { size: 18 }));
  }
  if (sheet.comments) findings.push(para('Comments', { bold: true, size: 22 }), para(sheet.comments, { size: 20 }));
  xml = xml.replace(tbl, `${head}${filled}${findings.join('')}`);
  z.file('word/document.xml', xml);
  return z.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

module.exports = { analyse, finish, applyEdits, toDocx, readDocx, SECTIONS, ITEMS, _readFigures: readFigures, _figureChecks: figureChecks, _readChart: readChart };
