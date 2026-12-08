// test/forensics.mjs - alteration, AI-image and chart-duplication checks on synthetic images.
// Run: node test/forensics.mjs
import assert from 'assert';
import * as E from '../public/js/images/engine.js';
import * as F from '../public/js/images/forensics.js';

let seed = 7;
const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const gauss = () => Math.sqrt(-2 * Math.log(Math.max(1e-9, rnd()))) * Math.cos(2 * Math.PI * rnd());

/** Photo-like image: soft blobs + camera noise that grows with brightness (shot noise) */
function photo(w, h, { noise = 1, blobs = 60 } = {}) {
  const f = new Float32Array(w * h);
  for (let b = 0; b < blobs; b++) {
    const cx = rnd() * w, cy = rnd() * h, r = 6 + rnd() * 16, a = 40 + rnd() * 150;
    for (let y = Math.max(0, Math.floor(cy - 3 * r)); y < Math.min(h, cy + 3 * r); y++)
      for (let x = Math.max(0, Math.floor(cx - 3 * r)); x < Math.min(w, cx + 3 * r); x++) f[y * w + x] += a * Math.exp(-((x - cx) ** 2 + (y - cy) ** 2) / (2 * r * r));
  }
  const d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const base = 40 + f[i] * 0.6;
    const v = base + gauss() * noise * (1 + base / 80);
    d[i * 4] = v * 0.9; d[i * 4 + 1] = v; d[i * 4 + 2] = v * 0.8; d[i * 4 + 3] = 255;
  }
  return { width: w, height: h, data: d };
}

function analyse(img, id = 'p') {
  const gray = E.toGray(img);
  const box = { x: 0, y: 0, w: img.width, h: img.height };
  const p = E.preparePanel(img, box, { id, label: id, imageId: id }, gray);
  p.forensic = F.analysePanel(img, gray, box, p.type, p.blank);
  return p;
}

// ---- a) alteration: a smooth, noise-free patch pasted into a noisy photo
const base = photo(320, 320, { noise: 4 });
const edited = { width: 320, height: 320, data: base.data.slice() };
for (let y = 100; y < 200; y++) for (let x = 120; x < 240; x++) { const i = (y * 320 + x) * 4; const v = 130; edited.data[i] = v * 0.9; edited.data[i + 1] = v; edited.data[i + 2] = v * 0.8; }
const pe = analyse(edited);
console.log('edited photo:', pe.type, pe.forensic.alterations.map(a => `${a.code}:${a.level}`).join(' ') || 'none');
assert.ok(pe.forensic.alterations.some(a => a.code === 'smooth' || a.code === 'noise'), 'smooth patch found');
const pc = analyse(base);
console.log('clean photo:', pc.forensic.alterations.map(a => a.code).join(' ') || 'none', '| AI hints:', pc.forensic.aiHints.map(h => h.code).join(' ') || 'none');
assert.strictEqual(pc.forensic.alterations.filter(a => a.code === 'noise' || a.code === 'smooth').length, 0, 'clean photo: no noise findings');

// ---- a) blot with two lanes joined at a step in the background
const blot = { width: 300, height: 120, data: new Uint8ClampedArray(300 * 120 * 4) };
for (let y = 0; y < 120; y++) for (let x = 0; x < 300; x++) {
  let v = x < 150 ? 215 : 170;
  const band = Math.exp(-((y - 60) ** 2) / 60) * 110 * (x % 75 > 15 && x % 75 < 60 ? 1 : 0);
  v = v - band + gauss() * 2;
  const i = (y * 300 + x) * 4; blot.data[i] = blot.data[i + 1] = blot.data[i + 2] = v; blot.data[i + 3] = 255;
}
const pb = analyse(blot);
console.log('blot:', pb.type, pb.forensic.alterations.map(a => `${a.code}`).join(' ') || 'none');
// the trained join model (images/models.js) replaces the hand-set rule; either way the join at x = 150 is found
assert.ok(pb.forensic.alterations.some(a => (a.code === 'splice-edge' || a.code === 'splice-model') && a.box.x <= 150 && a.box.x + a.box.w >= 150), 'lane splice found at the join');

