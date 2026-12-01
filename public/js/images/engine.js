// images/engine.js - Module 5 image forensics, pure JavaScript (runs in a Web Worker and in Node for tests).
// Input images are { id, label, width, height, data: Uint8ClampedArray RGBA }.
//   1. Split multi-panel figures into panels (white / uniform gutters, recursive XY-cut)
//   2. Guess the figure type (Western blot / gel, microscopy, histology, chart, photo)
//   3. Whole-panel duplicates: perceptual hash (DCT) in 8 orientations (0/90/180/270°, mirrored) + correlation check
//   4. Partial duplicates (cropped, resized, rotated, flipped, partly overlapping): ORB keypoints + RANSAC similarity
//   5. Cloned areas inside one panel: ORB self-matching and DCT block matching (copy-move)
// Results are findings for the editor to check, never verdicts.
import { predict, vector } from './gbdt.js';
import { CLONE_MODEL } from './models.js';

// ------------------------------------------------------------------ basic image operations

export function toGray(img) {
  const { width: w, height: h, data } = img;
  const g = new Float32Array(w * h);
  for (let i = 0, j = 0; i < g.length; i++, j += 4) g[i] = 0.299 * data[j] + 0.587 * data[j + 1] + 0.114 * data[j + 2];
  return { w, h, g };
}

/** Area-average resize of a grayscale image (crop box optional) */
export function resizeGray(src, nw, nh, box = { x: 0, y: 0, w: src.w, h: src.h }) {
  nw = Math.max(1, Math.round(nw)); nh = Math.max(1, Math.round(nh));
  const out = new Float32Array(nw * nh);
  const sx = box.w / nw, sy = box.h / nh;
  for (let y = 0; y < nh; y++) {
    const y0 = box.y + y * sy, y1 = y0 + sy;
    for (let x = 0; x < nw; x++) {
      const x0 = box.x + x * sx, x1 = x0 + sx;
      let sum = 0, area = 0;
      for (let yy = Math.floor(y0); yy < Math.ceil(y1); yy++) {
        if (yy < 0 || yy >= src.h) continue;
        const wy = Math.min(yy + 1, y1) - Math.max(yy, y0);
        for (let xx = Math.floor(x0); xx < Math.ceil(x1); xx++) {
          if (xx < 0 || xx >= src.w) continue;
          const wx = Math.min(xx + 1, x1) - Math.max(xx, x0);
          const a = wx * wy;
          sum += src.g[yy * src.w + xx] * a;
          area += a;
        }
      }
      out[y * nw + x] = area ? sum / area : 0;
    }
  }
  return { w: nw, h: nh, g: out };
}

/** Same for RGBA (used for splitting and classification on a reduced copy) */
export function resizeRGBA(img, nw, nh, box = { x: 0, y: 0, w: img.width, h: img.height }) {
  nw = Math.max(1, Math.round(nw)); nh = Math.max(1, Math.round(nh));
  const out = new Uint8ClampedArray(nw * nh * 4);
  const sx = box.w / nw, sy = box.h / nh;
  for (let y = 0; y < nh; y++) {
    for (let x = 0; x < nw; x++) {
      // sample a small grid inside the source cell (fast approximation of area averaging)
      let r = 0, g = 0, b = 0, n = 0;
      for (let k = 0; k < 2; k++) for (let l = 0; l < 2; l++) {
        const xx = Math.min(img.width - 1, Math.floor(box.x + (x + (l + 0.5) / 2) * sx));
        const yy = Math.min(img.height - 1, Math.floor(box.y + (y + (k + 0.5) / 2) * sy));
        const j = (yy * img.width + xx) * 4;
        r += img.data[j]; g += img.data[j + 1]; b += img.data[j + 2]; n++;
      }
      const o = (y * nw + x) * 4;
      out[o] = r / n; out[o + 1] = g / n; out[o + 2] = b / n; out[o + 3] = 255;
    }
  }
  return { width: nw, height: nh, data: out };
}

function blur(src, sigma) {
  const r = Math.max(1, Math.ceil(sigma * 2.5));
  const k = new Float32Array(2 * r + 1);
  let s = 0;
  for (let i = -r; i <= r; i++) { k[i + r] = Math.exp(-(i * i) / (2 * sigma * sigma)); s += k[i + r]; }
  for (let i = 0; i < k.length; i++) k[i] /= s;
  const { w, h, g } = src;
  const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let a = 0;
    for (let i = -r; i <= r; i++) a += g[y * w + Math.min(w - 1, Math.max(0, x + i))] * k[i + r];
    tmp[y * w + x] = a;
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let a = 0;
    for (let i = -r; i <= r; i++) a += tmp[Math.min(h - 1, Math.max(0, y + i)) * w + x] * k[i + r];
    out[y * w + x] = a;
  }
  return { w, h, g: out };
}

function flipH(src) {
  const { w, h, g } = src;
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[y * w + x] = g[y * w + (w - 1 - x)];
  return { w, h, g: out };
}

/** 8 orientations of a square grayscale array: k*90° rotation, optionally mirrored */
export function orient(src, k, mirror) {
  const { w, h, g } = src; // square
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let sx = mirror ? w - 1 - x : x, sy = y;
    let tx = sx, ty = sy;
    for (let i = 0; i < k; i++) { const nx = w - 1 - ty; ty = tx; tx = nx; }
    out[ty * w + tx] = g[y * w + x];
  }
  return { w, h, g: out };
}

function stats(arr) {
  let s = 0, s2 = 0;
  for (const v of arr) { s += v; s2 += v * v; }
  const m = s / arr.length;
  return { mean: m, std: Math.sqrt(Math.max(0, s2 / arr.length - m * m)) };
}

// ------------------------------------------------------------------ panel splitting

function background(img) {
  // Dominant border colour (most figures: white; some: black)
  const { width: w, height: h, data } = img;
  const counts = new Map();
  const add = (x, y) => { const j = (y * w + x) * 4; const k = `${data[j] >> 4},${data[j + 1] >> 4},${data[j + 2] >> 4}`; counts.set(k, (counts.get(k) || 0) + 1); };
  for (let x = 0; x < w; x++) { add(x, 0); add(x, h - 1); }
  for (let y = 0; y < h; y++) { add(0, y); add(w - 1, y); }
  const [best] = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  const [r, g, b] = best[0].split(',').map(v => (parseInt(v, 10) << 4) + 8);
  // A mid-grey border is the picture itself (blots and photos reaching the edge), not a margin - unless it is a drawn canvas:
  // one light colour over most of the border with no pixel noise (a slide's grey background between micrographs, report 217)
  const lum = (r + g + b) / 3;
  if (lum > 30 && lum < 232) {
    if (lum >= 170 && best[1] >= (w + h) * 2 * 0.45) {
      let n = 0, s2 = 0;
      const sum = [0, 0, 0];
      const take = (x, y) => {
        const j = (y * w + x) * 4;
        if (`${data[j] >> 4},${data[j + 1] >> 4},${data[j + 2] >> 4}` !== best[0]) return;
        n++; sum[0] += data[j]; sum[1] += data[j + 1]; sum[2] += data[j + 2];
        const v = (data[j] + data[j + 1] + data[j + 2]) / 3; s2 += v * v;
      };
      for (let x = 0; x < w; x++) { take(x, 0); take(x, h - 1); }
      for (let y = 0; y < h; y++) { take(0, y); take(w - 1, y); }
      const m = (sum[0] + sum[1] + sum[2]) / 3 / n;
      if (Math.sqrt(Math.max(0, s2 / n - m * m)) < 1.5) return { r: Math.round(sum[0] / n), g: Math.round(sum[1] / n), b: Math.round(sum[2] / n) };
    }
    return { r: 255, g: 255, b: 255 };
  }
  return { r, g, b };
}

function bgMask(img, bg) {
  const { width: w, height: h, data } = img;
  const m = new Uint8Array(w * h);
  for (let i = 0, j = 0; i < m.length; i++, j += 4) {
    const white = data[j] > 232 && data[j + 1] > 232 && data[j + 2] > 232;
    const near = Math.abs(data[j] - bg.r) < 18 && Math.abs(data[j + 1] - bg.g) < 18 && Math.abs(data[j + 2] - bg.b) < 18;
    m[i] = white || near ? 1 : 0;
  }
  return m;
}

/** Spans along the cut axis covered by a long straight ink line across them (a chart axis, the edge of a photo): never cut inside */
function protectedSpans(mask, w, box, horizontal) {
  const along = horizontal ? box.h : box.w, across = horizontal ? box.w : box.h;
  const minRun = Math.max(60, Math.round(along * 0.2));
  const spans = [];
  for (let k = 0; k < across; k++) {
    let run = 0, start = 0;
    for (let i = 0; i <= along; i++) {
      const x = horizontal ? box.x + k : box.x + i, y = horizontal ? box.y + i : box.y + k;
      const ink = i < along && !mask[y * w + x];
      if (ink) { if (!run) start = i; run++; } else { if (run >= minRun) spans.push([start + 2, start + run - 2]); run = 0; }
    }
  }
  return spans;
}

function gutters(mask, w, box, horizontal) {
  // horizontal=true: find gutter rows inside box
  const len = horizontal ? box.h : box.w;
  const span = horizontal ? box.w : box.h;
  const prof = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    let c = 0;
    for (let j = 0; j < span; j++) {
      const x = horizontal ? box.x + j : box.x + i, y = horizontal ? box.y + i : box.y + j;
      c += mask[y * w + x];
    }
    prof[i] = c / span;
  }
  const runs = [];
  let start = -1;
  const minRun = Math.max(2, Math.round(len * 0.008));
  const spans = protectedSpans(mask, w, box, horizontal);
  const covered = (a, b) => spans.some(([s0, s1]) => a >= s0 && b <= s1);
  for (let i = 0; i <= len; i++) {
    const g = i < len && prof[i] >= 0.985;
    if (g && start < 0) start = i;
    if (!g && start >= 0) { if (i - start >= minRun && !covered(start, i)) runs.push([start, i]); start = -1; }
  }
  // Cut positions between content blocks (ignore margins)
  const cuts = [];
  let last = 0;
  for (const [a, b] of runs) {
    if (a <= 0 || b >= len) continue;
    cuts.push([last, a]); last = b;
  }
  cuts.push([last, len]);
  return cuts.filter(([a, b]) => b - a > 0);
}

function contentFraction(mask, w, box) {
  let c = 0;
  for (let y = box.y; y < box.y + box.h; y++) for (let x = box.x; x < box.x + box.w; x++) c += 1 - mask[y * w + x];
  return c / (box.w * box.h);
}

/** A chart: mostly background with a long horizontal and a long vertical line (axes) - its bars must not be cut apart */
function isChart(mask, w, box) {
  if (box.w < 90 || box.h < 70 || contentFraction(mask, w, box) > 0.45) return false;
  let hAxis = false, vAxis = false;
  for (let y = box.y; y < box.y + box.h && !hAxis; y++) { let c = 0; for (let x = box.x; x < box.x + box.w; x++) c += 1 - mask[y * w + x]; if (c >= box.w * 0.6) hAxis = true; }
  for (let x = box.x; x < box.x + box.w && !vAxis; x++) { let c = 0; for (let y = box.y; y < box.y + box.h; y++) c += 1 - mask[y * w + x]; if (c >= box.h * 0.6) vAxis = true; }
  return hAxis && vAxis;
}

/**
 * A drawn graphic (bar chart from Excel or GraphPad pasted as a picture): its mid-tones are a few exact grey values in
 * flat areas, with white around them. Photographs, blots and micrographs always carry some noise. Measured on BioFors
 * (6 Nov 2026): 0 of 700 blots, 700 micrographs, 700 photographs and 700 FACS plots pass; drawn bar charts all pass.
 * Without it, solid bars were read as blots and each bar became a panel with "cloned areas" and "joined lanes".
 */
export function flatGraphic(img, box = { x: 0, y: 0, w: img.width, h: img.height }) {
  const s = Math.min(1, 160 / Math.max(box.w, box.h));
  const sm = resizeRGBA(img, box.w * s, box.h * s, box);
  const w = sm.width, h = sm.height, n = w * h, g = new Uint8Array(n);
  for (let i = 0; i < n; i++) g[i] = Math.round(0.299 * sm.data[i * 4] + 0.587 * sm.data[i * 4 + 1] + 0.114 * sm.data[i * 4 + 2]);
  let white = 0, mid = 0, flat = 0;
  const counts = new Map();
  for (let i = 0; i < n; i++) if (g[i] >= 235) white++;
  for (let y = 0; y < h - 1; y++) for (let x = 0; x < w - 1; x++) {
    const v = g[y * w + x];
    if (v >= 235 || v <= 25) continue;
    mid++;
    counts.set(v, (counts.get(v) || 0) + 1);
    if (v === g[y * w + x + 1] && v === g[(y + 1) * w + x]) flat++;
  }
  if (white < n * 0.03 || mid < n * 0.1) return false;
  const [c1 = 0, c2 = 0] = [...counts.values()].sort((a, b) => b - a);
  return flat >= mid * 0.7 && c1 + c2 >= mid * 0.7;
}

function trim(mask, w, box) {
  let { x, y, w: bw, h: bh } = box;
  const rowEmpty = yy => { for (let xx = x; xx < x + bw; xx++) if (!mask[yy * w + xx]) return false; return true; };
  const colEmpty = xx => { for (let yy = y; yy < y + bh; yy++) if (!mask[yy * w + xx]) return false; return true; };
  while (bh > 1 && rowEmpty(y)) { y++; bh--; }
  while (bh > 1 && rowEmpty(y + bh - 1)) bh--;
  while (bw > 1 && colEmpty(x)) { x++; bw--; }
  while (bw > 1 && colEmpty(x + bw - 1)) bw--;
  return { x, y, w: bw, h: bh };
}

/**
 * Panels of a figure as boxes in original pixel coordinates.
 */
export function splitPanels(img, { maxDim = 900, minSize = 40 } = {}) {
  const s = Math.min(1, maxDim / Math.max(img.width, img.height));
  const small = s < 1 ? resizeRGBA(img, img.width * s, img.height * s) : img;
  const w = small.width, h = small.height;
  const mask = bgMask(small, background(small));
  const out = [];
  const min = Math.max(minSize * s, 24);
  (function cut(box, horizontal, depth) {
    box = trim(mask, w, box);
    if (box.w < min || box.h < min) return;
    // a chart is one panel: its axes, or its flat drawn bars, are not cut apart
    if (depth > 0 && !isChart(mask, w, box) && !flatGraphic(small, box)) {
      const parts = gutters(mask, w, box, horizontal);
      if (parts.length > 1) {
        for (const [a, b] of parts) cut(horizontal ? { x: box.x, y: box.y + a, w: box.w, h: b - a } : { x: box.x + a, y: box.y, w: b - a, h: box.h }, !horizontal, depth - 1);
        return;
      }
      const other = gutters(mask, w, box, !horizontal);
      if (other.length > 1) {
        for (const [a, b] of other) cut(!horizontal ? { x: box.x, y: box.y + a, w: box.w, h: b - a } : { x: box.x + a, y: box.y, w: b - a, h: box.h }, horizontal, depth - 1);
        return;
      }
    }
    const cf = contentFraction(mask, w, box);
    // text labels and empty areas are dropped; a large box with thin content is a chart (axes, bars, lines)
    if (cf < 0.12 && !(cf >= 0.012 && box.w >= 90 * s && box.h >= 70 * s)) return;
    out.push(box);
  })({ x: 0, y: 0, w, h }, true, 6);
  const panels = out.map(b => ({ x: Math.floor(b.x / s), y: Math.floor(b.y / s), w: Math.ceil(b.w / s), h: Math.ceil(b.h / s) }))
    .map(b => ({ x: b.x, y: b.y, w: Math.min(b.w, img.width - b.x), h: Math.min(b.h, img.height - b.y) }));
  // Sort in reading order: rows (by top) then left to right
  panels.sort((a, b) => (Math.abs(a.y - b.y) < Math.min(a.h, b.h) * 0.5 ? a.x - b.x : a.y - b.y));
  return panels.length ? panels : [{ x: 0, y: 0, w: img.width, h: img.height }];
}

// ------------------------------------------------------------------ figure type

/**
 * Does the white of the picture carry noise? Measured at full resolution on white pixels at least 8 px from anything else
 * (JPEG ringing stays inside the 8 x 8 block of an edge): a drawn chart's white is exactly flat there, film and camera
 * pictures change from pixel to pixel. Charts measured 0 - 0.004, blots on white mostly 0.01 - 1.
 */
