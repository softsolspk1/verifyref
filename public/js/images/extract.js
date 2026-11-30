// images/extract.js - figures out of a manuscript, in the browser: Word (.docx) media in document order with their
// "Figure n" captions, images embedded in PDF pages (pdf.js), or separate image files. Returns canvases scaled to
// at most MAX px on the longest side, plus a list of what could not be read.
import { scanProvenance } from './forensics.js';
import { decodeTiff } from './tiff.js';
import { figureBoxes, itemsInViewport } from './vectorFigures.js';
const MAX = 1600;
const MIN = 80; // smaller images are icons, logos or equation bitmaps

let jszipReady = null;
function loadJSZip() {
  if (window.JSZip) return Promise.resolve(window.JSZip);
  jszipReady = jszipReady || new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = '/vendor/jszip.min.js';
    s.onload = () => resolve(window.JSZip);
    s.onerror = () => reject(new Error('Could not load the Word reader.'));
    document.head.appendChild(s);
  });
  return jszipReady;
}

let pdfjs = null;
async function loadPdfjs() {
  if (!pdfjs) {
    pdfjs = await import('/vendor/pdfjs/pdf.min.mjs');
    pdfjs.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.min.mjs';
  }
  return pdfjs;
}

function toCanvas(source, w, h) {
  const k = Math.min(1, MAX / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * k));
  c.height = Math.max(1, Math.round(h * k));
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(source, 0, 0, c.width, c.height);
  return { canvas: c, scale: k };
}

/**
 * Any figure file as an ImageBitmap: what the browser decodes itself (PNG, JPEG / JFIF, GIF, BMP, WebP), TIFF through
 * the built-in reader (unless the browser - Safari - reads it), SVG drawn at its own size (at least 1200 px wide).
 */
async function decodeBitmap(blob, name) {
  if (/\.tiff?$/i.test(name)) {
    try { return await createImageBitmap(blob); } catch (e) { /* not Safari */ }
    const t = await decodeTiff(await blob.arrayBuffer());
    return createImageBitmap(new ImageData(t.data, t.width, t.height));
  }
  if (/\.svg$/i.test(name)) {
    const url = URL.createObjectURL(blob.type ? blob : new Blob([blob], { type: 'image/svg+xml' }));
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      const k = Math.max(1, 1200 / (img.naturalWidth || 1200));
      const c = document.createElement('canvas');
      c.width = Math.round((img.naturalWidth || 1200) * k); c.height = Math.round((img.naturalHeight || 900) * k);
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(img, 0, 0, c.width, c.height);
      return createImageBitmap(c);
    } finally { URL.revokeObjectURL(url); }
  }
  return createImageBitmap(blob);
}

const FIG_RE = /^\s*(fig(?:ure)?\.?\s*[\dIVX]+[a-z]?)/i;
// a figure or table caption paragraph (its whole text says what the picture shows: images/webCheck.js)
const CAPTION_RE = /^\s*(?:fig(?:ure)?\.?|table)\s*[\dIVX]+/i;

// ------------------------------------------------------------------ Word

// Word keeps a second copy of every text box and drawing for older readers (mc:Fallback) and the old version of
// tracked changes (w:del, w:moveFrom); pictures and captions there are not part of the document as read
const HIDDEN_COPY = new Set(['mc:Fallback', 'w:del', 'w:moveFrom']);

/** Closest paragraph holding a node, or null when the node sits in a hidden copy */
function ownerParagraph(node) {
  for (let n = node.parentNode; n; n = n.parentNode) {
    if (HIDDEN_COPY.has(n.nodeName)) return null;
    if (n.nodeName === 'w:p') return n;
  }
  return null;
}

/**
 * Pictures of document.xml in document order: [{ id (relationship id), caption ("Fig. n" or ''), sub (part number
 * when one paragraph holds several pictures, else 0) }]. A picture belongs to its own (innermost) paragraph only: a
 * figure laid out in a text box or a group is read once, not again for every paragraph around it (6 Nov 2026: a
 * manuscript of 14 figures was read as 56 pictures and every copy reported as a duplicate).
 */