// ---- c) AI: provenance markers in the file
const png = new TextEncoder().encode('\x89PNG\r\n\x1a\n....tEXtparameters\0a lab photo of cells Steps: 30, Sampler: Euler a, CFG scale: 7, Seed: 123');
const prov = F.scanProvenance(png);
console.log('provenance:', prov.map(p => p.marker).join(' | '));
assert.ok(prov.length >= 1, 'generation parameters found');
assert.strictEqual(F.scanProvenance(new TextEncoder().encode('\xff\xd8\xff\xe1Exif\0\0Canon EOS 5D')).length, 0, 'camera file: no marker');
const fakeAi = analyse(photo(256, 256, { noise: 0 }), 'ai1');
console.log('noise-free image hints:', fakeAi.forensic.aiHints.map(h => h.code).join(' ') || 'none');
assert.ok(fakeAi.forensic.aiHints.some(h => h.code === 'noise-free'), 'noise-free image hint');
const f1 = F.forensicFindings([fakeAi], { ai1: prov });
assert.ok(f1.some(f => f.kind === 'ai' && f.level === 'high'), 'provenance gives a strong AI finding');
const f2 = F.forensicFindings([analyse(photo(256, 256, { noise: 3 }), 'real')], {});
assert.ok(!f2.some(f => f.kind === 'ai'), 'noisy real-like photo: no AI finding');

// ---- d) charts
function chart(values, { colors = [[40, 90, 200]], scale = 1, bg = 255, order = 1, w = 360, h = 260 } = {}) {
  const d = new Uint8ClampedArray(w * h * 4).fill(bg);
  for (let i = 3; i < d.length; i += 4) d[i] = 255;
  const set = (x, y, c) => { const i = (y * w + x) * 4; d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; };
  for (let y = 20; y < 230; y++) set(40, y, [0, 0, 0]);               // y axis
  for (let x = 40; x < 330; x++) set(x, 230, [0, 0, 0]);              // x axis
  const vs = order > 0 ? values : [...values].reverse();
  vs.forEach((v, k) => { const x0 = 60 + k * (260 / vs.length), bw = 260 / vs.length - 14; const hgt = Math.round(v * scale); const c = colors[k % colors.length]; for (let x = x0; x < x0 + bw; x++) for (let y = 230 - hgt; y < 230; y++) set(Math.round(x), y, c); });
  return { width: w, height: h, data: d };
}
const vals = [60, 110, 85, 150, 120, 175];
const cA = analyse(chart(vals), 'c1'), cB = analyse(chart(vals, { colors: [[210, 50, 50]], scale: 1.1 }), 'c2'), cC = analyse(chart([50, 140, 70, 160, 40, 100]), 'c3');
console.log('chart types:', cA.type, cB.type, cC.type, '| series:', cA.forensic.series.map(s => `${s.kind}[${s.n}]`).join(','));
assert.strictEqual(cA.forensic.series[0]?.n, 6, 'six bars read');
const cf = F.forensicFindings([cA, cB, cC], {});
console.log('chart findings:', cf.map(f => `${f.a.panel}~${f.b.panel} ${f.level}`).join('; '));
assert.ok(cf.some(f => f.kind === 'chart' && [f.a.panel, f.b.panel].sort().join() === 'c1,c2'), 're-coloured, re-scaled chart found');
assert.ok(!cf.some(f => f.kind === 'chart' && [f.a.panel, f.b.panel].includes('c3')), 'different data: no chart finding');
const cR = analyse(chart(vals, { order: -1, colors: [[30, 160, 60]] }), 'c4');
assert.ok(F.forensicFindings([cA, cR], {}).some(f => f.kind === 'chart'), 'reversed order found');

