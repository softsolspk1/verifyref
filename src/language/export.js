// language/export.js - Module 6 downloads: the edited text as a Word document, or as a Word document with tracked changes
// (every edit since upload as an insertion or deletion the author can accept or reject in Word), and a language report.
const D = require('docx');
const { sectionRanges } = require('./layout');

const tokens = s => s.match(/\s+|[^\s]+/g) || [];

/** Longest-common-subsequence diff of two arrays -> [{ t: '=', '+', '-', v }] */
function diff(a, b, eq = (x, y) => x === y) {
  const n = a.length, m = b.length;
  // trim the common start and end first: most paragraphs change in one place
  let s = 0;
  while (s < n && s < m && eq(a[s], b[s])) s++;
  let e = 0;
  while (e < n - s && e < m - s && eq(a[n - 1 - e], b[m - 1 - e])) e++;
  const A = a.slice(s, n - e), B = b.slice(s, m - e);
  const out = a.slice(0, s).map(v => ({ t: '=', v }));
  if (A.length * B.length > 4e6) {                     // too large to align: whole block replaced
    out.push(...A.map(v => ({ t: '-', v })), ...B.map(v => ({ t: '+', v })));
  } else {
    const L = Array.from({ length: A.length + 1 }, () => new Uint32Array(B.length + 1));
    for (let i = A.length - 1; i >= 0; i--) for (let j = B.length - 1; j >= 0; j--) L[i][j] = eq(A[i], B[j]) ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    let i = 0, j = 0;
    while (i < A.length && j < B.length) {
      if (eq(A[i], B[j])) { out.push({ t: '=', v: A[i] }); i++; j++; } else if (L[i + 1][j] >= L[i][j + 1]) out.push({ t: '-', v: A[i++] }); else out.push({ t: '+', v: B[j++] });
    }
    while (i < A.length) out.push({ t: '-', v: A[i++] });
    while (j < B.length) out.push({ t: '+', v: B[j++] });
  }
  out.push(...a.slice(n - e).map(v => ({ t: '=', v })));
  return out;
}

const heading = (text, level = D.HeadingLevel.HEADING_1) => new D.Paragraph({ text, heading: level });
const isHeading = p => p.trim().length > 0 && p.trim().length < 60 && !/[.:;,]$/.test(p.trim()) && p.trim().split(/\s+/).length <= 7 && /^[A-Z0-9]/.test(p.trim());

const RED = 'C00000';

/**
 * The new text's paragraphs with the edits since the original: [{ ops: [{ t, v }], at }] where at is the paragraph's
 * offset in the new text (a paragraph deleted outright has only '-' ops and the offset of the next paragraph).
 * A run of deleted paragraphs followed by a run of inserted ones is the same paragraphs edited: compared word by word.
 */
function editedParagraphs(original, text) {
  const pa = original.split('\n'), pb = text.split('\n');
  const paras = diff(pa, pb);
  const out = [];
  let at = 0;
  const merge = ops => ops.reduce((m, w) => { const last = m[m.length - 1]; if (last && last.t === w.t) last.v += w.v; else m.push({ ...w }); return m; }, []);
  for (let k = 0; k < paras.length;) {
    if (paras[k].t === '=') { out.push({ ops: [{ t: '=', v: paras[k].v }], at }); at += paras[k].v.length + 1; k++; continue; }
    const dels = [], adds = [];
    while (k < paras.length && paras[k].t === '-') dels.push(paras[k++].v);
    while (k < paras.length && paras[k].t === '+') adds.push(paras[k++].v);
    for (let j = 0; j < Math.max(dels.length, adds.length); j++) {
      if (j >= adds.length) { out.push({ ops: [{ t: '-', v: dels[j] }], at }); continue; }
      out.push({ ops: j < dels.length ? merge(diff(tokens(dels[j]), tokens(adds[j]))) : [{ t: '+', v: adds[j] }], at });
      at += adds[j].length + 1;
    }
  }
  return out;
}

/** Word sections for the paragraphs: one section per column layout of the uploaded file (src/language/layout.js) */
function sectioned(text, items, sections) {
  const ranges = sectionRanges(text, sections);
  const out = ranges.map((r, k) => ({ properties: { ...(k ? { type: D.SectionType.CONTINUOUS } : {}), ...(r.cols > 1 ? { column: { count: r.cols, space: 360 } } : {}) }, children: [] }));
  for (const it of items) {
    let k = ranges.findIndex(r => it.at >= r.start && it.at < r.end);
    if (k < 0) k = ranges.length - 1;
    out[k].children.push(it.p);
  }
  return out.filter(s => s.children.length);
}

/** A paragraph's edits split at its tabs: one list of edits per table cell (a deleted tab does not make a cell) */
function cellsOf(ops) {
  const cells = [[]];
  for (const o of ops) {
    if (o.t === '-') { cells[cells.length - 1].push(o); continue; }
    o.v.split('\t').forEach((v, k) => { if (k) cells.push([]); if (v) cells[cells.length - 1].push({ t: o.t, v }); });
  }
  return cells;
}

/**
 * The Word paragraphs and tables of the edited text: two or more lines in a row with tab-separated cells (as PJPS
 * Scribe reads a Word table) become a table again, with the header row in bold; runs(ops, bold) makes a line's runs.
 */
