// images/forensics.js - Module 5 checks beyond duplication (pure JavaScript; runs in the Web Worker and in Node tests)
//   a) Alteration / manipulation inside one image: noise-level inconsistency (spliced patches), unnaturally smooth patches
//      (erasure / retouching), JPEG compression-grid mismatch (pasted from another picture), sharp background steps between
//      blot lanes, combed histograms (contrast stretching), saturated bands. Cloning is found by engine.js.
//   c) AI-generated image indicators: provenance markers in the file (C2PA / IPTC "trainedAlgorithmicMedia", generator
//      names, Stable-Diffusion parameter blocks) and statistical hints (spectral peaks, missing / uniform sensor noise).
//      File markers are strong evidence; statistics alone are only ever "check", never a verdict.
//   d) Graph & chart duplication: data series (bar heights, curves) are read from the chart pixels and compared across
//      charts - the same data re-plotted with other colours, axes or scale is found.
// Everything returns findings for the editor to check, never verdicts.
import { resizeRGBA } from './engine.js';
import { predict, vector } from './gbdt.js';
import { SPLICE_MODEL } from './models.js';

const CAT = { duplicate: 'duplication', partial: 'duplication', clone: 'manipulation', alteration: 'manipulation', ai: 'ai', chart: 'chart' };
export const categoryOf = kind => CAT[kind] || 'duplication';

const median = a => { if (!a.length) return 0; const s = Float32Array.from(a).sort(); return s[s.length >> 1]; };
const percentile = (a, p) => { if (!a.length) return 0; const s = Float32Array.from(a).sort(); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
const mean = a => { let s = 0; for (const v of a) s += v; return a.length ? s / a.length : 0; };
const std = a => { const m = mean(a); let s = 0; for (const v of a) s += (v - m) ** 2; return Math.sqrt(s / Math.max(1, a.length)); };
export function pearson(a, b) {
  const n = Math.min(a.length, b.length);
  if (n < 3) return 0;
  const ma = mean(a), mb = mean(b);
  let sab = 0, saa = 0, sbb = 0;
  for (let i = 0; i < n; i++) { const x = a[i] - ma, y = b[i] - mb; sab += x * y; saa += x * x; sbb += y * y; }
  return saa && sbb ? sab / Math.sqrt(saa * sbb) : 0;
}

/** Connected groups (4-neighbourhood) of flagged grid cells -> [{cells, x0, y0, x1, y1}] */
function groups(flag, nx, ny) {
  const seen = new Uint8Array(nx * ny), out = [];
  for (let s = 0; s < nx * ny; s++) {
    if (!flag[s] || seen[s]) continue;
    const stack = [s], cells = [];
    seen[s] = 1;
    while (stack.length) {
      const c = stack.pop(); cells.push(c);
      const x = c % nx, y = (c / nx) | 0;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const X = x + dx, Y = y + dy;
        if (X < 0 || Y < 0 || X >= nx || Y >= ny) continue;
        const k = Y * nx + X;
        if (flag[k] && !seen[k]) { seen[k] = 1; stack.push(k); }
      }
    }
    let x0 = nx, y0 = ny, x1 = 0, y1 = 0;
    for (const c of cells) { const x = c % nx, y = (c / nx) | 0; x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    out.push({ cells, x0, y0, x1, y1 });
  }
  return out;
}

// ------------------------------------------------------------------ noise map

/** Noise floor per BxB block: 25th percentile of the residual deviation of 8x8 sub-blocks (texture-resistant) */
function noiseGrid(gray, box, B = 32, img = null) {
  const { w, g } = gray;
  const nx = Math.floor(box.w / B), ny = Math.floor(box.h / B);
  const floor = new Float32Array(nx * ny), avg = new Float32Array(nx * ny);
  const res = (x, y) => { // value minus 3x3 mean
    let s = 0;
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) s += g[(y + j) * w + x + i];
    return g[y * w + x] - s / 9;
  };
  for (let by = 0; by < ny; by++) for (let bx = 0; bx < nx; bx++) {
    const x0 = box.x + bx * B, y0 = box.y + by * B;
    const subs = [];
    let m = 0;
    for (let sy = 0; sy < B; sy += 8) for (let sx = 0; sx < B; sx += 8) {
      let ss = 0, n = 0;
      for (let y = y0 + sy; y < y0 + sy + 8; y++) for (let x = x0 + sx; x < x0 + sx + 8; x++) {
        if (x < 1 || y < 1 || x >= gray.w - 1 || y >= gray.h - 1) continue;
        const r = res(x, y); ss += r * r; n++; m += g[y * w + x];
      }
      subs.push(n ? Math.sqrt(ss / n) : 0);
    }
    floor[by * nx + bx] = percentile(subs, 0.25);
    avg[by * nx + bx] = m / (B * B);
    if (img) { // saturated areas are flat by nature, not retouched
      let clip = 0;
      for (let y = y0; y < y0 + B; y++) for (let x = x0; x < x0 + B; x++) { const j = (y * img.width + x) * 4; if (Math.max(img.data[j], img.data[j + 1], img.data[j + 2]) >= 254) clip++; }
      if (clip > B * B * 0.15) avg[by * nx + bx] = -1;
    }
  }
  return { nx, ny, floor, avg, B };
}