// Report 407: GraphPad-style charts (one colour per group, error bars with caps, nested significance brackets, "###" marks
// and tick labels) and line charts with black square markers and a legend. The brackets' legs and top lines and the
// markers were read as 6 "bars", and the dark text as "curves": four false chart findings and 30 database matches
const GROUPS = [[0, 100, 0], [0, 0, 0], [255, 0, 0], [120, 0, 160], [255, 160, 60], [190, 100, 30]];
function canvas(w, h) { const d = new Uint8ClampedArray(w * h * 4).fill(255); return { width: w, height: h, data: d, set(x, y, c) { if (x < 0 || y < 0 || x >= w || y >= h) return; const i = (y * w + x) * 4; d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; }, rect(x0, y0, x1, y1, c) { for (let x = Math.round(x0); x < Math.round(x1); x++) for (let y = Math.round(y0); y < Math.round(y1); y++) this.set(x, y, c); } }; }
function axes(cv, w, h) {
  cv.rect(48, 20, 50, h - 40, [0, 0, 0]); cv.rect(48, h - 40, w - 10, h - 38, [0, 0, 0]);
  for (let k = 0; k < 4; k++) { const y = 20 + k * (h - 60) / 3; cv.rect(42, y, 48, y + 2, [0, 0, 0]); cv.rect(28, y - 5, 38, y + 5, [0, 0, 0]); } // ticks + tick numbers
  for (let x = 60; x < w - 20; x += 7) cv.rect(x, h - 25, x + 4, h - 15, [0, 0, 0]);                                                  // x-axis text
}
function prismBars(values, { scale = 1, brackets = [[2, 3], [2, 5]], err = 0.12 } = {}) {
  const w = 420, h = 340, cv = canvas(w, h), base = h - 40, bw = 36;
  axes(cv, w, h);
  const xs = values.map((_, k) => 70 + k * 56);
  values.forEach((v, k) => {
    const top = base - v * scale, x = xs[k], e = v * scale * err;
    cv.rect(x, top, x + bw, base, GROUPS[k]);
    cv.rect(x + bw / 2 - 1, top - e, x + bw / 2 + 1, top, GROUPS[k]);                  // error bar
    cv.rect(x + bw / 2 - 7, top - e - 2, x + bw / 2 + 7, top - e, GROUPS[k]);          // cap
    cv.rect(x + 8, top - e - 16, x + 28, top - e - 6, k === 1 ? [0, 0, 0] : GROUPS[k]); // "***" / "###"
  });
  brackets.forEach(([a, b], i) => {                                                     // significance brackets, nested
    const y = 28 + i * 18, xa = xs[a] + bw / 2, xb = xs[b] + bw / 2;
    cv.rect(xa - 1, y, xa + 2, y + 14 + i * 6, [0, 0, 0]); cv.rect(xb - 1, y, xb + 2, y + 14 + i * 10, [0, 0, 0]); cv.rect(xa - 1, y, xb + 2, y + 3, [0, 0, 0]);
    cv.rect((xa + xb) / 2 - 8, y - 12, (xa + xb) / 2 + 8, y - 3, [0, 0, 0]);
  });
  return cv;
}
function prismLines(curves) {
  const w = 420, h = 260, cv = canvas(w, h), base = h - 40;
  axes(cv, w, h);
  const xs = [60, 120, 180, 240, 300];
  curves.forEach((ys, k) => {
    const c = GROUPS[k];
    for (let i = 0; i < 4; i++) for (let t = 0; t <= 60; t++) { const x = xs[i] + t, y = base - (ys[i] + (ys[i + 1] - ys[i]) * t / 60); cv.rect(x, y - 1, x + 1, y + 1, c); }
    ys.forEach((y, i) => cv.rect(xs[i] - 5, base - y - 5, xs[i] + 5, base - y + 5, c)); // markers (squares)
    cv.rect(380, 30 + k * 16, 390, 40 + k * 16, c);                                       // legend marker
  });
  return cv;
}
{
  const read = cv => analyse(cv, 'x').forensic.series;
  const a = prismBars([20, 80, 28, 62, 52, 30], { scale: 3 });
  const sa = read(a).filter(s => s.kind === 'bars');
  console.log('GraphPad bars:', read(a).map(s => `${s.kind}[${s.n}]${s.kind === 'bars' ? ' ' + s.values.join('/') : ''}`).join(', '));
  assert.ok(sa.length === 1 && sa[0].n === 6, 'one-colour-per-group bars read as one series of 6 bars');
  assert.ok(F.pearson(sa[0].values, [20, 80, 28, 62, 52, 30]) > 0.999, 'their heights read');
  assert.ok(!read(a).some(s => s.kind === 'line'), 'no curve read from a bar chart');
  // the same brackets over different data (report 407: Fig. 4 panel 4 vs Fig. 5 panel 1)
  const P = [
    analyse(prismBars([20, 80, 28, 62, 52, 30], { scale: 3 }), 'b1'),
    analyse(prismBars([95, 15, 120, 62, 85, 112], { scale: 2 }), 'b2'),
    analyse(prismBars([40, 90, 50, 30, 60, 70], { scale: 2.5, brackets: [[2, 3], [2, 5], [1, 4]] }), 'b3'),
    analyse(prismLines([[10, 12, 9, 8, 11], [10, 60, 75, 95, 140], [12, 45, 35, 25, 18], [11, 42, 38, 36, 22], [12, 44, 40, 38, 25], [11, 43, 30, 22, 20]]), 'l1'),
    analyse(prismLines([[30, 35, 33, 31, 30], [70, 115, 120, 130, 135], [60, 75, 70, 60, 50], [65, 80, 82, 80, 78], [62, 78, 76, 72, 70], [64, 76, 70, 66, 62]]), 'l2')
  ];
  for (const p of P.slice(3)) assert.ok(!p.forensic.series.some(s => s.kind === 'bars'), 'line-chart markers are not bars');
  const ff = F.forensicFindings(P, {}).filter(f => f.kind === 'chart');
  console.log('GraphPad charts, different data:', ff.map(f => `${f.a.panel}~${f.b.panel} ${f.description}`).join('; ') || 'none');
  assert.strictEqual(ff.length, 0, 'different data in charts of one layout: no chart finding');
  // the same data re-plotted at another scale is still found
  const dup = F.forensicFindings([analyse(prismBars([20, 80, 28, 62, 52, 30], { scale: 3 }), 'd1'), analyse(prismBars([20, 80, 28, 62, 52, 30], { scale: 2.2, brackets: [[1, 4]] }), 'd2')], {}).filter(f => f.kind === 'chart');
  assert.ok(dup.length >= 1, 're-scaled GraphPad chart with the same data found');
  // the image databases and earlier manuscripts use the stricter rule (src/imageRefs.js sameSeries) on the stored fingerprints:
  // a re-plotted copy is still found there, a different chart of the same layout is not
  const { createRequire } = await import('module');
  const REFS = createRequire(import.meta.url)('../src/imageRefs.js');
  const fp = (cv, id) => REFS.cleanSeries(F.seriesFingerprints([{ label: id, forensic: analyse(cv, id).forensic }]));
  const same = (A, B) => A.some(a => B.some(b => REFS.sameSeries(a, b)));
  const orig = fp(prismBars([20, 80, 28, 62, 52, 30], { scale: 3 }), 'o');
  assert.ok(same(orig, fp(prismBars([20, 80, 28, 62, 52, 30], { scale: 2.2, brackets: [[1, 4]] }), 'r')), 'database: re-plotted bar chart found');
  assert.ok(!same(orig, fp(prismBars([24, 80, 30, 58, 55, 30], { scale: 3 }), 'n')), 'database: similar but different bar data not matched');
  // curves: a copied line chart brings all its curves, so a curve counts with a second curve of the same chart matching
  // the same source chart (REFS.confirmChartHits)
  const hitsOf = (A, B) => REFS.confirmChartHits(A.flatMap(a => B.map(b => ({ chart: a.label, source: 'S', kind: a.kind, correlation: REFS.sameSeries(a, b) }))).filter(h => h.correlation));
  const curves = [[20, 70, 50, 30, 25], [10, 60, 75, 95, 140], [12, 45, 35, 25, 18], [15, 90, 120, 60, 40]];
  const lo = fp(prismLines(curves), 'lo');
  assert.ok(lo.filter(s => s.kind === 'line').length >= 2, 'coloured curves read');
  assert.ok(hitsOf(lo, fp(prismLines(curves.map(c => c.map(y => y * 0.8))), 'lr')).length >= 2, 'database: re-scaled line chart found');
  assert.strictEqual(hitsOf(lo, fp(prismLines([[30, 35, 33, 31, 30], [70, 115, 120, 130, 135], [60, 75, 70, 60, 50], [40, 60, 90, 100, 95]]), 'lx')).length, 0, 'database: other curves not matched');
}

