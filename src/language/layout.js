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
  out.forEach((s, k) => { s.end = k + 1 < out.length ? out[k + 1].start : text.length; });
  return out.length ? out : all;
}

module.exports = { docxSections, sectionRanges };