function noiseFindings(gray, box, img = null) {
  const out = [];
  const N = noiseGrid(gray, box, 32, img);
  if (N.nx < 4 || N.ny < 4) return { out, N };
  const ok = [];
  for (let i = 0; i < N.floor.length; i++) if (N.avg[i] > 15 && N.avg[i] < 240) ok.push(N.floor[i]);
  if (ok.length < 12) return { out, N };
  const M = median(ok);
  const total = N.nx * N.ny;
  const place = (grp, code, message) => {
    const sz = (grp.x1 - grp.x0 + 1) * (grp.y1 - grp.y0 + 1);
    if (grp.cells.length < 3 || grp.cells.length > total * 0.5 || sz > total * 0.6) return;
    out.push({ code, level: 'medium', message, box: { x: box.x + grp.x0 * N.B, y: box.y + grp.y0 * N.B, w: (grp.x1 - grp.x0 + 1) * N.B, h: (grp.y1 - grp.y0 + 1) * N.B } });
  };
  if (M >= 0.8) {
    // camera noise grows with brightness: compare each block with blocks of similar brightness
    const bins = new Map();
    for (let i = 0; i < total; i++) if (N.avg[i] > 15 && N.avg[i] < 240) { const k = Math.floor(N.avg[i] / 30); if (!bins.has(k)) bins.set(k, []); bins.get(k).push(N.floor[i]); }
    const binMed = new Map([...bins].filter(([, v]) => v.length >= 6).map(([k, v]) => [k, median(v)]));
    const hi = new Uint8Array(total), lo = new Uint8Array(total);
    for (let i = 0; i < total; i++) {
      if (N.avg[i] <= 15 || N.avg[i] >= 240) continue;
      const ref = binMed.get(Math.floor(N.avg[i] / 30));
      if (!ref || ref < 0.8) continue;
      if (N.floor[i] > ref * 2.6) hi[i] = 1;
      else if (N.floor[i] < ref / 2.6 && N.floor[i] >= 0.3) lo[i] = 1;
    }
    for (const g of groups(hi, N.nx, N.ny)) place(g, 'noise', 'Area with a clearly different noise level (noisier) than the rest of the image - typical of a patch taken from another picture');
    for (const g of groups(lo, N.nx, N.ny)) place(g, 'noise', 'Area with a clearly different noise level (smoother) than the rest of the image - typical of a patch taken from another picture');
  }
  if (M >= 1.5) {
    const flat = new Uint8Array(total);
    for (let i = 0; i < total; i++) if (N.floor[i] < 0.3 && N.avg[i] > 25 && N.avg[i] < 235) flat[i] = 1;
    for (const g of groups(flat, N.nx, N.ny)) place(g, 'smooth', 'Unnaturally smooth area without any image noise - possible erasure or retouching');
  }
  return { out, N, M };
}

// ------------------------------------------------------------------ JPEG compression grid

function gridFindings(gray, box) {
  const { w, g } = gray;
  const W = 64;
  const nx = Math.floor(box.w / W), ny = Math.floor(box.h / W);
  if (nx < 3 || ny < 3) return [];
  const info = [];
  for (let wy = 0; wy < ny; wy++) for (let wx = 0; wx < nx; wx++) {
    const x0 = box.x + wx * W, y0 = box.y + wy * W;
    if (x0 < 1 || y0 < 1) { info.push(null); continue; }
    const col = new Float32Array(8), row = new Float32Array(8), cn = new Float32Array(8), rn = new Float32Array(8);
    for (let y = y0; y < y0 + W; y++) for (let x = x0; x < x0 + W; x++) {
      const v = g[y * w + x];
      col[x & 7] += Math.abs(v - g[y * w + x - 1]); cn[x & 7]++;
      row[y & 7] += Math.abs(v - g[(y - 1) * w + x]); rn[y & 7]++;
    }
    for (let i = 0; i < 8; i++) { col[i] /= cn[i]; row[i] /= rn[i]; }
    const mc = mean(col), mr = mean(row);
    let pc = 0, pr = 0;
    for (let i = 1; i < 8; i++) { if (col[i] > col[pc]) pc = i; if (row[i] > row[pr]) pr = i; }
    const rc = mc > 0.5 ? col[pc] / mc : 0, rr = mr > 0.5 ? row[pr] / mr : 0;
    info.push({ pc, pr, blocky: rc > 1.3 && rr > 1.3 });
  }
  const votes = new Map();
  let blocky = 0;
  for (const i of info) if (i?.blocky) { blocky++; const k = `${i.pc},${i.pr}`; votes.set(k, (votes.get(k) || 0) + 1); }
  if (blocky < 8) return [];
  const [dom, count] = [...votes.entries()].sort((a, b) => b[1] - a[1])[0];
  if (count / blocky < 0.6) return [];
  const odd = new Uint8Array(nx * ny);
  info.forEach((i, k) => { if (i?.blocky && `${i.pc},${i.pr}` !== dom) odd[k] = 1; });
  const out = [];
  for (const grp of groups(odd, nx, ny)) {
    if (grp.cells.length < 3) continue;
    out.push({ code: 'grid', level: 'medium', message: 'Area with a different JPEG compression grid than the rest of the image - typical of content pasted from another picture',
      box: { x: box.x + grp.x0 * W, y: box.y + grp.y0 * W, w: (grp.x1 - grp.x0 + 1) * W, h: (grp.y1 - grp.y0 + 1) * W } });
  }
  return out;
}

// ------------------------------------------------------------------ blots: lane splices, saturation, histogram

