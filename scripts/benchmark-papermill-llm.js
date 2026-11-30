#!/usr/bin/env node
// scripts/benchmark-papermill-llm.js - can a language model reading the paper add to Module 4? On the papers of
// benchmark-papermill.js (150 retracted for paper-mill reasons vs 126 ordinary papers of the same journals and years;
// open-access PubMed Central texts in data/benchmark/xml) a Workers AI model rates each paper 0-100 for paper-mill
// signs from its text alone (title, abstract and the start of methods and results). Reported:
//   AUC        - chance that a mill paper is rated above an ordinary one
//   combined   - Module 4 as it is (papermill-combined.json, MEDIUM/HIGH = flagged) OR the model's rating above a
//                threshold chosen on half A of the papers and measured on half B (no tuning on the papers it is scored on)
// Caveat: the mill papers are published and retracted; a model may have seen them, or their retraction, in training.
//
//   node scripts/benchmark-papermill-llm.js --model @cf/qwen/qwen3.8-27b [--limit N] [--json out.json]
require('../src/config');
const fs = require('fs');
const path = require('path');
const W = require('../src/workersAi');

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const MODEL = opt('model', '@cf/qwen/qwen3.8-27b');
const DIR = path.join(__dirname, '..', 'data', 'benchmark');
const combined = JSON.parse(fs.readFileSync(path.join(DIR, 'papermill-combined.json'), 'utf8'));
const limit = +opt('limit', 0);

const clean = s => s.replace(/<[^>]+>/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
function textOf(pmcid) {
  const f = path.join(DIR, 'xml', `${pmcid}.xml`);
  if (!fs.existsSync(f)) return null;
  const x = fs.readFileSync(f, 'utf8');
  const title = clean((x.match(/<article-title>([\s\S]*?)<\/article-title>/) || [])[1] || '');
  const abstract = clean((x.match(/<abstract[^>]*>([\s\S]*?)<\/abstract>/) || [])[1] || '');
  const secs = (x.match(/<sec[\s\S]*?<\/sec>/g) || []).map(s => ({ t: clean((s.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || ''), b: clean(s) }));
  const pick = re => secs.filter(s => re.test(s.t)).map(s => s.b).join(' ').split(' ').slice(0, 700).join(' ');
  const methods = pick(/method|material|experiment/i), results = pick(/result/i);
  return `Title: ${title}\n\nAbstract: ${abstract}\n\nMethods (start): ${methods}\n\nResults (start): ${results}`.slice(0, 16000);
}

const SYSTEM = `You screen manuscripts submitted to a pharmaceutical sciences journal for signs of paper-mill production
(fabricated or mass-produced papers). Judge only from the text given. Signs include: generic, templated writing that
could fit any gene, drug or cell line; methods without the details a real laboratory would give (sources, catalogue
numbers, ethics approval numbers, sample sizes, statistics); implausibly clean or uniform results; results that do not
follow from the methods; "tortured phrases" (odd synonyms for standard terms); a title, abstract and body that do not
match; boilerplate network-pharmacology or bioinformatics pipelines with no experimental check. Ordinary papers can be
short or imperfect: do not mark weak writing alone as a paper mill.
Answer with JSON only: {"score": <0-100, likelihood of paper-mill production>, "signs": ["<short sign>", ...]}`;
const SCHEMA = { type: 'object', properties: { score: { type: 'integer' }, signs: { type: 'array', items: { type: 'string' } } }, required: ['score', 'signs'], additionalProperties: false };

function auc(items) {
  const s = [...items].sort((a, b) => a.score - b.score);
  const pos = s.filter(x => x.mill).length, neg = s.length - pos;
  let r = 0;
  s.forEach((x, i) => { if (x.mill) r += i + 1; });
  return Math.round((r - pos * (pos + 1) / 2) / (pos * neg) * 1000) / 1000;
}

(async () => {
  const list = combined.filter(p => p.half).slice(0, limit || undefined);
  const out = [];
  const t0 = Date.now();
  for (const [i, p] of list.entries()) {
    const text = textOf(p.pmcid);
    if (!text) continue;
    let score = null, signs = [];
    try {
      const r = await W.chat({ model: MODEL, system: SYSTEM, user: text, schema: SCHEMA, maxTokens: 2500, timeout: 120000 });
      if (Number.isFinite(r.json?.score)) { score = Math.max(0, Math.min(100, r.json.score)); signs = r.json.signs || []; }
    } catch (e) { if (i < 3 || /plan|401|403/.test(e.message)) console.warn(e.message.slice(0, 200)); }
    if (score === null) continue;
    out.push({ pmcid: p.pmcid, mill: p.group === 'mill', half: p.half, level: p.level, score, signs: signs.slice(0, 4) });
    if ((i + 1) % 25 === 0) console.log(`${i + 1}/${list.length} rated`);
  }
  // threshold from half A: the lowest score that keeps ordinary papers newly flagged at or under 3%
  const flaggedNow = p => p.level === 'MEDIUM' || p.level === 'HIGH';
  const A = out.filter(p => p.half === 'A'), B = out.filter(p => p.half === 'B');
  let t = 101;
  for (const c of [...new Set(A.map(p => p.score))].sort((a, b) => a - b)) {
    const ctl = A.filter(p => !p.mill);
    if (ctl.filter(p => !flaggedNow(p) && p.score >= c).length <= 0.03 * ctl.length) { t = c; break; }
  }
  const rate = (set, f) => `${set.filter(f).length}/${set.length}`;
  const res = {
    model: MODEL, rated: out.length, of: list.length, seconds: Math.round((Date.now() - t0) / 1000),
    auc: auc(out), aucHalfB: auc(B), threshold: t,
    halfB: {
      module4Now: { millFlagged: rate(B.filter(p => p.mill), flaggedNow), ordinaryFlagged: rate(B.filter(p => !p.mill), flaggedNow) },
      withModel: { millFlagged: rate(B.filter(p => p.mill), p => flaggedNow(p) || p.score >= t), ordinaryFlagged: rate(B.filter(p => !p.mill), p => flaggedNow(p) || p.score >= t) }
    },
    usage: W.totals
  };
  console.log(JSON.stringify(res, null, 1));
  if (opt('json')) fs.writeFileSync(opt('json'), JSON.stringify({ ...res, papers: out }, null, 1));
  process.exit(0);
})();
