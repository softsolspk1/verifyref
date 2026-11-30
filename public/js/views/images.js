// views/images.js - Module 5 Image Integrity Detection. Figures are extracted and analysed in the browser (nothing large
// is uploaded); the result, small thumbnails and figure fingerprints are saved to the PJPS server.
import { api, esc, $, $$, toast, badge, download, fmtDate, ICONS, state, runJob } from '../core.js';
import { extractFigures, imageDataOf } from '../images/extract.js';
import { webCheckKind } from '../images/webCheck.js';
import { openViewer } from '../images/viewer.js';
import { editPanels } from '../images/panelEditor.js';
import { decisionCard } from './decision.js';
import { shareButton, wireShare } from './share.js';

const KIND = { duplicate: 'Duplicated image', partial: 'Overlapping / re-used part', clone: 'Cloned area inside one panel', alteration: 'Possible alteration / manipulation', ai: 'Possible AI-generated image', chart: 'Graph / chart data duplicated' };
const CATS = [['duplication', 'a', 'Duplication & reuse'], ['manipulation', 'b', 'Alteration & manipulation'], ['ai', 'c', 'AI-generated images'], ['chart', 'd', 'Graph & chart duplication']];
const single = f => f.a.panel === f.b.panel;
const TYPE = { blot: 'Blot / gel', fluorescence: 'Fluorescence', histology: 'Histology', chart: 'Chart / graph', grayscale: 'Grayscale', photo: 'Photo / microscopy' };
// confidence badge with a small bar (ImageTwin: Low 0-32 %, Fair 33-65 %, High 66-100 %)
const confBadge = x => (x?.confidence === undefined ? '' : `<span class="conf conf-${x.band}" title="Confidence that this is a real integrity concern: Low 0–32 %, Fair 33–65 %, High 66–100 %"><span class="conf-bar"><span style="width:${x.confidence}%"></span></span>${x.confidence}% ${esc(x.bandLabel)}</span>`);
const MIN_SHOWN = 80;
const shown = (x, min) => x?.confidence === undefined || x.confidence >= min;
const levelTone = l => ({ HIGH: 'bad', MEDIUM: 'warn', LOW: 'good', high: 'bad', medium: 'warn' }[l] || 'neutral');

// the same wording as the Word / PDF report
function transformText(t) {
  if (!t) return '—';
  const deg = ((Math.round((t.rotation || 0) * 180 / Math.PI) % 360) + 360) % 360;
  const parts = [];
  if (t.flip) parts.push('mirrored');
  if (deg > 3 && deg < 357) parts.push(`rotated ${deg > 180 ? deg - 360 : deg}°`);
  if (t.scale && Math.abs(t.scale - 1) > 0.08) parts.push(`resized ×${t.scale.toFixed(2)}`);
  return parts.length ? parts.join(', ') : 'none (same orientation and size)';
}
function agreementText(f) {
  const v = f.verification || {}, out = [];
  // an alteration's score is its level (2 / 3), not a measurement
  if (f.kind === 'alteration') return f.level === 'high' ? 'two independent checks flag the same area' : 'one check flags this area';
  if (f.kind === 'clone') out.push(`${f.score} matching ${f.code === 'blocks' || /matching blocks/.test(f.description || '') ? 'blocks' : 'points'}`);
  if (v.picture !== undefined) out.push(`picture ${v.picture}`);
  if (v.noise !== undefined) out.push(`noise pattern ${v.noise}`);
  if (v.region !== undefined) out.push(`matched regions ${v.region}`);
  if (!out.length && f.score !== undefined && f.score !== null) out.push(f.kind === 'partial' ? `${f.score} matching points` : `correlation ${f.score}`);
  return out.join(', ') || '—';
}
// captions of the two sides of a finding: which is the original and which the copy
function sides(f) {
  if (f.kind === 'clone') return ['Original area', 'Cloned copy'];
  if (f.kind === 'partial') return ['Region in ' + f.a.label, 'Same region in ' + f.b.label];
  if (f.kind === 'duplicate' || f.kind === 'chart') return [f.a.label, `${f.b.label} (copy)`];
  return [f.a.label, f.b.label];
}
// how similar a match is, pixel by pixel (Module 5 reports a match only from 80 %)
const simBadge = m => (Number.isFinite(m?.similarity) || Number.isFinite(m?.correlation)
  ? `<span class="sim-badge" title="Pixel similarity of the two images, aligned (rotation, mirror, crop). Module 5 reports a match only from 80 %.">${Number.isFinite(m.similarity) ? m.similarity : Math.round(m.correlation * 100)}% similar</span>`
  : '<span class="sim-badge plain" title="Fingerprints near-identical; no picture was available to compare pixel by pixel">fingerprint match</span>');
// the source figure turned the way the fingerprints matched (orient(this panel, k) = source), so the two line up
const alignCss = (k, t) => {
  const rot = Number.isFinite(k) ? (k % 4) * 90 : t ? Math.round((t.rotation || 0) / (Math.PI / 2)) * 90 : 0;
  const flip = Number.isFinite(k) ? k >= 4 : !!t?.flip;
  return rot || flip ? `transform:${flip ? 'scaleX(-1) ' : ''}rotate(${-rot}deg)` : '';
};
const alignNote = (k, t) => (alignCss(k, t) ? ' <span class="muted">(turned to line up with this manuscript)</span>' : '');

// the finding explained (src/imageExplain.js): how it was found, the measurements in words, harmless causes, next steps
const bulletList = xs => `<ul>${xs.map(x => `<li>${esc(x)}</li>`).join('')}</ul>`;
function explanationBlock(f) {
  const x = f.explanation;
  if (!x) return '';
  return `<div class="finding-explain">
    <div class="fx-grid">
      <section><h4>What the measurements show</h4>${bulletList(x.evidence)}</section>
      <section><h4>Why it matters</h4><p>${esc(x.meaning)}</p></section>
      <section><h4>Possible harmless explanations</h4>${bulletList(x.innocent)}</section>
      <section><h4>What to check</h4>${bulletList(x.check)}</section>
    </div>
    <details><summary>How it was detected</summary><p>${esc(x.how)}</p></details>
    <div class="fx-ask"><b>Suggested question to the authors:</b> “${esc(x.ask)}”</div>
  </div>`;
}

const pic = (src, view, cap) => `<figure>${src ? `<img src="${src}" alt="" data-view="${view}">` : '<div class="muted">no picture</div>'}<figcaption>${cap}</figcaption></figure>`;

/** A finding's pictures: the whole panel(s) with the areas outlined and, for a cloned area or an overlap, both areas enlarged */
function evidenceBoard(f) {
  const [sa, sb] = sides(f);
  const whole = f.kind === 'clone'
    ? pic(f.thumbA, 'a', `<span class="tagline src-a">Red</span> original area · <span class="tagline src-b">Blue</span> cloned copy — ${esc(f.a.label)}`)
    : single(f) ? pic(f.thumbA, 'a', `${esc(f.a.label)}${f.kind === 'alteration' ? ' — the flagged area is outlined' : ''}`)
      : `<div class="pair">${pic(f.thumbA, 'a', `<span class="tagline">A</span>${esc(f.a.label)}${f.kind === 'partial' ? ' — matching part outlined' : ''}`)}${pic(f.thumbB, 'b', `<span class="tagline">B</span>${esc(f.b.label)}${f.kind === 'partial' ? ' — matching part outlined' : ''}`)}</div>`;
  if (f.kind === 'alteration' && (f.enhA || f.zoomA)) return `<div class="evidence-board three">${pic(f.thumbA, 'a', 'Original image')}${f.enhA ? pic(f.enhA, 'a', 'Enhanced view (contrast and background)') : ''}${f.zoomA ? pic(f.zoomA, 'a', '<span class="tagline src-a">Suspicious area</span> close up') : ''}</div>`;
  if (!f.zoomA || !f.zoomB) return `<div class="evidence-board solo"><div><h4>${single(f) && f.kind !== 'clone' ? 'Panel' : 'The two panels'}</h4>${whole}</div></div>`;
  return `<div class="evidence-board"><div><h4>${f.kind === 'clone' ? 'Whole panel' : 'Whole panels'}</h4>${whole}</div>
    <div><h4>Enlarged</h4><div class="zoom-pair">${pic(f.zoomA, 'a', `<span class="tagline src-a">${esc(sa)}</span>`)}<span class="arrow">→</span>${pic(f.zoomB, 'b', `<span class="tagline src-b">${esc(sb)}</span>`)}</div>
    <div class="muted" style="font-size:12px;margin-top:4px">${f.kind === 'clone' ? 'The copy may be rotated, mirrored or resized (see Transformation).' : 'Compare the shapes and the background texture of the two areas.'}</div></div></div>`;
}