function blotFindings(gray, box) {
  const out = [];
  const { w, g } = gray;
  const sub = new Float32Array(box.w * box.h);
  for (let y = 0; y < box.h; y++) for (let x = 0; x < box.w; x++) sub[y * box.w + x] = g[(box.y + y) * w + box.x + x];
  const range = percentile(sub, 0.95) - percentile(sub, 0.05);
  if (range < 40) return out;
  for (const vertical of [true, false]) {
    const len = vertical ? box.w : box.h, span = vertical ? box.h : box.w;
    if (len < 60) continue;
    const prof = new Float32Array(len), tmp = new Float32Array(span);
    for (let i = 0; i < len; i++) {
      for (let j = 0; j < span; j++) tmp[j] = vertical ? sub[j * box.w + i] : sub[i * box.w + j];
      prof[i] = percentile(tmp, 0.9);
    }
    const P = new Float32Array(len);
    for (let i = 0; i < len; i++) { let s = 0, n = 0; for (let k = -2; k <= 2; k++) if (prof[i + k] !== undefined) { s += prof[i + k]; n++; } P[i] = s / n; }
    // BioFors CSTD: horizontal steps of clean blots stayed at or below 11 grey levels, joined blots were mostly 12+
    const thr = Math.max(vertical ? 10 : 12, range * 0.06);
    let best = null;
    for (let x = 12; x < len - 12; x++) {
      const left = median(Array.from(P.subarray(x - 10, x - 2))), right = median(Array.from(P.subarray(x + 3, x + 11)));
      const d = right - left;
      if (Math.abs(d) < thr) continue;
      const jump = (P[x + 1] + P[x + 2]) / 2 - (P[x - 2] + P[x - 1]) / 2;
      if (Math.abs(jump) < 0.6 * Math.abs(d) || Math.sign(jump) !== Math.sign(d)) continue;
      if (!best || Math.abs(d) > Math.abs(best.d)) best = { x, d };
    }
    if (!best) continue;
    let agree = 0;
    for (let j = 0; j < span; j++) {
      let a = -1, b = -1; // the brightest pixel of each side is the background (bands are darker)
      for (let k = 1; k <= 6; k++) {
        const l = vertical ? sub[j * box.w + best.x - k] : sub[(best.x - k) * box.w + j];
        const r = vertical ? sub[j * box.w + best.x + k] : sub[(best.x + k) * box.w + j];
        if (l > a) a = l;
        if (r > b) b = r;
      }
      if (Math.sign(b - a) === Math.sign(best.d) && Math.abs(b - a) > 0.4 * Math.abs(best.d)) agree++;
    }
    if (agree / span < 0.8) continue;
    out.push({ code: 'splice-edge', level: 'medium', message: `Sharp straight ${vertical ? 'vertical' : 'horizontal'} step in the background level (${Math.round(Math.abs(best.d))} grey levels) across the whole blot - typical of lanes cut from different blots and joined`,
      box: vertical ? { x: box.x + best.x - 8, y: box.y, w: 16, h: box.h } : { x: box.x, y: box.y + best.x - 8, w: box.w, h: 16 } });
    break;
  }
  return out;
}

// ------------------------------------------------------------------ trained splice model (blots and gels)
// Every column (and row) of a blot is a possible join; the strongest straight edges are measured (edge strength and how
// straight it runs, background step, sharpness, noise and brightness on both sides) and a gradient-boosted tree model
// trained on BioFors (expert-marked joins in blots and gels, scripts/train-image-models.mjs) gives each the probability
// of being a join. Without a model the hand-set rule (blotFindings) applies.

