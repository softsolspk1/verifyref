#!/usr/bin/env node
// scripts/benchmark-language-ai.js - Module 6 grammar correction measured on published text: paragraphs of open-access
// articles (data/benchmark/xml, PubMed Central) get three planted errors of the kinds second-language authors make
// (missing article, a/an, subject-verb agreement, wrong verb form). The AI "fix grammar" rewrite (src/language/ai.js)
// and the in-house checks (rules, without the LanguageTool server) are scored on:
//   fixed     - planted errors corrected back to the published wording
//   flagged   - planted errors the in-house checks point at
//   overEdit  - words changed beyond the planted errors (a grammar fix should leave correct text alone)
//   facts     - paragraphs whose numbers and citations all survive
//
//   LANGUAGE_AI_MODEL=@cf/qwen/qwen3.8-27b node scripts/benchmark-language-ai.js [--n 40] [--json out.json] [--show]
// Workers AI models need CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_AI_TOKEN. Only published, open-access text is sent.
process.env.PGLITE_DIR = 'memory://';   // the AI cache goes to a throw-away database, never the live one
process.env.WORKERS_AI_TEST = '1';      // ... and Workers AI is still called
delete process.env.DATABASE_URL;
require('../src/config');
const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const N = +opt('n', 40);
const DIR = path.join(__dirname, '..', 'data', 'benchmark', 'xml');

// ---- published paragraphs: 60-150 words of running text, one per article, in a fixed order
const clean = s => s.replace(/<xref[^>]*>(.*?)<\/xref>/g, '$1').replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const paras = [];
for (const f of fs.readdirSync(DIR).filter(f => f.endsWith('.xml')).sort()) {
  const body = (fs.readFileSync(path.join(DIR, f), 'utf8').match(/<body>([\s\S]*?)<\/body>/) || [])[1] || '';
  const p = (body.match(/<p>[\s\S]*?<\/p>/g) || []).map(clean).find(t => { const w = t.split(' ').length; return w >= 60 && w <= 150 && !/\b(?:Table|Figure|Fig\.)\s*\d/.test(t) && /[a-z]\.$/.test(t); });
  if (p) paras.push({ id: f.replace('.xml', ''), text: p });
  if (paras.length >= N) break;
}

// ---- planted errors: each one remembers the published words around it, to see whether the output restored them
const AGREE = { is: 'are', are: 'is', was: 'were', were: 'was', has: 'have', have: 'has' };
const FORMS = { performed: 'perform', observed: 'observe', reported: 'report', used: 'use', shown: 'show', found: 'find', obtained: 'obtain', measured: 'measure' };
function plant(text, seed) {
  const w = text.split(' ');
  const kinds = [
    i => (/^(?:the|The)$/.test(w[i]) && i > 0 && i < w.length - 1 ? { kind: 'missing article', apply: () => w.splice(i, 1), window: [w[i - 1], w[i], w[i + 1]], wrong: [w[i - 1], w[i + 1]] } : null),
    i => (/^(?:a|an)$/.test(w[i]) && i > 0 && /^[a-z]/.test(w[i + 1] || '') ? { kind: 'a/an', apply: () => { w[i] = w[i] === 'a' ? 'an' : 'a'; }, window: [w[i - 1], w[i], w[i + 1]], wrong: [w[i - 1], w[i] === 'a' ? 'an' : 'a', w[i + 1]] } : null),
    i => (AGREE[w[i]] && i > 0 && i < w.length - 1 ? { kind: 'agreement', apply: () => { w[i] = AGREE[w[i]]; }, window: [w[i - 1], w[i], w[i + 1]], wrong: [w[i - 1], AGREE[w[i]], w[i + 1]] } : null),
    i => (FORMS[w[i]] && /^(?:was|were|been|be|is|are)$/.test(w[i - 1] || '') ? { kind: 'verb form', apply: () => { w[i] = FORMS[w[i]]; }, window: [w[i - 1], w[i], w[i + 1] || ''], wrong: [w[i - 1], FORMS[w[i]], w[i + 1] || ''] } : null)
  ];
  const planted = [];
  const used = new Set();
  let r = seed;
  const rnd = () => { r = (r * 1103515245 + 12345) & 0x7fffffff; return r / 0x7fffffff; };
  for (let tries = 0; planted.length < 3 && tries < 400; tries++) {
    const i = 1 + Math.floor(rnd() * (w.length - 2));
    if ([i - 1, i, i + 1].some(k => used.has(k))) continue;
    const k = kinds[Math.floor(rnd() * kinds.length)](i);
    if (!k) continue;
    planted.push({ kind: k.kind, window: k.window.join(' ').trim(), wrong: k.wrong.join(' ').trim(), at: i, apply: k.apply });
    [i - 1, i, i + 1].forEach(x => used.add(x));
  }
  // apply from the end, so a removed word does not move the others
  planted.sort((a, b) => b.at - a.at).forEach(p => p.apply());
  return { text: w.join(' '), planted: planted.map(({ kind, window, wrong }) => ({ kind, window, wrong })) };
}