function noisyWhite(img, box) {
  const { width: iw, data: d } = img, w = box.w, h = box.h, R = 8;
  if (w < 2 * R + 4 || h < 2 * R + 4) return false;
  const W1 = w + 1, sat = new Int32Array(W1 * (h + 1)), gy = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    let r = 0;
    for (let x = 0; x < w; x++) {
      const j = ((box.y + y) * iw + box.x + x) * 4;
      gy[y * w + x] = 0.299 * d[j] + 0.587 * d[j + 1] + 0.114 * d[j + 2];
      r += Math.min(d[j], d[j + 1], d[j + 2]) <= 235 ? 1 : 0;
      sat[(y + 1) * W1 + x + 1] = sat[y * W1 + x + 1] + r;
    }
  }
  let deep = 0, noisy = 0;
  for (let y = R; y < h - R; y++) for (let x = R; x < w - R - 1; x++) {
    const y0 = y - R, y1 = y + R + 1, x0 = x - R, x1 = x + R + 2;
    if (sat[y1 * W1 + x1] - sat[y0 * W1 + x1] - sat[y1 * W1 + x0] + sat[y0 * W1 + x0] > 0) continue;
    deep++;
    if (Math.abs(gy[y * w + x] - gy[y * w + x + 1]) >= 1) noisy++;
  }
  return deep >= 200 && noisy / deep >= 0.02;
}

export function classify(img, box) {
  const s = Math.min(1, 160 / Math.max(box.w, box.h));
  const sm = resizeRGBA(img, box.w * s, box.h * s, box);
  const n = sm.width * sm.height;
  let white = 0, dark = 0, chroma = 0, pink = 0;
  const colors = new Set();
  for (let i = 0; i < n; i++) {
    const r = sm.data[i * 4], g = sm.data[i * 4 + 1], b = sm.data[i * 4 + 2];
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    if (mn > 235) white++;
    if (mx < 40) dark++;
    chroma += mx - mn;
    if (r > g + 20 && b > g + 10 && mn > 60) pink++;
    colors.add(`${r >> 5},${g >> 5},${b >> 5}`);
  }
  const wf = white / n, df = dark / n, ch = chroma / n, pf = pink / n;
  const aspect = Math.max(box.w / box.h, box.h / box.w);
  // Row-profile banding: blots/gels have horizontal dark bands on a light background
  const gray = toGray(sm);
  let rowVar = 0;
  const rows = [];
  for (let y = 0; y < gray.h; y++) { let a = 0; for (let x = 0; x < gray.w; x++) a += gray.g[y * gray.w + x]; rows.push(a / gray.w); }
  const rs = stats(rows); rowVar = rs.std;
  // mostly white is a drawing when its white is exactly flat; a blot on a white membrane or a blood smear carries
  // photographic noise in its white (and has few colour bins too: a grey picture has at most 8). 28 Nov 2026, BioFors
  // (3,000 panels): the earlier rule (mostly white, under 70 colour bins) read 105 of 976 blots as charts, so only the
  // strict whole-image check ran on them, and read 13 of 120 drawn charts (anti-aliased lines, JPEG) as photographs, which
  // gave "cloned areas" (repeated markers). Now 41 blots, 0 micrographs, 120 of 120 drawn charts, 4 of 4 charts from PJPS
  // manuscripts and 54 of 74 FACS plots are charts
  if (wf > 0.55 && !noisyWhite(img, box)) return 'chart';
  if (flatGraphic(img, box)) return 'chart';
  if (ch < 14 && (aspect > 1.6 || rowVar > 18) && df < 0.5 && wf < 0.6) return 'blot';
  if (pf > 0.25) return 'histology';
  if (df > 0.35 && ch > 18) return 'fluorescence';
  if (ch < 14) return 'grayscale';
  return 'photo';
}

// ------------------------------------------------------------------ perceptual hash

const DCT32 = (() => {
  const N = 32, c = new Float32Array(8 * N);
  for (let u = 0; u < 8; u++) for (let x = 0; x < N; x++) c[u * N + x] = Math.cos(((2 * x + 1) * u * Math.PI) / (2 * N));
  return c;
})();

/** 64-bit DCT hash of a 32x32 array, as two uint32 */
function phash32(a) {
  const N = 32, tmp = new Float32Array(8 * N), co = new Float32Array(64);
  for (let u = 0; u < 8; u++) for (let y = 0; y < N; y++) { let s = 0; for (let x = 0; x < N; x++) s += a.g[y * N + x] * DCT32[u * N + x]; tmp[u * N + y] = s; }
  for (let u = 0; u < 8; u++) for (let v = 0; v < 8; v++) { let s = 0; for (let y = 0; y < N; y++) s += tmp[u * N + y] * DCT32[v * N + y]; co[v * 8 + u] = s; }
  const vals = Array.from(co).slice(1);
  const med = [...vals].sort((p, q) => p - q)[31];
  let hi = 0, lo = 0;
  for (let i = 0; i < 64; i++) {
    const bit = i === 0 ? 0 : co[i] > med ? 1 : 0;
    if (i < 32) hi = (hi | (bit << i)) >>> 0; else lo = (lo | (bit << (i - 32))) >>> 0;
  }
  return [hi, lo];
}

const popcnt = v => { v = v - ((v >>> 1) & 0x55555555); v = (v & 0x33333333) + ((v >>> 2) & 0x33333333); return (((v + (v >>> 4)) & 0x0F0F0F0F) * 0x01010101) >>> 24; };
export const hamming64 = (a, b) => popcnt(a[0] ^ b[0]) + popcnt(a[1] ^ b[1]);
export const hashHex = h => h[0].toString(16).padStart(8, '0') + h[1].toString(16).padStart(8, '0');
export const hexHash = s => [parseInt(s.slice(0, 8), 16) >>> 0, parseInt(s.slice(8, 16), 16) >>> 0];

function normalized(a) {
  const { mean, std } = stats(a.g);
  const out = new Float32Array(a.g.length);
  for (let i = 0; i < out.length; i++) out[i] = (a.g[i] - mean) / (std || 1);
  return out;
}

function ncc(a, b) {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s / a.length;
}

// ------------------------------------------------------------------ ORB features

const PATCH = 15;
const BRIEF = (() => {
  // Fixed pseudo-random sampling pattern (seeded) inside a 31x31 patch, Gaussian-distributed
  let seed = 1234567;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const gauss = () => { const u = Math.max(1e-9, rnd()), v = rnd(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
  const p = new Int8Array(256 * 4);
  for (let i = 0; i < 256; i++) for (let k = 0; k < 4; k++) p[i * 4 + k] = Math.max(-PATCH, Math.min(PATCH, Math.round(gauss() * PATCH / 2.5)));
  return p;
})();

const FAST_CIRCLE = [[0, -3], [1, -3], [2, -2], [3, -1], [3, 0], [3, 1], [2, 2], [1, 3], [0, 3], [-1, 3], [-2, 2], [-3, 1], [-3, 0], [-3, -1], [-2, -2], [-1, -3]];

function fastCorners(img, t, border) {
  const { w, h, g } = img;
  const out = [];
  for (let y = border; y < h - border; y++) {
    for (let x = border; x < w - border; x++) {
      const p = g[y * w + x];
      // quick rejection with 4 compass points
      const a = g[(y - 3) * w + x], b = g[y * w + x + 3], c = g[(y + 3) * w + x], d = g[y * w + x - 3];
      let brighter = (a > p + t) + (b > p + t) + (c > p + t) + (d > p + t);
      let darker = (a < p - t) + (b < p - t) + (c < p - t) + (d < p - t);
      if (brighter < 3 && darker < 3) continue;
      // full segment test: 9 contiguous
      let run = 0, best = 0, runD = 0, bestD = 0;
      for (let k = 0; k < 25; k++) {
        const [dx, dy] = FAST_CIRCLE[k % 16];
        const v = g[(y + dy) * w + x + dx];
        if (v > p + t) { run++; best = Math.max(best, run); } else run = 0;
        if (v < p - t) { runD++; bestD = Math.max(bestD, runD); } else runD = 0;
      }
      if (best >= 9 || bestD >= 9) out.push({ x, y });
    }
  }
  return out;
}

function harris(img, x, y) {
  const { w, g } = img;
  let a = 0, b = 0, c = 0;
  for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
    const i = (y + dy) * w + x + dx;
    const ix = (g[i + 1] - g[i - 1]) / 2, iy = (g[i + w] - g[i - w]) / 2;
    a += ix * ix; b += iy * iy; c += ix * iy;
  }
  return a * b - c * c - 0.04 * (a + b) * (a + b);
}

function orientation(img, x, y) {
  const { w, g } = img;
  let m01 = 0, m10 = 0;
  for (let dy = -PATCH; dy <= PATCH; dy++) {
    const span = Math.floor(Math.sqrt(PATCH * PATCH - dy * dy));
    for (let dx = -span; dx <= span; dx++) { const v = g[(y + dy) * w + x + dx]; m10 += dx * v; m01 += dy * v; }
  }
  return Math.atan2(m01, m10);
}

/**
 * ORB keypoints + 256-bit rBRIEF descriptors on an image pyramid.
 * Returns { pts: [{x, y, angle, scale}], desc: Uint32Array(n*8) } in the coordinates of `img`.
 */
export function orb(img, opts = {}) {
  // Thin strips (blot / gel lanes are often 50-90 px high) have no pyramid levels at 64 px: enlarge them first (bilinear),
  // find the keypoints on the larger copy and report them in the coordinates of the original.
  const small = Math.min(img.w, img.h);
  if (small >= 96) return orbCore(img, opts);
  const k = Math.min(4, 96 / Math.max(8, small));
  const up = upscaleGray(img, k);
  const r = orbCore(up, opts);
  return { pts: r.pts.map(p => ({ ...p, x: p.x / k, y: p.y / k })), desc: r.desc };
}

function upscaleGray(src, k) {
  const nw = Math.round(src.w * k), nh = Math.round(src.h * k);
  const out = new Float32Array(nw * nh);
  for (let y = 0; y < nh; y++) {
    const fy = Math.min(src.h - 1, Math.max(0, (y + 0.5) / k - 0.5)), y0 = Math.floor(fy), y1 = Math.min(src.h - 1, y0 + 1), ty = fy - y0;
    for (let x = 0; x < nw; x++) {
      const fx = Math.min(src.w - 1, Math.max(0, (x + 0.5) / k - 0.5)), x0 = Math.floor(fx), x1 = Math.min(src.w - 1, x0 + 1), tx = fx - x0;
      const a = src.g[y0 * src.w + x0] * (1 - tx) + src.g[y0 * src.w + x1] * tx, b = src.g[y1 * src.w + x0] * (1 - tx) + src.g[y1 * src.w + x1] * tx;
      out[y * nw + x] = a * (1 - ty) + b * ty;
    }
  }
  return { w: nw, h: nh, g: out };
}

// 380 keypoints per panel (was 260): a copied area covering a third of a panel kept too few of them. Benchmarks of 6 Nov:
// generated partial copies 18 -> 22 of 25, copy-moves 15 -> 18 of 25; BioFors real duplicates 87 -> 91 of 155 (Strong 49
// -> 55), cloned areas 25 -> 26 of 78, false reports unchanged (25 of 231 clean images, 0 of 17,571 unrelated pairs);
// a 30-panel manuscript 10.1 s -> 12.9 s
function orbCore(img, { max = 380, threshold = 18 } = {}) {
  const levels = [];
  let cur = img, scale = 1;
  while (Math.min(cur.w, cur.h) >= 64 && levels.length < 5) {
    levels.push({ img: cur, scale, smooth: blur(cur, 2) });
    scale *= 0.8;
    cur = resizeGray(img, img.w * scale, img.h * scale);
  }
  const border = PATCH + 8;
  let cands = [];
  for (const L of levels) {
    // Adaptive threshold: smooth (enlarged, blurred) images have weak corners
    let corners = [];
    for (const t of [threshold, 12, 8, 5, 3]) {
      corners = fastCorners(L.img, t, border);
      if (corners.length >= 80) break;
    }
    for (const c of corners) cands.push({ ...c, L, score: harris(L.img, c.x, c.y) });
  }
  // non-maximum suppression per level (3px), then the strongest overall
  cands.sort((a, b) => b.score - a.score);
  const taken = new Map();
  const kept = [];
  for (const c of cands) {
    const key = c.L.scale;
    if (!taken.has(key)) taken.set(key, new Set());
    const set = taken.get(key);
    const cell = `${c.x >> 2},${c.y >> 2}`;
    if (set.has(cell)) continue;
    set.add(cell);
    kept.push(c);
    if (kept.length >= max) break;
  }
  const pts = [];
  const desc = new Uint32Array(kept.length * 8);
  kept.forEach((c, n) => {
    const angle = orientation(c.L.img, c.x, c.y);
    const ca = Math.cos(angle), sa = Math.sin(angle);
    const { w, h, g } = c.L.smooth;
    const at = (dx, dy) => {
      const rx = Math.round(c.x + dx * ca - dy * sa), ry = Math.round(c.y + dx * sa + dy * ca);
      return g[Math.min(h - 1, Math.max(0, ry)) * w + Math.min(w - 1, Math.max(0, rx))];
    };
    for (let i = 0; i < 256; i++) {
      if (at(BRIEF[i * 4], BRIEF[i * 4 + 1]) < at(BRIEF[i * 4 + 2], BRIEF[i * 4 + 3])) desc[n * 8 + (i >> 5)] |= 1 << (i & 31);
    }
    pts.push({ x: c.x / c.L.scale, y: c.y / c.L.scale, angle, scale: 1 / c.L.scale });
  });
  return { pts, desc };
}

// The descriptor distances of one pair of feature sets, kept for the last few pairs: the partial, crop and close-up checks
// of one panel pair match the same sets (in either order) with different limits, and the distances are most of the work
const DIST_CACHE = [];
function distances(A, B) {
  for (const c of DIST_CACHE) {
    if (c.A === A && c.B === B) return { M: c.M, stride: c.nb, t: false };
    if (c.A === B && c.B === A) return { M: c.M, stride: c.nb, t: true };
  }
  const na = A.pts.length, nb = B.pts.length, M = new Uint16Array(na * nb), a = A.desc, b = B.desc;
  for (let i = 0; i < na; i++) {
    const o = i * 8;
    const a0 = a[o], a1 = a[o + 1], a2 = a[o + 2], a3 = a[o + 3], a4 = a[o + 4], a5 = a[o + 5], a6 = a[o + 6], a7 = a[o + 7];
    for (let j = 0, q = 0; j < nb; j++, q += 8) {
      M[i * nb + j] = popcnt(a0 ^ b[q]) + popcnt(a1 ^ b[q + 1]) + popcnt(a2 ^ b[q + 2]) + popcnt(a3 ^ b[q + 3]) + popcnt(a4 ^ b[q + 4]) + popcnt(a5 ^ b[q + 5]) + popcnt(a6 ^ b[q + 6]) + popcnt(a7 ^ b[q + 7]);
    }
  }
  DIST_CACHE.unshift({ A, B, M, nb });
  if (DIST_CACHE.length > 6) DIST_CACHE.pop();
  return { M, stride: nb, t: false };
}

/** Mutual-best matches with a ratio test. self=true excludes trivial matches inside one image. */
export function matchFeatures(A, B, { maxDist = 64, ratio = 0.85, self = false, minShift = 20 } = {}) {
  const na = A.pts.length, nb = B.pts.length;
  if (!na || !nb) return [];
  const bestAB = new Int32Array(na).fill(-1), bestBA = new Int32Array(nb).fill(-1), dAB = new Int32Array(na), dBA = new Int32Array(nb).fill(999);
  const { M, stride, t } = distances(A, B);
  for (let i = 0; i < na; i++) {
    let b1 = 999, b2 = 999, bj = -1;
    for (let j = 0; j < nb; j++) {
      if (self && (i === j || Math.hypot(A.pts[i].x - B.pts[j].x, A.pts[i].y - B.pts[j].y) < minShift)) continue;
      const d = t ? M[j * stride + i] : M[i * stride + j];
      if (d < b1) { b2 = b1; b1 = d; bj = j; } else if (d < b2) b2 = d;
      if (d < dBA[j]) { dBA[j] = d; bestBA[j] = i; }
    }
    if (bj >= 0 && b1 <= maxDist && b1 < ratio * b2) { bestAB[i] = bj; dAB[i] = b1; }
  }
  const out = [];
  for (let i = 0; i < na; i++) {
    const j = bestAB[i];
    if (j >= 0 && (self || bestBA[j] === i)) out.push({ i, j, d: dAB[i] });
  }
  return out;
}

/** RANSAC similarity transform (scale, rotation, translation) A -> B */
export function ransac(matches, A, B, { iters = 400, tol = 4, minScale = 0.25, maxScale = 4, minShift = 0 } = {}) {
  if (matches.length < 4) return null;
  let seed = 98765;
  const rnd = n => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
  let best = null;
  for (let it = 0; it < iters; it++) {
    const m1 = matches[rnd(matches.length)], m2 = matches[rnd(matches.length)];
    if (m1 === m2) continue;
    const a1 = A.pts[m1.i], a2 = A.pts[m2.i], b1 = B.pts[m1.j], b2 = B.pts[m2.j];
    const dax = a2.x - a1.x, day = a2.y - a1.y, dbx = b2.x - b1.x, dby = b2.y - b1.y;
    const la = Math.hypot(dax, day), lb = Math.hypot(dbx, dby);
    if (la < 8 || lb < 8) continue;
    const s = lb / la;
    if (s < minScale || s > maxScale) continue;
    const th = Math.atan2(dby, dbx) - Math.atan2(day, dax);
    const c = s * Math.cos(th), sn = s * Math.sin(th);
    const tx = b1.x - (c * a1.x - sn * a1.y), ty = b1.y - (sn * a1.x + c * a1.y);
    if (minShift && Math.hypot(tx + (c - 1) * a1.x - sn * a1.y, ty + sn * a1.x + (c - 1) * a1.y) < minShift && Math.abs(th) < 0.05 && Math.abs(s - 1) < 0.05) continue;
    const inl = [];
    for (const m of matches) {
      const a = A.pts[m.i], b = B.pts[m.j];
      const px = c * a.x - sn * a.y + tx, py = sn * a.x + c * a.y + ty;
      if (Math.hypot(px - b.x, py - b.y) <= tol * Math.max(1, s)) inl.push(m);
    }
    if (!best || inl.length > best.inliers.length) best = { inliers: inl, scale: s, rotation: th, tx, ty };
  }
  return best;
}

function bbox(points) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of points) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
  return { x: x0, y: y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) };
}