/** Candidate join lines of one blot panel with their measures (training and the model path) */
export function spliceCandidates(gray, box, perSide = 6) {
  const { w, g } = gray;
  const out = [];
  const sub = new Float32Array(box.w * box.h);
  for (let y = 0; y < box.h; y++) for (let x = 0; x < box.w; x++) sub[y * box.w + x] = g[(box.y + y) * w + box.x + x];
  const range = percentile(sub, 0.95) - percentile(sub, 0.05), psd = std(sub);
  for (const vertical of [true, false]) {
    const len = vertical ? box.w : box.h, span = vertical ? box.h : box.w;
    if (len < 40 || span < 12) continue;
    const at = (i, j) => (vertical ? sub[j * box.w + i] : sub[i * box.w + j]);
    // edge strength between line i and i+1, and in how many rows it is the local maximum (a straight cut)
    const G = new Float32Array(len), coh = new Float32Array(len);
    const d = new Float32Array(span * len);
    for (let j = 0; j < span; j++) for (let i = 0; i + 1 < len; i++) d[j * len + i] = Math.abs(at(i + 1, j) - at(i, j));
    for (let i = 0; i + 1 < len; i++) {
      let s = 0, c = 0;
      for (let j = 0; j < span; j++) {
        const v = d[j * len + i];
        s += v;
        let mx = true;
        for (let k = -3; k <= 3 && mx; k++) if (k && i + k >= 0 && i + k + 1 < len && d[j * len + i + k] > v) mx = false;
        if (mx && v > 2) c++;
      }
      G[i] = s / span; coh[i] = c / span;
    }
    const gmed = median(Array.from(G.subarray(0, len - 1))) || 0.5;
    const prof = new Float32Array(len), tmp = new Float32Array(span);
    for (let i = 0; i < len; i++) { for (let j = 0; j < span; j++) tmp[j] = at(i, j); prof[i] = percentile(tmp, 0.9); }
    const score = i => (G[i] / gmed) * (0.2 + coh[i]);
    const idx = [];
    for (let i = 6; i < len - 7; i++) idx.push(i);
    idx.sort((a, b) => score(b) - score(a));
    const picked = [];
    for (const i of idx) { if (picked.length >= perSide) break; if (picked.some(q => Math.abs(q - i) < 6)) continue; picked.push(i); }
    for (const i of picked) {
      const L = Math.max(0, i - 10), R = Math.min(len, i + 12);
      const left = median(Array.from(prof.subarray(L, i - 1))), right = median(Array.from(prof.subarray(i + 2, R)));
      const step = right - left, jump = (prof[i + 1] - prof[i]);
      let agree = 0, nl = 0, nr = 0, ml = 0, mr = 0, n = 0;
      for (let j = 0; j < span; j++) {
        let a = -1, b = -1;
        for (let k = 1; k <= 6; k++) { if (i - k + 1 >= 0) a = Math.max(a, at(i - k + 1, j)); if (i + k < len) b = Math.max(b, at(i + k, j)); }
        if (Math.abs(step) > 1 && Math.sign(b - a) === Math.sign(step) && Math.abs(b - a) > 0.4 * Math.abs(step)) agree++;
        // noise (second difference) and level on 6 lines each side
        for (let k = 2; k <= 6; k++) {
          if (i - k - 1 >= 0) { nl += Math.abs(at(i - k + 1, j) * 2 - at(i - k, j) - at(i - k + 2, j)); ml += at(i - k + 1, j); }
          if (i + k + 1 < len) { nr += Math.abs(at(i + k, j) * 2 - at(i + k - 1, j) - at(i + k + 1, j)); mr += at(i + k, j); }
          n++;
        }
      }
      const pos = i + 0.5;
      out.push({
        vertical, pos, box: vertical ? { x: box.x + Math.round(pos) - 4, y: box.y, w: 8, h: box.h } : { x: box.x, y: box.y + Math.round(pos) - 4, w: box.w, h: 8 },
        x: {
          vert: vertical ? 1 : 0, gr: G[i] / gmed, g: G[i], coh: coh[i], cohN: (coh[i - 1] + coh[i + 1]) / 2, step: Math.abs(step), stepR: Math.abs(step) / Math.max(1, range),
          jumpR: Math.abs(step) > 0.5 ? Math.abs(jump) / Math.abs(step) : 0, agree: agree / span, noiseR: Math.log((nl + 1) / (nr + 1)) ** 2,
          lvl: Math.abs(ml - mr) / Math.max(1, n), edge: Math.min(i, len - i) / len, len, span, range, psd, rank: picked.indexOf(i)
        }
      });
    }
  }
  return out;
}

function spliceModelFindings(gray, box) {
  const out = [];
  const c = spliceCandidates(gray, box).map(k => ({ ...k, prob: predict(SPLICE_MODEL, vector(SPLICE_MODEL, k.x)) })).sort((a, b) => b.prob - a.prob)[0];
  if (c && c.prob >= SPLICE_MODEL.medium) {
    out.push({ code: 'splice-model', level: c.prob >= SPLICE_MODEL.high ? 'high' : 'medium', prob: c.prob, box: c.box,
      message: `Straight ${c.vertical ? 'vertical' : 'horizontal'} join line across the blot (${Math.round(c.prob * 100)}% likely by the model trained on expert-marked joins; ${Math.round(c.x.step)} grey levels step) - typical of lanes cut from different blots and joined; ask for the uncropped original` });
  }
  return out;
}

function histogramFindings(img, box, type) {
  const out = [];
  const hist = new Uint32Array(256);
  let n = 0;
  for (let y = box.y; y < box.y + box.h; y++) for (let x = box.x; x < box.x + box.w; x++) { hist[img.data[(y * img.width + x) * 4 + 1]]++; n++; }
  if (n < 30000) return out;
  let lo = 0, hi = 255, acc = 0;
  while (lo < 255 && (acc += hist[lo]) < n * 0.005) lo++;
  acc = 0;
  while (hi > 0 && (acc += hist[hi]) < n * 0.005) hi--;
  if (hi - lo >= 120) {
    let empty = 0;
    for (let i = lo; i <= hi; i++) if (hist[i] === 0) empty++;
    if (empty / (hi - lo + 1) > 0.25) out.push({ code: 'histogram', level: 'medium', message: `Comb-shaped brightness histogram (${Math.round(100 * empty / (hi - lo + 1))}% of grey levels missing) - the contrast or levels were stretched after capture`, box });
  }
  if (type === 'blot' && hist[0] + hist[1] + hist[2] > n * 0.15) out.push({ code: 'saturated', level: 'medium', message: `${Math.round(100 * (hist[0] + hist[1] + hist[2]) / n)}% of the pixels are pure black - bands are saturated (over-exposed or over-adjusted), so band intensities cannot be compared`, box });
  return out;
}

// ------------------------------------------------------------------ AI-generated image indicators

const MARKERS = [
  [/trainedAlgorithmicMedia|compositeWithTrainedAlgorithmicMedia|algorithmicMedia/, 'IPTC digital source type: AI-generated (trainedAlgorithmicMedia)'],
  [/\bc2pa\b|jumbf|contentcredentials|cai:/i, 'Content Credentials (C2PA) manifest present - check who signed it'],
  [/parameters\0[\s\S]{0,400}?(?:Steps:|Sampler:|CFG scale|Seed:)|Negative prompt:/, 'Stable-Diffusion style generation parameters (prompt, steps, sampler, seed)'],
  [/DALL[-·\s]?E|Midjourney|Stable ?Diffusion|Adobe Firefly|Leonardo\.?Ai|Ideogram|NightCafe|Craiyon|DreamStudio|ComfyUI|Automatic1111|InvokeAI|Bing Image Creator|SynthID|Imagen ?\d|Nano ?Banana/i, 'Software / generator name of an AI image tool in the file']
];