export function docxPictureUses(xml) {
  const paras = Array.from(xml.getElementsByTagName('w:p')).filter(p => !hiddenAncestor(p));
  const textOf = p => Array.from(p.getElementsByTagName('w:t')).filter(t => ownerParagraph(t) === p).map(t => t.textContent).join('');
  // Images in document order, with the nearest "Figure n" caption (same paragraph or the next three / previous one)
  const uses = [];
  paras.forEach((p, i) => {
    const own = el => ownerParagraph(el) === p;
    const ids = Array.from(p.getElementsByTagName('a:blip')).filter(own).map(b => b.getAttribute('r:embed'))
      .concat(Array.from(p.getElementsByTagName('v:imagedata')).filter(own).map(b => b.getAttribute('r:id'))).filter(Boolean);
    if (!ids.length) return;
    let caption = '';
    for (const j of [i, i + 1, i + 2, i + 3, i - 1]) {
      const t = paras[j] ? textOf(paras[j]) : '';
      const m = t.match(FIG_RE);
      if (m) { caption = m[1].replace(/^fig(?:ure)?\.?\s*/i, 'Fig. '); break; }
    }
    // the whole caption: the nearest "Fig. n" / "Table n" paragraph, or - for a group of pictures sharing one caption
    // (Fig. 7g-12l) - the caption after the last of them, past short panel letters; else the picture's own legend
    let captionText = '';
    for (const j of [i, i + 1, i + 2, i + 3, i - 1]) {
      const t = paras[j] ? textOf(paras[j]).trim() : '';
      if (CAPTION_RE.test(t)) { captionText = t; break; }
    }
    for (let j = i + 4; !captionText && j < Math.min(paras.length, i + 16); j++) {
      const t = textOf(paras[j]).trim();
      if (CAPTION_RE.test(t)) captionText = t;
      else if (t.length > 40) break;
    }
    if (!captionText) captionText = [i, i + 1].map(j => (paras[j] ? textOf(paras[j]).trim() : '')).filter(t => t && t.length <= 300).join(' ');
    captionText = captionText.slice(0, 400);
    ids.forEach((id, k) => uses.push({ id, caption, captionText, sub: ids.length > 1 ? k + 1 : 0 }));
  });
  return uses;
}

function hiddenAncestor(node) {
  for (let n = node.parentNode; n; n = n.parentNode) if (HIDDEN_COPY.has(n.nodeName)) return true;
  return false;
}

async function fromDocx(file, onStep) {
  const JSZip = await loadJSZip();
  const zip = await JSZip.loadAsync(file);
  const doc = zip.file('word/document.xml');
  if (!doc) throw new Error('This is not a Word document.');
  const rels = new DOMParser().parseFromString(await zip.file('word/_rels/document.xml.rels').async('string'), 'text/xml');
  const target = {};
  for (const r of rels.getElementsByTagName('Relationship')) target[r.getAttribute('Id')] = r.getAttribute('Target');
  const xml = new DOMParser().parseFromString(await doc.async('string'), 'text/xml');
  const uses = docxPictureUses(xml);
  const images = [], skipped = [];
  const seen = new Map();
  let n = 0;
  for (const u of uses) {
    const path = target[u.id] ? 'word/' + target[u.id].replace(/^\.?\//, '').replace(/^word\//, '') : null;
    const f = path && zip.file(path);
    if (!f) continue;
    n++;
    const label = `${u.caption || `Image ${n}`}${u.sub ? ` (part ${u.sub})` : ''}`;
    if (seen.has(path)) { images.push({ ...seen.get(path), id: `img${n}`, label, captionText: u.captionText, reusedFile: seen.get(path).label }); continue; }
    onStep(`Reading figure ${n} of ${uses.length}`);
    if (/\.(emf|wmf)$/i.test(path)) { skipped.push({ name: `${label} (${path.split('/').pop()})`, reason: 'Vector drawing (EMF/WMF) — not a photograph, not analysed' }); continue; }
    try {
      const blob = await f.async('blob');
      const provenance = scanProvenance(new Uint8Array(await blob.arrayBuffer()));
      const bmp = await decodeBitmap(blob, path);
      if (bmp.width < MIN || bmp.height < MIN) continue;
      const { canvas, scale } = toCanvas(bmp, bmp.width, bmp.height);
      const im = { id: `img${n}`, label, captionText: u.captionText, source: 'docx', width: bmp.width, height: bmp.height, canvas, scale, provenance };
      seen.set(path, im);
      images.push(im);
    } catch (e) {
      skipped.push({ name: label, reason: `Could not decode the image (${path.split('/').pop()})` });
    }
  }
  // no picture to read, but the figures are there as Word charts or drawn shapes (a PDF converted to Word gives these):
  // say so, instead of a report with no reason at all
  if (!images.length && !skipped.length) {
    const charts = Object.keys(zip.files).filter(p => /^word\/charts\/chart\d+\.xml$/i.test(p)).length;
    const raw = await doc.async('string');
    const shapes = (raw.match(/<(?:wpg:wgp|wps:wsp|v:group|v:shape)\b/g) || []).length;
    if (charts || shapes) skipped.push({ name: file.name, reason: `The figures are ${charts ? `${charts} Word chart(s)` : 'drawn as Word shapes'}, not pictures, so they cannot be analysed as images. Upload the PDF of the manuscript or the figure files (TIFF / JPEG / PNG).` });
    else skipped.push({ name: file.name, reason: 'The Word file contains no pictures. Upload the PDF of the manuscript or the figure files (TIFF / JPEG / PNG).' });
  }
  return { images, skipped };
}

// ------------------------------------------------------------------ PDF

function objGet(page, name) {
  const store = name.startsWith('g_') ? page.commonObjs : page.objs;
  return new Promise(resolve => {
    let done = false;
    const t = setTimeout(() => { if (!done) resolve(null); }, 8000);
    store.get(name, v => { done = true; clearTimeout(t); resolve(v); });
  });
}

function pdfImageToCanvas(obj) {
  if (obj.bitmap) return toCanvas(obj.bitmap, obj.bitmap.width, obj.bitmap.height);
  const { width: w, height: h, data, kind } = obj;
  if (!data || !w || !h) return null;
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  const id = ctx.createImageData(w, h);
  if (kind === 3) id.data.set(data.subarray(0, w * h * 4));
  else if (kind === 2) { for (let i = 0, j = 0; i < w * h; i++, j += 3) { id.data[i * 4] = data[j]; id.data[i * 4 + 1] = data[j + 1]; id.data[i * 4 + 2] = data[j + 2]; id.data[i * 4 + 3] = 255; } }
  else if (kind === 1) { const row = (w + 7) >> 3; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const bit = (data[y * row + (x >> 3)] >> (7 - (x & 7))) & 1; const v = bit ? 255 : 0; const o = (y * w + x) * 4; id.data[o] = id.data[o + 1] = id.data[o + 2] = v; id.data[o + 3] = 255; } }
  else return null;
  ctx.putImageData(id, 0, 0);
  return toCanvas(c, w, h);
}