// ------------------------------------------------------------------ copy-move by DCT blocks

const DCT8 = (() => { const c = new Float32Array(64); for (let u = 0; u < 8; u++) for (let x = 0; x < 8; x++) c[u * 8 + x] = Math.cos(((2 * x + 1) * u * Math.PI) / 16) * (u ? Math.sqrt(2 / 8) : Math.sqrt(1 / 8)); return c; })();
const ZIG = [[0, 0], [0, 1], [1, 0], [2, 0], [1, 1], [0, 2], [0, 3], [1, 2], [2, 1], [3, 0]];

/** Classic block-matching copy-move detection on a reduced grayscale panel */
export function copyMoveBlocks(img, { step = 2, minShift = 16, minBlocks = 30, quant = 6, neigh = 4, minVar = 40, verify = false, minLp = 0.9, minHp = 0.45, keep = 3 } = {}) {
  const { w, h, g } = img;
  const feats = [];
  const tmp = new Float32Array(64);
  for (let y = 0; y + 8 <= h; y += step) {
    for (let x = 0; x + 8 <= w; x += step) {
      let s = 0, s2 = 0;
      for (let yy = 0; yy < 8; yy++) for (let xx = 0; xx < 8; xx++) { const v = g[(y + yy) * w + x + xx]; s += v; s2 += v * v; }
      const varc = s2 / 64 - (s / 64) ** 2;
      if (varc < minVar) continue; // flat block: background, would match everywhere
      for (let u = 0; u < 8; u++) for (let yy = 0; yy < 8; yy++) { let a = 0; for (let xx = 0; xx < 8; xx++) a += g[(y + yy) * w + x + xx] * DCT8[u * 8 + xx]; tmp[u * 8 + yy] = a; }
      const raw = ZIG.map(([u, v]) => { let a = 0; for (let yy = 0; yy < 8; yy++) a += tmp[u * 8 + yy] * DCT8[v * 8 + yy]; return a; });
      const f = raw.map((a, i) => Math.round(a / (i === 0 ? quant * 2.7 : quant)));
      // fine key: inside a group of blocks with the same coarse key (hundreds on a textured photo, more than `neigh`),
      // an exact or near-exact copy sorts next to its source instead of somewhere in the group
      feats.push({ x, y, f, k: f.join(','), fine: raw.map(a => Math.round(a / 2)) });
    }
  }
  const cmpFine = (a, b) => { for (let i = 0; i < a.fine.length; i++) if (a.fine[i] !== b.fine[i]) return a.fine[i] - b.fine[i]; return 0; };
  feats.sort((a, b) => (a.k < b.k ? -1 : a.k > b.k ? 1 : cmpFine(a, b)));
  const shifts = new Map();
  for (let i = 0; i < feats.length; i++) {
    for (let j = i + 1; j < Math.min(feats.length, i + neigh) && feats[j].k === feats[i].k; j++) {
      let dx = feats[j].x - feats[i].x, dy = feats[j].y - feats[i].y;
      if (Math.hypot(dx, dy) < minShift) continue;
      let src = feats[i], dst = feats[j];
      if (dx < 0 || (dx === 0 && dy < 0)) { dx = -dx; dy = -dy; [src, dst] = [dst, src]; }
      const key = `${Math.round(dx / 2)},${Math.round(dy / 2)}`;
      if (!shifts.has(key)) shifts.set(key, { dx, dy, pairs: [] });
      shifts.get(key).pairs.push([src, dst]);
    }
  }
  const out = [];
  for (const s of shifts.values()) {
    if (s.pairs.length < minBlocks) continue;
    // the copied area is where most matched blocks lie: a few stray matches of a repeated texture elsewhere at the same
    // shift would stretch the box over uncopied picture and fail the pixel check
    // (both boxes are checked: the trimmed one can be too small to measure the noise of a small copy)
    const boxes = [trimmedPairs(s.pairs), s.pairs].map(ps => [bbox(ps.map(p => ({ x: p[0].x + 4, y: p[0].y + 4 }))), bbox(ps.map(p => ({ x: p[1].x + 4, y: p[1].y + 4 })))]);
    let [a, b] = boxes[0];
    // Loose block matching proposes candidates; a real copy must also agree pixel by pixel (picture and noise residual),
    // over the area of the block centres
    let px = null;
    if (verify) {
      for (const [ba, bb] of boxes) {
        const v = regionAgreement(img, ba, bb);
        if (v && (!px || (v.lp >= minLp && v.hp > px.hp) || px.lp < minLp)) { px = v; a = ba; b = bb; }
      }
      if (!px || px.lp < minLp || px.hp < minHp) continue;
    }
    out.push({ pixel: px, blocks: s.pairs.length, dx: s.dx, dy: s.dy, a: { x: a.x - 4, y: a.y - 4, w: a.w + 8, h: a.h + 8 }, b: { x: b.x - 4, y: b.y - 4, w: b.w + 8, h: b.h + 8 } });
  }
  return out.sort((p, q) => q.blocks - p.blocks).slice(0, keep);
}

/** The block pairs between the 5th and 95th percentile of the source positions (both axes) */
function trimmedPairs(pairs) {
  if (pairs.length < 20) return pairs;
  const q = (arr, f) => arr[Math.min(arr.length - 1, Math.floor(f * arr.length))];
  const xs = pairs.map(p => p[0].x).sort((u, v) => u - v), ys = pairs.map(p => p[0].y).sort((u, v) => u - v);
  const x0 = q(xs, 0.05), x1 = q(xs, 0.95), y0 = q(ys, 0.05), y1 = q(ys, 0.95);
  const kept = pairs.filter(p => p[0].x >= x0 && p[0].x <= x1 && p[0].y >= y0 && p[0].y <= y1);
  return kept.length >= 10 ? kept : pairs;
}

/** Correlation of the picture (lp) and of its noise residual (hp) between two same-size boxes of one image */
function regionAgreement(img, a, b) {
  const w = Math.round(Math.min(a.w, b.w)), h = Math.round(Math.min(a.h, b.h));
  if (w < 12 || h < 12) return null;
  const sm = img._sm || (img._sm = blur(img, 1.5));
  const at = (src, x, y) => src[Math.min(img.h - 1, Math.max(0, y)) * img.w + Math.min(img.w - 1, Math.max(0, x))];
  const stat = (x1, y1, x2, y2, hp) => {
    let n = 0, sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let va = at(img.g, Math.round(x1) + x, Math.round(y1) + y), vb = at(img.g, Math.round(x2) + x, Math.round(y2) + y);
      if (hp) { va -= at(sm.g, Math.round(x1) + x, Math.round(y1) + y); vb -= at(sm.g, Math.round(x2) + x, Math.round(y2) + y); }
      n++; sa += va; sb += vb; saa += va * va; sbb += vb * vb; sab += va * vb;
    }
    const den = Math.sqrt(Math.max(1e-9, (n * saa - sa * sa) * (n * sbb - sb * sb)));
    return (n * sab - sa * sb) / den;
  };
  return { lp: stat(a.x, a.y, b.x, b.y, false), hp: stat(a.x, a.y, b.x, b.y, true) };
}

// ------------------------------------------------------------------ analysis

const WORK = 360; // analysis size (longest side) for keypoints
const CLONE_WORK = 512; // analysis size for cloned areas (block matching)
const describeTransform = t => {
  const deg = ((Math.round(t.rotation * 180 / Math.PI) % 360) + 360) % 360;
  const parts = [];
  if (t.flip) parts.push('mirrored');
  if (deg > 3 && deg < 357) parts.push(`rotated ${deg > 180 ? deg - 360 : deg}°`);
  if (Math.abs(t.scale - 1) > 0.08) parts.push(`resized ×${t.scale.toFixed(2)}`);
  return parts.length ? parts.join(', ') : 'same orientation and size';
};

/**
 * Colour signature of a panel's signal (pixels clearly above black): 'gray', or the dominant channel(s) ('r', 'g', 'b',
 * 'rg' ...), and whether the background is dark (fluorescence). Two views of one microscopy field in different channels
 * (a merge and its green channel, the red and the green channel) match as images but are normal figure practice.
 */
export function colourOf(img, box) {
  const sm = resizeRGBA(img, Math.min(96, box.w), Math.min(96, box.h), box);
  let r = 0, g = 0, b = 0, n = 0, lum = 0;
  for (let i = 0; i < sm.width * sm.height; i++) {
    const R = sm.data[i * 4], G = sm.data[i * 4 + 1], B = sm.data[i * 4 + 2];
    lum += (R + G + B) / 3;
    if (Math.max(R, G, B) < 40) continue;
    r += R; g += G; b += B; n++;
  }
  const dark = lum / Math.max(1, sm.width * sm.height) < 60;
  if (!n) return { cls: 'gray', dark };
  const c = [r / n, g / n, b / n], mx = Math.max(...c), mn = Math.min(...c);
  if ((mx - mn) / Math.max(1, mx) < 0.15) return { cls: 'gray', dark };
  return { cls: ['r', 'g', 'b'].filter((_, i) => c[i] >= 0.75 * mx).join(''), dark };
}

/** Same field in different colour channels: the colour classes differ and at least one is a dark-field (fluorescence) image */
const channelViews = (A, B) => !!(A.colour && B.colour && A.colour.cls !== B.colour.cls && (A.colour.dark || B.colour.dark || A.type === 'fluorescence' || B.type === 'fluorescence'));

/**
 * Pixel-level check of a whole-panel match at 128 x 128 with frame and border trimmed (8% each side): picture
 * correlation (lp) and fine-noise correlation (hp). Copies of one image agree on both; two different images that merely
 * look alike (dark fields, blots in identical frames) agree on the picture but not on the noise.
 */
function verifyWhole(A, B, k) {
  const N = 128, m = Math.round(N * 0.08);
  const a = resizeGray(A.workGray, N, N), b = orient(resizeGray(B.workGray, N, N), k % 4, k >= 4);
  const ha = blur(a, 1.2), hb = blur(b, 1.2);
  const corr = (x, y) => {
    let n = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0;
    for (let yy = m; yy < N - m; yy++) for (let xx = m; xx < N - m; xx++) { const i = yy * N + xx, u = x(i), v = y(i); n++; sx += u; sy += v; sxx += u * u; syy += v * v; sxy += u * v; }
    return (n * sxy - sx * sy) / Math.sqrt(Math.max(1e-9, (n * sxx - sx * sx) * (n * syy - sy * sy)));
  };
  return { lp: corr(i => ha.g[i], i => hb.g[i]), hp: corr(i => a.g[i] - ha.g[i], i => b.g[i] - hb.g[i]) };
}

// Match rule of Module 5: two images (or two areas) are reported as the same only when they are at least 80 % similar
// pixel by pixel (correlation of the aligned pictures >= MIN_SIMILARITY) AND share their fine noise pattern
// (>= MIN_NOISE). Images of the same kind - two western blots, two dark-field micrographs, two stained sections - can
// look alike and even share a layout, but a different photograph never shares the noise; so "similar type" is not a match.
export const MIN_SIMILARITY = 0.8;
export const MIN_NOISE = 0.3;
// Re-saved copy: an overlapping area at least 95 % identical whose fine noise was wiped by recompression (JPEG
// re-saving, PDF export) still counts, as a finding to check - but only with at least RESAVED_POINTS matching keypoints,
// and never as a strong finding. Not for whole images: two different blots with the same band layout are 99 % alike and
// their thumbnails' "noise" follows the bands, so a whole-image match without the fine noise proves nothing.
export const RESAVED_PICTURE = 0.95;
const RESAVED_POINTS = 20;

/** Least-squares affine map from points a to points b (the keypoint correspondences): x' = p0 x + p1 y + p2, y' = p3 x + p4 y + p5 */
function fitAffine(a, b) {
  let sxx = 0, sxy = 0, syy = 0, sx = 0, sy = 0, n = a.length;
  const r = [0, 0, 0, 0, 0, 0]; // sums for x' and y' against x, y, 1
  for (let i = 0; i < n; i++) {
    const { x, y } = a[i];
    sxx += x * x; sxy += x * y; syy += y * y; sx += x; sy += y;
    r[0] += x * b[i].x; r[1] += y * b[i].x; r[2] += b[i].x; r[3] += x * b[i].y; r[4] += y * b[i].y; r[5] += b[i].y;
  }
  const M = [[sxx, sxy, sx], [sxy, syy, sy], [sx, sy, n]];
  const det = M[0][0] * (M[1][1] * M[2][2] - M[1][2] * M[2][1]) - M[0][1] * (M[1][0] * M[2][2] - M[1][2] * M[2][0]) + M[0][2] * (M[1][0] * M[2][1] - M[1][1] * M[2][0]);
  if (Math.abs(det) < 1e-6) return null;
  const solve = v => [0, 1, 2].map(c => {
    const m = M.map((row, i) => row.map((x, j) => (j === c ? v[i] : x)));
    return (m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0])) / det;
  });
  return [...solve([r[0], r[1], r[2]]), ...solve([r[3], r[4], r[5]])];
}

const bilinear = (src, x, y) => {
  if (x < 0 || y < 0 || x > src.w - 1 || y > src.h - 1) return null;
  const x0 = Math.floor(x), y0 = Math.floor(y), x1 = Math.min(src.w - 1, x0 + 1), y1 = Math.min(src.h - 1, y0 + 1), fx = x - x0, fy = y - y0;
  const g = src.g;
  return (g[y0 * src.w + x0] * (1 - fx) + g[y0 * src.w + x1] * fx) * (1 - fy) + (g[y1 * src.w + x0] * (1 - fx) + g[y1 * src.w + x1] * fx) * fy;
};
function pearson(a, b) {
  let n = 0, sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0;
  for (let i = 0; i < a.length; i++) { if (a[i] === null || b[i] === null) continue; n++; sa += a[i]; sb += b[i]; saa += a[i] * a[i]; sbb += b[i] * b[i]; sab += a[i] * b[i]; }
  if (n < 50) return null;
  const v = (n * saa - sa * sa) * (n * sbb - sb * sb);
  return v > 1e-9 ? (n * sab - sa * sb) / Math.sqrt(v) : null;
}

/** The affine map through three point pairs (exact): for maps built from a known geometry */
function affineFrom(fn) {
  const o = fn(0, 0), ex = fn(1, 0), ey = fn(0, 1);
  return [ex.x - o.x, ey.x - o.x, o.x, ex.y - o.y, ey.y - o.y, o.y];
}