export function renderImages(view) {
  view.innerHTML = `
    <div class="page-head"><div><h1>Module 5 — Image Integrity Detection</h1>
      <p>Finds duplicated, re-used and edited figures (Western blots, gels, microscopy, histology, photos): the same image used twice — also rotated, mirrored, resized or cropped — overlapping panels, and cloned areas inside one image. Figures are compared with all earlier PJPS manuscripts and with the PJPS image databases (published PJPS papers, papers retracted for image problems, PubMed Central open-access figures, reference figures). The analysis runs in your browser; the manuscript itself is not uploaded.</p></div></div>
    <div id="form-area">
      <div class="card">
        <div class="dropzone" id="dz">
          <input type="file" id="file" accept=".docx,.pdf,.png,.jpg,.jpeg,.jfif,.gif,.bmp,.webp,.tif,.tiff,.svg" multiple hidden>
          <div><strong>Upload the manuscript (Word or PDF) or the figure files</strong> — drag &amp; drop or click</div>
          <div class="muted" style="margin-top:4px">PDF, Word (.docx), JPG, PNG, TIF, GIF, BMP, WebP, SVG · .docx gives the best result (original figure files and “Figure n” captions) · several figure files can be selected together</div>
        </div>
        <div id="file-info" class="alert alert-info" hidden style="margin-top:12px"></div>
        <div class="grid grid-2" style="margin-top:12px">
          <div class="field"><label for="m-code">Manuscript ID</label><input id="m-code" type="text" placeholder="e.g. PJPS-2026-0412"></div>
          <div class="field"><label for="m-title">Title <span class="muted">(optional)</span></label><input id="m-title" type="text"></div>
        </div>
        <div class="field"><label for="m-authors">Authors <span class="muted">(optional — one per line, ORCID iD after the name if known)</span></label><textarea id="m-authors" rows="3" placeholder="Muhammad Ali Khan 0000-0002-1825-0097&#10;Ayesha Siddiqui"></textarea><div class="hint">With the authors, the figures of their open-access papers (Europe PMC, OpenAlex, CORE) are compared with this manuscript to find re-used figures.</div></div>
        <div class="row"><button class="btn btn-primary" id="run" disabled>Analyse figures</button><button class="btn" id="adjust" disabled title="See and correct the figures and sub-image panels that will be compared">Adjust panels</button><span class="muted" id="adjust-info"></span><span class="spacer"></span><span class="muted">Editor only · results are confidential</span></div>
      </div>
      <div id="databases"></div>
      <div id="vendor"></div>
      <div id="public-data"></div>
    </div>
    <div id="progress"></div>
    <div id="result"></div>`;

  let files = [], extracted = null, panelBoxes = null;
  const info = $('#file-info', view);
  const input = $('#file', view);
  const zone = $('#dz', view);
  const take = list => {
    files = [...list];
    if (!files.length) return;
    info.hidden = false;
    info.textContent = files.length === 1 ? files[0].name : `${files.length} files: ${files.map(f => f.name).join(', ')}`;
    $('#run', view).disabled = false;
    $('#adjust', view).disabled = false;
    extracted = null; panelBoxes = null; $('#adjust-info', view).textContent = '';
    const code = (files[0].name.match(/PJPS[-_\s]?\d{4}[-_\s]?\d{2,5}/i) || [])[0];
    if (code && !$('#m-code', view).value) $('#m-code', view).value = code.toUpperCase().replace(/[_\s]/g, '-');
  };
  zone.addEventListener('click', () => input.click());
  zone.addEventListener('dragover', e => { e.preventDefault(); zone.classList.add('over'); });
  zone.addEventListener('dragleave', () => zone.classList.remove('over'));
  zone.addEventListener('drop', e => { e.preventDefault(); zone.classList.remove('over'); take(e.dataTransfer.files); });
  input.addEventListener('change', () => { take(input.files); input.value = ''; });

  renderPublicData($('#public-data', view));
  api('/api/images/databases').then(d => { $('#databases', view).innerHTML = databasesCard(d); }).catch(() => {});
  api('/api/images/vendor').then(v => { $('#vendor', view).innerHTML = vendorCard(v); }).catch(() => {});

  // manual panel adjustment (ImageTwin "Adjust panels"): figures are read once and the edited boxes kept for the scan
  $('#adjust', view).onclick = async () => {
    const btn = $('#adjust', view);
    btn.disabled = true;
    try {
      if (!extracted) { $('#adjust-info', view).textContent = 'Reading the figures…'; extracted = await extractFigures(files, st => { $('#adjust-info', view).textContent = st; }); }
      if (!extracted.images.length) { $('#adjust-info', view).textContent = ''; return toast('No figures could be read from this file.', 'error'); }
      $('#adjust-info', view).textContent = '';
      const edited = await editPanels(extracted.images, panelBoxes);
      if (edited) {
        panelBoxes = edited;
        const n = Object.values(edited).reduce((a, b) => a + b.length, 0);
        $('#adjust-info', view).textContent = `${n} panel(s) in ${extracted.images.length} figure(s) set by hand`;
      }
    } catch (e) { toast(e.message, 'error'); } finally { btn.disabled = false; }
  };

  $('#run', view).onclick = async () => {
    const prog = $('#progress', view);
    $('#form-area', view).hidden = true;
    prog.innerHTML = `<div class="progress"><h3>Analysing figures</h3><div class="progress-bar"><span style="width:2%"></span></div><div class="muted step">Reading the manuscript…</div></div>`;
    const bar = $('.progress-bar span', prog), step = $('.step', prog);
    const set = (s, p) => { if (s) step.textContent = s; if (p !== undefined) bar.style.width = `${Math.max(2, Math.min(99, p))}%`; };
    try {
      const meta = { title: $('#m-title', view).value.trim(), manuscriptCode: $('#m-code', view).value.trim(), filename: files.map(f => f.name).join(', ') };
      const { result, images } = await analyseAndSave(files, meta, set, { extracted, panelBoxes });
      prog.innerHTML = '';
      result.authorLines = $('#m-authors', view).value.split('\n').map(s => s.trim()).filter(Boolean);
      renderImagesResult($('#result', view), result, { live: new Map(images.map(im => [im.id, im])) });
      toast(result.summary.findings ? `${result.summary.findings} finding(s) to check` : 'No image problems found');
      // authors given: compare with their open-access papers right away (background job)
      if (result.authorLines.length && result.id) { const tab = $('.tab[data-tab=authors]', $('#result', view)); tab?.click(); setTimeout(() => $('#af-run', $('#result', view))?.click(), 50); }
    } catch (e) {
      prog.innerHTML = '';
      $('#form-area', view).hidden = false;
      toast(e.message, 'error');
    }
  };
}

/**
 * Run Module 5 on manuscript / figure files in this browser and save the report: { id, result, images }. Used by the
 * Image Integrity page and by the Full Screening Report (which attaches the saved report to the screening).
 */
export async function analyseAndSave(files, meta, set = () => {}, { extracted = null, panelBoxes = null, jobId = null } = {}) {
  const { images, skipped } = extracted || await extractFigures(files, s => set(s, 5));
  if (!images.length) {
    const why = skipped.map(s => `${s.name}: ${s.reason}`).join(' · ');
    const err = new Error(`No figures could be read.${why ? ' ' + why : ''}`);
    err.noFigures = true;
    throw err;
  }
  set(`${images.length} figure(s) found — starting the analysis`, 10);
  const analysis = await analyse(images, set, panelBoxes);
  const external = await externalFigureChecks(images, analysis.panels, set).catch(() => null);
  set('Preparing thumbnails and saving', 97);
  const panelsAdjusted = panelBoxes ? Object.keys(panelBoxes).length : 0;
  const payload = buildPayload(images, analysis, skipped, { ...meta, panelsAdjusted });
  if (external) addExternalFindings(payload, external);
  const saved = await api('/api/images', { body: { result: payload, ...(jobId ? { jobId } : {}) } });
  const result = saved.result;
  result.id = saved.id;
  await savePanelViews(result, images);
  return { id: saved.id, result, images };
}

/**
 * The scientific images and diagrams checked by the external image service (when the server has it set up):
 * AI-generated image detection and copies of the figure on the web. Its checks are paid per figure, so graphs, charts
 * and tables are never sent, nor a picture used twice in the document (images/webCheck.js).
 * -> [{ imageId, label, ai, web, errors }] with .notSent (figures left out), or null
 */
async function externalFigureChecks(images, panels, set) {
  const status = await api('/api/images/vendor').catch(() => null);
  if (!status?.external) return null;
  const chosen = images.filter(im => {
    if (im.reusedFile) return false;
    try { return webCheckKind(imageDataOf(im), panels.filter(p => p.imageId === im.id), im.captionText || '').send; } catch (e) { return false; }
  });
  const out = [];
  out.notSent = images.length - chosen.length;
  for (const [i, im] of chosen.entries()) {
    set(`Checking scientific image ${i + 1} of ${chosen.length} for AI generation and copies on the web`, 90 + Math.round(i / chosen.length * 6));
    // the figure as a JPEG of at most 2000 px on its longer side
    const k = Math.min(1, 2000 / Math.max(im.canvas.width, im.canvas.height));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(im.canvas.width * k)); c.height = Math.max(1, Math.round(im.canvas.height * k));
    c.getContext('2d').drawImage(im.canvas, 0, 0, c.width, c.height);
    const r = await api('/api/images/external', { body: { src: c.toDataURL('image/jpeg', 0.9), w: c.width, h: c.height, label: im.label } }).catch(e => ({ errors: [e.message] }));
    out.push({ imageId: im.id, label: im.label, ai: r.ai || null, web: r.web || null, errors: r.errors || [] });
  }
  return out;
}

/** The external checks as Module 5 findings: (c) AI-generated image, (a) the figure found on the web */
function addExternalFindings(payload, external) {
  const firstPanel = new Map();
  for (const p of payload.panels) if (!firstPanel.has(p.imageId)) firstPanel.set(p.imageId, p);
  let n = 0;
  for (const x of external) {
    const p = firstPanel.get(x.imageId);
    if (!p) continue;
    const at = { panel: p.id, label: x.label || p.label, box: p.box };
    if (x.ai?.isAi || x.ai?.percent >= 50) {
      payload.findings.push({ id: `x${++n}`, kind: 'ai', category: 'ai', level: x.ai.percent >= 80 ? 'high' : 'medium', a: at, b: at, score: x.ai.percent, thumbA: p.thumb,
        description: `AI-image detector: ${x.ai.percent}% of the figure is likely AI-generated (an estimate, not proof; ask the authors for the original files)`, details: [] });
    }
    if (x.web?.matches?.length) {
      const full = x.web.matches.filter(m => m.full), list = full.length ? full : x.web.matches;
      payload.findings.push({ id: `x${++n}`, kind: 'duplicate', category: 'duplication', level: full.length ? 'high' : 'medium', a: at, b: at, score: full.length || list.length, thumbA: p.thumb,
        description: `The figure is on the web: ${x.web.full} exact and ${x.web.partial} modified (cropped, resized or recoloured) copies found. Check whether it is the authors' own earlier publication or someone else's figure`,
        details: list.slice(0, 6).map(m => (m.pages[0] || m.imageUrl || '')).filter(Boolean) });
    }
  }
  payload.externalChecked = external.filter(x => x.ai || x.web).length;
  payload.externalNotSent = external.notSent || 0;
  payload.externalErrors = [...new Set(external.flatMap(x => x.errors || []))];
}