const norm = s => ` ${String(s).toLowerCase().replace(/[^\p{L}\p{N}%.]+/gu, ' ').replace(/\s+/g, ' ').trim()} `;
const words = s => String(s).split(/\s+/).filter(Boolean);
/** word-level edit distance */
function edits(a, b) {
  const x = words(a), y = words(b);
  let prev = Array.from({ length: y.length + 1 }, (_, j) => j);
  for (let i = 1; i <= x.length; i++) {
    const cur = [i];
    for (let j = 1; j <= y.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[y.length];
}
const factsOf = t => [...(t.match(/\d+(?:\.\d+)?/g) || []), ...(t.match(/\[[\d,\s–-]+\]/g) || [])];

(async () => {
  const AI = require('../src/language/ai');
  const L = require('../src/language');
  const WAI = require('../src/workersAi');
  const model = AI.MODEL;
  const useAi = AI.enabled();
  const tally = { plantedAnswered: 0, planted: 0, fixed: 0, flagged: 0, overEdit: 0, factsKept: 0, answered: 0, byKind: {} };
  const t0 = Date.now();
  for (const [k, p] of paras.entries()) {
    const { text, planted } = plant(p.text, 1000 + k);
    tally.planted += planted.length;
    // in-house: does an issue cover the planted spot?
    const own = (await L.checkParagraphs([text], { goals: { domain: 'academic' } })).paragraphs[0];
    for (const e of planted) {
      // the wrong words in the text; an issue counts when it touches them
      const at = text.indexOf(e.wrong);
      if (at < 0) continue;
      const end = at + e.wrong.length;
      if (own.some(i => i.offset < end && i.offset + Math.max(1, i.length) > at)) tally.flagged++;
    }
    if (!useAi) continue;
    let out = null;
    try { out = await AI.rewrite(null, text, { mode: 'fix', goals: { domain: 'academic' } }); } catch (e) { out = null; }
    const fixedText = out?.options?.[0];
    if (!fixedText) continue;
    tally.answered++;
    tally.plantedAnswered += planted.length;
    let fixedHere = 0;
    for (const e of planted) {
      const ok = norm(fixedText).includes(norm(e.window));
      if (ok) { tally.fixed++; fixedHere++; }
      const b = (tally.byKind[e.kind] = tally.byKind[e.kind] || { planted: 0, fixed: 0 });
      b.planted++; if (ok) b.fixed++;
    }
    // words changed beyond the planted errors (the published text is the reference)
    tally.overEdit += Math.max(0, edits(fixedText, p.text));
    const lost = factsOf(p.text).filter(f => !fixedText.includes(f));
    if (!lost.length) tally.factsKept++;
    if (args.includes('--show') && (fixedHere < planted.length || lost.length)) console.log(`\n${p.id}: fixed ${fixedHere}/${planted.length}${lost.length ? `, lost ${lost.join(' ')}` : ''}\n  planted: ${planted.map(e => `${e.kind} "${e.window}"`).join('; ')}\n  output: ${fixedText.slice(0, 400)}`);
  }
  const pct = (a, b) => (b ? Math.round(a / b * 1000) / 10 : null);
  const res = {
    model: useAi ? model : null, paragraphs: paras.length, planted: tally.planted, seconds: Math.round((Date.now() - t0) / 1000),
    inHouseFlagged: pct(tally.flagged, tally.planted),
    ai: useAi ? { answered: tally.answered, fixedPct: pct(tally.fixed, tally.plantedAnswered), overEditWordsPerParagraph: tally.answered ? Math.round(tally.overEdit / tally.answered * 10) / 10 : null, factsKeptPct: pct(tally.factsKept, tally.answered), byKind: tally.byKind, usage: WAI.totals } : null
  };
  console.log(JSON.stringify(res, null, 1));
  if (opt('json')) fs.writeFileSync(opt('json'), JSON.stringify(res, null, 1));
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
