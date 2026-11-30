#!/usr/bin/env node
// scripts/benchmark-ai-images.mjs - can a Workers AI vision model tell AI-generated scientific images from real ones
// (Module 5, AI-generated images)? Real: published figure panels of BioFors (blots, gels, microscopy, macroscopy;
// data/benchmark/biofors). AI-generated: scientific images made with Workers AI's own image models (FLUX) from prompts
// of the kinds a paper mill would need. Both sets are resized and re-encoded the same way, so the file gives nothing
// away. Each vision model rates every image 0-100; reported: AUC, and AI images caught / real images wrongly flagged at
// a rating of 50 or more.
//
//   node scripts/benchmark-ai-images.mjs [--n 40] [--models @cf/meta/llama-4-scout-17b-16e-instruct,...] [--json out.json]
// The generated images are kept in D:/pjps-tmp/ai-images (made once).
import { createRequire } from 'module';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
const require = createRequire(import.meta.url);
require('../src/config.js');
const sharp = require('sharp');
const W = require('../src/workersAi.js');

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const N = +opt('n', 40);
const MODELS = opt('models', '@cf/meta/llama-4-scout-17b-16e-instruct,@cf/mistralai/mistral-small-3.1-24b-instruct,@cf/google/gemma-4-26b-a4b-it,@cf/meta/llama-3.2-11b-vision-instruct').split(',');
const GEN = 'D:/pjps-tmp/ai-images';
const BF = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data', 'benchmark', 'biofors');

const PROMPTS = [
  'H&E stained histology micrograph of rat liver tissue, 40x magnification, scientific journal figure',
  'H&E stained section of mouse kidney showing glomeruli, light microscopy, research paper figure',
  'histopathology of rat testis seminiferous tubules, hematoxylin and eosin stain, 100x',
  'immunohistochemistry of breast cancer tissue, brown DAB staining, 200x, pathology figure',
  'western blot image with six lanes and protein bands, beta-actin loading control, scientific figure',
  'agarose gel electrophoresis with DNA ladder and PCR bands, UV image',
  'fluorescence microscopy of cultured cells, DAPI blue nuclei and green cytoskeleton, confocal image',
  'scanning electron microscope image of nanoparticles, SEM micrograph with scale bar',
  'photograph of a wound on rat dorsal skin on day 7 of healing, research figure',
  'cell migration scratch assay microscopy image, phase contrast, 0 hours',
  'transwell invasion assay crystal violet stained cells under microscope',
  'colony formation assay petri dish with stained colonies, photograph',
  'TEM micrograph of liposomes, transmission electron microscopy',
  'Masson trichrome stained lung tissue showing fibrosis, light microscopy',
  'histology of rat stomach mucosa ulcer, H&E stain, 10x',
  'zone of inhibition antibacterial test on agar plate, photograph'
];

async function generated() {
  fs.mkdirSync(GEN, { recursive: true });
  const have = fs.readdirSync(GEN).filter(f => f.endsWith('.jpg'));
  for (let i = have.length; i < N; i++) {
    const model = '@cf/black-forest-labs/flux-1-schnell';
    // each prompt a few times, with a different detail so the pictures differ
    const prompt = `${PROMPTS[i % PROMPTS.length]}${['', ', high resolution', ', published figure panel', ', with scale bar'][Math.floor(i / PROMPTS.length) % 4]}`;
    try {
      const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${process.env.CLOUDFLARE_ACCOUNT_ID}/ai/run/${model}`, {
        method: 'POST', headers: { Authorization: `Bearer ${process.env.CLOUDFLARE_AI_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt, steps: 8 }), signal: AbortSignal.timeout(120000)
      });
      const ct = r.headers.get('content-type') || '';
      let buf;
      if (ct.startsWith('image/')) buf = Buffer.from(await r.arrayBuffer());
      else { const j = await r.json(); const b64 = j.result?.image || j.result?.images?.[0]; if (!b64) { console.warn(`${model}: ${JSON.stringify(j.errors || j).slice(0, 200)}`); continue; } buf = Buffer.from(b64, 'base64'); }
      fs.writeFileSync(path.join(GEN, `ai${String(i).padStart(3, '0')}.jpg`), buf);
    } catch (e) { console.warn(`${model}: ${e.message.slice(0, 160)}`); }
  }
  return fs.readdirSync(GEN).filter(f => f.endsWith('.jpg')).sort().slice(0, N).map(f => path.join(GEN, f));
}

function real() {
  const cls = JSON.parse(fs.readFileSync(path.join(BF, 'ann', 'classification.json'), 'utf8'));
  const out = [];
  const docs = Object.keys(cls).sort();
  for (let k = 0; out.length < N && k < docs.length * 4; k++) {
    const d = docs[(k * 37) % docs.length];
    const files = Object.entries(cls[d]).filter(([, t]) => t !== 'FACS');
    if (!files.length) continue;
    const [f] = files[k % files.length];
    const p = path.join(BF, 'biofors_images', d, f);
    if (fs.existsSync(p) && !out.includes(p)) out.push(p);
  }
  return out;
}

// the same treatment for both sets: at most 768 px, JPEG quality 85, no metadata
const prepared = async p => `data:image/jpeg;base64,${(await sharp(p).flatten({ background: '#fff' }).resize(768, 768, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 85 }).toBuffer()).toString('base64')}`;

const ASK = 'This image comes from a scientific manuscript. Is it a real image (photograph, micrograph, blot or gel from an experiment) or was it generated by an AI image model? Answer with JSON only: {"ai": <0-100, likelihood it is AI-generated>, "reason": "<short>"}';

function auc(items) {
  const s = [...items].sort((a, b) => a.score - b.score);
  const pos = s.filter(x => x.ai).length, neg = s.length - pos;
  let r = 0;
  s.forEach((x, i) => { if (x.ai) r += i + 1; });
  return Math.round((r - pos * (pos + 1) / 2) / (pos * neg) * 1000) / 1000;
}

const ai = await generated();
const re = real();
console.log(`${ai.length} AI-generated, ${re.length} real images`);
const set = [...ai.map(p => ({ p, ai: true })), ...re.map(p => ({ p, ai: false }))];
for (const s of set) s.src = await prepared(s.p);
const results = {};
for (const model of MODELS) {
  const items = [];
  for (const s of set) {
    try {
      const r = await W.chat({ model, user: [{ type: 'text', text: ASK }, { type: 'image_url', image_url: { url: s.src } }], maxTokens: 600, timeout: 90000, reasoning: null });
      const j = W.jsonOf(r.text);
      if (Number.isFinite(j?.ai)) items.push({ ai: s.ai, score: j.ai });
    } catch (e) { if (!items.length) console.warn(`${model}: ${e.message.slice(0, 200)}`); }
  }
  const caught = items.filter(x => x.ai && x.score >= 50).length, wrong = items.filter(x => !x.ai && x.score >= 50).length;
  results[model] = items.length ? { rated: items.length, auc: auc(items), aiCaught: `${caught}/${items.filter(x => x.ai).length}`, realFlagged: `${wrong}/${items.filter(x => !x.ai).length}` } : { rated: 0 };
  console.log(model.padEnd(46), JSON.stringify(results[model]));
}
if (opt('json')) fs.writeFileSync(opt('json'), JSON.stringify(results, null, 1));
process.exit(0);