/** Store sharper pictures of the matched panels with the report (for the screen and the Word / PDF report) */
export async function savePanelViews(result, images) {
  const views = matchedPanelViews(result, images);
  if (!Object.keys(views).length || !result.id) return;
  result.panelViews = { ...(result.panelViews || {}), ...views };
  await api(`/api/images/${result.id}/views`, { method: 'PUT', body: { views } }).catch(() => {});
}

// the panel comparisons are shared with up to this many workers in all (one core is left for the page)
const ANALYSIS_WORKERS = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1));
const workerUrl = new URL('../images/worker.js', import.meta.url);

function analyse(images, set, panelBoxes = null) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(workerUrl, { type: 'module' });
    let helpers = [];
    const stop = () => { worker.terminate(); helpers.forEach(h => h.terminate()); helpers = []; };
    worker.onmessage = e => {
      const m = e.data;
      if (m.type === 'progress') set(m.step, m.progress);
      else if (m.type === 'panels') shareComparisons(m, worker, h => helpers.push(h));
      else if (m.type === 'done') { stop(); resolve(m); }
      else if (m.type === 'error') { stop(); reject(new Error(m.message)); }
    };
    worker.onerror = e => { stop(); reject(new Error(e.message || 'The analysis failed in the browser.')); };
    const payload = images.map(im => { const d = imageDataOf(im); return { id: im.id, label: im.label, width: d.width, height: d.height, data: d.data.buffer, provenance: im.provenance || [], boxes: panelBoxes?.[im.id] || null }; });
    worker.postMessage({ images: payload, parallel: ANALYSIS_WORKERS }, payload.map(p => p.data));
  });
}

/** Shards 1 .. shards-1 of the panel comparisons in helper workers; the main worker compares any shard that failed */
function shareComparisons({ panels, shards }, main, keep) {
  const lists = [];
  let left = shards - 1;
  const finish = (s, list) => {
    if (lists[s] !== undefined) return;
    lists[s] = list;
    if (--left === 0) main.postMessage({ type: 'cores', lists });
  };
  for (let s = 1; s < shards; s++) {
    let h;
    try { h = new Worker(workerUrl, { type: 'module' }); } catch (e) { finish(s, null); continue; }
    keep(h);
    h.onmessage = e => { if (e.data.type === 'core') { finish(s, e.data.error ? null : e.data.findings); h.terminate(); } };
    h.onerror = () => { finish(s, null); h.terminate(); };
    h.postMessage({ type: 'compare', panels, shard: s, shards });
  }
}

// ------------------------------------------------------------------ thumbnails

// upscale: an enlarged view (a cloned area or an overlap close up) is drawn up to 4x, with the pixels kept sharp; it was
// saved at its own size (a 30 px area stayed 30 px) and blurred when the page stretched it (until 30 Nov 2026)
function thumb(im, box, marks = [], max = 360, quality = 0.78, { upscale = false } = {}) {
  const b = box || { x: 0, y: 0, w: im.canvas.width, h: im.canvas.height };
  const k = Math.min(upscale ? 4 : 1, max / Math.max(b.w, b.h));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(b.w * k)); c.height = Math.max(1, Math.round(b.h * k));
  const ctx = c.getContext('2d');
  if (k >= 1.5) ctx.imageSmoothingEnabled = false;
  ctx.drawImage(im.canvas, b.x, b.y, b.w, b.h, 0, 0, c.width, c.height);
  const colors = ['#ff1f5a', '#00b3ff'];
  marks.forEach((m, i) => {
    ctx.strokeStyle = colors[i % 2];
    ctx.lineWidth = Math.max(2, c.width / 120);
    ctx.setLineDash([6, 3]);
    ctx.strokeRect((m.x - b.x) * k, (m.y - b.y) * k, m.w * k, m.h * k);
  });
  return { src: c.toDataURL('image/jpeg', quality), w: c.width, h: c.height };
}

// the panel with its grey levels equalised and the background lifted (gamma 0.45): erased or pasted areas, splice
// seams and cleaned backgrounds stand out - ImageTwin's "enhanced view" of a manipulation
function enhanced(im, box, max = 240) {
  const k = Math.min(1, max / Math.max(box.w, box.h));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(box.w * k)); c.height = Math.max(1, Math.round(box.h * k));
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(im.canvas, box.x, box.y, box.w, box.h, 0, 0, c.width, c.height);
  const id = ctx.getImageData(0, 0, c.width, c.height), d = id.data;
  const hist = new Uint32Array(256);
  for (let i = 0; i < d.length; i += 4) hist[(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]) | 0]++;
  const lut = new Uint8ClampedArray(256);
  let acc = 0;
  for (let v = 0; v < 256; v++) { acc += hist[v]; lut[v] = 255 * Math.pow(acc / (d.length / 4), 0.45); }
  for (let i = 0; i < d.length; i += 4) { const y = (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]) | 0; const f = y ? lut[y] / y : 1; d[i] = d[i] * f; d[i + 1] = d[i + 1] * f; d[i + 2] = d[i + 2] * f; }
  ctx.putImageData(id, 0, 0);
  return { src: c.toDataURL('image/jpeg', 0.8), w: c.width, h: c.height };
}

// a matched area with a little of its surroundings (5% each side), kept inside the image
function around(box, im) {
  const W = im.canvas.width, H = im.canvas.height, m = Math.round(Math.max(box.w, box.h) * 0.05);
  const x = Math.max(0, box.x - m), y = Math.max(0, box.y - m);
  return { x, y, w: Math.max(1, Math.min(W - x, box.w + 2 * m)), h: Math.max(1, Math.min(H - y, box.h + 2 * m)) };
}

/**
 * Sharper pictures of the panels that match a published / reference figure or an earlier manuscript (the saved panel
 * thumbnails are 150 px): { panelId: { src, w, h } }, at most 24.
 */
export function matchedPanelViews(result, images) {
  const byId = new Map(images.map(im => [im.id, im]));
  const panels = new Map((result.panels || []).map(p => [p.id, p]));
  const ids = [...new Set([...(result.references || []), ...(result.earlier || []), ...(result.authorFigures?.matches || [])].map(m => m.panel))].slice(0, 24);
  const out = {};
  for (const id of ids) {
    const p = panels.get(id), im = p && byId.get(p.imageId);
    if (!im || !p.box || (result.panelViews || {})[id]) continue;
    const t = thumb(im, p.box, [], 340, 0.8);
    out[id] = { src: t.src, w: t.w, h: t.h };
  }
  return out;
}

function buildPayload(images, analysis, skipped, meta) {
  const byId = new Map(images.map(im => [im.id, im]));
  const panelById = new Map(analysis.panels.map(p => [p.id, p]));
  const imgOfPanel = id => byId.get(panelById.get(id)?.imageId);
  const panels = analysis.panels.map(p => {
    const t = thumb(byId.get(p.imageId), p.box, [], 150, 0.7);
    return { ...p, thumb: t.src, w: p.box.w, h: p.box.h };
  });
  let budget = 3_400_000 - panels.reduce((a, p) => a + p.thumb.length, 0);
  const findings = analysis.findings.slice(0, 60).map((f, i) => {
    const A = panelById.get(f.a.panel), B = panelById.get(f.b.panel);
    const out = { ...f, a: { ...f.a, label: A?.label || f.a.panel }, b: { ...f.b, label: B?.label || f.b.panel } };
    const size = budget > 1_000_000 ? 360 : budget > 300_000 ? 240 : 0;
    if (size) {
      const imA = imgOfPanel(f.a.panel), imB = imgOfPanel(f.b.panel);
      if (f.kind === 'clone') {
        const t = thumb(imA, A.box, [f.a.box, f.b.box], size);
        Object.assign(out, { thumbA: t.src, thumbAW: t.w, thumbAH: t.h });
        budget -= t.src.length;
      } else if (single(f)) {
        // one panel (alteration, AI indicators): the flagged area outlined when it is only part of the panel
        const part = f.a.box && A.box && f.a.box.w * f.a.box.h < 0.8 * A.box.w * A.box.h;
        const t = thumb(imA, A.box, part ? [f.a.box] : [], size);
        Object.assign(out, { thumbA: t.src, thumbAW: t.w, thumbAH: t.h });
        budget -= t.src.length;
      } else {
        const ta = thumb(imA, A.box, f.kind === 'partial' ? [f.a.box] : [], size);
        const tb = thumb(imB, B.box, f.kind === 'partial' ? [f.b.box] : [], size);
        Object.assign(out, { thumbA: ta.src, thumbAW: ta.w, thumbAH: ta.h, thumbB: tb.src, thumbBW: tb.w, thumbBH: tb.h });
        budget -= ta.src.length + tb.src.length;
      }
      // manipulation: enhanced view of the panel and the flagged area close up (original = thumbA)
      if (f.kind === 'alteration' && A?.box && budget > 300_000) {
        const e = enhanced(imA, A.box);
        Object.assign(out, { enhA: e.src, enhAW: e.w, enhAH: e.h });
        budget -= e.src.length;
        if (f.a.box && f.a.box.w * f.a.box.h < 0.8 * A.box.w * A.box.h) { const z = thumb(imA, around(f.a.box, imA), [], 240, 0.85, { upscale: true }); Object.assign(out, { zoomA: z.src, zoomAW: z.w, zoomAH: z.h }); budget -= z.src.length; }
      }
      // cloned area / overlapping part: the original area and its copy enlarged side by side
      if ((f.kind === 'clone' || f.kind === 'partial') && f.a.box && f.b.box && budget > 300_000) {
        const za = thumb(imA, around(f.a.box, imA), [], 240, 0.85, { upscale: true }), zb = thumb(imB, around(f.b.box, imB), [], 240, 0.85, { upscale: true });
        Object.assign(out, { zoomA: za.src, zoomAW: za.w, zoomAH: za.h, zoomB: zb.src, zoomBW: zb.w, zoomBH: zb.h });
        budget -= za.src.length + zb.src.length;
      }
    }
    return out;
  });
  const perImage = new Map();
  for (const p of analysis.panels) perImage.set(p.imageId, (perImage.get(p.imageId) || 0) + 1);
  return {
    meta, findings, panels, skipped, charts: analysis.charts || [], provenance: analysis.provenance || 0,
    images: images.map(im => ({ id: im.id, label: im.label, width: im.width, height: im.height, panels: perImage.get(im.id) || 0, source: im.source })),
    summary: { images: images.length }
  };
}

