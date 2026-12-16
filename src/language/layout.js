// language/layout.js - Module 6 page layout of an uploaded Word file: the sections set in columns (a PJPS galley proof
// has the title block in one column and the article from INTRODUCTION to the references in two). Each section is kept
// as its column count and the start of its first paragraph, so the editor and the Word downloads find it in the text.
const JSZip = require('jszip');

const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');

/** The sections of a .docx: [{ cols, start }] (start = first words of the section's first paragraph); null for one column */
async function docxSections(buffer) {
  let xml;
  try { xml = await (await JSZip.loadAsync(buffer)).file('word/document.xml')?.async('string'); } catch (e) { return null; }
  if (!xml || !/<w:cols\b[^>]*w:num="[2-9]"/.test(xml)) return null;
  const body = xml.slice(xml.indexOf('<w:body'));
  const cols = sp => Math.max(1, Math.min(4, +((sp.match(/<w:cols\b[^>]*w:num="(\d+)"/) || [])[1] || 1)));
  const out = [];
  let first = null;
  const close = sp => { if (first) out.push({ cols: cols(sp), start: first }); first = null; };
  // paragraphs in order; a section ends at a paragraph carrying <w:sectPr>, the last one at the body's own <w:sectPr>
  for (const m of body.matchAll(/<w:p[ >][\s\S]*?<\/w:p>|<w:sectPr\b[\s\S]*?<\/w:sectPr>/g)) {
    const p = m[0];
    if (p.startsWith('<w:sectPr')) { close(p); continue; }
    const t = (p.match(/<w:t(?:\s[^>]*)?>[^<]*<\/w:t>/g) || []).map(s => s.replace(/<[^>]+>/g, '')).join('')
      .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'");
    if (!first && norm(t).length >= 3) first = t.trim().slice(0, 60);
    const sp = p.match(/<w:sectPr\b[\s\S]*?<\/w:sectPr>/);
    if (sp) close(sp[0]);
  }
  // neighbouring sections with the same column count are one section here
  const merged = out.filter((s, k) => k === 0 || s.cols !== out[k - 1].cols);
  return merged.some(s => s.cols > 1) ? merged : null;
}

/** Where each section starts in the plain text: [{ start, end, cols }] covering the whole text */
function sectionRanges(text, sections) {
  const all = [{ start: 0, end: text.length, cols: 1 }];
  if (!Array.isArray(sections) || !sections.length) return all;
  const lines = [];
  for (let pos = 0, k = 0; k <= text.length;) {
    const nl = text.indexOf('\n', k);
    const end = nl < 0 ? text.length : nl;
    lines.push({ start: pos, key: norm(text.slice(k, Math.min(end, k + 120))) });
    if (nl < 0) break;
    k = pos = nl + 1;
  }
  const out = [];
  let li = 0;
  sections.forEach((s, k) => {
    let at = -1;
    if (k === 0) at = 0;
    else {
      const key = norm(s.start).slice(0, 25);
      if (key.length < 3) return;
      for (let j = li; j < lines.length; j++) if (lines[j].key && lines[j].key.startsWith(key)) { at = lines[j].start; li = j + 1; break; }
    }
    if (at < 0) return;
    if (out.length && at <= out[out.length - 1].start) { out[out.length - 1].cols = s.cols; return; }
    out.push({ start: at, cols: s.cols });
  });
  // the columns' first paragraph not found in the text (changed by the Word / PDF reading): from INTRODUCTION, as PJPS sets it
  if (sections.some(s => s.cols > 1) && !out.some(s => s.cols > 1)) {
    const at = introStart(text);
    const cols = Math.max(...sections.map(s => s.cols));
    if (at > 0) return [{ start: 0, end: at, cols: 1 }, { start: at, end: text.length, cols }];
    return [{ start: 0, end: text.length, cols }];
  }
  out.forEach((s, k) => { s.end = k + 1 < out.length ? out[k + 1].start : text.length; });
  return out.length ? out : all;
}

/** Where the article body starts: the Introduction heading on its own line (-1 when there is none) */
function introStart(text) {
  const m = text.match(/(^|\n)[ \t]*(?:\d+\.?\s*)?introduction\s*:?[ \t]*(?=\n)/i);
  return m ? m.index + m[1].length : -1;
}

/**
 * The sections of a PDF set in columns (a published PJPS article or a galley proof saved as PDF): a page is in two
 * columns when about as many lines sit in its right half as in its left. The title block stays in one column and the
 * columns start at INTRODUCTION. null for a one-column PDF.
 */
async function pdfSections(buffer, text) {
  const pdfParse = require('pdf-parse');
  const pages = [];
  try {
    await pdfParse(new Uint8Array(buffer), { max: 8, pagerender: pd => pd.getTextContent().then(tc => {
      const w = pd.view[2] - pd.view[0];
      const lines = new Map();
      for (const it of tc.items) {
        if (!it.str.trim()) continue;
        const y = Math.round(it.transform[5] / 3);
        if (!lines.has(y)) lines.set(y, []);
        lines.get(y).push({ x: it.transform[4], e: it.transform[4] + it.width, n: it.str.length });
      }
      // the pieces of a line with a wide gap between them are two columns side by side
      let left = 0, right = 0, full = 0;
      for (const its of lines.values()) {
        its.sort((a, b) => a.x - b.x);
        const segs = [];
        for (const it of its) { const sg = segs[segs.length - 1]; if (sg && it.x - sg.e < w * 0.025) { sg.e = Math.max(sg.e, it.e); sg.n += it.n; } else segs.push({ ...it }); }
        for (const sg of segs) { if (sg.n < 15) continue; if (sg.e < w * 0.55) left++; else if (sg.x > w * 0.45) right++; else full++; }
      }
      pages.push(right >= 10 && right >= left * 0.6 && right >= full);
      return '';
    }) });
  } catch (e) { return null; }
  if (!pages.length || pages.filter(Boolean).length < Math.max(1, pages.length / 2)) return null;
  const first = (String(text).split('\n').find(l => norm(l).length >= 3) || '').trim().slice(0, 60);
  const at = introStart(String(text));
  return at > 0 ? [{ cols: 1, start: first }, { cols: 2, start: 'INTRODUCTION' }] : [{ cols: 2, start: first }];
}

module.exports = { docxSections, pdfSections, sectionRanges, introStart };
