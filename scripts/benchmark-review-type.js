#!/usr/bin/env node
// scripts/benchmark-review-type.js - Review Sheet "article type" (it decides the reporting guideline: CONSORT, STROBE,
// CARE, PRISMA, ARRIVE, TREND) by the in-house rules (src/review/sheet.js articleType) and by a Workers AI model, on
// published open-access articles (data/benchmark/xml). Prints where the two differ, with the abstract, so each
// difference can be judged by a reader; --gold file.json ({ pmcid: key }) then scores both.
//
//   node scripts/benchmark-review-type.js --model @cf/qwen/qwen3.8-27b [--n 80] [--gold gold.json] [--json out.json]
require('../src/config');
const fs = require('fs');
const path = require('path');
const W = require('../src/workersAi');
const SH = require('../src/review/sheet');

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const MODEL = opt('model', '@cf/qwen/qwen3.8-27b');
const N = +opt('n', 80);
const DIR = path.join(__dirname, '..', 'data', 'benchmark', 'xml');
const clean = s => s.replace(/<[^>]+>/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

const KEYS = SH.TYPES.map(t => t.key);
const SYSTEM = `You classify manuscripts for a pharmaceutical sciences journal's preliminary review sheet. Choose the ONE
article type that decides which reporting guideline applies:
- rct: randomized trial or randomized interventional study in humans (CONSORT)
- observational: cohort, case-control or cross-sectional study in humans, surveys (STROBE)
- case-report: one or a few patients described (CARE)
- retrospective: retrospective analysis of human records or patients (STROBE)
- systematic-review: systematic review or meta-analysis (PRISMA)
- scoping-review: scoping review (PRISMA-ScR)
- animal: the main experiments are on live animals (ARRIVE), including studies that combine cell work with animal models
- nonrandomized: non-randomized or quasi-experimental intervention in humans (TREND)
- other: anything else - in vitro / cell-line studies, chemistry, formulation, analytical methods, bioinformatics,
  narrative reviews, economic models
Answer with JSON only: {"type": "<one key>", "reason": "<short>"}`;
const SCHEMA = { type: 'object', properties: { type: { type: 'string', enum: KEYS }, reason: { type: 'string' } }, required: ['type', 'reason'], additionalProperties: false };

(async () => {
  const files = fs.readdirSync(DIR).filter(f => f.endsWith('.xml')).sort();
  const gold = opt('gold') ? JSON.parse(fs.readFileSync(opt('gold'), 'utf8')) : null;
  const rows = [];
  for (const f of files) {
    if (rows.length >= N) break;
    const x = fs.readFileSync(path.join(DIR, f), 'utf8');
    const title = clean((x.match(/<article-title>([\s\S]*?)<\/article-title>/) || [])[1] || '');
    const abstract = clean((x.match(/<abstract[^>]*>([\s\S]*?)<\/abstract>/) || [])[1] || '');
    if (!abstract || /^RETRACTED/i.test(title)) continue;
    const body = clean((x.match(/<body>([\s\S]*?)<\/body>/) || [])[1] || '');
    const own = SH.articleType(title, abstract, body).key;
    const methods = (body.match(/(?:materials and methods|methods)\s([\s\S]{0,3000})/i) || [])[1] || body.slice(0, 2000);
    let ai = null, reason = '';
    try {
      const r = await W.chat({ model: MODEL, system: SYSTEM, user: `Title: ${title}\n\nAbstract: ${abstract}\n\nMethods (start): ${methods}`, schema: SCHEMA, maxTokens: 1500, timeout: 120000 });
      ai = KEYS.includes(r.json?.type) ? r.json.type : null; reason = r.json?.reason || '';
    } catch (e) { console.warn(e.message.slice(0, 160)); }
    rows.push({ pmcid: f.replace('.xml', ''), title, own, ai, reason, abstract: abstract.slice(0, 600) });
  }
  const differ = rows.filter(r => r.ai && r.ai !== r.own);
  console.log(`${rows.length} articles; model answered ${rows.filter(r => r.ai).length}; agree ${rows.filter(r => r.ai === r.own).length}; differ ${differ.length}`);
  if (!gold) for (const r of differ) console.log(`\n${r.pmcid}  in-house: ${r.own}  model: ${r.ai} (${r.reason})\n  ${r.title}\n  ${r.abstract}`);
  if (gold) {
    const scored = rows.filter(r => gold[r.pmcid]);
    const right = k => scored.filter(r => r[k] === gold[r.pmcid]).length;
    console.log(`scored on ${scored.length}: in-house ${right('own')}, model ${right('ai')}`);
  }
  if (opt('json')) fs.writeFileSync(opt('json'), JSON.stringify({ model: MODEL, rows }, null, 1));
  process.exit(0);
})();