// ------------------------------------------------------------------ result

const refTotal = s => (s.references || 0) + (s.referenceCharts || 0);

function databasesCard(d) {
  const b = d.bySource || {};
  const total = Object.values(b).reduce((a, x) => a + x.panels, 0);
  return `<div class="card"><div class="card-head"><h3>PJPS image databases</h3>${badge(total ? `${total.toLocaleString()} reference panels` : 'empty', total ? 'good' : 'warn')}</div>
    <p class="muted" style="margin:0">Every figure of the manuscript is also compared with: ${Object.values(b).map(x => `<b>${esc(x.name)}</b> (${x.papers.toLocaleString()} papers, ${x.panels.toLocaleString()} panels)`).join(' · ')}.</p></div>`;
}

function vendorCard(v) {
  return `<div class="card"><div class="card-head"><h3>${v.external ? 'Where figures are checked' : 'Figures stay inside PJPS'}</h3>${badge(v.inHouseOnly ? 'In-house only' : v.external ? 'Web and AI checks on' : v.connected ? 'Connected' : 'Not checked', v.inHouseOnly || v.connected ? 'good' : 'neutral')}</div><p class="muted" style="margin:0">${esc(v.note)}</p></div>`;
}

/** Same paper title (markup, case and punctuation ignored; first 60 letters) */
const sameTitle = (a, b) => { const n = t => String(t || '').replace(/<[^>]+>/g, '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 60); return !!n(a) && n(a).length >= 20 && n(a) === n(b); };

/**
 * What was found for each image of the document (findings and matches of 80 % and above), each with the tab that shows
 * its evidence side by side. A match with the manuscript's own published PJPS version, or with an earlier screening of
 * the same manuscript, is information (own: true), not a finding.
 */
function itemsByImage(result) {
  const panels = result.panels || [];
  const imageOfPanel = new Map(panels.map(p => [p.id, p.imageId]));
  const labelOf = new Map(panels.map(p => [p.id, p.label]));
  const title = result.meta?.title || '', code = result.meta?.manuscriptCode || '';
  const out = new Map();
  const add = (id, item) => { if (!id) return; if (!out.has(id)) out.set(id, []); out.get(id).push(item); };
  const pct = x => (Number.isFinite(x.confidence) ? ` (${x.confidence} % confidence)` : '');
  for (const f of result.findings || []) if (shown(f, MIN_SHOWN)) {
    const ia = imageOfPanel.get(f.a?.panel), ib = imageOfPanel.get(f.b?.panel);
    const what = `${f.a?.label || labelOf.get(f.a?.panel) || 'panel'}${f.b && f.b.panel !== f.a?.panel ? ` ↔ ${f.b.label || labelOf.get(f.b.panel) || 'panel'}` : ''}: ${f.description || f.kind || 'finding'}${pct(f)}`;
    add(ia, { text: what, tab: 'findings', own: false });
    if (ib && ib !== ia) add(ib, { text: what, tab: 'findings', own: false });
  }
  for (const m of result.earlier || []) if (shown(m, MIN_SHOWN)) {
    const own = (code && m.manuscriptCode === code) || sameTitle(m.title, title);
    add(imageOfPanel.get(m.panel), { text: `${m.panelLabel || labelOf.get(m.panel) || 'Panel'} matches ${own ? 'an earlier screening of this same manuscript' : `earlier PJPS manuscript ${m.manuscriptCode || 'report #' + m.checkId}`}${m.title ? ` (“${String(m.title).slice(0, 80)}”)` : ''}${pct(m)}`, tab: 'earlier', own });
  }
  for (const m of result.references || []) if (shown(m, MIN_SHOWN)) {
    const own = m.source === 'pjps' && sameTitle(m.title, title);
    add(imageOfPanel.get(m.panel), { text: own
      ? `${m.panelLabel || 'Panel'} is the same figure as ${m.figure || 'a figure'} of this article's own published version on pjps.pk${m.doi ? ` (doi:${m.doi})` : ''}${pct(m)}`
      : `${m.panelLabel || 'Panel'} matches ${m.figure || 'a figure'} of “${String(m.title || m.doi || 'a source paper').replace(/<[^>]+>/g, '').slice(0, 90)}” (${m.sourceName || 'reference database'}${m.year ? ', ' + m.year : ''})${pct(m)}`, tab: 'refs', own });
  }
  for (const m of result.authorFigures?.matches || []) if (shown(m, MIN_SHOWN)) add(imageOfPanel.get(m.panel), { text: `${m.panelLabel || 'Panel'} matches a figure of the authors' earlier paper${m.title ? ` “${String(m.title).slice(0, 80)}”` : ''}${pct(m)}`, tab: 'authors', own: false });
  return out;
}

/** Every figure of the document that was checked, with its result (findings and matches of 80 % and above) and their details */
function imagesChecked(result) {
  const panels = result.panels || [];
  const items = itemsByImage(result);
  const images = result.images || [];
  if (!images.length && !(result.skipped || []).length) return '';
  const thumbOf = im => { const p = panels.find(x => x.imageId === im.id && x.thumb && !x.blank) || panels.find(x => x.imageId === im.id && x.thumb); return result.panelViews?.[p?.id]?.src || p?.thumb || null; };
  const real = im => (items.get(im.id) || []).filter(x => !x.own);
  const issues = images.filter(im => real(im).length).length;
  const TAB = { findings: 'Findings', earlier: 'Earlier PJPS manuscripts', refs: 'Published & reference figures', authors: "Authors' published figures" };
  const cell = im => {
    const list = items.get(im.id) || [], bad = real(im).length, own = list.length - bad, t = thumbOf(im);
    const status = bad ? badge(`${bad} finding(s) / match(es)`, 'bad') : own ? badge('Same as its published PJPS figure', 'info') : badge('No finding of 80 % or more', 'good');
    const detail = list.length ? `<ul class="img-items">${list.slice(0, 6).map(x => `<li class="${x.own ? 'muted' : ''}">${esc(x.text)} <a href="#" data-goto="${x.tab}">evidence in “${esc(TAB[x.tab])}” ›</a></li>`).join('')}${list.length > 6 ? `<li class="muted">and ${list.length - 6} more in the tabs below</li>` : ''}</ul>` : '';
    return `<figure class="panel-cell" style="cursor:default">${t ? `<img src="${t}" alt="">` : ''}<figcaption><b>${esc(im.label)}</b><br><span class="muted">${im.width} × ${im.height} px · ${im.panels} panel(s)</span><br>${status}${detail}</figcaption></figure>`;
  };
  return `<div class="card"><div class="card-head"><h3>Images checked</h3>${badge(`${images.length} image(s) in the document${issues ? ` · ${issues} with findings` : ' · no findings'}`, issues ? 'bad' : 'good')}</div>
    <p class="muted" style="margin:0 0 8px">Under each image: what was found and where its evidence is shown side by side. Grey lines are matches with the article's own published PJPS version or an earlier screening of the same manuscript — expected, not re-use.</p>
    <div class="panel-grid">${images.map(cell).join('')}
    ${(result.skipped || []).map(x => `<figure class="panel-cell" style="cursor:default"><figcaption><b>${esc(x.name)}</b><br>${badge('Not readable', 'warn')}<br><span class="muted">${esc(x.reason)}</span></figcaption></figure>`).join('')}</div></div>`;
}

export function renderImagesResult(el, result, { live = null } = {}) {
  const s = result.summary;
  const marks = new Map((result.findingMarks || []).map(m => [m.id, m.mark]));
  const excluded = new Set(result.reportExclude || []);
  // PJPS: only findings and matches of at least 80 % confidence are shown (src/imageScore.js MIN_SHOWN)
  let minConf = Math.max(MIN_SHOWN, Number.isFinite(result.confidenceThreshold) ? result.confidenceThreshold : 0);
  let catFilter = null;
  // marks, report selection and threshold are saved with the editor's decision record
  const saveReview = () => {
    result.findingMarks = [...marks.entries()].map(([id, mark]) => ({ id, mark }));
    result.reportExclude = [...excluded];
    result.confidenceThreshold = minConf;
    if (result.id) api(`/api/checks/${result.id}/decision`, { method: 'PUT', body: { decision: result.decision?.decision || null, notes: result.decision?.notes || '', findingMarks: result.findingMarks, reportExclude: result.reportExclude, confidenceThreshold: minConf } }).then(r => { result.decision = r.decision; }).catch(e => toast(e.message, 'error'));
  };
  const panelById = new Map((result.panels || []).map(p => [p.id, p]));
  el.innerHTML = `
    <div class="page-head">
      <div><h1>${esc(result.meta?.title || result.meta?.filename || 'Image Integrity')}</h1>
        <p>${result.meta?.manuscriptCode ? `<b>${esc(result.meta.manuscriptCode)}</b> · ` : ''}${fmtDate(result.createdAt)} · <span class="badge b-bad">Confidential — editor only</span></p></div>
      <div class="row no-print">
        ${result.id ? `<button class="btn btn-sm" id="export">${ICONS.download} Confidential report (Word)</button><button class="btn btn-sm" id="export-pdf">${ICONS.download} PDF</button><button class="btn btn-sm" id="export-csv">${ICONS.download} CSV</button>` : ''}${shareButton(result)}
        <button class="btn btn-sm" onclick="window.print()">${ICONS.print} Print / PDF</button>
      </div>
    </div>
    <div class="risk-banner risk-${s.level.toLowerCase()}"><div class="risk-level">${esc(s.level)}</div><div><b>Image risk</b><div class="muted">${s.findings ? `${s.byLevel.high || 0} strong finding(s), ${s.byLevel.medium || 0} to check` : 'No duplicated or edited figures were found'}${s.earlier ? ` · ${s.earlier} figure(s) match earlier PJPS manuscripts` : ''}${refTotal(s) ? ` · ${refTotal(s)} match(es) with published / reference figures` : ''}</div></div></div>
    <div class="kpis">
      <div class="kpi"><div class="n">${s.images}</div><div class="l">Figures</div></div>
      <div class="kpi"><div class="n">${s.panels}</div><div class="l">Panels compared</div></div>
      <div class="kpi ${s.byLevel.high ? 'bad' : ''}"><div class="n">${s.byLevel.high || 0}</div><div class="l">Strong findings</div></div>
      <div class="kpi ${s.byLevel.medium ? 'warn' : ''}"><div class="n">${s.byLevel.medium || 0}</div><div class="l">To check</div></div>
      <div class="kpi ${s.earlier ? 'warn' : ''}"><div class="n">${s.earlier || 0}</div><div class="l">Earlier PJPS matches</div></div>
      <div class="kpi ${refTotal(s) ? 'bad' : ''}"><div class="n">${result.references ? refTotal(s) : '—'}</div><div class="l">Published / reference matches</div></div>
      <div class="kpi"><div class="n">${s.skipped || 0}</div><div class="l">Not readable</div></div>
    </div>
    <div class="cat-strip">${CATS.map(([k, l, name]) => { const n = (result.findings || []).filter(f => (f.category || 'duplication') === k).length; const st = (result.coverage || {})[k]; return `<button class="cat ${catFilter === k ? 'active' : ''} ${n ? 'has' : ''}" data-cat="${k}"><span class="cat-l">${l})</span><b>${name}</b><span class="cat-n">${n ? n + ' finding' + (n > 1 ? 's' : '') : 'none found'}</span><small>${esc(st?.note || '')}</small></button>`; }).join('')}</div>
    <div class="conf-strip"><span><b>Confidence</b></span><span class="muted">Only findings and figure matches of ${MIN_SHOWN} % confidence and above are reported; weaker results are left out of this page and the Word / PDF report.</span></div>
    ${imagesChecked(result)}
    <div class="alert alert-info">${esc(result.disclaimer)}</div>
    ${(result.reviewNotes || []).map(n => `<div class="alert alert-info">${esc(n)}</div>`).join('')}
    ${result.guidance?.available ? `<div class="alert alert-${s.level === 'HIGH' ? 'bad' : s.level === 'MEDIUM' ? 'warn' : 'good'}"><b>Suggested handling — ${esc(result.guidance.decision.action)}.</b> ${esc(result.guidance.decision.desk)}</div>` : ''}
    <div class="tabs"><button class="tab active" data-tab="findings">Findings<span class="count">${s.findings}</span></button><button class="tab" data-tab="earlier">Earlier PJPS manuscripts<span class="count">${(s.earlier || 0) + (s.earlierCharts || 0)}</span></button><button class="tab" data-tab="refs">Published &amp; reference figures<span class="count">${result.references ? refTotal(s) : '—'}</span></button><button class="tab" data-tab="authors">Authors' published figures<span class="count">${result.authorFigures ? result.authorFigures.matches.length : '—'}</span></button><button class="tab" data-tab="panels">Analysed images<span class="count">${s.panels}</span></button><button class="tab" data-tab="method">Method &amp; coverage</button></div>
    <div id="tab-body"></div>
    <div id="decision" class="no-print"></div>
    ${result.analysisVersion ? `<div class="muted version-tag">Analysis version ${esc(result.analysisVersion)}</div>` : ''}`;

  const body = $('#tab-body', el);
  // the sharpest saved picture of a panel (the matched panels are kept at 340 px, the others at 150 px)
  const viewOf = id => result.panelViews?.[id]?.src || panelById.get(id)?.thumb || null;
  const srcOf = panelId => {
    const p = panelById.get(panelId);
    const im = live?.get(p?.imageId);
    return im ? { src: im.canvas, box: p.box } : { src: p?.thumb, box: null };
  };
  const show = k => {
    $$('.tab', el).forEach(t => t.classList.toggle('active', t.dataset.tab === k));
    if (k === 'findings') findingsTab();
    else if (k === 'earlier') earlierTab();
    else if (k === 'authors') authorsTab();
    else if (k === 'refs') refsTab();
    else if (k === 'panels') panelsTab();
    else methodTab();
  };
  const findingsTab = () => {
    const all = result.findings.filter(f => !catFilter || (f.category || 'duplication') === catFilter);
    const list = all.filter(f => shown(f, minConf));
    const hidden = all.length - list.length;
    const hiddenNote = hidden ? `<div class="alert alert-info">${hidden} finding(s) below ${minConf} % confidence are hidden — lower the threshold above to see them.</div>` : '';
    if (!list.length && hidden) { body.innerHTML = hiddenNote; return; }
    if (!list.length) { body.innerHTML = '<div class="alert alert-good">' + (catFilter ? 'No findings in this category.' : 'No duplicated, altered, AI-generated or duplicated-chart content was found among the figures that could be read.') + '</div>'; return; }
    body.innerHTML = hiddenNote + list.map((f, i) => `
      <div class="card finding ${excluded.has(f.id) ? 'excluded' : ''}" data-id="${esc(f.id)}">
        <div class="card-head"><h3>${i + 1}. ${esc(KIND[f.kind] || f.kind)}</h3><div class="row">${confBadge(f)}${badge(f.level === 'high' ? 'Strong' : 'Check', levelTone(f.level))}${marks.get(f.id) ? badge({ confirmed: 'Confirmed', false: 'False alarm', ask: 'Ask authors' }[marks.get(f.id)], marks.get(f.id) === 'false' ? 'neutral' : 'info') : ''}</div></div>
        <p style="margin:0 0 10px">${esc(f.explanation?.headline || f.description)}</p>
        ${evidenceBoard(f)}
        ${explanationBlock(f)}
        <table class="facts">
          <tr><td>Location</td><td>${esc(single(f) ? f.a.label : `${f.a.label} and ${f.b.label}`)}</td></tr>
          ${f.kind === 'duplicate' || f.kind === 'partial' || f.kind === 'clone' ? `<tr><td>Transformation</td><td>${esc(transformText(f.transform))}</td></tr>` : ''}
          ${f.explanation ? `<tr><td>Detector reading</td><td>${esc(f.description)}</td></tr>` : ''}
          <tr><td>Measured agreement</td><td>${esc(agreementText(f))}</td></tr>
          ${f.confidence !== undefined ? `<tr><td>Confidence</td><td>${f.confidence}% (${esc(f.bandLabel)}) — from the measured agreement, the finding type's usual false-alarm rate and known harmless patterns</td></tr>` : ''}
          ${f.attribution ? `<tr><td>AI assessment</td><td>${f.attribution.generators.length ? `Most probable generator: ${f.attribution.generators.map(g => `<b>${esc(g.name)}</b> ${g.share}%`).join(', ')} — ` : ''}${esc(f.attribution.basis)}</td></tr>` : ''}
          ${f.assessment ? `<tr><td>Type</td><td><b>${esc(f.assessment.name)}</b> · usual risk ${esc(f.assessment.risk)} · false-alarm risk ${esc(f.assessment.falsePositiveRisk)}${f.assessment.falseAlarms.length ? `<div class="muted">Often harmless when: ${esc(f.assessment.falseAlarms.join('; '))}</div>` : ''}</td></tr>` : ''}
          ${(f.details || []).length ? `<tr><td>Details</td><td><ul style="margin:0;padding-left:18px">${f.details.map(d => `<li>${esc(d)}</li>`).join('')}</ul></td></tr>` : ''}
        </table>
        <div class="row no-print" style="margin-top:8px">
          <button class="btn btn-sm" data-open>Open forensic viewer</button>
          <label class="muted" style="margin-left:8px"><input type="checkbox" data-include ${excluded.has(f.id) ? '' : 'checked'}> Include in report</label>
          <span class="spacer"></span>
          <span class="muted">Your assessment:</span>
          ${[['confirmed', 'Confirmed'], ['false', 'False alarm'], ['ask', 'Ask the authors']].map(([k, l]) => `<button class="filter ${marks.get(f.id) === k ? 'active' : ''}" data-mark="${k}">${l}</button>`).join('')}
        </div>
      </div>`).join('') + `<div class="card no-print"><h3>Letter to the authors</h3><p class="muted">Lists the findings you marked “Ask the authors” (or all strong findings if none are marked) and asks for the original, uncropped images.</p><button class="btn btn-sm" id="letter">Prepare the letter</button><pre id="letter-text" class="mono" hidden style="white-space:pre-wrap;margin-top:10px"></pre></div>`;
    $$('.finding', body).forEach(card => {
      const f = result.findings.find(x => x.id === card.dataset.id);
      const openIt = () => {
        // a saved report: the finding's own pictures (the original area and its copy enlarged, else the 360 px panels);
        // the 150 px panel thumbnails showed a cloned area as the same small whole panel on both sides
        const saved = !live && (f.zoomA && f.zoomB ? [f.zoomA, f.zoomB] : f.thumbA ? [f.thumbA, f.thumbB || f.thumbA] : null);
        if (saved) {
          const one = single(f) && f.kind !== 'clone' && !f.zoomB;
          return openViewer({ title: `${KIND[f.kind]} — ${f.a.label}${!single(f) ? ' ↔ ' + f.b.label : ''}`, a: { src: saved[0], box: null, label: f.kind === 'clone' ? `${f.a.label} — original area` : f.a.label }, b: one ? null : { src: saved[1], box: null, label: f.kind === 'clone' ? `${f.b.label} — cloned copy` : f.b.label }, transform: f.transform });
        }
        const A = srcOf(f.a.panel), B = srcOf(f.b.panel);
        if (!A.src) return toast('No image available for this finding', 'error');
        const pa = panelById.get(f.a.panel), pb = panelById.get(f.b.panel);
        // Live: crop to the matched regions; saved: thumbnails only
        const boxA = live && f.kind !== 'duplicate' && f.kind !== 'chart' && f.kind !== 'ai' ? f.a.box : A.box, boxB = live && f.kind !== 'duplicate' && f.kind !== 'chart' && f.kind !== 'ai' ? f.b.box : B.box;
        openViewer({ title: `${KIND[f.kind]} — ${f.a.label}${!single(f) ? ' ↔ ' + f.b.label : ''}`, a: { src: A.src, box: boxA, label: f.a.label || pa?.label }, b: B.src && !(single(f) && f.kind !== 'clone') ? { src: B.src, box: boxB, label: f.b.label || pb?.label } : null, transform: f.transform });
      };
      $('[data-open]', card).onclick = openIt;
      $$('img[data-view]', card).forEach(img => (img.onclick = openIt));
      $$('[data-mark]', card).forEach(b => (b.onclick = () => {
        const cur = marks.get(f.id) === b.dataset.mark ? null : b.dataset.mark;
        if (cur) marks.set(f.id, cur); else marks.delete(f.id);
        $$('[data-mark]', card).forEach(x => x.classList.toggle('active', x.dataset.mark === cur));
        // a false alarm is left out of the report (the editor can tick it back in)
        if (cur === 'false') { excluded.add(f.id); $('[data-include]', card).checked = false; card.classList.add('excluded'); }
        saveReview();
      }));
      $('[data-include]', card).onchange = e => { if (e.target.checked) excluded.delete(f.id); else excluded.add(f.id); card.classList.toggle('excluded', !e.target.checked); saveReview(); };
    });
    $('#letter', body).onclick = () => {
      const chosen = result.findings.filter(f => marks.get(f.id) === 'ask' && !excluded.has(f.id));
      const list = chosen.length ? chosen : result.findings.filter(f => f.level === 'high' && marks.get(f.id) !== 'false');
      const refLines = (result.references || []).filter(m => m.level === 'high').map(m => `${m.panelLabel}: appears to match ${m.figure} of “${m.title || m.doi}”${m.journal ? ` (${m.journal}${m.year ? ', ' + m.year : ''})` : ''}${m.doi ? `, doi:${m.doi}` : ''} — ${m.description}`);
      const code = result.meta?.manuscriptCode ? `${result.meta.manuscriptCode}: ` : '';
      const text = [`Subject: Query about figures — ${code}${result.meta?.title || ''}`, '', 'Dear Author(s),', '', `During the editorial screening of your manuscript, the following figure panels appear to contain duplicated or overlapping image content. Please explain each case and send the original, uncropped image files (and the full raw blots/gels where applicable) within 14 days.`, '',
        ...list.map((f, i) => `${i + 1}. ${single(f) ? f.a.label : `${f.a.label} and ${f.b.label}`}: ${KIND[f.kind].toLowerCase()} — ${f.explanation?.ask || f.description}`),
        ...refLines.map((l, i) => `${list.length + i + 1}. ${l}. Please state whether this figure was published before and cite the source with the publisher's permission, or explain the similarity.`), '',
        'If an image was re-used intentionally (for example the same control in two figures), please state this in the figure legend.', '', 'Kind regards,', `Editorial Office, ${state.app?.homeJournal?.name || 'Pakistan Journal of Pharmaceutical Sciences'}`].join('\n');
      const pre = $('#letter-text', body);
      pre.hidden = false;
      if (!list.length && !refLines.length) { pre.textContent = 'No findings selected. Mark findings as “Ask the authors” first.'; return; }
      pre.textContent = text;
      // PJPS query-letter template that fits the first finding (non-accusatory wording); [BRACKETS] are left for the editor
      api('/api/images/letters').then(({ letters }) => {
        if (!list.length) return;
        const t = letters.find(l => l.id === (list[0].assessment?.letter || 5));
        if (!t) return;
        const f0 = list[0], figs = list.map(f => single(f) ? f.a.label : `${f.a.label} and ${f.b.label}`);
        const fill = x => x.replace(/\[MANUSCRIPT_CODE\]/g, result.meta?.manuscriptCode || '[MANUSCRIPT_CODE]').replace(/\[MANUSCRIPT_TITLE\]/g, result.meta?.title || '[MANUSCRIPT_TITLE]')
          .replace(/\[FIGURE_A_LABEL\]/g, f0.a.label).replace(/\[FIGURE_B_LABEL\]/g, single(f0) ? f0.a.label : f0.b.label).replace(/\[FIGURE_LABEL\]/g, f0.a.label)
          .replace(/\[LIST_OF_FIGURES[^\]]*\]/g, figs.join(', ')).replace(/\[NUMBER[^\]]*\]/g, '14').replace(/\[JOURNAL_NAME\]/g, state.app?.homeJournal?.name || 'Pakistan Journal of Pharmaceutical Sciences');
        const more = list.length > 1 ? `\n\nOther findings to include:\n${list.slice(1).map((f, i) => `${i + 2}. ${single(f) ? f.a.label : `${f.a.label} and ${f.b.label}`}: ${KIND[f.kind].toLowerCase()}`).join('\n')}` : '';
        const refMore = refLines.length ? `\n\nFigures matching published figures:\n${refLines.map((l, i) => `${i + 1}. ${l}`).join('\n')}` : '';
        pre.textContent = `Subject: ${fill(t.subject)}\n\n${fill(t.text)}${more}${refMore}`;
      }).catch(() => {});
    };
  };
  const earlierTab = () => {
    const e = result.earlier || [], ec = result.earlierCharts || [];
    const chartsTable = ec.length ? `<div class="card"><h3>Graph / chart data matching earlier manuscripts</h3><div class="table-wrap"><table class="t"><tr><th>This manuscript</th><th>Earlier manuscript</th><th>Earlier chart</th><th class="num">Correlation</th></tr>${ec.map(x => `<tr><td>${esc(x.chart)}</td><td>${x.onPlatform ? `<strong>${esc(x.manuscriptCode || 'Report #' + x.checkId)}</strong> <span class="tag">web platform</span>` : `<a href="#/check/${x.checkId}">${esc(x.manuscriptCode || 'Report #' + x.checkId)}</a>`}<div class="muted">${esc(x.title || '')} · ${fmtDate(x.date)}</div></td><td>${esc(x.label)}</td><td class="num">${x.correlation}</td></tr>`).join('')}</table></div></div>` : '';
    const code = x => (x.onPlatform ? `<strong>${esc(x.manuscriptCode || 'Report #' + x.checkId)}</strong> <span class="tag">web platform</span>` : `<a href="#/check/${x.checkId}">${esc(x.manuscriptCode || 'Report #' + x.checkId)}</a>`);
    body.innerHTML = e.length ? `<p class="muted">Panels whose fingerprint matches a figure in an earlier PJPS manuscript (fingerprint distance: 0 = identical, smaller = closer).</p>`
      + e.filter(x => shown(x, minConf)).map((x, i) => `<div class="card finding"><div class="card-head"><h3>${i + 1}. ${esc(x.panelLabel)} matches ${esc(x.manuscriptCode || 'an earlier manuscript')}</h3><div class="row">${simBadge(x)}${confBadge(x)}${badge(x.distance <= 3 ? 'Strong' : 'Check', x.distance <= 3 ? 'bad' : 'warn')}</div></div>
        <div class="ref-meta"><b>Earlier manuscript:</b> ${code(x)} <span class="muted">· ${esc(x.title || '')} · ${fmtDate(x.date)}</span></div>
        <div class="pair">${pic(viewOf(x.panel), '', `<span class="tagline">This manuscript:</span>${esc(x.panelLabel)}`)}<figure>${x.thumb ? `<img src="${x.thumb}" alt="" style="${alignCss(x.k)}">` : '<div class="muted">no picture</div>'}<figcaption><span class="tagline">Earlier manuscript:</span>${esc(x.label || '')}${alignNote(x.k)}</figcaption></figure></div>
        <table class="facts"><tr><td>Similarity</td><td>${Number.isFinite(x.similarity) ? `<b>${x.similarity}%</b> pixel similarity of the aligned images` : 'fingerprints near-identical (no picture to compare pixel by pixel)'}</td></tr><tr><td>Fingerprint</td><td>distance ${x.distance} of 64${x.how && x.how !== 'whole' ? ` (${x.how === 'crop' ? 'a crop of the earlier figure' : 'contains the earlier figure'})` : ''}</td></tr></table></div>`).join('')
      : (ec.length ? '' : result.earlierCompared === false ? '<div class="alert">Not compared: this manuscript was analysed as a new one, without the earlier screening reports (a repeat upload is a new article). Published PJPS papers are compared under “Published &amp; reference figures”.</div>' : '<div class="alert alert-good">No figure or chart matches an earlier PJPS manuscript screened in this system.</div>');
    body.innerHTML += chartsTable;
  };
  // PJPS image databases: published PJPS papers, retracted papers, PubMed Central, reference library
  const refsTab = () => {
    const refs = result.references ? result.references.filter(m => shown(m, minConf)) : null, rc = result.referenceCharts || [];
    if (!refs) { body.innerHTML = '<div class="alert alert-info">This report was made before the PJPS image databases were added. Run the analysis again to compare the figures with published PJPS papers and papers retracted for image problems.</div>'; return; }
    const sr = result.referencesSearched;
    const searched = sr ? `<p class="muted">${sr.panels} panel(s) compared with ${sr.refs.toLocaleString()} reference panel(s): ${Object.values(sr.bySource || {}).map(x => `${esc(x.name)} — ${x.papers.toLocaleString()} papers`).join(' · ')}.</p>` : '';
    const card = (m, i) => `<div class="card finding" data-ref="${i}">
        <div class="card-head"><h3>${i + 1}. ${esc(m.panelLabel)} matches ${esc(m.sourceName)}</h3><div class="row">${simBadge(m)}${confBadge(m)}${badge(m.level === 'high' ? 'Strong' : 'Check', levelTone(m.level))}${badge(m.sourceName, m.source === 'retracted' ? 'bad' : 'info')}</div></div>
        <div class="ref-meta"><b>Source paper:</b> ${m.url ? `<a href="${esc(m.url)}" target="_blank" rel="noopener">${esc(m.title || m.doi || 'Source paper')}</a>` : esc(m.title || '—')}<span class="muted">${[m.journal, m.year, m.doi ? 'doi:' + m.doi : ''].filter(Boolean).map(x => ' · ' + esc(x)).join('')}</span>${m.doi ? ` · <a href="https://pubpeer.com/search?q=${encodeURIComponent(m.doi)}" target="_blank" rel="noopener">Check on PubPeer</a>` : ''}
          ${m.note ? `<div class="muted" style="margin-top:4px">${esc(m.note)}</div>` : ''}</div>
        <div class="pair">
          <figure>${viewOf(m.panel) ? `<img src="${viewOf(m.panel)}" alt="" data-view>` : '<div class="muted">no picture</div>'}<figcaption><span class="tagline">This manuscript:</span>${esc(m.panelLabel)}</figcaption></figure>
          <figure>${m.hasThumb || m.refThumb ? `<img src="${m.refThumb || `/api/images/refs/${m.refId}/thumb`}" alt="" data-view class="${m.source === 'retracted' ? 'figure-ref' : ''}" style="${alignCss(m.k, m.transform)}">` : `<div class="muted">No picture of the source figure is stored${m.url ? ` — <a href="${esc(m.url)}" target="_blank" rel="noopener">open the source paper</a>` : ''}</div>`}<figcaption><span class="tagline ${m.source === 'retracted' ? 'src-a' : ''}">Source paper figure:</span>${esc(m.sourceName)} — ${esc(m.figure)}${alignNote(m.k, m.transform)}</figcaption></figure>
        </div>
        <table class="facts"><tr><td>Similarity</td><td>${m.correlation !== null && m.correlation !== undefined ? `<b>${Math.round(m.correlation * 100)}%</b> pixel similarity of the aligned images` : 'fingerprints near-identical (no stored picture to compare pixel by pixel)'}</td></tr><tr><td>How it matches</td><td>${esc(m.description)}</td></tr><tr><td>Fingerprint</td><td>distance ${m.distance} of 64 (0 = identical)</td></tr>${m.transform ? `<tr><td>Transformation</td><td>${esc(transformText(m.transform))}</td></tr>` : ''}</table>
        <div class="row no-print" style="margin-top:8px"><button class="btn btn-sm" data-open>Open forensic viewer</button></div>
      </div>`;
    body.innerHTML = searched + (result.referencesError ? `<div class="alert alert-warn">The image databases could not be searched: ${esc(result.referencesError)}</div>` : '')
      + (refs.length ? refs.map(card).join('') : '<div class="alert alert-good">No panel matches a figure in the PJPS image databases.</div>')
      + (rc.length ? `<div class="card"><h3>Graph / chart data matching published or reference charts</h3><div class="table-wrap"><table class="t"><tr><th>This manuscript</th><th>Source</th><th>Paper</th><th class="num">Correlation</th></tr>${rc.map(x => `<tr><td>${esc(x.chart)}</td><td>${esc(x.sourceName)}<div class="muted">${esc(x.figure || '')}</div></td><td>${x.url ? `<a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.title || x.doi || '')}</a>` : esc(x.title || '')}<div class="muted">${esc([x.journal, x.year].filter(Boolean).join(' · '))}</div></td><td class="num">${x.correlation}</td></tr>`).join('')}</table></div></div>` : '')
      + '<p class="muted">A match with a published figure is not always misconduct: the authors may re-use their own figure with permission and a citation. Check the source paper and ask the authors when the source is not cited. A match with a retracted paper needs particular care.</p>';
    $$('[data-ref]', body).forEach(card => {
      const m = refs[+card.dataset.ref];
      const open = () => {
        const A = srcOf(m.panel);
        if (!A.src) return toast('No image available for this panel', 'error');
        openViewer({ title: `${m.panelLabel} ↔ ${m.sourceName}: ${m.figure}`, a: { src: A.src, box: A.box, label: `This manuscript: ${m.panelLabel}` }, b: m.hasThumb ? { src: `/api/images/refs/${m.refId}/thumb`, label: `${m.sourceName}: ${m.figure}` } : null, transform: m.transform });
      };
      $('[data-open]', card).onclick = open;
      $$('img[data-view]', card).forEach(img => (img.onclick = open));
    });
  };
  // 5.6 - figures from the authors' open-access papers (Europe PMC)
  const authorsTab = () => {
    const af = result.authorFigures;
    const form = `<div class="card no-print"><h3>${af ? 'Run the check again' : 'Compare with the authors\' earlier open-access papers'}</h3>
      <p class="muted">Searches Europe PMC, OpenAlex and CORE for open-access papers of the authors (by ORCID iD when given), takes their figures — from PubMed Central or from the open-access PDF — and looks for panels that also appear in this manuscript (also rotated or mirrored). It takes one to three minutes.</p>
      <div class="field"><label for="af-authors">Authors (one per line, ORCID iD after the name if known)</label><textarea id="af-authors" rows="3">${esc((result.authorLines || []).join('\n'))}</textarea></div>
      <div class="row"><button class="btn btn-sm btn-primary" id="af-run" ${result.id ? '' : 'disabled'}>Search and compare</button>${result.id ? '' : '<span class="muted">Save the report first.</span>'}</div><div id="af-progress"></div></div>`;
    if (!af) { body.innerHTML = form; wire(); return; }
    const c = af.checked;
    body.innerHTML = `<div class="card"><h3>Result</h3><p class="muted">${c.authors} author(s) searched · ${c.articles} open-access paper(s) · ${c.figures} figure(s) and ${c.panels} panel(s) compared${c.noFullText ? ` · ${c.noFullText} paper(s) without readable figures` : ''}${af.checkedAt ? ' · ' + fmtDate(af.checkedAt) : ''}</p>
      ${af.note ? `<div class="alert alert-info">${esc(af.note)}</div>` : ''}
      ${af.matches.length ? af.matches.map((m, i) => `<div class="finding" style="border-top:1px solid var(--border);padding-top:12px;margin-top:12px"><h3 style="margin:0 0 8px">${i + 1}. ${esc(m.panelLabel || '')} matches ${esc(m.figure)} of an earlier paper</h3>
        <div class="ref-meta"><b>Earlier paper:</b> <a href="${esc(m.url)}" target="_blank" rel="noopener">${esc(m.article || m.pmcid)}</a><span class="muted"> · ${esc([m.journal, m.year, m.author].filter(Boolean).join(' · '))}${m.via ? ` · via ${esc(m.via)}` : ''}</span>${m.caption ? `<div class="muted" style="margin-top:4px">${esc(m.figure)}: ${esc(m.caption)}</div>` : ''}</div>
        <div class="pair">${pic(viewOf(m.panel), '', `<span class="tagline">This manuscript:</span>${esc(m.panelLabel || '')}`)}${m.refThumb ? pic(m.refThumb, '', `<span class="tagline">Earlier paper:</span>${esc(m.figure)}`) : `<figure><div class="muted">Picture not kept with this report — <a href="${esc(m.url)}" target="_blank" rel="noopener">open the earlier paper</a></div></figure>`}</div>
        <table class="facts"><tr><td>Measured agreement</td><td>fingerprint distance ${m.distance} of 64 (0 = identical)</td></tr></table></div>`).join('') : (c.articles ? '<div class="alert alert-good">No panel of this manuscript matches a figure in the authors\' open-access papers that could be read.</div>' : '')}
      <p class="muted">Closed-access papers cannot be compared. A re-used figure is not always wrong (permitted re-use with permission, or the authors' own earlier work) - check the earlier paper and ask the authors if the source is not cited.</p></div>` + form;
    wire();
    function wire() {
      const run = $('#af-run', body);
      if (!run) return;
      run.onclick = async () => {
        const authors = $('#af-authors', body).value.split('\n').map(s => s.trim()).filter(Boolean).map(name => ({ name }));
        if (!authors.length) return toast('Enter at least one author.', 'error');
        run.disabled = true;
        try {
          const { jobId } = await api('/api/images/author-figures', { body: { authors, checkId: result.id } });
          const out = await runJob(jobId, $('#af-progress', body), 'Comparing with the authors\' open-access papers');
          result.authorFigures = out;
          result.authorLines = authors.map(a => a.name);
          if (live) await savePanelViews(result, [...live.values()]);
          $('.tab[data-tab=authors] .count', el).textContent = out.matches.length;
          authorsTab();
          toast(out.matches.length ? `${out.matches.length} matching figure(s) found` : 'No matches with the authors\' earlier figures');
        } catch (e) { toast(e.message, 'error'); run.disabled = false; }
      };
    }
  };
  const panelsTab = () => {
    body.innerHTML = `<div class="panel-grid">${(result.panels || []).map(p => `<figure class="panel-cell" data-panel="${esc(p.id)}">${p.thumb ? `<img src="${p.thumb}" alt="">` : ''}<figcaption>${esc(p.label)}<br><span class="muted">${esc(TYPE[p.type] || p.type)}${p.blank ? ' · blank/skipped' : ''}</span></figcaption></figure>`).join('')}</div>`;
    $$('.panel-cell', body).forEach(c => (c.onclick = () => { const s = srcOf(c.dataset.panel); const p = panelById.get(c.dataset.panel); if (s.src) openViewer({ title: p.label, a: { src: s.src, box: s.box, label: p.label } }); }));
  };
  const methodTab = () => {
    body.innerHTML = `<div class="card"><h3>How the figures were checked</h3><p>${esc(result.method)}</p>${result.meta?.panelsAdjusted ? `<p class="muted">The panels of ${result.meta.panelsAdjusted} figure(s) were checked and adjusted by the editor before the scan (Adjust panels).</p>` : ''}
      <h3>Figures</h3><table class="t"><tr><th>Figure</th><th>Size</th><th class="num">Panels</th></tr>${(result.images || []).map(im => `<tr><td>${esc(im.label)}</td><td>${im.width} × ${im.height}</td><td class="num">${im.panels}</td></tr>`).join('')}</table>
      ${(result.skipped || []).length ? `<h3>Not analysed</h3><ul>${result.skipped.map(x => `<li><b>${esc(x.name)}</b> — ${esc(x.reason)}</li>`).join('')}</ul>` : ''}
      <h3>Not covered</h3><p class="muted">${esc(result.vendor?.note || '')}</p></div>`;
  };
  $$('.tab', el).forEach(t => (t.onclick = () => show(t.dataset.tab)));
  // "evidence in …" under an image of Images checked: opens that tab
  $$('[data-goto]', el).forEach(a => (a.onclick = e => { e.preventDefault(); show(a.dataset.goto); $('.tabs', el)?.scrollIntoView({ behavior: 'smooth' }); }));
  const mc = $('#min-conf', el);
  if (mc) {
    mc.oninput = () => { minConf = +mc.value; $('#min-conf-v', el).textContent = `${minConf}%`; show($('.tab.active', el)?.dataset.tab || 'findings'); };
    mc.onchange = saveReview;
  }
  $$('.cat', el).forEach(b => (b.onclick = () => { catFilter = catFilter === b.dataset.cat ? null : b.dataset.cat; $$('.cat', el).forEach(x => x.classList.toggle('active', x.dataset.cat === catFilter)); show('findings'); }));
  show('findings');
  const ex = $('#export', el);
  if (ex) ex.onclick = () => download(`/api/checks/${result.id}/confidential`).catch(e => toast(e.message, 'error'));
  const exp = $('#export-pdf', el);
  if (exp) exp.onclick = () => download(`/api/checks/${result.id}/confidential?format=pdf`).catch(e => toast(e.message, 'error'));
  const exc = $('#export-csv', el);
  if (exc) exc.onclick = () => download(`/api/checks/${result.id}/confidential?format=csv`).catch(e => toast(e.message, 'error'));
  wireShare(el, result);
  decisionCard($('#decision', el), result, 'images', { getExtra: () => ({ findingMarks: result.findingMarks || [] }) });
}