/** bytes: Uint8Array of the original image file (head and tail are scanned) */
export function scanProvenance(bytes) {
  if (!bytes?.length) return [];
  const take = bytes.length > 400000 ? [bytes.subarray(0, 200000), bytes.subarray(bytes.length - 200000)] : [bytes];
  let text = '';
  for (const part of take) { let s = ''; for (let i = 0; i < part.length; i += 8192) s += String.fromCharCode.apply(null, part.subarray(i, i + 8192)); text += s + '\n'; }
  const found = [];
  for (const [re, label] of MARKERS) { const m = text.match(re); if (m) found.push({ marker: label, found: m[0].slice(0, 60).replace(/[^\x20-\x7e]/g, ' ').trim() }); }
  return found;
}

// 2-D FFT (radix 2) for the spectral test
function fft(re, im, inverse = false) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) { let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit; if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; } }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (2 * Math.PI / len) * (inverse ? -1 : 1), wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = i + k + len / 2;
        const tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
        const nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr;
      }
    }
  }
}

/** Number of strong periodic spectral peaks in the noise residual of the central 128x128 area (upsampling traces) */
export function spectralPeaks(gray, box) {
  const N = 128;
  if (box.w < N || box.h < N) return 0;
  const x0 = box.x + ((box.w - N) >> 1), y0 = box.y + ((box.h - N) >> 1);
  const { w, g } = gray;
  const re = new Float32Array(N * N), im = new Float32Array(N * N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const X = x0 + x, Y = y0 + y;
    let s = 0;
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) s += g[Math.min(gray.h - 1, Math.max(0, Y + j)) * w + Math.min(w - 1, Math.max(0, X + i))];
    const hann = 0.25 * (1 - Math.cos(2 * Math.PI * x / (N - 1))) * (1 - Math.cos(2 * Math.PI * y / (N - 1)));
    re[y * N + x] = (g[Y * w + X] - s / 9) * hann;
  }
  const rr = new Float32Array(N), ri = new Float32Array(N);
  for (let y = 0; y < N; y++) { rr.set(re.subarray(y * N, y * N + N)); ri.set(im.subarray(y * N, y * N + N)); fft(rr, ri); re.set(rr, y * N); im.set(ri, y * N); }
  for (let x = 0; x < N; x++) { for (let y = 0; y < N; y++) { rr[y] = re[y * N + x]; ri[y] = im[y * N + x]; } fft(rr, ri); for (let y = 0; y < N; y++) { re[y * N + x] = rr[y]; im[y * N + x] = ri[y]; } }
  const mag = new Float32Array(N * N);
  for (let i = 0; i < mag.length; i++) mag[i] = Math.hypot(re[i], im[i]);
  let peaks = 0;
  for (let v = 4; v < N - 4; v++) for (let u = 4; u < N - 4; u++) {
    const fu = Math.min(u, N - u), fv = Math.min(v, N - v);
    if (fu < 3 || fv < 3 || Math.hypot(fu, fv) > 60) continue; // axis lines and very high frequencies carry edges / rounding
    if (u % 16 === 0 && v % 16 === 0) continue; // 8x8 JPEG block harmonics
    const ring = [];
    for (let j = -3; j <= 3; j++) for (let i = -3; i <= 3; i++) if (Math.max(Math.abs(i), Math.abs(j)) >= 2) ring.push(mag[(v + j) * N + u + i]);
    if (mag[v * N + u] > 7 * median(ring)) peaks++;
  }
  return peaks;
}

/** Statistical hints for one panel -> [{code, message}] */
export function aiStatistics(gray, box, N) {
  const hints = [];
  if (N && N.nx >= 6 && N.ny >= 6) {
    const f = [], m = [];
    for (let i = 0; i < N.floor.length; i++) if (N.avg[i] > 20 && N.avg[i] < 235) { f.push(N.floor[i]); m.push(N.avg[i]); }
    if (f.length >= 30) {
      const med = median(f), cv = std(f) / (mean(f) || 1);
      let gs = 0;
      { const s = []; for (let y = box.y; y < box.y + box.h; y += 4) for (let x = box.x; x < box.x + box.w; x += 4) s.push(gray.g[y * gray.w + x]); gs = std(s); }
      if (med < 0.35 && gs > 25) hints.push({ code: 'noise-free', message: 'No sensor / camera noise at all in a detailed image (real microscope and camera images always carry noise)' });
      else if (cv < 0.2 && Math.abs(pearson(m, f)) < 0.15 && med >= 0.35) hints.push({ code: 'noise-uniform', message: 'Image noise is uniform and unrelated to brightness (real images are noisier in brighter areas)' });
    }
  }
  const peaks = spectralPeaks(gray, box);
  if (peaks >= 8) hints.push({ code: 'spectrum', message: `Regular periodic pattern in the noise spectrum (${peaks} peaks) - a trace of the up-sampling used by image generators` });
  if (gray.w && box.w === box.h && [512, 768, 1024, 1536, 2048].includes(box.w)) hints.push({ code: 'size', message: `Square panel of exactly ${box.w} × ${box.h} px, a typical output size of image generators` });
  return hints;
}

// ------------------------------------------------------------------ chart data series