/**
 * Picture and noise of area `region` of panel PA (work pixels) laid onto panel PB through the affine map T (PA work ->
 * PB work), measured at the resolution of the coarser of the two so a resized copy is not penalised. The noise is the
 * residual after a light blur, taken only on flat pixels (edges and bands left out, 8 % margin left out): film grain and
 * sensor noise are unique to one photograph, while two images of the same kind share their edges and layout.
 * -> { picture, noise } (correlations) or null when it cannot be measured
 */
function nativeCheck(PA, PB, T, region) {
  if (!T) return null;
  const det = Math.abs(T[0] * T[4] - T[1] * T[3]);
  if (!(det > 1e-4)) return null;
  const k = Math.sqrt(det);                                   // PB pixels per PA pixel
  let step = Math.max(1, 1 / k);                               // sample PA no finer than PB holds detail
  const cap = 200;
  step = Math.max(step, region.w / cap, region.h / cap);
  const nw = Math.max(8, Math.floor(region.w / step)), nh = Math.max(8, Math.floor(region.h / step));
  const srcA = step > 1.25 ? blur(PA.workGray, 0.5 * step) : PA.workGray;
  const srcB = step * k > 1.25 ? blur(PB.workGray, 0.5 * step * k) : PB.workGray;
  const a = { w: nw, h: nh, g: new Float32Array(nw * nh) }, b = { w: nw, h: nh, g: new Float32Array(nw * nh) };
  const ok = new Uint8Array(nw * nh);
  let outside = 0;
  for (let j = 0; j < nh; j++) for (let i = 0; i < nw; i++) {
    const x = region.x + (i + 0.5) * step, y = region.y + (j + 0.5) * step;
    const va = bilinear(srcA, x, y), vb = bilinear(srcB, T[0] * x + T[1] * y + T[2], T[3] * x + T[4] * y + T[5]);
    if (va === null || vb === null) { outside++; continue; }
    a.g[j * nw + i] = va; b.g[j * nw + i] = vb; ok[j * nw + i] = 1;
  }
  if (outside > nw * nh * 0.25) return null;
  const sa = blur(a, 1.2), sb = blur(b, 1.2);
  const pic = [[], []];
  for (let i = 0; i < ok.length; i++) if (ok[i]) { pic[0].push(sa.g[i]); pic[1].push(sb.g[i]); }
  const picture = pearson(pic[0], pic[1]);
  // flat pixels only: gradient of the smoothed picture below the median, away from the margin
  const ra = blur(a, 1), rb = blur(b, 1);
  const grad = new Float32Array(nw * nh);
  for (let j = 1; j < nh - 1; j++) for (let i = 1; i < nw - 1; i++) { const q = j * nw + i; grad[q] = Math.abs(sa.g[q + 1] - sa.g[q - 1]) + Math.abs(sa.g[q + nw] - sa.g[q - nw]); }
  const mg = Math.max(2, Math.round(0.08 * Math.min(nw, nh)));
  // clipped pixels (pure white background, saturated bands, black) carry no noise: left out
  const live = q => ok[q] && a.g[q] > 3 && a.g[q] < 252 && b.g[q] > 3 && b.g[q] < 252;
  const inner = [];
  for (let j = mg; j < nh - mg; j++) for (let i = mg; i < nw - mg; i++) if (live(j * nw + i)) inner.push(grad[j * nw + i]);
  inner.sort((x, y) => x - y);
  const lim = inner[Math.floor(inner.length * 0.5)] ?? 0;
  const nz = [[], []];
  for (let j = mg; j < nh - mg; j++) for (let i = mg; i < nw - mg; i++) {
    const q = j * nw + i;
    if (live(q) && grad[q] <= lim) { nz[0].push(a.g[q] - ra.g[q]); nz[1].push(b.g[q] - rb.g[q]); }
  }
  const noise = pearson(nz[0], nz[1]);
  return picture === null ? null : { picture, noise: noise ?? 0 };
}

/** Area matched by keypoints: the map fitted to the matching points */
const verifyMapped = (PA, PB, ptsA, ptsB, region) => (ptsA.length >= 3 ? nativeCheck(PA, PB, fitAffine(ptsA, ptsB), region) : null);

/** Whole panels in orientation k (0-3: k x 90 degrees, 4-7 mirrored), as orient() lays panel B onto panel A */
function wholeMap(A, B, k) {
  return affineFrom((x, y) => {
    // pixel centres: (x + 0.5) / width, so a mirror maps the first column exactly onto the last
    let u = (x + 0.5) / A.work.w, v = (y + 0.5) / A.work.h;
    for (let i = 0; i < k % 4; i++) [u, v] = [v, 1 - u];
    if (k >= 4) u = 1 - u;
    return { x: u * B.work.w - 0.5, y: v * B.work.h - 0.5 };
  });
}

export { nativeCheck, wholeMap };
const similarEnough = v => !!v && v.picture >= MIN_SIMILARITY && v.noise >= MIN_NOISE;
// A mostly white panel (a dot plot, a blot strip on white, a line drawing) has little picture to compare: plots of the
// same layout and similar bands passed the usual 80 % / 0.3. Such a pair needs 90 % and 0.5. 28 Nov 2026, BioFors (20
// papers): 7 pairs with a panel over 55 % white were reported, none of them a duplicate the experts marked
const WHITE_RULE = { white: 0.55, picture: 0.9, noise: 0.5 };
const whiteEnough = (A, B, picture, noise) => Math.max(A.white ?? 0, B.white ?? 0) <= WHITE_RULE.white || (picture >= WHITE_RULE.picture && noise >= WHITE_RULE.noise);

/** Prepare one panel: reduced grayscale, hashes in 8 orientations, ORB features (normal and mirrored) */
export function preparePanel(img, box, meta, gray = null) {
  gray = gray || toGray(img);
  const type = classify(img, box);
  const s = Math.min(1, WORK / Math.max(box.w, box.h));
  const work = resizeGray(gray, box.w * s, box.h * s, box);
  const sq = resizeGray(gray, 32, 32, box);
  const sq64 = resizeGray(gray, 64, 64, box);
  let whiteish = 0;
  for (const v of sq64.g) if (v > 235) whiteish++;
  // blank: almost nothing to see even with the contrast stretched (1st to 99th percentile of the 64 x 64 thumbnail).
  // Until 28 Nov 2026 a standard deviation under 8 counted as blank: 42 of 3,000 BioFors panels, nearly all faint
  // fluorescence, phase contrast or pale blots, were never compared; 2 of them are under this limit (ranges 1 and 11)
  const sorted = Float32Array.from(sq64.g).sort();
  const range = sorted[Math.floor(sorted.length * 0.99)] - sorted[Math.floor(sorted.length * 0.01)];
  const blank = range < 14 || whiteish / sq64.g.length > 0.93;
  const hashes = [];
  const sqNorm = [];
  for (const mirror of [false, true]) for (let k = 0; k < 4; k++) {
    hashes.push(phash32(orient(sq, k, mirror)));
    sqNorm.push(normalized(orient(sq64, k, mirror)));
  }
  // cloned areas are searched at up to CLONE_WORK px: a panel shrunk for the keypoints no longer holds pixel-identical copies
  const cs = Math.min(1, CLONE_WORK / Math.max(box.w, box.h));
  const cloneGray = blank || type === 'chart' ? null : cs > s + 1e-6 ? resizeGray(gray, box.w * cs, box.h * cs, box) : work;
  const features = blank || type === 'chart' ? null : orb(work);
  const flipped = blank || type === 'chart' ? null : orb(flipH(work));
  return { ...meta, box, type, blank, colour: colourOf(img, box), scale: s, work: { w: work.w, h: work.h }, workGray: work, cloneGray, cloneScale: cs > s + 1e-6 ? cs : s, hashes, sqNorm, features, flipped, hash: hashHex(hashes[0]), white: whiteish / sq64.g.length };
}

/** Light-weight fingerprint of a panel (8 orientations of the 64-bit hash) - used where the full analysis is not needed */
export function hashPanel(img, box, gray = null) {
  gray = gray || toGray(img);
  const sq = resizeGray(gray, 32, 32, box);
  const out = [];
  for (const mirror of [false, true]) for (let k = 0; k < 4; k++) out.push(hashHex(phash32(orient(sq, k, mirror))));
  const sq64 = resizeGray(gray, 64, 64, box), st = stats(sq64.g);
  return { hashes: out, blank: st.std < 8 };
}

/**
 * Upright hashes of five crop windows of a panel (centre and the four corners, 75% of each side). Used by the reference
 * databases: a figure cropped from a published one matches a window of the original, and the reverse.
 */
export function windowHashes(gray, box, f = 0.75) {
  const w = Math.max(8, Math.round(box.w * f)), h = Math.max(8, Math.round(box.h * f));
  const dx = box.w - w, dy = box.h - h;
  return [[dx / 2, dy / 2], [0, 0], [dx, 0], [0, dy], [dx, dy]]
    .map(([x, y]) => hashHex(phash32(resizeGray(gray, 32, 32, { x: box.x + Math.round(x), y: box.y + Math.round(y), w, h }))));
}

function pairDuplicate(A, B) {
  // Whole-panel duplicate in any of 8 orientations
  let bestK = -1, bestD = 99;
  for (let k = 0; k < 8; k++) { const d = hamming64(A.hashes[0], B.hashes[k]); if (d < bestD) { bestD = d; bestK = k; } }
  if (bestD > 12) return null;
  const corr = ncc(A.sqNorm[0], B.sqNorm[bestK]);
  // the chart rule needs both to be charts: a photograph brightened until its background saturates reads as a flat
  // graphic, while its original does not (and the noise check below still applies to the pair)
  if (corr < (A.type === 'chart' && B.type === 'chart' ? 0.97 : 0.88)) return null;
  const mirror = bestK >= 4, rot = (bestK % 4) * 90;
  const scale = Math.sqrt((B.box.w * B.box.h) / (A.box.w * A.box.h));
  return { kind: 'duplicate', hamming: bestD, k: bestK, correlation: Math.round(corr * 100) / 100, transform: { rotation: (rot * Math.PI) / 180, flip: mirror, scale } };
}

/**
 * Two charts whose thumbnails nearly agree, matched point by point. Charts get only the strict whole-image rule
 * (correlation 0.97), which misses a FACS plot or drawn chart used twice with a slightly different crop or scale.
 * Plots of the same layout (axes, quadrant lines, labels) match on those too, so the matched area must be almost
 * identical, fine detail included. 28 Nov 2026, chart pairs of 150 BioFors papers with close thumbnails: 24 of 49
 * pairs the experts marked as one chart used twice, 2 of 938 other pairs
 */
const CHART_RULE = { hamming: 12, inliers: 30, picture: 0.95, noise: 0.5 };
function chartPair(A, B) {
  if (A.type !== 'chart' || B.type !== 'chart' || !A.workGray || !B.workGray) return null;
  let bestD = 99;
  for (let k = 0; k < 8; k++) bestD = Math.min(bestD, hamming64(A.hashes[0], B.hashes[k]));
  if (bestD > CHART_RULE.hamming) return null;
  // keypoints of a chart are found only here (cached on the panel): its own cloned-area search leaves charts out
  const points = P => P._chartPoints || (P._chartPoints = { features: orb(P.workGray), flipped: orb(flipH(P.workGray)) });
  const a = { ...A, ...points(A) }, b = { ...B, ...points(B) };
  const part = pairPartial(a, b);
  if (!part || part.inliers < CHART_RULE.inliers) return null;
  const pv = verifyMapped(a, b, part.ptsA, part.ptsB, part.regionA);
  return pv && pv.picture >= CHART_RULE.picture && pv.noise >= CHART_RULE.noise ? { part, pv } : null;
}

function pairPartial(A, B) {
  if (!A.features || !B.features) return null;
  let best = null;
  for (const flip of [false, true]) {
    const FB = flip ? B.flipped : B.features;
    const matches = matchFeatures(A.features, FB);
    if (matches.length < 10) continue;
    const r = ransac(matches, A.features, FB);
    if (!r || r.inliers.length < 12) continue;
    const ptsA = r.inliers.map(m => A.features.pts[m.i]);
    const ptsB = r.inliers.map(m => { const p = FB.pts[m.j]; return flip ? { x: B.work.w - 1 - p.x, y: p.y } : p; });
    const ba = bbox(ptsA), bb = bbox(ptsB);
    const areaA = (ba.w * ba.h) / (A.work.w * A.work.h), areaB = (bb.w * bb.h) / (B.work.w * B.work.h);
    // labels, scale bars: a small matching patch needs many agreeing points to count (and is only "to check", never "strong")
    const strongPatch = r.inliers.length >= 15;
    if (Math.min(areaA, areaB) < (strongPatch ? 0.02 : 0.05) || ba.w < (strongPatch ? 22 : 30) || ba.h < (strongPatch ? 14 : 20) || bb.w < (strongPatch ? 22 : 30) || bb.h < (strongPatch ? 14 : 20)) continue;
    if (!best || r.inliers.length > best.inliers) best = { kind: 'partial', inliers: r.inliers.length, matches: matches.length, regionA: ba, regionB: bb, ptsA, ptsB, coverage: Math.round(Math.max(areaA, areaB) * 100), transform: { rotation: flip ? -r.rotation : r.rotation, flip, scale: r.scale } };
  }
  return best;
}

// ------------------------------------------------------------------ dense registration (smooth panels: blots, gels, strips)
// ORB finds too few keypoints on smooth blot strips. Here two panels of similar shape are laid on top of each other
// (small shifts, mirrored / rotated 180°) and compared pixel by pixel. Two different blots that merely look alike
// (a band at the same height) agree on the smooth picture but not on the noise, so the noise residual must agree too.

const REG = 120;
function regData(P) {
  if (P._reg) return P._reg;
  const s = Math.min(1, REG / Math.max(P.work.w, P.work.h));
  const lp = resizeGray(P.workGray, P.work.w * s, P.work.h * s);
  const sm = blur(lp, 1.5);
  const hp = { w: lp.w, h: lp.h, g: lp.g.map((v, i) => v - sm.g[i]) };
  let m = 0;
  for (const v of lp.g) m += v;
  m /= lp.g.length;
  let sd = 0;
  for (const v of lp.g) sd += (v - m) * (v - m);
  // background = the most common grey level; content = pixels clearly away from it (cells on a black field, bands on a white membrane)
  const hist = new Uint32Array(64);
  for (const v of lp.g) hist[Math.min(63, Math.max(0, v >> 2))]++;
  let mode = 0;
  for (let i = 1; i < 64; i++) if (hist[i] > hist[mode]) mode = i;
  const bg = mode * 4 + 2;
  const dev = Float32Array.from(lp.g, v => Math.abs(v - bg)).sort();
  const top = dev[Math.min(dev.length - 1, Math.floor(dev.length * 0.98))];
  P._reg = { lp, hp, sd: Math.sqrt(sd / lp.g.length), bg, top };
  return P._reg;
}

const contentMask = (src, bg, top) => { const m = new Uint8Array(src.g.length); for (let i = 0; i < m.length; i++) m[i] = Math.abs(src.g[i] - bg) > 0.25 * top ? 1 : 0; return m; };
const flipMask = (m, w, h, fh, fv) => { const o = new Uint8Array(m.length); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) o[y * w + x] = m[(fv ? h - 1 - y : y) * w + (fh ? w - 1 - x : x)]; return o; };

/** NCC over content pixels only: union of both masks for the picture, intersection for the noise residual */
function nccMaskedAt(a, b, ma, mb, w, h, dx, dy, mode) {
  const x0 = Math.max(0, dx), x1 = Math.min(w, w + dx), y0 = Math.max(0, dy), y1 = Math.min(h, h + dy);
  let n = 0, sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const ia = y * w + x, ib = (y - dy) * w + (x - dx);
    const ina = ma[ia], inb = mb[ib];
    if (mode === 'union' ? !(ina || inb) : !(ina && inb)) continue;
    const va = a[ia], vb = b[ib];
    n++; sa += va; sb += vb; saa += va * va; sbb += vb * vb; sab += va * vb;
  }
  if (n < 60) return null;
  return { c: (n * sab - sa * sb) / Math.sqrt(Math.max(1e-9, (n * saa - sa * sa) * (n * sbb - sb * sb))), n };
}

const flipV = src => { const { w, h, g } = src; const out = new Float32Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[y * w + x] = g[(h - 1 - y) * w + x]; return { w, h, g: out }; };
const sameSize = (src, w, h) => (src.w === w && src.h === h ? src : resizeGray(src, w, h));