const VECTOR_PATHS = 20;   // drawing operations on a page before its captioned figures are looked for
const RENDER_SCALE = 2.5;  // a 595 pt page -> about 1490 px wide: chart lines and labels stay sharp

/** The captioned figures drawn on a PDF page: [{ caption, canvas, scale, width, height }] */
async function vectorFigures(page, text) {
  const viewport = page.getViewport({ scale: RENDER_SCALE });
  const c = document.createElement('canvas');
  c.width = Math.round(viewport.width);
  c.height = Math.round(viewport.height);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  await page.render({ canvasContext: ctx, viewport }).promise;
  const boxes = figureBoxes(ctx.getImageData(0, 0, c.width, c.height), itemsInViewport(text.items, viewport));
  return boxes.map(b => {
    const crop = document.createElement('canvas');
    crop.width = b.w; crop.height = b.h;
    crop.getContext('2d').drawImage(c, b.x, b.y, b.w, b.h, 0, 0, b.w, b.h);
    return { caption: b.caption, width: b.w, height: b.h, ...toCanvas(crop, b.w, b.h) };
  });
}

// a x b of two PDF matrices [a b c d e f]: n applied first, then m
const matMul = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];

/** Where a picture lands on the page: the unit square under the current transform, in points (y up); null when rotated or skewed */
function placedRect(m) {
  if (Math.abs(m[1]) > 1e-3 * Math.abs(m[0]) || Math.abs(m[2]) > 1e-3 * Math.abs(m[3]) || !m[0] || !m[3]) return null;
  const xs = [m[4], m[4] + m[0]], ys = [m[5], m[5] + m[3]];
  return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
}

/**
 * Pictures that are pieces of one figure: Word, PDF optimisers and some publishing systems store a large figure as
 * horizontal strips (or tiles) placed edge to edge, so each panel is cut across two pieces and nothing can be compared
 * whole. rects: [{ x0, x1, y0, y1 } | null] in points. Returns groups of indices; a piece joins another when they share
 * a whole edge (same left and right edges and touching above / below, or the same for top and bottom).
 */
