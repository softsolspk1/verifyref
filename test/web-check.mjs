// test/web-check.mjs - which figures go to the paid external image service (public/js/images/webCheck.js): scientific
// images and diagrams only, never graphs, charts or tables. Run: node test/web-check.mjs
import assert from 'assert';
import * as E from '../public/js/images/engine.js';
import { webCheckKind, photographic } from '../public/js/images/webCheck.js';

const ok = m => console.log(`  ✓ ${m}`);
const blank = (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4).fill(255) });
const set = (im, x, y, r, g, b) => { const i = (y * im.width + x) * 4; im.data[i] = r; im.data[i + 1] = g; im.data[i + 2] = b; im.data[i + 3] = 255; };
let seed = 7;
const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const panelsOf = img => E.splitPanels(img).map(box => ({ box, type: E.classify(img, box) }));

// a drawn bar chart: axes and flat bars on white
const bars = blank(400, 300);
for (let y = 20; y < 280; y++) set(bars, 40, y, 0, 0, 0);
for (let x = 40; x < 380; x++) set(bars, x, 280, 0, 0, 0);
[[70, 120, 200, 40, 40], [160, 80, 40, 90, 200], [250, 170, 60, 170, 60]].forEach(([x0, top, r, g, b]) => { for (let x = x0; x < x0 + 60; x++) for (let y = top; y < 280; y++) set(bars, x, y, r, g, b); });
// a contour / response-surface plot: a rendered smooth colour gradient, no noise
const contour = blank(400, 300);
for (let y = 10; y < 290; y++) for (let x = 10; x < 390; x++) { const v = Math.hypot(x - 260, (y - 150) * 1.4) / 300; set(contour, x, y, Math.round(255 * Math.max(0, 1 - v)), Math.round(255 * Math.min(1, 1.6 * (1 - Math.abs(v - 0.5)))) - 30, Math.round(255 * v)); }
// a stained tissue section: pink and purple texture with photographic noise
const tissue = blank(400, 300);
for (let y = 0; y < 300; y++) for (let x = 0; x < 400; x++) {
  const nucleus = Math.sin(x / 7) * Math.sin(y / 9) > 0.6;
  const n = (rnd() - 0.5) * 24;
  set(tissue, x, y, (nucleus ? 110 : 225) + n, (nucleus ? 60 : 150) + n, (nucleus ? 160 : 190) + n);
}

for (const [name, img] of [['bar chart', bars], ['contour plot', contour]]) {
  const r = webCheckKind(img, panelsOf(img), '');
  assert.strictEqual(r.send, false, `${name} not sent (${r.why})`);
  assert.ok(!panelsOf(img).some(p => photographic(img, p.box, p.type)), `${name}: no photographic panel`);
}
ok('graphs not sent: drawn bar chart, rendered contour plot');
const t = webCheckKind(tissue, panelsOf(tissue), '');
assert.ok(t.send && t.kind === 'image', `tissue section sent (${t.why})`);
ok('histology-like picture sent (photographic noise), without a caption');

// captions: diagrams and named images are sent; tables and graphs are not; "mean ± SEM" is not a microscope
const cap = c => webCheckKind(bars, panelsOf(bars), c);
assert.ok(cap('Figure 1. Experimental design of the study.').send, 'experimental design');
assert.ok(cap('Fig. 1: Research flowchart.').send, 'flowchart');
assert.ok(cap('A graphical representation of the current study').send, 'graphical abstract');
assert.ok(cap('Fig. 3: Proposed mechanism and pathophysiology of hepatotoxicity').send, 'mechanism / pathophysiology');
assert.strictEqual(cap('Fig. 10: (A) Western blot images; (B) quantification').kind, 'image', 'western blot');
assert.ok(cap('Fig. 2: Effect on cell invasion (magnification 200×)').send, 'magnification');
assert.strictEqual(cap('Table 2. Histopathological scores of the liver').send, false, 'a table caption is never sent');
assert.strictEqual(cap('Figure 3. Effect on SOD and GPx. n = 6, Mean ± SEM; *p<0.05').send, false, 'mean ± SEM is not SEM imaging');
assert.strictEqual(cap('Fig. 7g-12l. Response surface and contour plots showing the interactive effects').send, false, 'response surface plots');
assert.strictEqual(cap('Fig. 1: FTIR spectra of CS/PT-based hydrogels').send, false, 'FTIR spectra');
assert.strictEqual(cap('Fig. 4: Gel fraction (%) of hydrogels').send, false, 'gel fraction is a graph');
ok('captions: diagrams, blots and micrographs sent; tables, plots, spectra and "mean ± SEM" not');
console.log('web check test passed');