function nccAt(a, b, w, h, dx, dy) {
  const x0 = Math.max(0, dx), x1 = Math.min(w, w + dx), y0 = Math.max(0, dy), y1 = Math.min(h, h + dy);
  if (x1 - x0 < 8 || y1 - y0 < 8) return null;
  let n = 0, sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0;
  for (let y = y0; y < y1; y++) {
    let ia = y * w + x0, ib = (y - dy) * w + (x0 - dx);
    for (let x = x0; x < x1; x++, ia++, ib++) { const va = a[ia], vb = b[ib]; n++; sa += va; sb += vb; saa += va * va; sbb += vb * vb; sab += va * vb; }
  }
  const den = Math.sqrt(Math.max(1e-9, (n * saa - sa * sa) * (n * sbb - sb * sb)));
  return { c: (n * sab - sa * sb) / den, overlap: n / (w * h), x0, x1, y0, y1 };
}

function pairRegistered(A, B) {
  if (!A.workGray || !B.workGray || A.type === 'chart' || B.type === 'chart') return null;
  const ra = A.box.w / A.box.h, rb = B.box.w / B.box.h;
  if (Math.abs(Math.log(ra / rb)) > 0.2) return null;                       // different shape
  const a = regData(A), b0 = regData(B);
  if (a.sd < 6 || b0.sd < 6) return null;                                   // flat
  // a cheap gate on the 32 x 32 hash keeps this off almost all unrelated pairs
  let hd = 99;
  for (let k = 0; k < 8; k++) hd = Math.min(hd, hamming64(A.hashes[0], B.hashes[k]));
  if (hd > 26) return null;
  const { w, h } = a.lp;
  const variants = [
    { name: 'same', lp: sameSize(b0.lp, w, h), hp: sameSize(b0.hp, w, h), flip: false, rot: 0 },
    { name: 'mirror', lp: flipH(sameSize(b0.lp, w, h)), hp: flipH(sameSize(b0.hp, w, h)), flip: true, rot: 0 },
    { name: 'flipV', lp: flipV(sameSize(b0.lp, w, h)), hp: flipV(sameSize(b0.hp, w, h)), flip: true, rot: Math.PI },
    { name: 'rot180', lp: flipV(flipH(sameSize(b0.lp, w, h))), hp: flipV(flipH(sameSize(b0.hp, w, h))), flip: false, rot: Math.PI }
  ];
  const S = Math.max(3, Math.round(0.08 * Math.min(w, h)));
  let best = null;
  for (const v of variants) {
    // coarse search every 2 px, then refine
    let loc = null;
    for (let dy = -S; dy <= S; dy += 2) for (let dx = -S * 2; dx <= S * 2; dx += 2) {
      const r = nccAt(a.lp.g, v.lp.g, w, h, dx, dy);
      if (r && r.overlap >= 0.45 && (!loc || r.c > loc.c)) loc = { ...r, dx, dy };
    }
    if (!loc) continue;
    for (let dy = loc.dy - 1; dy <= loc.dy + 1; dy++) for (let dx = loc.dx - 1; dx <= loc.dx + 1; dx++) {
      const r = nccAt(a.lp.g, v.lp.g, w, h, dx, dy);
      if (r && r.overlap >= 0.45 && r.c > loc.c) loc = { ...r, dx, dy };
    }
    if (!best || loc.c > best.c) best = { ...loc, v };
  }
  if (!best || best.c < 0.9) return null;
  // the match must hold on the content itself, not on a shared empty background
  const mA = contentMask(a.lp, a.bg, a.top);
  const mB0 = contentMask(sameSize(b0.lp, w, h), b0.bg, b0.top);
  const mB = flipMask(mB0, w, h, best.v.name === 'mirror' || best.v.name === 'rot180', best.v.name === 'flipV' || best.v.name === 'rot180');
  // frames, axes and panel borders are shared by different images of one figure: leave out an 8% margin
  const mg = Math.max(2, Math.round(0.08 * Math.min(w, h)));
  for (const m of [mA, mB]) for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (x < mg || y < mg || x >= w - mg || y >= h - mg) m[y * w + x] = 0;
  let contentPx = 0;
  for (const v of mA) contentPx += v;
  if (a.top < 20 || b0.top < 20 || contentPx < 0.03 * w * h) return null;
  const lpc = nccMaskedAt(a.lp.g, best.v.lp.g, mA, mB, w, h, best.dx, best.dy, 'union');
  if (!lpc || lpc.c < 0.88) return null;
  const hpr = nccMaskedAt(a.hp.g, best.v.hp.g, mA, mB, w, h, best.dx, best.dy, 'both');
  if (!hpr || hpr.c < 0.5) return null;                                     // same look, different noise: different image
  // and at full resolution, edges left out: blots and gels of one layout share their bands but never their grain
  const mx = best.v.name === 'mirror' || best.v.name === 'rot180', my = best.v.name === 'flipV' || best.v.name === 'rot180';
  const T = affineFrom((X, Y) => {
    let xb = (X + 0.5) * w / A.work.w - 0.5 - best.dx, yb = (Y + 0.5) * h / A.work.h - 0.5 - best.dy;
    if (mx) xb = w - 1 - xb;
    if (my) yb = h - 1 - yb;
    return { x: (xb + 0.5) * B.work.w / w - 0.5, y: (yb + 0.5) * B.work.h / h - 0.5 };
  });
  const sxr = A.work.w / w, syr = A.work.h / h;
  const nat = nativeCheck(A, B, T, { x: best.x0 * sxr, y: best.y0 * syr, w: (best.x1 - best.x0) * sxr, h: (best.y1 - best.y0) * syr });
  if (!similarEnough(nat)) return null;
  const sx = A.work.w / w, sy = A.work.h / h;
  const regionA = { x: best.x0 * sx, y: best.y0 * sy, w: (best.x1 - best.x0) * sx, h: (best.y1 - best.y0) * sy };
  const bx0 = best.x0 - best.dx, bx1 = best.x1 - best.dx, by0 = best.y0 - best.dy, by1 = best.y1 - best.dy;
  const tx = B.work.w / w, ty = B.work.h / h;
  const regionB = { x: bx0 * tx, y: by0 * ty, w: (bx1 - bx0) * tx, h: (by1 - by0) * ty };
  return { kind: best.overlap >= 0.85 && Math.abs(best.dx) + Math.abs(best.dy) <= 4 ? 'duplicate' : 'partial', correlation: Math.round(Math.min(best.c, nat.picture) * 100) / 100, noise: Math.round(nat.noise * 100) / 100, overlap: best.overlap, regionA, regionB,
    transform: { rotation: best.v.rot, flip: best.v.flip, scale: Math.sqrt((B.box.w * B.box.h) / (A.box.w * A.box.h)) } };
}

// ------------------------------------------------------------------ contained copies (one panel is a crop of another)
// Keypoints miss a crop when its few points mostly fall on the cut edges or on repeated texture (RANSAC finds no common
// position). Here the smaller panel, at several sizes and mirrored, is slid over the larger one: coarse (64 px), then
// finer, then at work resolution; the best place is verified pixel by pixel with the noise check, as every other match.

/** NCC of template T placed with its top-left corner at (x, y) of L */
function nccWindow(L, T, x, y, tStat) {
  // the window's sum and sum of squares from summed-area tables (made once per image); only the product is summed here
  const sat = L._sat || (L._sat = satOf(L)), W1 = L.w + 1;
  const p = y * W1 + x, q = (y + T.h) * W1 + x;
  const sl = sat.s[q + T.w] - sat.s[q] - sat.s[p + T.w] + sat.s[p], sll = sat.s2[q + T.w] - sat.s2[q] - sat.s2[p + T.w] + sat.s2[p];
  const Lg = L.g, Tg = T.g;
  let s0 = 0, s1 = 0, s2 = 0, s3 = 0;
  const tw = T.w, w4 = tw & ~3;
  for (let j = 0; j < T.h; j++) {
    const il = (y + j) * L.w + x, it = j * tw;
    let i = 0;
    for (; i < w4; i += 4) { s0 += Lg[il + i] * Tg[it + i]; s1 += Lg[il + i + 1] * Tg[it + i + 1]; s2 += Lg[il + i + 2] * Tg[it + i + 2]; s3 += Lg[il + i + 3] * Tg[it + i + 3]; }
    for (; i < tw; i++) s0 += Lg[il + i] * Tg[it + i];
  }
  const slt = s0 + s1 + s2 + s3;
  const n = T.w * T.h;
  const den = Math.sqrt(Math.max(1e-9, (n * sll - sl * sl) * tStat.var));
  return (n * slt - sl * tStat.sum) / den;
}
function satOf(L) {
  const W1 = L.w + 1, s = new Float64Array(W1 * (L.h + 1)), s2 = new Float64Array(W1 * (L.h + 1));
  for (let y = 0; y < L.h; y++) {
    let r = 0, r2 = 0;
    for (let x = 0; x < L.w; x++) {
      const v = L.g[y * L.w + x];
      r += v; r2 += v * v;
      s[(y + 1) * W1 + x + 1] = s[y * W1 + x + 1] + r; s2[(y + 1) * W1 + x + 1] = s2[y * W1 + x + 1] + r2;
    }
  }
  return { s, s2 };
}
const tStatOf = T => { let s = 0, s2 = 0; for (const v of T.g) { s += v; s2 += v * v; } return { sum: s, var: T.g.length * s2 - s * s }; };

/** Best placement of S (scaled by r, optionally mirrored) in L at one level; candidates restricted to a window */
function placeAt(L, Sg, f, rs, win) {
  let best = null;
  for (const r of rs) {
    const tw = Math.round(Sg.w * r * f), th = Math.round(Sg.h * r * f);
    if (tw < 10 || th < 10 || tw > L.w || th > L.h) continue;
    const T = resizeGray(Sg, tw, th), st = tStatOf(T);
    if (st.var <= 0) continue;
    const x0 = win ? Math.max(0, win.x0) : 0, x1 = Math.min(L.w - tw, win ? win.x1 : L.w), y0 = win ? Math.max(0, win.y0) : 0, y1 = Math.min(L.h - th, win ? win.y1 : L.h);
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const c = nccWindow(L, T, x, y, st);
      if (!best || c > best.c) best = { c, x, y, r, tw, th };
    }
  }
  return best;
}

function pairContained(A, B) {
  if (!A.workGray || !B.workGray || A.type === 'chart' || B.type === 'chart' || !A.features || !B.features) return null;
  const swap = A.box.w * A.box.h < B.box.w * B.box.h;
  const L = swap ? B : A, S = swap ? A : B;
  // cheap gate: some shared keypoints (a crop keeps part of the larger panel's texture); unrelated panels rarely do
  const shared = Math.max(matchFeatures(L.features, S.features).length, matchFeatures(L.features, S.flipped).length);
  if (shared < 12) return null;
  const Lg = L.workGray;
  const fc = Math.min(1, 96 / Math.max(Lg.w, Lg.h)), fm = Math.min(1, 180 / Math.max(Lg.w, Lg.h));
  // the larger panel's reduced copies (and their summed-area tables) serve every pair it is in
  const lv = L._levels || (L._levels = { Lc: resizeGray(Lg, Lg.w * fc, Lg.h * fc), Lm: fm < 1 ? resizeGray(Lg, Lg.w * fm, Lg.h * fm) : Lg });
  const { Lc, Lm } = lv;
  const rs = [];
  for (let r = 0.25; r <= 4.01; r *= 1.1) rs.push(r);
  let best = null;
  for (const mirror of [false, true]) {
    const Sg = mirror ? S._mirrored || (S._mirrored = flipH(S.workGray)) : S.workGray;
    // a crop covers 8-85 % of the larger panel; a whole copy is the duplicate checks' work
    const fit = rs.filter(r => { const a = (Sg.w * r * Sg.h * r) / (Lg.w * Lg.h); return a >= 0.08 && a <= 0.85; });
    const c = placeAt(Lc, Sg, fc, fit, null);
    if (!c || c.c < 0.5) continue;
    // finer level: around the coarse place, neighbouring sizes
    const k1 = fm / fc, rs1 = [c.r / 1.05, c.r, c.r * 1.05];
    const m = placeAt(Lm, Sg, fm, rs1, { x0: Math.floor(c.x * k1) - 3, x1: Math.ceil(c.x * k1) + 3, y0: Math.floor(c.y * k1) - 3, y1: Math.ceil(c.y * k1) + 3 });
    if (!m) continue;
    let fine = m;
    if (fm < 1) {
      const k2 = 1 / fm;
      // a crop is often not resized: 1:1 is tried whenever the estimate is close to it
      fine = placeAt(Lg, Sg, 1, [m.r / 1.02, m.r, m.r * 1.02, ...(Math.abs(Math.log(m.r)) < 0.03 ? [1] : [])], { x0: Math.floor(m.x * k2) - 2, x1: Math.ceil(m.x * k2) + 2, y0: Math.floor(m.y * k2) - 2, y1: Math.ceil(m.y * k2) + 2 }) || m;
    }
    if (!best || fine.c > best.c) best = { ...fine, mirror, Sg };
  }
  if (!best || best.c < 0.75) return null;   // the decision is the pixel and noise check below
  // L work -> S work for the placed crop (mirrored when found so)
  const { x: X, y: Y, r, mirror } = best;
  const lToS = (x, y) => { let sx = (x - X + 0.5) / r - 0.5; const sy = (y - Y + 0.5) / r - 0.5; if (mirror) sx = S.work.w - 1 - sx; return { x: sx, y: sy }; };
  const sToL = (x, y) => { const sx = mirror ? S.work.w - 1 - x : x; return { x: X + (sx + 0.5) * r - 0.5, y: Y + (y + 0.5) * r - 0.5 }; };
  const regionL = { x: X, y: Y, w: best.tw, h: best.th }, regionS = { x: 0, y: 0, w: S.work.w, h: S.work.h };
  const v = swap ? nativeCheck(S, L, affineFrom(sToL), regionS) : nativeCheck(L, S, affineFrom(lToS), regionL);
  if (!similarEnough(v)) return null;
  return { kind: 'partial', method: 'crop', correlation: Math.round(best.c * 100) / 100, verification: v, coverage: Math.round((best.tw * best.th) / (Lg.w * Lg.h) * 100),
    regionA: swap ? regionS : regionL, regionB: swap ? regionL : regionS,
    transform: { rotation: 0, flip: mirror, scale: swap ? r : 1 / r } };
}

// ------------------------------------------------------------------ dense cloned-area search
// Every 8x8 patch of the panel (at the clone size) gets its nearest look-alike elsewhere in the panel by PatchMatch
// (random offsets improved by the neighbours' offsets and a shrinking random search), as in dense-field copy-move
// detection (Cozzolino et al., IEEE TIFS 2015). A cloned area is a connected region whose patches all point the same way;
// unlike the exact block keys it also finds copies that were recompressed, brightened or slightly blurred. Each region is
// then measured over its own pixels (DENSE_RULE). BioFors IDD, 8 Nov 2026 (tuned on half of the papers, checked on the
// other half): with the block filter in selfClone, 31 -> 39 of 78 annotated clones located, clean images reported
// 35 -> 23 of 233.
const DP = 8, DD = 16;
// accepted region: area (patch positions) and both sides (px) at least, picture and flat-pixel noise agreement, real
// texture in the noise (not a smooth band), and for blots near-identical pixels (neighbouring lanes look alike).
// hstd 5 until 29 Nov 2026: faint lanes copied next to each other (noise texture 3.5 - 4.5) were left out; at 2.5 one more
// BioFors clone of 78 is located and no clean image of 236 is added
const DENSE_RULE = { area: 600, side: 20, lp: 0.8, hpFlat: 0.6, hstd: 2.5, blotExact: 0.4, blotHpFlat: 0.7 };