export function tileGroups(rects, tol = 1.5) {
  const up = rects.map((_, i) => i);
  const root = i => (up[i] === i ? i : (up[i] = root(up[i])));
  const near = (a, b) => Math.abs(a - b) <= tol;
  for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) {
    const a = rects[i], b = rects[j];
    if (!a || !b) continue;
    const vertical = near(a.x0, b.x0) && near(a.x1, b.x1) && (near(a.y0, b.y1) || near(a.y1, b.y0));
    const horizontal = near(a.y0, b.y0) && near(a.y1, b.y1) && (near(a.x0, b.x1) || near(a.x1, b.x0));
    if (vertical || horizontal) up[root(j)] = root(i);
  }
  const groups = new Map();
  rects.forEach((_, i) => { const r = root(i); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(i); });
  return [...groups.values()];
}

/** The pieces of one figure drawn into one canvas, each in its place on the page */
function joinPieces(pieces) {
  const g = { x0: Math.min(...pieces.map(t => t.rect.x0)), x1: Math.max(...pieces.map(t => t.rect.x1)), y0: Math.min(...pieces.map(t => t.rect.y0)), y1: Math.max(...pieces.map(t => t.rect.y1)) };
  // pixels per point: the sharpest piece as read (each piece is already at most MAX px), at most 4000 px in all
  let k = Math.max(...pieces.map(t => t.cv.canvas.width / (t.rect.x1 - t.rect.x0)));
  k = Math.min(k, 4000 / Math.max(g.x1 - g.x0, g.y1 - g.y0));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round((g.x1 - g.x0) * k));
  c.height = Math.max(1, Math.round((g.y1 - g.y0) * k));
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  for (const t of pieces) {
    // edges rounded from the page position, so neighbouring pieces meet without a seam
    const x = Math.round((t.rect.x0 - g.x0) * k), y = Math.round((g.y1 - t.rect.y1) * k);
    ctx.drawImage(t.cv.canvas, x, y, Math.round((t.rect.x1 - g.x0) * k) - x, Math.round((g.y1 - t.rect.y0) * k) - y);
  }
  // full size: the pieces' own pixels per point
  const n = Math.max(...pieces.map(t => t.w / (t.rect.x1 - t.rect.x0)));
  return { width: Math.round((g.x1 - g.x0) * n), height: Math.round((g.y1 - g.y0) * n), ...toCanvas(c, c.width, c.height) };
}

