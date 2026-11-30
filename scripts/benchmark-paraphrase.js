#!/usr/bin/env node
// scripts/benchmark-paraphrase.js - the Similarity Report's reworded-sentence finder measured on the Microsoft Research
// Paraphrase Corpus (MRPC test set, 1,725 sentence pairs labelled paraphrase or not; Dolan & Brockett 2005). Each model
// embeds both sentences; the cosine similarity should rank paraphrases above non-paraphrases.
//   ROC AUC   - chance that a paraphrase pair scores above a non-paraphrase pair (1 = perfect, 0.5 = guessing)
//   accuracy  - at the best single threshold
//   precision at 90% - share of flagged pairs that are paraphrases, at the threshold that flags 90% precision or better
//
//   node scripts/benchmark-paraphrase.js [--file D:/pjps-tmp/mrpc/test.txt] [--models local,@cf/baai/bge-m3,...]
// "local" is the in-house model (src/tools/embed.js); "@cf/..." runs on Cloudflare Workers AI (src/workersAi.js).
require('../src/config');
const fs = require('fs');

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const FILE = opt('file', 'D:/pjps-tmp/mrpc/test.txt');
const MODELS = opt('models', 'local,@cf/baai/bge-m3,@cf/qwen/qwen3-embedding-0.6b,@cf/baai/bge-large-en-v1.5').split(',');

const pairs = fs.readFileSync(FILE, 'utf8').replace(/^\uFEFF/, '').split('\n').slice(1).map(l => l.split('\t')).filter(c => c.length >= 5)
  .map(c => ({ label: c[0] === '1', a: c[3].trim(), b: c[4].trim() }));

const unit = v => { let s = 0; for (const x of v) s += x * x; s = Math.sqrt(s) || 1; return Array.from(v, x => x / s); };
const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };

async function vectors(model, texts) {
  if (model === 'local') return (await require('../src/tools/embed').embed(texts, { batch: 32 })).map(unit);
  const W = require('../src/workersAi');
  const out = [];
  for (let i = 0; i < texts.length; i += 50) {
    const part = texts.slice(i, i + 50);
    let got = null;
    for (let t = 0; t < 3 && !got; t++) got = await W.embed(model, part).catch(e => { if (t === 2) throw e; return null; });
    out.push(...got.map(unit));
  }
  return out;
}

function score(sims) {
  const pos = sims.filter(s => s.label).map(s => s.v), neg = sims.filter(s => !s.label).map(s => s.v);
  // AUC by ranking
  const all = sims.map(s => s).sort((x, y) => x.v - y.v);
  let rankSum = 0;
  all.forEach((s, i) => { if (s.label) rankSum += i + 1; });
  const auc = (rankSum - pos.length * (pos.length + 1) / 2) / (pos.length * neg.length);
  let bestAcc = 0, bestT = 0, p90 = null;
  for (const t of [...new Set(sims.map(s => s.v))].sort((a, b) => a - b)) {
    let tp = 0, fp = 0, tn = 0, fn = 0;
    for (const s of sims) { const flag = s.v >= t; if (flag && s.label) tp++; else if (flag) fp++; else if (s.label) fn++; else tn++; }
    const acc = (tp + tn) / sims.length;
    if (acc > bestAcc) { bestAcc = acc; bestT = t; }
    if (p90 === null && tp + fp && tp / (tp + fp) >= 0.9) p90 = { threshold: Math.round(t * 1000) / 1000, recall: Math.round(tp / (tp + fn) * 1000) / 10 };
  }
  return { auc: Math.round(auc * 1000) / 1000, accuracy: Math.round(bestAcc * 1000) / 10, threshold: Math.round(bestT * 1000) / 1000, recallAt90Precision: p90?.recall ?? null };
}

// --calibrate 0.7,0.8: the precision of the first model ("local") at these cosines, and for every other model the
// cosine giving the same precision, with the share of paraphrases found at each
const CAL = opt('calibrate', '') ? opt('calibrate').split(',').map(Number) : [];
const at = (sims, t) => { let tp = 0, fp = 0, pos = 0; for (const s of sims) { if (s.label) pos++; if (s.v >= t) { if (s.label) tp++; else fp++; } } return { precision: tp + fp ? tp / (tp + fp) : 1, recall: tp / pos }; };
let target = null;

(async () => {
  console.log(`MRPC test: ${pairs.length} pairs, ${pairs.filter(p => p.label).length} paraphrases`);
  for (const m of MODELS) {
    const t0 = Date.now();
    try {
      const va = await vectors(m, pairs.map(p => p.a)), vb = await vectors(m, pairs.map(p => p.b));
      const sims = pairs.map((p, i) => ({ label: p.label, v: dot(va[i], vb[i]) }));
      console.log(`${m.padEnd(36)} ${JSON.stringify(score(sims))} (${Math.round((Date.now() - t0) / 1000)} s)`);
      if (CAL.length && !target) {
        target = CAL.map(t => ({ t, ...at(sims, t) }));
        for (const x of target) console.log(`   at ${x.t}: precision ${(x.precision * 100).toFixed(1)}%, paraphrases found ${(x.recall * 100).toFixed(1)}%`);
      } else if (CAL.length) {
        const ts = [...new Set(sims.map(x => x.v))].sort((a, b) => a - b);
        for (const x of target) {
          const t = ts.find(v => at(sims, v).precision >= x.precision);
          const r = at(sims, t);
          console.log(`   same precision as ${x.t} (${(x.precision * 100).toFixed(1)}%): cosine ${t.toFixed(3)}, paraphrases found ${(r.recall * 100).toFixed(1)}%`);
        }
      }
    } catch (e) { console.log(`${m.padEnd(36)} failed: ${e.message.slice(0, 160)}`); }
  }
  process.exit(0);
})();
