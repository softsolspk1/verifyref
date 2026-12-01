// scripts/benchmark-offtopic-ai.js - Module 3C off-topic references: the word test alone vs with the Workers AI second
// opinion (src/editor/offTopicAi.js), on published PJPS articles (D:/pjps-tmp/pjps-sample). For each article:
//   genuine - its own reference list: an off-topic flag is a false alarm
//   planted - the same list plus 3 titles of other PJPS articles on other subjects (citation stacking): a flag is a find
// Calls Cloudflare Workers AI only (published texts). node scripts/benchmark-offtopic-ai.js [count=100]
process.env.PGLITE_DIR = process.env.PGLITE_DIR || 'memory://';
process.env.WORKERS_AI_TEST = '1';
process.env.OFFTOPIC_AI_MODEL = process.env.OFFTOPIC_AI_MODEL || 'cf/qwen/qwen3.8-27b';
require('../src/config');
const fs = require('fs');
const path = require('path');
const { prepare } = require('../src/pipeline');
const P = require('../src/parse');
const { analyzeCitationPattern, analyzeCitationPatternAi } = require('../src/editor/pattern');
const W = require('../src/workersAi');

const DIR = 'D:/pjps-tmp/pjps-sample';
const N = parseInt(process.argv[2] || '100', 10);
let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

(async () => {
  const files = fs.readdirSync(DIR).filter(f => f.endsWith('.txt')).sort();
  const arts = [];
  for (const f of files) {
    const text = fs.readFileSync(path.join(DIR, f), 'utf8');
    const { body, refs } = prepare({ text });
    if (refs.length < 10 || String(body).split(/\s+/).length < 1500) continue;
    arts.push({ f, body, refs, meta: P.extractManuscriptMeta(text) });
  }
  const pool = arts.map(a => a.meta.title).filter(t => t && t.split(/\s+/).length >= 6);
  const sample = arts.slice(0, N);
  const flagged = p => p.flags.some(f => f.code === 'off-topic');
  const tally = { n: 0, genuineWord: 0, genuineAi: 0, plantedWord: 0, plantedAi: 0, plantedFoundWord: 0, plantedFoundAi: 0, plantedTotal: 0, aiCalls: 0, errors: 0 };
  for (const a of sample) {
    const results = a.refs.map(r => ({ index: r.index, raw: r.raw, parsed: r, record: null }));
    const g0 = analyzeCitationPattern(a.meta, results, { body: a.body });
    const g1 = await analyzeCitationPatternAi(a.meta, results, { body: a.body });
    const max = Math.max(...results.map(r => r.index));
    const others = pool.filter(t => t !== a.meta.title);
    const planted = [0, 1, 2].map(k => { const t = others[Math.floor(rnd() * others.length)]; return { index: max + 1 + k, raw: `${max + 1 + k}. Zahid A (2019). ${t}. Pak. J. Pharm. Sci., 32(1): 1-5.`, parsed: { title: t, year: 2019, journal: 'Pak. J. Pharm. Sci.', authors: [{ given: 'A', family: 'Zahid' }] }, record: null }; });
    const withP = [...results, ...planted];
    const p0 = analyzeCitationPattern(a.meta, withP, { body: a.body });
    const p1 = await analyzeCitationPatternAi(a.meta, withP, { body: a.body });
    const pIdx = new Set(planted.map(x => x.index));
    tally.n++;
    tally.genuineWord += flagged(g0); tally.genuineAi += flagged(g1);
    tally.plantedWord += flagged(p0); tally.plantedAi += flagged(p1);
    tally.plantedTotal += 3;
    tally.plantedFoundWord += p0.offTopic.filter(o => pIdx.has(o.index)).length;
    tally.plantedFoundAi += p1.offTopic.filter(o => pIdx.has(o.index)).length;
    if (g0.offTopic.length && !g1.aiModel) tally.errors++;
    console.log(`${a.f.padEnd(16)} genuine off-topic ${g0.offTopic.length}->${g1.offTopic.length} flag ${+flagged(g0)}->${+flagged(g1)} | planted found ${p0.offTopic.filter(o => pIdx.has(o.index)).length}->${p1.offTopic.filter(o => pIdx.has(o.index)).length}/3 flag ${+flagged(p0)}->${+flagged(p1)}`);
  }
  const pc = (x, n) => `${x}/${n} (${Math.round(x / n * 100)}%)`;
  console.log('\nArticles:', tally.n, ' AI not answering on', tally.errors);
  console.log('Genuine lists flagged off-topic (false alarms): word test', pc(tally.genuineWord, tally.n), ' with AI', pc(tally.genuineAi, tally.n));
  console.log('Planted lists flagged:                         word test', pc(tally.plantedWord, tally.n), ' with AI', pc(tally.plantedAi, tally.n));
  console.log('Planted references found:                      word test', pc(tally.plantedFoundWord, tally.plantedTotal), ' with AI', pc(tally.plantedFoundAi, tally.plantedTotal));
  console.log('Workers AI usage:', JSON.stringify(W.totals));
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