// Report 217: four micrographs on a flat grey slide canvas are separate panels, and the plain canvas between them is not an
// "unnaturally smooth" area; "smoother noise" and "smooth" read one noise grid, so together they are not a strong finding
{
  const W2 = 600, H2 = 400, d2 = new Uint8ClampedArray(W2 * H2 * 4);
  let sd = 7; const rn = () => { sd = (sd * 1103515245 + 12345) & 0x7fffffff; return sd / 0x7fffffff; };
  for (let y = 0; y < H2; y++) for (let x = 0; x < W2; x++) {
    const j = (y * W2 + x) * 4, inPanel = (x % 300 >= 12 && x % 300 < 288) && (y % 200 >= 12 && y % 200 < 170);
    const v = inPanel ? [200 + 40 * Math.sin(x / 5) * Math.cos(y / 7) + 30 * (rn() - 0.5), 120 + 50 * (rn() - 0.5), 150] : [216, 215, 209];
    d2[j] = v[0]; d2[j + 1] = v[1]; d2[j + 2] = v[2]; d2[j + 3] = 255;
  }
  const slide = { width: W2, height: H2, data: d2 };
  const boxes = E.splitPanels(slide);
  assert.strictEqual(boxes.length, 4, `grey slide canvas: four panels (got ${boxes.length})`);
  const gray = E.toGray(slide);
  const alt = boxes.flatMap(b => F.analysePanel(slide, gray, b, 'photo', false).alterations);
  assert.ok(!alt.some(a => a.code === 'smooth'), 'the canvas between panels is not a smooth (retouched) area');
}

console.log('forensics test: all assertions passed');