/** Reads bar heights / curves of every colour in a chart panel -> [{kind, colour, values, n, spread}] */
export function chartSeries(img, box) {
  const k = Math.min(1, 520 / Math.max(box.w, box.h));
  const sm = resizeRGBA(img, box.w * k, box.h * k, box);
  const { width: w, height: h, data } = sm;
  const cls = new Int16Array(w * h).fill(-1);
  const hueOf = (r, g, b) => { const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn || 1; let hu = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; hu = (hu * 60 + 360) % 360; return hu; };
  const cnt = new Map();
  for (let i = 0; i < w * h; i++) {
    const r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2];
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    if (mn > 222) continue;
    let c;
    if (mx - mn >= 45) c = 10 + Math.floor(hueOf(r, g, b) / 30) * 2 + (mx < 150 ? 0 : 1);
    else if (mx < 100) c = 0;
    else c = 1;
    cls[i] = c; cnt.set(c, (cnt.get(c) || 0) + 1);
  }
  // axis lines and frames: thin dark rows / columns that span most of the plot (a black bar taller than half the plot is
  // as dark over its columns, but it is wide: report 407 lost its black bar)
  const rowDark = new Uint8Array(h), colDark = new Uint8Array(w);
  for (let y = 0; y < h; y++) { let d = 0; for (let x = 0; x < w; x++) if (cls[y * w + x] === 0) d++; rowDark[y] = d > w * 0.5; }
  for (let x = 0; x < w; x++) { let d = 0; for (let y = 0; y < h; y++) if (cls[y * w + x] === 0) d++; colDark[x] = d > h * 0.5; }
  const thin = (flags, n, max) => { const out = new Uint8Array(n); for (let i = 0; i < n;) { if (!flags[i]) { i++; continue; } let j = i; while (j < n && flags[j]) j++; if (j - i <= max) out.fill(1, i, j); i = j; } return out; };
  const axisRow = thin(rowDark, h, Math.max(4, h * 0.012)), axisCol = thin(colDark, w, Math.max(4, w * 0.012));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if ((axisRow[y] || axisCol[x]) && cls[y * w + x] === 0) cls[y * w + x] = -1;
  const series = [];
  for (const [c, total] of cnt) {
    if (total < w * h * 0.004) continue;
    const top = new Int16Array(w).fill(-1), bot = new Int16Array(w).fill(-1), num = new Int16Array(w), sumY = new Float32Array(w);
    for (let x = 0; x < w; x++) for (let y = 0; y < h; y++) if (cls[y * w + x] === c) { if (top[x] < 0) top[x] = y; bot[x] = y; num[x]++; sumY[x] += y; }
    // bars: runs of columns with a flat, solid top
    const segs = [];
    let s0 = -1;
    const solid = x => num[x] >= 3 && num[x] >= 0.8 * (bot[x] - top[x] + 1);
    for (let x = 0; x <= w; x++) {
      const okc = x < w && solid(x) && (s0 < 0 || Math.abs(top[x] - top[x - 1]) <= 2);
      if (okc && s0 < 0) s0 = x;
      else if (!okc && s0 >= 0) { if (x - s0 >= (c === 0 ? 8 : 5)) segs.push({ x0: s0, x1: x - 1 }); s0 = (x < w && solid(x)) ? x : -1; }
    }
    const bars = barValues(joinSplit(segs, top, bot).map(s => ({ ...s, bot: bot[(s.x0 + s.x1) >> 1], top: mean(Array.from(top.subarray(s.x0, s.x1 + 1))) })), h);
    if (bars) { series.push({ kind: 'bars', colour: c, ...bars }); continue; }
    // curve: only a coloured line. Dark and grey pixels also hold the axis labels, tick numbers, error bars, significance
    // brackets and legend text, so their column averages are no curve (report 407: bar charts read as matching "curves")
    if (c < 10) continue;
    // the curve's own stretch of columns: the widest group of columns without a long gap, so the legend marker of this
    // colour beside the plot (at the same place in every chart of a figure set, report 407) is not read as its end
    let x0 = -1, x1 = -1, present = 0;
    const gapMax = Math.max(6, w * 0.04);
    for (let x = 0, g0 = -1, g1 = -1, n = 0, last = -1e9; x <= w; x++) {
      const on = x < w && num[x] >= 1;
      if (on && x - last > gapMax) { if (g0 >= 0 && g1 - g0 > x1 - x0) { x0 = g0; x1 = g1; present = n; } g0 = x; n = 0; }
      if (on) { g1 = x; n++; last = x; }
      if (x === w && g0 >= 0 && g1 - g0 > x1 - x0) { x0 = g0; x1 = g1; present = n; }
    }
    // a line is thin: bars of this colour (two groups drawn in one colour family) fill whole columns
    let thick = 0;
    for (let x = x0; x <= x1; x++) if (num[x] > Math.max(8, h * 0.12)) thick++;
    if (present >= 30 && x1 - x0 >= w * 0.3 && present >= (x1 - x0) * 0.35 && thick <= present * 0.15) {
      const ys = [];
      for (let x = x0; x <= x1; x++) ys.push(num[x] ? sumY[x] / num[x] : null);
      let prev = null;
      for (let i = 0; i < ys.length; i++) {
        if (ys[i] !== null) { prev = i; continue; }
        let nx = i; while (nx < ys.length && ys[nx] === null) nx++;
        if (prev === null || nx >= ys.length) { ys[i] = prev === null ? (ys[nx] ?? 0) : ys[prev]; continue; }
        ys[i] = ys[prev] + (ys[nx] - ys[prev]) * (i - prev) / (nx - prev);
      }
      const v = [];
      for (let i = 0; i < 48; i++) v.push(h - ys[Math.min(ys.length - 1, Math.round(i * (ys.length - 1) / 47))]);
      // wiggle: what remains after removing the straight line between the ends
      const lin = v.map((_, i) => v[0] + (v[47] - v[0]) * i / 47), resid = v.map((y, i) => y - lin[i]);
      const range = Math.max(...v) - Math.min(...v);
      if (range >= h * 0.08) series.push({ kind: 'line', colour: c, values: v.map(y => Math.round(y * 10) / 10), n: 48, spread: range / h, wiggle: std(resid) / range, size: h });
    }
  }
  // a bar chart with one colour per group (as GraphPad Prism draws it): no colour has 3 bars of its own, so the bars of all
  // colours standing on the one baseline are read together, left to right
  if (!series.some(s => s.kind === 'bars')) {
    const top = new Int16Array(w).fill(-1), bot = new Int16Array(w).fill(-1);
    for (let x = 0; x < w; x++) {
      // the longest solid run of non-white pixels in the column: the bar, not the tick label under it or the error bar,
      // bracket or asterisks above it (the axis line between them was removed above)
      let best = 0;
      for (let y = 0; y < h;) {
        if (cls[y * w + x] < 0) { y++; continue; }
        const y0 = y;
        while (y < h && cls[y * w + x] >= 0) y++;
        if (y - y0 > best) { best = y - y0; top[x] = y0; bot[x] = y - 1; }
      }
      if (best < 3) top[x] = bot[x] = -1;
    }
    const segs = [];
    let s0 = -1;
    for (let x = 0; x <= w; x++) {
      const okc = x < w && top[x] >= 0 && (s0 < 0 || (Math.abs(top[x] - top[x - 1]) <= 3 && Math.abs(bot[x] - bot[x - 1]) <= 3));
      if (okc && s0 < 0) s0 = x;
      else if (!okc && s0 >= 0) { if (x - s0 >= 5) segs.push({ x0: s0, x1: x - 1 }); s0 = (x < w && top[x] >= 0) ? x : -1; }
    }
    const joined = joinSplit(segs, top, bot);
    const bars = barValues(joined.map(s => ({ ...s, bot: median(Array.from(bot.subarray(s.x0, s.x1 + 1))), top: median(Array.from(top.subarray(s.x0, s.x1 + 1))) })), h);
    if (bars) series.push({ kind: 'bars', colour: -2, ...bars });
  }
  return series;
}

