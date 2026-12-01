// scripts/benchmark-report-ai.js - reviewer reports: the rules alone vs with the Workers AI reading
// (src/integrity/reportReading.js), on 23 labelled reports about one published PJPS article (scripts/
// benchmark-reviewer-reports.json): specific, specific with a legitimate citation request, coercive (often subtly worded), generic.
// Rules = the Reviewer report check's coercion phrases + the peer-review check's generic and coercion rules (offline).
// Calls Cloudflare Workers AI only. node scripts/benchmark-report-ai.js
process.env.PGLITE_DIR = process.env.PGLITE_DIR || 'memory://';
process.env.WORKERS_AI_TEST = '1';
require('../src/config');
const fs = require('fs');
const path = require('path');
const { extractRequests } = require('../src/editor/reviewerReport');
const { analyzePeerReview } = require('../src/integrity/peerReview');
const { readReport } = require('../src/integrity/reportReading');
const W = require('../src/workersAi');

const DATA = JSON.parse(fs.readFileSync(path.join(__dirname, 'benchmark-reviewer-reports.json'), 'utf8'));
const ms = DATA.manuscript;
const SAMPLE = 'D:/pjps-tmp/pjps-sample/pjps_1003.txt';
const manuscriptText = fs.existsSync(SAMPLE) ? fs.readFileSync(SAMPLE, 'utf8') : `${ms.title}. ${ms.abstract}`;

(async () => {
  const rows = [];
  for (const r of DATA.reports) {
    const prev = process.env.REPORT_AI_MODEL;
    process.env.REPORT_AI_MODEL = 'off';
    const pr = await analyzePeerReview({ title: ms.title, abstract: ms.abstract, manuscriptText, reviewers: [{ name: 'Reviewer', report: r.text }] }, { online: false });
    if (prev === undefined) delete process.env.REPORT_AI_MODEL; else process.env.REPORT_AI_MODEL = prev;
    const f = pr.details.reviewers[0].findings.map(x => x.code);
    const rulesCoercive = extractRequests(r.text).phrases.length > 0 || f.includes('coercive-citation');
    const rulesGeneric = f.includes('generic');
    const ai = await readReport({ report: r.text, title: ms.title, abstract: ms.abstract });
    rows.push({ ...r, rulesCoercive, rulesGeneric, aiCoercive: rulesCoercive || !!ai?.coercion.length, aiGeneric: rulesGeneric || !!ai?.generic, aiOnlyCoercive: !!ai?.coercion.length, aiOnlyGeneric: !!ai?.generic, ai });
    console.log(`${r.id.padEnd(3)} ${r.kind.padEnd(14)} coercive rules ${+rulesCoercive} AI ${+!!ai?.coercion.length} | generic rules ${+rulesGeneric} AI ${+!!ai?.generic} | specificity ${ai?.specificity ?? '-'}${ai ? '' : ' (no AI answer)'}${ai?.coercion?.[0] ? ` | ${ai.coercion[0].reason.slice(0, 90)}` : ''}`);
  }
  const n = k => rows.filter(r => r.kind === k).length;
  const cnt = (k, key) => rows.filter(r => r.kind === k && r[key]).length;
  const line = (label, k, a, b, c) => console.log(`${label.padEnd(46)} rules ${cnt(k, a)}/${n(k)}   AI alone ${cnt(k, c)}/${n(k)}   rules + AI ${cnt(k, b)}/${n(k)}`);
  console.log('');
  line('Coercive reports flagged coercive', 'coercive', 'rulesCoercive', 'aiCoercive', 'aiOnlyCoercive');
  line('Legitimate requests flagged coercive (false)', 'legit-request', 'rulesCoercive', 'aiCoercive', 'aiOnlyCoercive');
  line('Specific reports flagged coercive (false)', 'specific', 'rulesCoercive', 'aiCoercive', 'aiOnlyCoercive');
  line('Generic reports flagged generic', 'generic', 'rulesGeneric', 'aiGeneric', 'aiOnlyGeneric');
  line('Specific reports flagged generic (false)', 'specific', 'rulesGeneric', 'aiGeneric', 'aiOnlyGeneric');
  line('Legitimate-request reports flagged generic (false)', 'legit-request', 'rulesGeneric', 'aiGeneric', 'aiOnlyGeneric');
  line('Coercive reports flagged generic', 'coercive', 'rulesGeneric', 'aiGeneric', 'aiOnlyGeneric');
  console.log('AI answered', rows.filter(r => r.ai).length, 'of', rows.length, '| usage', JSON.stringify(W.totals));
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