export function denseClone(img, { minShift = 16, iters = 5, minVar = 25, minArea = 150, owner = null } = {}) {
  const { w, h, g } = img;
  const W = w - DP + 1, H = h - DP + 1;
  if (W < 24 || H < 24) return [];
  const N = W * H;
  // owner (one per pixel, -1 off any panel): a canvas of several panels, where a patch must lie inside one panel and its
  // match inside another panel
  let po = null;
  if (owner) {
    po = new Int32Array(N);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const o = owner[y * w + x]; po[y * W + x] = o >= 0 && owner[(y + DP - 1) * w + x + DP - 1] === o ? o : -1; }
  }
  // patch feature: the 8x8 patch averaged 2x2 (4x4 values), mean removed; the 2x2 averages are computed once
  const q = new Float32Array(w * h);
  for (let y = 0; y + 1 < h; y++) for (let x = 0; x + 1 < w; x++) { const i = y * w + x; q[i] = (g[i] + g[i + 1] + g[i + w] + g[i + w + 1]) / 4; }
  const F = new Float32Array(N * DD), ok = new Uint8Array(N);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let sm = 0, s2 = 0;
    const o = (y * W + x) * DD;
    for (let by = 0; by < 4; by++) for (let bx = 0; bx < 4; bx++) {
      const v = q[(y + by * 2) * w + x + bx * 2];
      F[o + by * 4 + bx] = v; sm += v; s2 += v * v;
    }
    const m = sm / DD;
    for (let k = 0; k < DD; k++) F[o + k] -= m;
    ok[y * W + x] = s2 / DD - m * m >= minVar && (!po || po[y * W + x] >= 0) ? 1 : 0;
  }
  const ox = new Int16Array(N), oy = new Int16Array(N), err = new Float32Array(N).fill(Infinity);
  let seed = 1;
  const rnd = () => { seed ^= seed << 13; seed >>>= 0; seed ^= seed >>> 17; seed ^= seed << 5; seed >>>= 0; return seed / 4294967296; };
  const tryOff = (x, y, dx, dy) => {
    if (dx * dx + dy * dy < minShift * minShift) return;
    const tx = x + dx, ty = y + dy;
    if (tx < 0 || ty < 0 || tx >= W || ty >= H) return;
    const i = y * W + x, j = ty * W + tx;
    if (!ok[j]) return;
    if (po && po[i] === po[j]) return;
    const best = err[i];
    let d = 0;
    for (let k = 0, a = i * DD, b = j * DD; k < DD; k++) { const t = F[a + k] - F[b + k]; d += t * t; if (d >= best) return; }
    err[i] = d; ox[i] = dx; oy[i] = dy;
  };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (ok[y * W + x]) for (let t = 0; t < 3; t++) tryOff(x, y, Math.floor(rnd() * W) - x, Math.floor(rnd() * H) - y);
  const R = Math.max(W, H);
  // always every iteration: a time limit (1.5 s until 28 Nov 2026) stopped large panels sooner on a slower computer, and
  // the regions found change with the number of iterations, so one manuscript gave different findings on different machines
  for (let it = 0; it < iters; it++) {
    const fwd = it % 2 === 0, st = fwd ? -1 : 1;
    for (let yy = 0; yy < H; yy++) {
      const y = fwd ? yy : H - 1 - yy;
      for (let xx = 0; xx < W; xx++) {
        const x = fwd ? xx : W - 1 - xx, i = y * W + x;
        if (!ok[i]) continue;
        const nx = x + st, ny = y + st;
        if (nx >= 0 && nx < W) { const j = y * W + nx; if (err[j] < Infinity) tryOff(x, y, ox[j], oy[j]); }
        if (ny >= 0 && ny < H) { const j = ny * W + x; if (err[j] < Infinity) tryOff(x, y, ox[j], oy[j]); }
        for (let r = R; r >= 1; r = Math.floor(r / 2)) tryOff(x, y, ox[i] + Math.round((rnd() * 2 - 1) * r), oy[i] + Math.round((rnd() * 2 - 1) * r));
      }
    }
  }
  // consistent offsets: most of the 5x5 neighbours point the same way (+-1 px)
  const cons = new Uint8Array(N);
  for (let y = 2; y < H - 2; y++) for (let x = 2; x < W - 2; x++) {
    const i = y * W + x;
    if (!ok[i] || err[i] === Infinity) continue;
    let n = 0;
    for (let v = -2; v <= 2; v++) for (let u = -2; u <= 2; u++) { const j = (y + v) * W + x + u; if (Math.abs(ox[j] - ox[i]) <= 1 && Math.abs(oy[j] - oy[i]) <= 1) n++; }
    if (n >= 15) cons[i] = 1;
  }
  const lab = new Int32Array(N).fill(-1), out = [], stack = [];
  for (let i0 = 0; i0 < N; i0++) {
    if (!cons[i0] || lab[i0] >= 0) continue;
    const px = [];
    lab[i0] = 1; stack.push(i0);
    while (stack.length) {
      const i = stack.pop(); px.push(i);
      const x = i % W, y = (i - x) / W;
      for (const [u, v] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const xx = x + u, yy = y + v;
        if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
        const j = yy * W + xx;
        if (!cons[j] || lab[j] >= 0 || Math.abs(ox[j] - ox[i]) > 1 || Math.abs(oy[j] - oy[i]) > 1) continue;
        lab[j] = 1; stack.push(j);
      }
    }
    if (px.length < minArea) continue;
    const med = arr => arr.sort((a, b) => a - b)[arr.length >> 1];
    const dx = med(px.map(i => ox[i])), dy = med(px.map(i => oy[i]));
    let x0 = W, y0 = H, x1 = 0, y1 = 0;
    for (const i of px) { const x = i % W, y = (i - x) / W; if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; }
    out.push({ dx, dy, area: px.length, px, W, ...(po ? { owner: po[i0], target: po[i0 + dy * W + dx] ?? -1 } : {}), a: { x: x0, y: y0, w: x1 - x0 + DP, h: y1 - y0 + DP }, b: { x: x0 + dx, y: y0 + dy, w: x1 - x0 + DP, h: y1 - y0 + DP } });
  }
  // a copy is found from both ends (source -> copy, copy -> source): one of the two is kept
  const kept = [];
  for (const c of out.sort((p, q) => q.area - p.area)) {
    if (kept.some(k => Math.abs(k.dx + c.dx) <= 2 && Math.abs(k.dy + c.dy) <= 2 && Math.abs(k.a.x - c.b.x) < 12 && Math.abs(k.a.y - c.b.y) < 12)) continue;
    kept.push(c);
  }
  return kept;
}

/**
 * Agreement of an area and its copy over the area's own pixels: picture (lp), noise residual (hp) and noise residual on
 * the flatter half of the pixels (hpFlat - band and cell edges left out, so only the fine grain counts), share of
 * near-identical pixels (exact), and the strength of the noise (hstd: a smooth band has none to compare).
 * c: { px (patch positions on a grid of width W), W, dx, dy }
 */
export function areaAgreement(img, c) {
  const { w, g } = img;
  const sm = img._sm || (img._sm = blur(img, 1.5));
  const A = [], B = [], Ah = [], Bh = [], grad = [];
  for (const i of c.px) {
    const x = i % c.W, y = (i - x) / c.W;
    for (const [u, v] of [[2, 2], [5, 2], [2, 5], [5, 5], [3, 3], [4, 4]]) {
      const p = (y + v) * w + x + u, q = (y + v + c.dy) * w + x + u + c.dx;
      if (p - w < 0 || p + w >= g.length || q < 0 || q >= g.length) continue;
      A.push(g[p]); B.push(g[q]); Ah.push(g[p] - sm.g[p]); Bh.push(g[q] - sm.g[q]);
      grad.push(Math.abs(sm.g[p + 1] - sm.g[p - 1]) + Math.abs(sm.g[p + w] - sm.g[p - w]));
    }
  }
  if (A.length < 30) return null;
  const corr = (a, b, keep) => {
    let n = 0, s1 = 0, s2 = 0, s11 = 0, s22 = 0, s12 = 0;
    for (let k = 0; k < a.length; k++) { if (keep && !keep[k]) continue; n++; s1 += a[k]; s2 += b[k]; s11 += a[k] * a[k]; s22 += b[k] * b[k]; s12 += a[k] * b[k]; }
    return n < 30 ? 0 : (n * s12 - s1 * s2) / Math.sqrt(Math.max(1e-9, (n * s11 - s1 * s1) * (n * s22 - s2 * s2)));
  };
  const gmed = grad.slice().sort((a, b) => a - b)[grad.length >> 1];
  const sd = arr => { let m = 0; for (const v of arr) m += v; m /= arr.length; let q = 0; for (const v of arr) q += (v - m) ** 2; return Math.sqrt(q / arr.length); };
  let exact = 0;
  for (let k = 0; k < A.length; k++) if (Math.abs(A[k] - B[k]) <= 3) exact++;
  return { lp: corr(A, B), hp: corr(Ah, Bh), hpFlat: corr(Ah, Bh, grad.map(v => v <= gmed)), exact: exact / A.length, hstd: sd(Ah) };
}

/** The same measures for two same-size boxes (a block finding), sampled every second pixel */
function boxAgreement(img, a, b) {
  const W = img.w - DP + 1, px = [];
  const ax = Math.round(a.x), ay = Math.round(a.y), dx = Math.round(b.x) - ax, dy = Math.round(b.y) - ay;
  for (let y = ay; y + DP <= ay + a.h; y += 2) for (let x = ax; x + DP <= ax + a.w; x += 2) {
    if (x >= 0 && y >= 0 && x + dx >= 0 && y + dy >= 0 && x + DP <= img.w && x + dx + DP <= img.w && y + DP <= img.h && y + dy + DP <= img.h) px.push(y * W + x);
  }
  return px.length >= 4 ? areaAgreement(img, { px, W, dx, dy }) : null;
}

// ------------------------------------------------------------------ trained clone verifier
// The three searches (keypoints, blocks, dense) propose cloned areas with loose limits; a gradient-boosted tree model
// trained on BioFors (expert-annotated cloned areas and clean figures, scripts/train-image-models.mjs) decides which
// proposals are real copies, in place of the hand-set limits. Without a model the hand-set limits apply (ruleClone).

/** Measures of one proposal that the model reads (names are the model's feature names) */
function cloneFeatures(P, CG, toClone, c, nCands) {
  const s = r => ({ x: r.x * toClone, y: r.y * toClone, w: r.w * toClone, h: r.h * toClone });
  const v = boxAgreement(CG, s(c.regionA), s(c.regionB)) || {};
  const A = c.regionA, B = c.regionB, W = P.work.w, H = P.work.h;
  const st = CG._st || (CG._st = (() => { let m = 0, q = 0; for (const x of CG.g) { m += x; q += x * x; } m /= CG.g.length; return { m, sd: Math.sqrt(Math.max(0, q / CG.g.length - m * m)) }; })());
  return {
    kp: c.method === 'keypoints' ? 1 : 0, blk: c.method === 'blocks' ? 1 : 0, dns: c.method === 'dense' ? 1 : 0,
    inliers: c.inliers || 0, blocks: c.blocks || 0, area: Math.log1p(c.area || 0),
    lp: c.pixel?.lp ?? 0, hp: c.pixel?.hp ?? 0,
    blp: v.lp ?? 0, bhp: v.hp ?? 0, bhpFlat: v.hpFlat ?? 0, bexact: v.exact ?? 0, bhstd: v.hstd ?? 0,
    frac: (A.w * A.h) / (W * H), side: Math.min(A.w, A.h) / Math.max(W, H), aspect: Math.min(A.w, A.h) / Math.max(1, Math.max(A.w, A.h)),
    shift: Math.hypot(B.x - A.x, B.y - A.y) / Math.hypot(W, H), dxr: Math.abs(B.x - A.x) / W, dyr: Math.abs(B.y - A.y) / H,
    rot: Math.abs(c.transform?.rotation || 0), scl: Math.abs(Math.log(c.transform?.scale || 1)),
    blot: P.type === 'blot' ? 1 : 0, micro: P.type === 'microscopy' ? 1 : 0, gray: P.type === 'grayscale' ? 1 : 0,
    pmean: st.m, psd: st.sd, ncand: nCands
  };
}

/** Every proposal of the three searches with loose limits, each with its measures (training and the model path) */
export function cloneCandidates(P) {
  const out = [];
  if (P.features && P.features.pts.length >= 20) {
    const matches = matchFeatures(P.features, P.features, { self: true, minShift: 24, ratio: 0.8, maxDist: 50 });
    if (matches.length >= 8) {
      const r = ransac(matches, P.features, P.features, { minShift: 24 });
      if (r && r.inliers.length >= 8) {
        const a = bbox(r.inliers.map(m => P.features.pts[m.i])), b = bbox(r.inliers.map(m => P.features.pts[m.j]));
        const overlap = !(a.x + a.w < b.x || b.x + b.w < a.x || a.y + a.h < b.y || b.y + b.h < a.y);
        const v = !overlap && a.w > 12 && a.h > 12 ? verifyMapped(P, P, r.inliers.map(m => P.features.pts[m.i]), r.inliers.map(m => P.features.pts[m.j]), a) : null;
        if (v) out.push({ kind: 'clone', method: 'keypoints', inliers: r.inliers.length, pixel: { lp: v.picture, hp: v.noise }, regionA: a, regionB: b, transform: { rotation: r.rotation, flip: false, scale: r.scale } });
      }
    }
  }
  if (!P.blank && P.type !== 'chart') {
    const sizes = [[P.cloneGray || P.workGray, P.scale / (P.cloneScale || P.scale)]];
    if (P.cloneGray && P.cloneGray !== P.workGray) sizes.push([P.workGray, 1]);
    for (const [g, k] of sizes) for (const c of copyMoveBlocks(g, { step: 2, quant: 20, neigh: 12, minBlocks: 12, minVar: 15, verify: true, minLp: 0.6, minHp: 0.1, keep: 5 })) {
      const a = { x: c.a.x * k, y: c.a.y * k, w: c.a.w * k, h: c.a.h * k }, b = { x: c.b.x * k, y: c.b.y * k, w: c.b.w * k, h: c.b.h * k };
      if (out.some(o => o.method === 'blocks' && Math.abs(o.regionA.x - a.x) < 20 && Math.abs(o.regionA.y - a.y) < 20)) continue;
      out.push({ kind: 'clone', method: 'blocks', blocks: c.blocks, pixel: c.pixel, regionA: a, regionB: b, transform: { rotation: 0, flip: false, scale: 1 } });
    }
    const CG = P.cloneGray || P.workGray, k = (P.cloneGray ? P.scale / P.cloneScale : 1);
    for (const c of denseClone(CG)) {
      if (c.area < 200 || Math.min(c.a.w, c.a.h) < 12) continue;
      const v = areaAgreement(CG, c);
      if (!v || v.lp < 0.5) continue;
      out.push({ kind: 'clone', method: 'dense', area: Math.round(c.area * k * k), pixel: { lp: v.lp, hp: v.hpFlat }, regionA: { x: c.a.x * k, y: c.a.y * k, w: c.a.w * k, h: c.a.h * k }, regionB: { x: c.b.x * k, y: c.b.y * k, w: c.b.w * k, h: c.b.h * k }, transform: { rotation: 0, flip: false, scale: 1 } });
    }
  }
  const CG = P.cloneGray || P.workGray, toClone = (P.cloneScale || P.scale) / P.scale;
  for (const c of out) c.x = cloneFeatures(P, CG, toClone, c, out.length);
  return out;
}

/** Cloned areas accepted by the trained model; prob kept for the level and the description */
function modelClone(P) {
  const out = [];
  const cands = cloneCandidates(P).map(c => ({ ...c, prob: predict(CLONE_MODEL, vector(CLONE_MODEL, c.x)) })).sort((a, b) => b.prob - a.prob);
  for (const c of cands) {
    if (c.prob < CLONE_MODEL.medium) break;
    if (out.some(o => [o.regionA, o.regionB].some(r => [c.regionA, c.regionB].some(q => Math.abs(r.x - q.x) < 20 && Math.abs(r.y - q.y) < 20)))) continue;
    out.push(c);
  }
  return out;
}

function selfClone(P) {
  return CLONE_MODEL ? modelClone(P) : ruleClone(P);
}

/**
 * An area pasted again mirrored (or mirrored and rotated) inside the panel: its keypoints matched against those of the
 * mirrored panel, where the copy is only moved or turned (the transform RANSAC fits). Until 29 Nov 2026 only unmirrored
 * copies were searched. BioFors IDD: 2 of 78 annotated clones (an upside-down copy) are found this way; on 236 clean
 * images no area passes the 95 % picture agreement (the closest, a symmetric blot band, 89 %). Its fine noise is not
 * required: the mirrored copies were resampled. Always a finding to check.
 */