function assemble(items, runs) {
  const out = [];
  const isRow = it => it.ops.some(o => o.t !== '-' && o.v.includes('\t'));
  for (let k = 0; k < items.length;) {
    let j = k;
    while (j < items.length && isRow(items[j])) j++;
    if (j - k >= 2) {
      const rows = items.slice(k, j).map(it => cellsOf(it.ops));
      const n = Math.max(...rows.map(r => r.length));
      const border = { style: D.BorderStyle.SINGLE, size: 4, color: '000000' }, none = { style: D.BorderStyle.NONE, size: 0, color: 'FFFFFF' };
      out.push({ at: items[k].at, p: new D.Table({
        width: { size: 100, type: D.WidthType.PERCENTAGE },
        borders: { top: border, bottom: border, left: none, right: none, insideHorizontal: none, insideVertical: none },
        rows: rows.map((r, ri) => new D.TableRow({ children: Array.from({ length: n }, (_, c) => new D.TableCell({
          ...(ri === 0 ? { borders: { bottom: border } } : {}),
          children: [new D.Paragraph({ children: runs(r[c] || [], ri === 0) })]
        })) }))
      }) });
      k = j;
      continue;
    }
    const it = items[k++];
    const plain = it.ops.filter(o => o.t !== '-').map(o => o.v).join('');
    out.push({ at: it.at, p: new D.Paragraph({ children: runs(it.ops, isHeading(plain)) }) });
  }
  return out;
}

/** Clean Word document of the text; the text changed since the original in red (opts.red), in the page's columns */
async function cleanDocx(title, text, { original = '', red = true, sections = null } = {}) {
  const colour = red && original && original !== text;
  const items = colour
    ? editedParagraphs(original, text).filter(e => e.ops.some(o => o.t !== '-')).map(e => ({ at: e.at, ops: e.ops.filter(o => o.t !== '-') }))
    : (() => { let at = 0; return text.split('\n').map(p => { const it = { at, ops: [{ t: '=', v: p }] }; at += p.length + 1; return it; }); })();
  const runs = (ops, bold) => ops.map(o => new D.TextRun({ text: o.v, bold, ...(o.t === '+' ? { color: RED } : {}) }));
  return D.Packer.toBuffer(new D.Document({ creator: 'Softsols PJPS Scribe', title, sections: sectioned(text, assemble(items, runs), sections) }));
}

/** Word document with the changes from original to text as tracked revisions (insertions in red with opts.red) */
async function trackedDocx(title, original, text, author = 'PJPS Scribe', { red = true, sections = null } = {}) {
  const date = new Date().toISOString();
  let id = 1;
  const runs = (ops, bold) => ops.map(o => {
    if (o.t === '=') return new D.TextRun({ text: o.v, bold });
    if (o.t === '+') return new D.InsertedTextRun({ text: o.v, id: id++, author, date, bold, ...(red ? { color: RED } : {}) });
    return new D.DeletedTextRun({ text: o.v, id: id++, author, date, bold });
  });
  const items = editedParagraphs(original, text);
  return D.Packer.toBuffer(new D.Document({ creator: 'Softsols PJPS Scribe', title, features: { trackRevisions: true }, sections: sectioned(text, assemble(items, runs), sections) }));
}

/** Language report: score, statistics, open suggestions grouped by area */
async function reportDocx({ title, score, stats, tone, issues = [], structure }) {
  const AREA = { correctness: 'Correctness', clarity: 'Clarity', engagement: 'Engagement', delivery: 'Delivery', style: 'Academic style' };
  const cell = (t, bold = false) => new D.TableCell({ children: [new D.Paragraph({ children: [new D.TextRun({ text: String(t ?? ''), bold })] })] });
  const table = rows => new D.Table({ width: { size: 100, type: D.WidthType.PERCENTAGE }, rows: rows.map((r, i) => new D.TableRow({ children: r.map(c => cell(c, i === 0)) })) });
  const children = [
    heading('PJPS Scribe report', D.HeadingLevel.TITLE),
    new D.Paragraph({ children: [new D.TextRun({ text: title || 'Untitled document', bold: true })] }),
    new D.Paragraph(`Generated ${new Date().toLocaleString('en-GB')}`),
    heading('Overall'),
    table([['Measure', 'Value'], ['Overall score', `${score?.overall ?? '-'} / 100`], ['Words', stats?.words], ['Sentences', stats?.sentences], ['Reading time', `${Math.ceil((stats?.readingTime || 0) / 60)} min`],
      ['Flesch reading ease', `${stats?.readability?.flesch} (${stats?.readability?.label || ''})`], ['Flesch-Kincaid grade', stats?.readability?.grade], ['Average sentence length', `${stats?.avgSentenceLength} words`],
      ['Tone', (tone?.tones || []).map(t => t.label).join(', ') || '-']]),
    heading('Suggestions by area'),
    table([['Area', 'Open suggestions', 'Assessment'], ...Object.entries(AREA).map(([k, l]) => [l, score?.counts?.[k] ?? 0, score?.areas?.[k] || ''])])
  ];
  if (structure?.sections?.length) {
    children.push(heading('Manuscript structure'), table([['Section', 'Words'], ...structure.sections.map(s => [s.heading, s.words])]));
    if (structure.missing?.length) children.push(new D.Paragraph(`Sections not found: ${structure.missing.join(', ')}.`));
  }
  for (const [k, l] of Object.entries(AREA)) {
    const list = issues.filter(i => i.category === k).slice(0, 60);
    if (!list.length) continue;
    children.push(heading(l, D.HeadingLevel.HEADING_2), table([['Text', 'Issue', 'Suggestion'], ...list.map(i => [String(i.text).slice(0, 160), `${i.title}: ${i.message}`, (i.replacements || []).filter(Boolean).slice(0, 2).join(' / ') || (i.replacements?.[0] === '' ? '(remove)' : '')])]));
  }
  return D.Packer.toBuffer(new D.Document({ creator: 'Softsols PJPS Scribe', title: 'PJPS Scribe report', sections: [{ children }] }));
}

module.exports = { cleanDocx, trackedDocx, reportDocx, diff };