/**
 * Flat-topped segments split by the error bar standing on the bar: the columns between them rise higher from the same
 * bottom (the error bar's line), and both parts have the same top -> joined into one bar
 */
function joinSplit(segs, top, bot) {
  const out = [];
  const mid = s => (s.x0 + s.x1) >> 1;
  for (const s of segs) {
    const p = out[out.length - 1];
    if (p && s.x0 - p.x1 - 1 <= Math.max(8, (s.x1 - p.x0 + 1) * 0.6) && Math.abs(top[mid(p)] - top[mid(s)]) <= 3 && Math.abs(bot[mid(p)] - bot[mid(s)]) <= 3) {
      let rises = true;
      for (let x = p.x1 + 1; x < s.x0 && rises; x++) rises = top[x] >= 0 && top[x] < top[mid(p)] - 2 && Math.abs(bot[x] - bot[mid(p)]) <= 3;
      if (rises) { p.x1 = s.x1; continue; }
    }
    out.push({ ...s });
  }
  return out;
}

/**
 * Bar heights of flat-topped segments, or null when they are not the bars of one chart: bars stand on one baseline and have
 * about the same width. Significance brackets (legs and top line, report 407), error-bar caps, legend boxes and the square
 * markers of a line chart are flat-topped too, but they end at different heights or differ in width.
 */
function barValues(segs, h) {
  if (segs.length < 3 || segs.length > 40) return null;
  const base = Math.max(...segs.map(s => s.bot));
  const tol = Math.max(2, h * 0.015);
  const onBase = segs.filter(s => base - s.bot <= tol);
  if (onBase.length < 3 || onBase.length < segs.length * 0.75) return null;
  const widths = onBase.map(s => s.x1 - s.x0 + 1);
  if (Math.max(...widths) > 1.6 * Math.min(...widths) + 2) return null;
  const vals = onBase.map(s => base - s.top);
  if (!vals.every(v => v >= 6)) return null;
  return { values: vals.map(v => Math.round(v * 10) / 10), n: vals.length, spread: (Math.max(...vals) - Math.min(...vals)) / Math.max(...vals), size: h };
}

const sameHue = (a, b) => { const x = a.colour, y = b.colour; if (x < 10 || y < 10) return x === y; const d = Math.abs(((x - 10) >> 1) - ((y - 10) >> 1)); return Math.min(d, 12 - d) <= 1; };

/** Do two data series carry the same data? -> null or { level, corr, reversed } */
export function compareSeries(a, b, sameChart = false) {
  if (a.kind !== b.kind) return null;
  if (sameChart && sameHue(a, b)) return null;
  if (a.kind === 'bars') {
    if (a.n !== b.n || a.n < 4 || a.spread < 0.12 || b.spread < 0.12) return null;
    let best = null;
    for (const rev of [false, true]) {
      const c = pearson(a.values, rev ? [...b.values].reverse() : b.values);
      if (!best || c > best.corr) best = { corr: c, reversed: rev };
    }
    // a copy read again agrees to 0.999 or better; different measures of the same groups (glucose and HbA1c of control,
    // diabetic and treated rats) can follow one pattern closely, and few bars agree by chance easily
    const need = a.n >= 6 ? 0.998 : a.n === 5 ? 0.999 : 0.9995;
    if (best.corr < need) return null;
    return { ...best, level: a.n >= 6 ? 'high' : 'medium' };
  }
  if ((a.wiggle || 0) < 0.06 || (b.wiggle || 0) < 0.06) return null;
  const c = pearson(a.values, b.values);
  if (c < 0.996) return null;
  return { corr: c, reversed: false, level: Math.min(a.wiggle, b.wiggle) >= 0.12 && c >= 0.998 ? 'high' : 'medium' };
}