const MIRROR_RULE = { inliers: 10, picture: 0.95 };
function mirrorClone(P) {
  if (!P.features || !P.flipped || P.features.pts.length < 20) return null;
  const W = P.work.w;
  // the mirrored panel's keypoints at their place in the panel: points too close to their own mirror place are not copies
  const back = { ...P.flipped, pts: P.flipped.pts.map(p => ({ ...p, x: W - 1 - p.x })) };
  const matches = matchFeatures(P.features, back, { self: true, minShift: 24, ratio: 0.8, maxDist: 50 });
  if (matches.length < 8) return null;
  const r = ransac(matches, P.features, P.flipped, { minShift: 0 });
  if (!r || r.inliers.length < MIRROR_RULE.inliers) return null;
  const ptsA = r.inliers.map(m => P.features.pts[m.i]), ptsB = r.inliers.map(m => back.pts[m.j]);
  const a = bbox(ptsA), b = bbox(ptsB);
  if (!(a.x + a.w < b.x || b.x + b.w < a.x || a.y + a.h < b.y || b.y + b.h < a.y) || a.w <= 12 || a.h <= 12) return null;
  const v = verifyMapped(P, P, ptsA, ptsB, a);
  if (!v || v.picture < MIRROR_RULE.picture) return null;
  return { kind: 'clone', method: 'keypoints', mirrored: true, inliers: r.inliers.length, pixel: { lp: v.picture, hp: v.noise }, regionA: a, regionB: b, transform: { rotation: r.rotation, flip: true, scale: r.scale } };
}

function ruleClone(P) {
  const out = [];
  if (P.features && P.features.pts.length >= 20) {
    const matches = matchFeatures(P.features, P.features, { self: true, minShift: 24, ratio: 0.8, maxDist: 50 });
    if (matches.length >= 8) {
      const r = ransac(matches, P.features, P.features, { minShift: 24 });
      // BioFors IDD: annotated clones had 14+ agreeing points, clean images at most 11
      if (r && r.inliers.length >= 13) {
        const a = bbox(r.inliers.map(m => P.features.pts[m.i])), b = bbox(r.inliers.map(m => P.features.pts[m.j]));
        const overlap = !(a.x + a.w < b.x || b.x + b.w < a.x || a.y + a.h < b.y || b.y + b.h < a.y);
        // the copied area must be at least 80 % similar pixel by pixel and share its noise (repeated textures do not)
        const v = !overlap && a.w > 12 && a.h > 12 ? verifyMapped(P, P, r.inliers.map(m => P.features.pts[m.i]), r.inliers.map(m => P.features.pts[m.j]), a) : null;
        if (similarEnough(v)) out.push({ kind: 'clone', method: 'keypoints', inliers: r.inliers.length, pixel: { lp: v.picture, hp: v.noise }, regionA: a, regionB: b, transform: { rotation: r.rotation, flip: false, scale: r.scale } });
      }
    }
  }
  const mirrored = mirrorClone(P);
  if (mirrored && !out.some(o => Math.abs(o.regionA.x - mirrored.regionA.x) < 20 && Math.abs(o.regionA.y - mirrored.regionA.y) < 20)) out.push(mirrored);
  if (!P.blank && P.type !== 'chart') {
    // tolerant block matching (survives JPEG recompression), every candidate verified pixel by pixel
    // searched at the larger clone size and at the work size: resampling can split a copy's fine noise from its source's
    // at one size and not at the other. Block positions are scaled to the work image, as every other finding
    const sizes = [[P.cloneGray || P.workGray, P.scale / (P.cloneScale || P.scale)]];
    if (P.cloneGray && P.cloneGray !== P.workGray) sizes.push([P.workGray, 1]);
    // step 2 (blocks every second pixel): at step 1 untouched microscopy textures gave several false cloned areas each (7 Nov tests)
    const found = sizes.flatMap(([g, k]) => copyMoveBlocks(g, { step: 2, quant: 20, neigh: 12, minBlocks: 15, minVar: 15, verify: true })
      .map(c0 => ({ ...c0, a: { x: c0.a.x * k, y: c0.a.y * k, w: c0.a.w * k, h: c0.a.h * k }, b: { x: c0.b.x * k, y: c0.b.y * k, w: c0.b.w * k, h: c0.b.h * k } })));
    const CG = P.cloneGray || P.workGray, toClone = (P.cloneScale || P.scale) / P.scale;
    for (const c of found) {
      // the copied area must also share its fine noise; repeated textures (membrane, tissue) match only in the picture
      if ((c.pixel?.hp ?? 1) < 0.55 || (c.pixel?.lp ?? 1) < MIN_SIMILARITY) continue;
      if (out.some(o => Math.abs(o.regionA.x - c.a.x) < 20 && Math.abs(o.regionA.y - c.a.y) < 20)) continue;
      // below the strong level: a finding whose fine grain does not agree on the flat pixels and whose pixels are mostly
      // not identical is a look-alike (neighbouring blot lanes, tissue texture). BioFors, 8 Nov 2026: 12 of 35 reports on
      // clean images removed, no annotated clone lost
      if (!(c.blocks >= 80 && (c.pixel?.hp ?? 0) >= 0.8)) {
        const s = r => ({ x: r.x * toClone, y: r.y * toClone, w: r.w * toClone, h: r.h * toClone });
        const v = boxAgreement(CG, s(c.a), s(c.b));
        if (v && v.hpFlat < 0.5 && v.exact < 0.6) continue;
      }
      out.push({ kind: 'clone', method: 'blocks', blocks: c.blocks, pixel: c.pixel, regionA: c.a, regionB: c.b, transform: { rotation: 0, flip: false, scale: 1 } });
    }
    // faint panels (pale blots, phase contrast): blocks of little contrast are left out above; a copy at least 80 blocks
    // long, 90 % similar and sharing its noise is taken from them too. BioFors IDD, 29 Nov 2026: 1 more of 78 annotated
    // clones located, no clean image of 236 added
    const kc = P.scale / (P.cloneScale || P.scale);
    for (const c of copyMoveBlocks(CG, { step: 2, quant: 20, neigh: 12, minBlocks: 80, minVar: 5, verify: true, minLp: 0.9, minHp: 0.7, keep: 3 })) {
      const a = { x: c.a.x * kc, y: c.a.y * kc, w: c.a.w * kc, h: c.a.h * kc }, b = { x: c.b.x * kc, y: c.b.y * kc, w: c.b.w * kc, h: c.b.h * kc };
      if (out.some(o => Math.abs(o.regionA.x - a.x) < 20 && Math.abs(o.regionA.y - a.y) < 20)) continue;
      out.push({ kind: 'clone', method: 'blocks', blocks: c.blocks, pixel: c.pixel, regionA: a, regionB: b, transform: { rotation: 0, flip: false, scale: 1 } });
    }
    // dense search: copies the exact block keys miss (recompressed, brightened, slightly blurred)
    const k = 1 / toClone;
    for (const c of denseClone(CG)) {
      const R = DENSE_RULE;
      if (c.area < R.area || Math.min(c.a.w, c.a.h) < R.side) continue;
      const v = areaAgreement(CG, c);
      if (!v || v.lp < R.lp || v.hpFlat < R.hpFlat || v.hstd < R.hstd || (P.type === 'blot' && (v.exact < R.blotExact || v.hpFlat < R.blotHpFlat))) continue;
      const a = { x: c.a.x * k, y: c.a.y * k, w: c.a.w * k, h: c.a.h * k }, b = { x: c.b.x * k, y: c.b.y * k, w: c.b.w * k, h: c.b.h * k };
      if (out.some(o => [o.regionA, o.regionB].some(r => Math.abs(r.x - a.x) < 20 && Math.abs(r.y - a.y) < 20))) continue;
      out.push({ kind: 'clone', method: 'dense', area: Math.round(c.area * k * k), pixel: { lp: v.lp, hp: v.hpFlat }, regionA: a, regionB: b, transform: { rotation: 0, flip: false, scale: 1 } });
    }
  }
  return out;
}

/** Map a box in panel work coordinates to original image pixels */
// ------------------------------------------------------------------ the same field at another magnification
// One panel a close-up of part of another (Fig. 9O = the lower right of 9M, 2.7x): often a second photograph through a
// stronger objective, not a digital crop, so the fine noise and detail differ and the crop check (pixel copies) misses it.
// Keypoints matched loosely give the zoom and position (few agree: the shared area is small in the wider panel); the
// close-up, shrunk to that area, must then match the wider panel's pixels there, and better than anywhere else in it.
// BioFors, 28 Nov 2026: 0 of 53,073 pairs of unrelated microscopy panels (two random samples) reported; Fig. 9M / 9O of
// manuscript 16941 found (picture 0.61, margin 0.37). Strong (c and margin both clear) is reported as high: a close-up
// labelled as such is normal, which the legend shows and the editor decides.
export const ZOOM_RULE = { minZoom: 1.4, maxZoom: 4.5, inliers: 5, maxRotation: 0.1, inside: 0.7, minSide: 24, c: 0.5, margin: 0.15, strongC: 0.55, strongMargin: 0.25, geoInliers: 15, structure: 0.4, structureBlur: 2 };

function zoomPlace(L, S, s, tx, ty) {
  // S work = s * L work + t (rotation left out: under maxRotation): the close-up's frame in the wider panel
  const Lb = L._zoomBlur || (L._zoomBlur = blur(L.workGray, 0.8));
  let best = null;
  for (const q of [0.94, 0.97, 1, 1.03, 1.06]) {
    const z = s * q;
    const cx = (S.work.w / 2 - tx) / s, cy = (S.work.h / 2 - ty) / s; // centre kept, size varied
    const rw = S.work.w / z, rh = S.work.h / z;
    const x0 = Math.max(0, Math.round(cx - rw / 2)), y0 = Math.max(0, Math.round(cy - rh / 2));
    const x1 = Math.min(L.work.w, Math.round(cx + rw / 2)), y1 = Math.min(L.work.h, Math.round(cy + rh / 2));
    const tw = x1 - x0, th = y1 - y0;
    if (tw < ZOOM_RULE.minSide || th < ZOOM_RULE.minSide || (tw * th) / (rw * rh) < ZOOM_RULE.inside) continue;
    // the part of the close-up that lies inside the wider panel, shrunk to its size there
    const sBox = { x: (x0 - (cx - rw / 2)) * z, y: (y0 - (cy - rh / 2)) * z, w: tw * z, h: th * z };
    const T = resizeGray(S.workGray, tw, th, sBox), st = tStatOf(T);
    if (st.var <= 0) continue;
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
      const x = x0 + dx, y = y0 + dy;
      if (x < 0 || y < 0 || x + tw > L.work.w || y + th > L.work.h) continue;
      const c = nccWindow(Lb, T, x, y, st);
      if (!best || c > best.c) best = { c, zoom: z, region: { x, y, w: tw, h: th }, T, st };
    }
  }
  return best;
}

function halfFeatures(P) {
  if (!P._half) {
    const h = resizeGray(P.workGray, P.work.w / 2, P.work.h / 2), f = orb(h);
    const kx = P.work.w / h.w, ky = P.work.h / h.h;
    P._half = { pts: f.pts.map(p => ({ ...p, x: (p.x + 0.5) * kx - 0.5, y: (p.y + 0.5) * ky - 0.5 })), desc: f.desc };
  }
  return P._half;
}

export function pairZoom(A, B, all = false) {
  const skip = P => !P.features || P.type === 'chart' || P.type === 'blot';
  if (skip(A) || skip(B)) return null;
  let best = null;
  // either panel may be the close-up
  for (const [L, S] of [[A, B], [B, A]]) {
    // the keypoint pyramid spans 2.4x: the close-up is also matched at half size, which brings 2-4.5x within reach
    // (its points are given back in the close-up's own coordinates, so the transform is the real one)
    let r = null;
    for (const FS of [S.features, halfFeatures(S)]) {
      const m = matchFeatures(L.features, FS, { ratio: 0.95 });
      if (m.length < 8) continue;
      const t = ransac(m, L.features, FS, { minScale: ZOOM_RULE.minZoom, maxScale: ZOOM_RULE.maxZoom });
      if (t && (!r || t.inliers.length > r.inliers.length)) r = t;
    }
    if (!r || r.inliers.length < ZOOM_RULE.inliers || Math.abs(Math.atan2(Math.sin(r.rotation), Math.cos(r.rotation))) > ZOOM_RULE.maxRotation) continue;
    const p = zoomPlace(L, S, r.scale, r.tx, r.ty);
    if (!p) continue;
    // the place must also be where the close-up fits best in the whole wider panel: on smooth or repetitive pictures
    // a few chance keypoints land anywhere, and the pixels there agree no better than at many other places
    const { T, st } = p, Lb = L._zoomBlur;
    // a close-up of nearly the whole wider panel is the duplicate checks' work, and leaves nowhere else to compare
    if (p.region.w > L.work.w * 0.8 && p.region.h > L.work.h * 0.8) continue;
    let elsewhere = -1;
    {
      const far = Math.max(p.region.w, p.region.h) / 3;
      for (let y = 0; y + T.h <= L.work.h; y += 2) for (let x = 0; x + T.w <= L.work.w; x += 2) {
        if (Math.hypot(x - p.region.x, y - p.region.y) < far) continue;
        elsewhere = Math.max(elsewhere, nccWindow(Lb, T, x, y, st));
      }
    }
    if (elsewhere === -1) continue;
    p.margin = p.c - elsewhere;
    p.structure = zoomStructure(L, p);
    if (!best || p.c > best.c) best = { ...p, inliers: r.inliers.length, wide: L, close: S };
  }
  if (!best || all) return best;
  if (best.c >= ZOOM_RULE.c && best.margin >= ZOOM_RULE.margin) return best;
  // a close-up sharper than its area in the wider panel (cut from the higher-resolution original, or another photograph
  // of the same field): its fine texture differs, so the pixel test fails, but many keypoints agree on one scale and
  // place and the two agree once blurred alike (report 335, Fig. 9: panels B and O, 23 and 18 points; chance pairs 5-6)
  if (best.inliers >= ZOOM_RULE.geoInliers && best.structure >= ZOOM_RULE.structure) return { ...best, byGeometry: true };
  return null;
}

/** The close-up and its area in the wider panel compared after the same strong blur: their shared structures only */
function zoomStructure(L, p) {
  const Lb = L._zoomBlur2 || (L._zoomBlur2 = blur(L.workGray, ZOOM_RULE.structureBlur));
  const T = blur(p.T, ZOOM_RULE.structureBlur), st = tStatOf(T);
  if (st.var <= 0) return -1;
  let c = -1;
  for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
    const x = p.region.x + dx, y = p.region.y + dy;
    if (x < 0 || y < 0 || x + T.w > L.work.w || y + T.h > L.work.h) continue;
    c = Math.max(c, nccWindow(Lb, T, x, y, st));
  }
  return c;
}

const toImage = (P, r) => ({ x: Math.round(P.box.x + r.x / P.scale), y: Math.round(P.box.y + r.y / P.scale), w: Math.round(r.w / P.scale), h: Math.round(r.h / P.scale) });

/**
 * Analyse prepared panels. Returns findings:
 * { kind: duplicate|partial|clone, level: high|medium, a: { panel, box }, b: { panel, box }, transform, description, score }
 */
