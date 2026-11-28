// images/worker.js - runs the Module 5 analysis off the main thread
// The panel comparisons (every pair of panels, most of the time of a large manuscript) can be shared with helper
// workers: this worker prepares the panels, hands them to the page ({ type: 'panels' }), which starts the helpers
// ({ type: 'compare' }, one shard each); their findings come back in { type: 'cores' } and are merged in the order of
// one unsplit run, so the report is the same with or without helpers.
import * as E from './engine.js';
import * as F from './forensics.js';
import { readPanelLetter } from './letters.js';
import { laneFindings } from './lanes.js';

// "Figure 2, part 1" / "Fig. 2" -> "Fig. 2"; anything else is kept as written
const figName = label => { const m = String(label).match(/^\s*fig(?:ure)?\.?\s*(\d+|[IVX]+)/i); return m ? `Fig. ${m[1]}` : null; };

// helpers are worth starting from this many pairs of panels; the panels sent to them are kept under this many bytes
const PARALLEL_PAIRS = 30, PARALLEL_BYTES = 400e6;

/** A prepared panel without the parts only this worker needs (forensic measures, windows, caches) */
const lite = p => Object.fromEntries(Object.entries(p).filter(([k]) => !k.startsWith('_') && k !== 'forensic' && k !== 'windows'));
const bytesOf = v => (ArrayBuffer.isView(v) ? v.byteLength : v && typeof v === 'object' ? Object.values(v).reduce((s, x) => s + bytesOf(x), 0) : 0);

let waitCores = null;

self.onmessage = e => {
  const m = e.data;
  if (m.type === 'compare') return compare(m);
  if (m.type === 'cores') { if (waitCores) waitCores(m); return; }
  analyse(m).catch(err => self.postMessage({ type: 'error', message: err.message || String(err) }));
};

/** Helper: one shard of the panel comparisons */
function compare({ panels, shard, shards }) {
  try {
    self.postMessage({ type: 'core', shard, findings: E.findIssues(panels, () => {}, { shard, shards }) });
  } catch (err) {
    self.postMessage({ type: 'core', shard, error: err.message || String(err) });
  }
}

async function analyse({ images, parallel = 1 }) {
  const panels = [];
  images.forEach((im, n) => {
    const img = { width: im.width, height: im.height, data: new Uint8ClampedArray(im.data) };
    const gray = E.toGray(img);
    // panels set by the editor (Adjust panels) replace the automatic split
    const boxes = Array.isArray(im.boxes) && im.boxes.length ? im.boxes.map(b => ({ x: Math.max(0, b.x | 0), y: Math.max(0, b.y | 0), w: Math.min(b.w | 0, im.width - Math.max(0, b.x | 0)), h: Math.min(b.h | 0, im.height - Math.max(0, b.y | 0)) })) : E.splitPanels(img);
    boxes.forEach((b, i) => {
      if (b.w < 48 || b.h < 48) return;
      // panel letter read from the corner (A, B, C ...) so a finding can say "Fig. 2C vs Fig. 4A"
      let letter = null;
      if (boxes.length > 1) { try { letter = readPanelLetter(gray, b); } catch (e) { letter = null; } }
      const fig = figName(im.label);
      const label = boxes.length > 1 ? (letter ? (fig ? `${fig}${letter}` : `${im.label}, panel ${letter}`) : `${im.label}, panel ${i + 1}`) : im.label;
      const p = E.preparePanel(img, b, { id: `${im.id}-p${i + 1}`, label, letter, imageId: im.id, index: i + 1 }, gray);
      p.forensic = F.analysePanel(img, gray, b, p.type, p.blank);
      p.windows = p.blank ? [] : E.windowHashes(gray, b);
      panels.push(p);
    });
    self.postMessage({ type: 'progress', step: `Splitting and describing figures (${n + 1}/${images.length})`, progress: 10 + (n + 1) / images.length * 40 });
  });
  const used = panels.filter(p => !p.blank).length, pairs = used * (used - 1) / 2;
  let shards = 1, cores = null;
  if (parallel > 1 && pairs >= PARALLEL_PAIRS) {
    const sent = panels.map(lite), size = bytesOf(sent);
    shards = Math.max(1, Math.min(parallel, 1 + Math.floor(PARALLEL_BYTES / Math.max(1, size)), Math.ceil(pairs / PARALLEL_PAIRS)));
    if (shards > 1) {
      cores = new Promise(resolve => { waitCores = resolve; });
      self.postMessage({ type: 'panels', panels: sent, shards });
    }
  }
  const step = `Comparing ${panels.length} panels${shards > 1 ? ` (${shards} at a time)` : ''}`;
  self.postMessage({ type: 'progress', step, progress: 52 });
  const progress = p => self.postMessage({ type: 'progress', step, progress: 52 + p * 40 });
  let core;
  if (shards > 1) {
    const own = E.findIssues(panels, progress, { shard: 0, shards });
    self.postMessage({ type: 'progress', step: `${step}: waiting for the other comparisons`, progress: 92 });
    const got = await cores;
    const lists = [own];
    // a shard whose helper failed (or could not start) is compared here
    for (let s = 1; s < shards; s++) lists.push(got.lists?.[s] || E.findIssues(panels, () => {}, { shard: s, shards }));
    core = E.mergeFindings(lists);
  } else {
    core = E.findIssues(panels, progress);
  }
  self.postMessage({ type: 'progress', step: 'Checking alterations, AI-image indicators and chart data', progress: 94 });
  const prov = {};
  images.forEach(im => { if (im.provenance?.length) prov[im.id] = im.provenance; });
  const lanes = laneFindings(panels).filter(l => !core.some(c => c.a.panel === l.a.panel && c.b.panel === l.b.panel && c.kind === l.kind));
  const findings = [...core, ...lanes, ...F.forensicFindings(panels, prov, [...core, ...lanes])].sort((a, b) => (a.level === b.level ? b.score - a.score : a.level === 'high' ? -1 : 1));
  self.postMessage({
    type: 'done',
    panels: panels.map(p => ({ id: p.id, label: p.label, letter: p.letter || null, imageId: p.imageId, index: p.index, box: p.box, type: p.type, blank: p.blank, hashes: p.hashes.map(E.hashHex), windows: p.windows })),
    findings: findings.map((f, i) => ({ ...f, id: `f${i + 1}`, category: F.categoryOf(f.kind) })),
    charts: F.seriesFingerprints(panels),
    provenance: Object.keys(prov).length
  });
}