// ------------------------------------------------------------------ panel analysis and findings

/**
 * Analyse one prepared panel. img = { width, height, data }, gray = toGray(img), box in image pixels,
 * meta = { provenance: [{marker}], width, height } of the whole image.
 */
export function analysePanel(img, gray, box, type, blank) {
  const res = { alterations: [], aiHints: [], series: [] };
  if (blank) return res;
  if (type === 'chart') { try { res.series = chartSeries(img, box); } catch (e) { /* unreadable chart */ } return res; }
  const noise = noiseFindings(gray, box, img);
  res.alterations.push(...noise.out, ...gridFindings(gray, box));
  if (type === 'blot' || type === 'grayscale') res.alterations.push(...(SPLICE_MODEL ? spliceModelFindings(gray, box) : blotFindings(gray, box)));
  res.alterations.push(...histogramFindings(img, box, type));
  res.aiHints = aiStatistics(gray, box, noise.N);
  // two independent methods on the same area raise the level ("noise" and "smooth" both read the one noise grid: not independent,
  // a smooth tissue lumen or a flat figure canvas was counted twice and made two strong findings - report 217)
  const method = c => (c === 'smooth' ? 'noise' : c);
  for (const a of res.alterations) {
    const overlap = res.alterations.some(o => o !== a && method(o.code) !== method(a.code) && !(o.box.x > a.box.x + a.box.w || a.box.x > o.box.x + o.box.w || o.box.y > a.box.y + a.box.h || a.box.y > o.box.y + o.box.h));
    if (overlap) a.level = 'high';
  }
  return res;
}

/** Findings of kinds alteration, ai and chart from analysed panels + image-level provenance */
export function forensicFindings(panels, provenanceByImage = {}, existing = []) {
  const out = [];
  const used = new Set();
  const alreadyDup = (p, q) => existing.some(f => f.kind === 'duplicate' && ((f.a.panel === p && f.b.panel === q) || (f.a.panel === q && f.b.panel === p)));
  for (const P of panels) {
    const F = P.forensic;
    if (!F) continue;
    for (const a of F.alterations) {
      out.push({ kind: 'alteration', level: a.level, a: { panel: P.id, box: a.box }, b: { panel: P.id, box: a.box }, transform: null, score: a.level === 'high' ? 3 : 2, code: a.code,
        description: a.message, details: [] });
    }
    const prov = provenanceByImage[P.imageId] || [];
    if (prov.length && !used.has(P.imageId) && !F.series.length) {
      used.add(P.imageId);
      out.push({ kind: 'ai', level: 'high', a: { panel: P.id, box: P.box }, b: { panel: P.id, box: P.box }, transform: null, score: 10, code: 'provenance',
        description: 'The image file carries a marker of AI image generation', details: prov.map(p => p.marker + (p.found ? ` (“${p.found}”)` : '')) });
    } else if (F.aiHints.length >= 2 && !F.series.length) {
      out.push({ kind: 'ai', level: 'medium', a: { panel: P.id, box: P.box }, b: { panel: P.id, box: P.box }, transform: null, score: F.aiHints.length, code: 'statistics',
        description: `Statistical traces typical of AI-generated images (${F.aiHints.length} indicators) - not proof; ask for the raw image`, details: F.aiHints.map(h => h.message) });
    }
  }
  // chart duplication
  const charts = panels.filter(p => p.forensic?.series?.length);
  for (let i = 0; i < charts.length; i++) {
    for (let j = i; j < charts.length; j++) {
      const A = charts[i], B = charts[j];
      if (i !== j && alreadyDup(A.id, B.id)) continue;
      for (let x = 0; x < A.forensic.series.length; x++) for (let y = i === j ? x + 1 : 0; y < B.forensic.series.length; y++) {
        const sa = A.forensic.series[x], sb = B.forensic.series[y];
        const r = compareSeries(sa, sb, i === j);
        if (!r) continue;
        const what = sa.kind === 'bars' ? `${sa.n} bars with the same relative heights` : 'a curve with the same shape';
        out.push({ kind: 'chart', level: r.level, a: { panel: A.id, box: A.box }, b: { panel: B.id, box: B.box }, transform: null, score: Math.round(r.corr * 1000) / 10, code: sa.kind,
          description: i === j ? `Two data series in one chart panel carry the same data (${what}; correlation ${r.corr.toFixed(3)})` : `Same data plotted in two charts (${what}${r.reversed ? ', in reverse order' : ''}; correlation ${r.corr.toFixed(3)}) - possibly re-scaled or re-coloured`,
          details: [] });
      }
    }
  }
  return out;
}

/** Compact data-series fingerprints stored for comparison with later manuscripts */
export function seriesFingerprints(panels) {
  const out = [];
  for (const P of panels) for (const s of P.forensic?.series || []) {
    out.push({ label: P.label, kind: s.kind, n: s.n, v: s.values.map(v => Math.round(v)), spread: Math.round(s.spread * 100) / 100, wiggle: s.wiggle ? Math.round(s.wiggle * 100) / 100 : 0 });
  }
  return out.slice(0, 60);
}