// ------------------------------------------------------------------ overlapping fields across panels
// Two panels that share part of one field (adjacent or overlapping microscope fields, the same blot cropped at another
// place) at the same scale: too small or too smooth for keypoints and too partial for the whole-panel checks. All panels
// are laid side by side on one canvas (each reduced to OVERLAP_RULE.budget px) and the dense search looks for areas of one
// panel that recur in another. A proposal is decided over the whole rectangle the two panels share at that offset, at full
// resolution: overlapping fields agree all over it, while two blots with one similar band or two membranes with the
// same pore pattern agree only in places. A small overlap (under half of the smaller panel) needs 80 % similarity.
// 29 Nov 2026, BioFors (20 papers): 4 of the 19 expert-marked pairs no check found are reported, no other pair of those
// papers and none of 6,000 pairs of panels from different papers
const OVERLAP_RULE = { budget: 10000, area: 400, wide: 0.5, picture: 0.7, smallPicture: 0.8, noise: 0.6, minShare: 0.05, lp: 0.7 };
function overlapCandidates(usable) {
  const items = [];
  usable.forEach((P, k) => {
    if (P.blank || P.type === 'chart' || !P.workGray) return;
    const s = Math.min(1, Math.sqrt(OVERLAP_RULE.budget / (P.work.w * P.work.h)));
    const g = s < 1 ? resizeGray(P.workGray, P.work.w * s, P.work.h * s) : P.workGray;
    if (g.w >= 16 && g.h >= 16) items.push({ k, s, g });
  });
  if (items.length < 2) return [];
  const GAP = 10, CW = Math.max(900, ...items.map(i => i.g.w + 2 * GAP));
  let x = GAP, y = GAP, row = 0;
  for (const it of items) { if (x + it.g.w + GAP > CW) { x = GAP; y += row + GAP; row = 0; } it.x = x; it.y = y; x += it.g.w + GAP; row = Math.max(row, it.g.h); }
  const CH = y + row + GAP, canvas = { w: CW, h: CH, g: new Float32Array(CW * CH) }, owner = new Int32Array(CW * CH).fill(-1);
  items.forEach((it, o) => {
    for (let yy = 0; yy < it.g.h; yy++) for (let xx = 0; xx < it.g.w; xx++) { const q = (it.y + yy) * CW + it.x + xx; canvas.g[q] = it.g.g[yy * it.g.w + xx]; owner[q] = o; }
  });
  const out = [];
  for (const c of denseClone(canvas, { minShift: 0, owner, minArea: OVERLAP_RULE.area })) {
    if (c.target < 0) continue;
    const ia = items[c.owner], ib = items[c.target], A = usable[ia.k], B = usable[ib.k];
    const v = areaAgreement(canvas, c);
    if (!v || v.lp < OVERLAP_RULE.lp) continue;
    // the rectangle both panels cover at this offset (canvas units of A; A-local + off = B-local)
    const offX = ia.x - ib.x + c.dx, offY = ia.y - ib.y + c.dy;
    const x0 = Math.max(0, -offX), y0 = Math.max(0, -offY), x1 = Math.min(ia.g.w, ib.g.w - offX), y1 = Math.min(ia.g.h, ib.g.h - offY);
    if (x1 - x0 < 12 || y1 - y0 < 12) continue;
    const share = ((x1 - x0) * (y1 - y0)) / Math.min(ia.g.w * ia.g.h, ib.g.w * ib.g.h);
    if (share < OVERLAP_RULE.minShare) continue;
    // A work -> B work
    const T = affineFrom((px, py) => ({ x: (px * ia.s + offX) / ib.s, y: (py * ia.s + offY) / ib.s }));
    const regionA = { x: x0 / ia.s, y: y0 / ia.s, w: (x1 - x0) / ia.s, h: (y1 - y0) / ia.s };
    const nat = nativeCheck(A, B, T, regionA);
    if (!nat || nat.picture < (share >= OVERLAP_RULE.wide ? OVERLAP_RULE.picture : OVERLAP_RULE.smallPicture) || nat.noise < OVERLAP_RULE.noise || !whiteEnough(A, B, nat.picture, nat.noise)) continue;
    const regionB = { x: (x0 + offX) / ib.s, y: (y0 + offY) / ib.s, w: (x1 - x0) / ib.s, h: (y1 - y0) / ib.s };
    const [i, j] = ia.k < ib.k ? [ia.k, ib.k] : [ib.k, ia.k];
    // image pixels of panel j per image pixel of panel i
    const k = (ia.s * A.scale) / (ib.s * B.scale);
    out.push({ i, j, share, nat, scale: ia.k === i ? k : 1 / k, regionA: ia.k === i ? regionA : regionB, regionB: ia.k === i ? regionB : regionA });
  }
  return out;
}

const CHANNEL_NOTE = ' - shown in different colour channels: probably one microscopy field as a merge and single channels, which is normal; a problem only if the legend calls them different samples';

export function findIssues(panels, progress = () => {}, { shard = 0, shards = 1 } = {}) {
  const findings = [];
  const usable = panels.filter(p => !p.blank);
  const pairs = usable.length * (usable.length - 1) / 2;
  // shards > 1: only every shards-th pair and panel (from shard), for analyses split over several workers; each finding
  // then keeps its place in the full order (_ord) so mergeFindings gives the list of one unsplit run
  let done = 0, n = -1, ord = 0;
  const add = f => { if (shards > 1) f._ord = ord; findings.push(f); };
  const mine = Math.ceil((pairs - shard) / shards);
  for (let i = 0; i < usable.length; i++) {
    for (let j = i + 1; j < usable.length; j++) {
      if (++n % shards !== shard) continue;
      const A = usable[i], B = usable[j];
      ord = n;
      done++;
      if (done % 20 === 0) progress(done / Math.max(1, mine));
      const channels = channelViews(A, B);
      const dup = pairDuplicate(A, B);
      if (dup) {
        // a strong finding needs the full-resolution picture and its fine noise to agree, not just the 64 x 64 thumbnails
        const v0 = A.type === 'chart' && B.type === 'chart' ? null : verifyWhole(A, B, dup.k);
        // the noise of the two photographs compared at full resolution, edges left out (verifyWhole's thumbnail noise
        // still follows the band and edge layout, which images of the same kind share)
        const nat = v0 ? nativeCheck(A, B, wholeMap(A, B, dup.k), { x: 0, y: 0, w: A.work.w, h: A.work.h }) : null;
        const v = v0 ? { lp: Math.min(v0.lp, nat ? nat.picture : v0.lp), hp: nat ? nat.noise : 0 } : null;
        const strong = !!v && v.lp >= 0.85 && v.hp >= 0.5 && !channels;
        // at least 80 % similar at full resolution and the same noise; charts (no photographic noise) need 0.97
        if (v ? v.lp >= MIN_SIMILARITY && v.hp >= MIN_NOISE && whiteEnough(A, B, v.lp, v.hp) : dup.correlation >= 0.97) {
          add({ kind: 'duplicate', level: strong ? 'high' : 'medium', a: { panel: A.id, box: A.box }, b: { panel: B.id, box: B.box }, transform: dup.transform, score: dup.correlation,
            verification: v ? { picture: Math.round(v.lp * 100) / 100, noise: Math.round(v.hp * 100) / 100 } : null,
            description: `The same image appears twice (${describeTransform(dup.transform)}; correlation ${dup.correlation}${v ? `, full-resolution match ${v.lp.toFixed(2)}, noise pattern ${v.hp.toFixed(2)}` : ''})${channels ? CHANNEL_NOTE : ''}` });
          continue;
        }
      }
      // size changes in the figure's own pixels: the keypoint and crop checks measure on the analysis copies, which are
      // reduced by different amounts (a 2x crop was described as "resized x2.48" until 30 Nov 2026)
      const own = t => (t && Number.isFinite(t.scale) ? { ...t, scale: t.scale * A.scale / B.scale } : t);
      const chart = chartPair(A, B);
      if (chart) {
        const { pv } = chart, part = { ...chart.part, transform: own(chart.part.transform) };
        add({ kind: 'partial', code: 'chart', level: 'medium', verification: { region: Math.round(pv.picture * 100) / 100, noise: Math.round(pv.noise * 100) / 100 }, a: { panel: A.id, box: toImage(A, part.regionA) }, b: { panel: B.id, box: toImage(B, part.regionB) }, transform: part.transform, score: part.inliers,
          description: `The same chart content in both panels (${part.inliers} matching points, ${part.coverage}% of the panel; ${describeTransform(part.transform)}; matched areas ${Math.round(pv.picture * 100)}% similar, fine detail ${pv.noise.toFixed(2)}). Plots of different samples do not share their dots or marks: check that one chart is not shown for two experiments${channels ? CHANNEL_NOTE : ''}` });
        continue;
      }
      const reg = pairRegistered(A, B);
      if (reg) {
        add({ kind: reg.kind, level: reg.noise >= (reg.transform.flip || reg.transform.rotation ? 0.75 : 0.6) && Math.abs(Math.log(reg.transform.scale)) < 0.1 && !channels ? 'high' : 'medium', a: { panel: A.id, box: reg.kind === 'duplicate' ? A.box : toImage(A, reg.regionA) }, b: { panel: B.id, box: reg.kind === 'duplicate' ? B.box : toImage(B, reg.regionB) }, transform: reg.transform, score: reg.correlation,
          description: `${reg.kind === 'duplicate' ? 'The same image appears twice' : 'Overlapping image content'} (pixel match ${reg.correlation}, noise pattern ${reg.noise}; ${describeTransform(reg.transform)})${channels ? CHANNEL_NOTE : ''}` });
        continue;
      }
      const part0 = pairPartial(A, B), part = part0 && { ...part0, transform: own(part0.transform) };
      // the matched areas must be at least 80 % similar pixel by pixel, in whatever orientation, and share their noise:
      // shared labels, scale bars, instrument overlays or images of the same kind match as keypoints only
      const pv = part ? verifyMapped(A, B, part.ptsA, part.ptsB, part.regionA) : null;
      const pResaved = !!pv && !similarEnough(pv) && pv.picture >= RESAVED_PICTURE && part.inliers >= RESAVED_POINTS;
      if (part && (similarEnough(pv) || pResaved) && whiteEnough(A, B, pv.picture, pv.noise)) {
        add({ kind: 'partial', level: !pResaved && part.inliers >= 25 && pv.picture >= 0.9 && pv.noise >= 0.5 && !channels ? 'high' : 'medium', verification: { region: Math.round(pv.picture * 100) / 100, noise: Math.round(pv.noise * 100) / 100, ...(pResaved ? { resaved: true } : {}) }, a: { panel: A.id, box: toImage(A, part.regionA) }, b: { panel: B.id, box: toImage(B, part.regionB) }, transform: part.transform, score: part.inliers,
          description: `Overlapping image content (${part.inliers} matching points, ${part.coverage}% of the panel; ${describeTransform(part.transform)}; matched areas ${Math.round(pv.picture * 100)}% similar, noise pattern ${pv.noise.toFixed(2)})${pResaved ? '. The fine noise differs, as when one copy was re-saved or compressed again: check this pair' : ''}${channels ? CHANNEL_NOTE : ''}` });
        continue;
      }
      // one panel a crop of the other, where the keypoints found no common position
      const crop0 = pairContained(A, B), crop = crop0 && { ...crop0, transform: own(crop0.transform) };
      if (crop && whiteEnough(A, B, crop.verification.picture, crop.verification.noise)) {
        const cv = crop.verification;
        add({ kind: 'partial', code: 'crop', level: cv.picture >= 0.9 && cv.noise >= 0.5 && !channels ? 'high' : 'medium', verification: { region: Math.round(cv.picture * 100) / 100, noise: Math.round(cv.noise * 100) / 100 }, a: { panel: A.id, box: toImage(A, crop.regionA) }, b: { panel: B.id, box: toImage(B, crop.regionB) }, transform: crop.transform, score: crop.correlation,
          description: `One panel is a cropped part of the other (${crop.coverage}% of the larger panel; ${describeTransform(crop.transform)}; ${Math.round(cv.picture * 100)}% similar, noise pattern ${cv.noise.toFixed(2)})${channels ? CHANNEL_NOTE : ''}` });
        continue;
      }
      // one panel a close-up of part of the other (another magnification, or an enlarged crop)
      const zoom = pairZoom(A, B);
      if (zoom) {
        // the magnification in the figure's own pixels: zoom.zoom is measured on the analysis copies, which are reduced by
        // different amounts (a 1.5x close-up of a larger panel was reported as 1.9x until 30 Nov 2026)
        const real = zoom.zoom * zoom.wide.scale / zoom.close.scale;
        const wideA = zoom.wide === A, z = Math.round(real * 10) / 10;
        const regionWide = toImage(zoom.wide, zoom.region), wholeClose = zoom.close.box;
        // strong: the pixels agree closely, or (a sharper close-up) many keypoints agree on one magnification and place
        add({ kind: 'partial', code: 'zoom', level: !channels && (zoom.byGeometry || (zoom.c >= ZOOM_RULE.strongC && zoom.margin >= ZOOM_RULE.strongMargin)) ? 'high' : 'medium', verification: { region: Math.round(zoom.c * 100) / 100, margin: Math.round(zoom.margin * 100) / 100, structure: Math.round(zoom.structure * 100) / 100, points: zoom.inliers }, a: { panel: A.id, box: wideA ? regionWide : wholeClose }, b: { panel: B.id, box: wideA ? wholeClose : regionWide }, transform: { rotation: 0, flip: false, scale: wideA ? real : 1 / real }, score: zoom.inliers,
          description: zoom.byGeometry
            ? `One panel looks like a ${z}x close-up of part of the other: ${zoom.inliers} matching points agree on one magnification and place, and the same structures (vessels, cells, tissue edges) are in both once they are compared at the same sharpness (${Math.round(zoom.structure * 100)}% similar). The close-up is sharper than that area, so it was cut from a higher-resolution original or is another photograph of the same field${channels ? CHANNEL_NOTE : ''}. Check that the legend presents it as a close-up of the same sample, with the right magnification`
            : `One panel looks like a ${z}x close-up of part of the other: the same field at another magnification, or an enlarged crop (${Math.round(zoom.c * 100)}% similar once the close-up is reduced to the size of that area, ${Math.round(zoom.margin * 100)} points better than anywhere else in the panel)${channels ? CHANNEL_NOTE : ''}. Check that the legend presents it as a close-up of the same sample, with the right magnification` });
      }
    }
  }
  usable.forEach((P, k) => {
    if (k % shards !== shard) return;
    ord = pairs + k;
    for (const c of selfClone(P)) {
      // a dense-search finding is always one to check: it is the method that also accepts recompressed copies
      const strong = c.prob !== undefined ? c.prob >= CLONE_MODEL.high : c.method === 'keypoints' ? c.inliers >= 15 && !c.mirrored : c.method === 'dense' ? false : c.blocks >= 80 && (c.pixel?.hp ?? 0) >= 0.8;
      add({ kind: 'clone', level: strong ? 'high' : 'medium', a: { panel: P.id, box: toImage(P, c.regionA) }, b: { panel: P.id, box: toImage(P, c.regionB) }, transform: c.transform, score: c.inliers || c.blocks || Math.round((c.area || 0) / 10), code: c.method,
        verification: c.pixel ? { picture: Math.round(c.pixel.lp * 100) / 100, noise: Math.round(c.pixel.hp * 100) / 100 } : null,
        description: c.method === 'keypoints' ? `Possible cloned area inside one panel (${c.inliers} matching points, ${describeTransform(c.transform)}; ${Math.round(c.pixel.lp * 100)}% similar, noise pattern ${c.pixel.hp.toFixed(2)})` : c.method === 'dense' ? `Possible cloned area inside one panel (an area of about ${toImage(P, c.regionA).w} x ${toImage(P, c.regionA).h} px repeated elsewhere in the panel; ${Math.round(c.pixel.lp * 100)}% similar, fine noise ${c.pixel.hp.toFixed(2)}) - found by the dense search, which also finds recompressed or brightened copies` : `Possible cloned area inside one panel (${c.blocks} matching blocks${c.pixel ? `, pixel match ${c.pixel.lp.toFixed(2)}, noise pattern ${c.pixel.hp.toFixed(2)}` : ''})` });
    }
  });
  // overlapping fields across panels: one search over all panels, done by the first shard
  if (shard === 0) {
    ord = pairs + usable.length;
    const best = new Map();
    for (const c of overlapCandidates(usable)) { const key = `${c.i} ${c.j}`; if (!best.has(key) || c.nat.picture > best.get(key).nat.picture) best.set(key, c); }
    for (const c of best.values()) {
      const A = usable[c.i], B = usable[c.j], channels = channelViews(A, B), pct = Math.round(c.share * 100);
      add({ kind: 'partial', code: 'overlap', level: 'medium', verification: { region: Math.round(c.nat.picture * 100) / 100, noise: Math.round(c.nat.noise * 100) / 100 }, a: { panel: A.id, box: toImage(A, c.regionA) }, b: { panel: B.id, box: toImage(B, c.regionB) }, transform: { rotation: 0, flip: false, scale: c.scale }, score: pct,
        description: `The two panels share an area: part of one field appears in both, shifted (${pct}% of the smaller panel; matched area ${Math.round(c.nat.picture * 100)}% similar, noise pattern ${c.nat.noise.toFixed(2)}). Adjacent fields must not overlap when they are shown as different samples or conditions${channels ? CHANNEL_NOTE : ''}` });
    }
  }
  return shards > 1 ? findings : byLevel(dropCovered(findings));
}

/** An overlap finding is left out for a pair of panels that another check already reported */
function dropCovered(list) {
  const pair = f => [f.a.panel, f.b.panel].sort().join('\n');
  const seen = new Set(list.filter(f => f.code !== 'overlap' && f.a.panel !== f.b.panel).map(pair));
  return list.filter(f => f.code !== 'overlap' || !seen.has(pair(f)));
}

const byLevel = list => list.sort((a, b) => (a.level === b.level ? b.score - a.score : a.level === 'high' ? -1 : 1));

/** The findings of all shards of one analysis (findIssues with shards > 1), in the order of one unsplit run */
export function mergeFindings(lists) {
  const all = lists.flat().sort((a, b) => a._ord - b._ord);
  for (const f of all) delete f._ord;
  return byLevel(dropCovered(all));
}


export { describeTransform };