async function fromPdf(file, onStep) {
  const lib = await loadPdfjs();
  const pdf = await lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false }).promise;
  const images = [], skipped = [];
  const OPS = lib.OPS;
  for (let p = 1; p <= pdf.numPages; p++) {
    onStep(`Reading page ${p} of ${pdf.numPages}`);
    const page = await pdf.getPage(p);
    const ops = await page.getOperatorList();
    // each picture once, with where it is first placed on the page (the transform is followed through save / restore)
    const placed = [];
    let paths = 0, ctm = [1, 0, 0, 1, 0, 0];
    const stack = [];
    for (let i = 0; i < ops.fnArray.length; i++) {
      const fn = ops.fnArray[i], args = ops.argsArray[i];
      if (fn === OPS.save) stack.push(ctm);
      else if (fn === OPS.restore) ctm = stack.pop() || ctm;
      else if (fn === OPS.transform) ctm = matMul(ctm, args);
      else if (fn === OPS.paintFormXObjectBegin) { stack.push(ctm); if (Array.isArray(args?.[0]) && args[0].length === 6) ctm = matMul(ctm, args[0]); }
      else if (fn === OPS.paintFormXObjectEnd) ctm = stack.pop() || ctm;
      else if (fn === OPS.paintImageXObject || fn === OPS.paintImageXObjectRepeat) { const nm = args[0]; if (!placed.some(t => t.ref === nm)) placed.push({ ref: nm, rect: fn === OPS.paintImageXObject ? placedRect(ctm) : null }); }
      else if (fn === OPS.paintInlineImageXObject && args[0]) placed.push({ ref: args[0], rect: placedRect(ctm) }); // a picture written into the page itself
      else if (fn === OPS.constructPath) paths++;
    }
    if (!placed.length && paths < VECTOR_PATHS) { page.cleanup(); continue; }
    const text = await page.getTextContent();
    const capAt = text.items.map((t, i) => (FIG_RE.test(t.str) ? i : -1)).filter(i => i >= 0);
    const captions = capAt.map(i => text.items[i].str.match(FIG_RE)[1].replace(/^fig(?:ure)?\.?\s*/i, 'Fig. '));
    // the caption line and the next few: what the figure shows (images/webCheck.js)
    const captionTexts = capAt.map(i => text.items.slice(i, i + 4).map(t => t.str).join(' ').replace(/\s+/g, ' ').trim().slice(0, 400));
    const pieces = [];
    for (const t of placed) {
      const obj = typeof t.ref === 'string' ? await objGet(page, t.ref) : t.ref;
      if (!obj) continue;
      const w = obj.width || obj.bitmap?.width || 0, h = obj.height || obj.bitmap?.height || 0;
      // a thin strip of a figure is kept until the pieces are joined; a small picture on its own is an icon
      if (w < 8 || h < 8 || (!t.rect && (w < MIN || h < MIN))) continue;
      const cv = pdfImageToCanvas(obj);
      if (!cv) { skipped.push({ name: `Page ${p} image`, reason: 'Unsupported image encoding' }); continue; }
      pieces.push({ ...t, w, h, cv });
    }
    const figures = tileGroups(pieces.map(t => t.rect)).map(ix => ix.map(i => pieces[i]))
      .map(grp => grp.length === 1 ? { width: grp[0].w, height: grp[0].h, canvas: grp[0].cv.canvas, scale: grp[0].cv.scale, pieces: 1 } : { ...joinPieces(grp), pieces: grp.length })
      .filter(f => f.width >= MIN && f.height >= MIN);
    let k = 0;
    const all = figures.length;
    for (const f of figures) {
      k++;
      const ci = captions.length === all ? k - 1 : captions.length === 1 ? 0 : -1;
      const cap = ci >= 0 ? captions[ci] : '';
      images.push({ id: `p${p}i${k}`, label: `${cap ? cap + ' — ' : ''}page ${p}${all > 1 ? `, image ${k}` : ''}`, captionText: ci >= 0 ? captionTexts[ci] : '', source: 'pdf', width: f.width, height: f.height, canvas: f.canvas, scale: f.scale, ...(f.pieces > 1 ? { pieces: f.pieces } : {}) });
    }
    // no picture on the page but a figure caption and a drawing: charts printed to PDF as vector graphics (published
    // articles). The page is rendered and each captioned figure cut out of it (images/vectorFigures.js)
    if (!k && captions.length && paths >= VECTOR_PATHS) {
      onStep(`Reading the drawn figures on page ${p} of ${pdf.numPages}`);
      const got = await vectorFigures(page, text).catch(() => []);
      got.forEach((f, i) => images.push({ id: `p${p}v${i + 1}`, label: `${f.caption} — page ${p} (drawn figure)`, captionText: f.caption, source: 'pdf', vector: true, width: f.width, height: f.height, canvas: f.canvas, scale: f.scale }));
    }
    page.cleanup();
  }
  if (!images.length) skipped.push({ name: file.name, reason: 'No figures found: no embedded pictures, and no drawing with a "Fig." caption. A scanned PDF or figures without captions cannot be split into figures — upload the Word file or the figure files.' });
  return { images, skipped };
}

// ------------------------------------------------------------------ image files

async function fromImage(file, n) {
  const provenance = scanProvenance(new Uint8Array(await file.arrayBuffer()));
  const bmp = await decodeBitmap(file, file.name);
  const { canvas, scale } = toCanvas(bmp, bmp.width, bmp.height);
  return { id: `file${n}`, label: file.name.replace(/\.[a-z]+$/i, ''), source: 'file', width: bmp.width, height: bmp.height, canvas, scale, provenance };
}

/** files: File[] (one manuscript, or several figure files) */
export async function extractFigures(files, onStep = () => {}) {
  const images = [], skipped = [];
  let n = 0;
  for (const f of files) {
    try {
      if (/\.docx$/i.test(f.name)) { const r = await fromDocx(f, onStep); images.push(...r.images); skipped.push(...r.skipped); }
      else if (/\.pdf$/i.test(f.name)) { const r = await fromPdf(f, onStep); images.push(...r.images); skipped.push(...r.skipped); }
      else if (/\.(png|jpe?g|jfif|gif|bmp|webp|tiff?|svg)$/i.test(f.name)) images.push(await fromImage(f, ++n));
      else if (/\.doc$/i.test(f.name)) skipped.push({ name: f.name, reason: 'Old Word format (.doc) — save as .docx' });
      else skipped.push({ name: f.name, reason: 'Unsupported file type' });
    } catch (e) {
      skipped.push({ name: f.name, reason: e.message });
    }
  }
  // Unique ids when several files are combined
  const ids = new Set();
  images.forEach((im, i) => { if (ids.has(im.id)) im.id = `${im.id}-${i}`; ids.add(im.id); });
  return { images, skipped };
}

export function imageDataOf(im) {
  const ctx = im.canvas.getContext('2d', { willReadFrequently: true });
  return ctx.getImageData(0, 0, im.canvas.width, im.canvas.height);
}
