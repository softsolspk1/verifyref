// images-zoom-range.mjs - Module 5 close-ups and crops are described with the magnification of the figure itself, not of
// the reduced analysis copies: the copies of two panels are reduced by different amounts, so a 1.5x close-up was reported
// as 1.9x and a 2x crop as "resized x2.48" until 30 Nov 2026. A view of another field of the same kind is not reported.
// Offline, synthetic pictures.
import assert from 'assert';
import * as E from '../public/js/images/engine.js';

let seed = 5;
const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const FW = 1600, FH = 1200;
// a stained "tissue" field with structure at every scale, drawn once
function field(n, fieldSeed) {
  seed = fieldSeed;
  const data = new Float32Array(FW * FH * 3), ink = new Float32Array(FW * FH), pink = new Float32Array(FW * FH);
  for (let i = 0; i < n; i++) {
    const cx = rnd() * FW, cy = rnd() * FH, r = 3 + rnd() ** 2 * 32, a = 0.4 + rnd() * 0.8, dst = rnd() < 0.6 ? ink : pink;
    for (let y = Math.max(0, Math.floor(cy - 3 * r)); y < Math.min(FH, cy + 3 * r); y++) for (let x = Math.max(0, Math.floor(cx - 3 * r)); x < Math.min(FW, cx + 3 * r); x++) dst[y * FW + x] += a * Math.exp(-((x - cx) ** 2 + (y - cy) ** 2) / (2 * r * r));
  }
  for (let i = 0; i < FW * FH; i++) { const k = Math.min(1, ink[i]), p = Math.min(1, pink[i]); data[i * 3] = 235 - 40 * p - 150 * k; data[i * 3 + 1] = 238 - 130 * p - 190 * k; data[i * 3 + 2] = 232 - 60 * p - 90 * k; }
  return data;
}
// a w x h photograph of the field area from (u0, v0), span field widths wide, with its own camera noise
function shoot(f, u0, v0, span, w, h, noiseSeed) {
  seed = noiseSeed;
  const data = new Uint8ClampedArray(w * h * 4), k = span * FW / w;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let r = 0, g = 0, b = 0;
    for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) {
      const o = (Math.min(FH - 1, Math.floor(v0 * FW + (y + (j + 0.5) / 3) * k)) * FW + Math.min(FW - 1, Math.floor(u0 * FW + (x + (i + 0.5) / 3) * k))) * 3;
      r += f[o]; g += f[o + 1]; b += f[o + 2];
    }
    const n = (rnd() - 0.5) * 14, o = (y * w + x) * 4;
    data[o] = r / 9 + n; data[o + 1] = g / 9 + n; data[o + 2] = b / 9 + n; data[o + 3] = 255;
  }
  return { width: w, height: h, data };
}
const panel = (img, id) => E.preparePanel(img, { x: 0, y: 0, w: img.width, h: img.height }, { id, label: id, imageId: id, index: 1 }, E.toGray(img));
const t0 = Date.now();
const F = field(3500, 77), G = field(3500, 999);
// the wider panel: field u 0 - 0.9 at 450 px (reduced for the analysis to a smaller copy than the close-ups)
const wide = panel(shoot(F, 0, 0, 0.9, 450, 325, 1), 'W');
for (const z of [1.5, 2]) {
  const span = 0.9 / z * (300 / 450);
  const close = panel(shoot(F, 0.2, 0.15, span, 300, 220, 7 + z), 'C');
  // reported as a close-up, or as a crop when the crop check matches it first; either way with the real magnification
  const f = E.findIssues([wide, close]).find(x => x.code === 'zoom' || x.code === 'crop');
  assert.ok(f, `the ${z}x close-up is reported`);
  const m = Math.round(Math.max(f.transform.scale, 1 / f.transform.scale) * 100) / 100;
  assert.ok(Math.abs(m - z) / z < 0.15, `reported as ${m}x, the figure's own magnification ${z}x`);
  console.log(`  ok - a ${z}x close-up is reported (${f.code}, ${f.level}) as ${m}x: ${f.description.slice(0, 90)}`);
  const other = panel(shoot(G, 0.2, 0.15, span, 300, 220, 3 + z), 'U');
  const none = E.findIssues([wide, other]).filter(x => x.kind !== 'clone');
  assert.strictEqual(none.length, 0, `a ${z}x view of another field is not reported: ${none.map(x => x.description).join(' / ')}`);
  console.log(`  ok - a ${z}x view of another field of the same kind is not reported`);
}
console.log(`images-zoom-range: all passed (${Math.round((Date.now() - t0) / 1000)} s)`);