// ------------------------------------------------------------------ public reference data (datasets, retracted cases, benchmark)

function renderPublicData(el) {
  el.innerHTML = '<div class="card"><h3>Public reference data</h3><p class="muted">Loading…</p></div>';
  api('/api/images/public').then(({ datasets, benchmark: b }) => {
    const rows = (b ? Object.entries(b.near_duplicate).map(([k, v]) => [`Near-duplicate: ${k}`, v.found, v.tested]) : []);
    if (b) rows.push(['Copy-move inside one image', b.copy_move.found, b.copy_move.tested]);
    el.innerHTML = `<div class="card"><h3>Public reference data</h3>
      <p class="muted">Open datasets used in image-integrity research and what is available in this portal. Links were checked in October 2026.</p>
      <div class="table-wrap"><table class="t"><tr><th>Dataset</th><th>Licence · size</th><th>In this portal</th></tr>${datasets.map(d => `<tr><td><a href="${esc(d.url)}" target="_blank" rel="noopener">${esc(d.name)}</a><div class="muted">${esc(d.use)}</div></td><td>${esc(d.license)}<div class="muted">${esc(d.scale)}</div></td><td>${d.indexed ? badge('searchable', 'good') + ' ' : ''}${esc(d.status)}<div><b>${esc(d.searchable || '')}</b></div><div class="muted">${esc(d.access)}</div></td></tr>`).join('')}</table></div>
      ${b ? `<h4 style="margin:14px 0 6px">Engine benchmark on ${b.images} pristine open-licence images (${esc(b.runAt.slice(0, 10))})</h4><p class="muted">Forgeries made from the RSIID pristine set, in the way RSIID and BINDER were built. Unrelated image pairs wrongly matched: ${b.negative.falseAlarms} of ${b.negative.tested}.</p>
      <div class="table-wrap"><table class="t"><tr><th>Test</th><th class="num">Found</th><th class="num">Rate</th></tr>${rows.map(([n, f, t]) => `<tr><td>${esc(n)}</td><td class="num">${f}/${t}</td><td class="num">${Math.round(f / t * 100)}%</td></tr>`).join('')}</table></div>` : ''}
      <h4 style="margin:14px 0 6px">Retracted papers with image problems</h4>
      <div class="row"><input id="pc-q" type="text" placeholder="Search title, journal, DOI or country" style="flex:1"><label class="row" style="gap:4px"><input type="checkbox" id="pc-oa"> open access only</label><button class="btn btn-sm" id="pc-go">Search</button></div>
      <div id="pc-out" style="margin-top:8px"></div></div>`;
    let page = 1;
    const load = () => api(`/api/images/public/cases?q=${encodeURIComponent($('#pc-q', el).value)}&oa=${$('#pc-oa', el).checked ? 1 : 0}&page=${page}`).then(r => {
      $('#pc-out', el).innerHTML = r.total ? `<div class="muted">${r.total} paper(s)</div><div class="table-wrap"><table class="t"><tr><th>Paper</th><th>Reason</th><th>Notice</th></tr>${r.cases.map(c => `<tr><td><a href="https://doi.org/${esc(c.doi)}" target="_blank" rel="noopener">${esc(c.title)}</a><div class="muted">${esc(c.journal)} · ${esc(c.country || '')} · <a href="https://pubpeer.com/search?q=${encodeURIComponent(c.doi)}" target="_blank" rel="noopener">PubPeer</a></div>${c.pmcid ? `<button class="btn btn-sm" data-pmc="${esc(c.pmcid)}">Figure captions</button><div data-fig="${esc(c.pmcid)}"></div>` : ''}</td><td>${c.reasons.map(esc).join('<br>')}</td><td>${esc(c.nature)}<div class="muted">${esc(c.date)}</div></td></tr>`).join('')}</table></div>
        <div class="row"><button class="btn btn-sm" id="pc-prev" ${page <= 1 ? 'disabled' : ''}>Previous</button><button class="btn btn-sm" id="pc-next" ${page * r.per >= r.total ? 'disabled' : ''}>Next</button></div>` : '<div class="muted">No matching papers.</div>';
      $('#pc-prev', el) && ($('#pc-prev', el).onclick = () => { page--; load(); });
      $('#pc-next', el) && ($('#pc-next', el).onclick = () => { page++; load(); });
      $$('[data-pmc]', el).forEach(btn => (btn.onclick = () => api(`/api/images/public/figures/${btn.dataset.pmc}`).then(f => {
        $(`[data-fig=${btn.dataset.pmc}]`, el).innerHTML = `<ul class="muted">${f.figures.map(g => `<li><b>${esc(g.label)}</b> ${esc(g.caption)}</li>`).join('')}</ul><a href="${esc(f.page)}" target="_blank" rel="noopener">Open the figures on PubMed Central</a>`;
      }).catch(e => toast(e.message, 'error'))));
    }).catch(e => toast(e.message, 'error'));
    $('#pc-go', el).onclick = () => { page = 1; load(); };
    $('#pc-q', el).onkeydown = e => { if (e.key === 'Enter') { page = 1; load(); } };
    load();
  }).catch(() => { el.innerHTML = ''; });
}
