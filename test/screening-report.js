// test/screening-report.js - the Full Screening Report shows every module, the title and the summary: the front-page lines,
// the Word / PDF editor version (a section per module) and the image refresh that re-marks a manuscript already published
// on pjps.pk (its signal was listed twice until 30 Nov 2026). Offline: an in-memory database, no network.
// Run: node test/screening-report.js
process.env.PGLITE_DIR = 'memory://';
const assert = require('assert');
const { screeningSummary, refreshScreeningImages, journalsLine } = require('../src/pipeline');
const W = require('../src/docx');
const { buildPdf } = require('../src/pdf');

let n = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); n++; };

const { TITLE, fullResult } = require('./fixtures/full-screening');

// front page: one line per module, cited journals included
const r = fullResult();
r.screening = screeningSummary(r);
for (const k of ['bibliography', 'journals', 'style', 'citations', 'papermill', 'plagiarism', 'novelty', 'records', 'authors', 'language', 'images']) ok(typeof r.screening.lines[k] === 'string' && r.screening.lines[k].length > 3, `front-page line ${k}`);
ok(/2 cited journal\(s\): 1 high-risk/.test(r.screening.lines.journals), 'journals line counts');
ok(/1 unverified/.test(r.screening.lines.bibliography), 'bibliography line counts every status');
ok(journalsLine({ noReferenceList: 'x' }) === 'not checked (no reference list)', 'journals line without a list');

// image refresh on a manuscript already published on pjps.pk: one published signal, however often it is refreshed
const imageReport = { summary: { level: 'LOW', findings: 0, panels: 6, references: 1, byLevel: {}, byCategory: {} }, findings: [], references: [{ panelLabel: 'Fig 1A', figure: 'Fig 1', level: 'high', title: TITLE, doi: '10.36721/PJPS.2026.39.1.REG.0412.1-9', sourceName: 'PJPS', source: 'pjps', url: 'https://pjps.pk/article/412' }] };
let once = refreshScreeningImages(r, imageReport, 9);
const twice = refreshScreeningImages(once, imageReport, 9);
const published = x => x.papermill.signals.filter(s => s.code === 'published-pjps').length;
ok(published(once) === 1, 'published signal after one refresh');
ok(published(twice) === 1, 'published signal not repeated by a second refresh');
ok((twice.papermill.assessment.statement.match(/already published on the PJPS website/g) || []).length === 1, 'assessment names the published version once');
ok(twice.papermill.risk.level === 'LOW', 'the published signal does not raise the paper-mill risk');
ok(twice.screening.lines.published && twice.publishedOnPjps, 'front page names the published version');
// no longer matching after the re-review: the published marking goes
once = refreshScreeningImages(twice, { ...imageReport, references: [] }, 9);
ok(published(once) === 0 && !once.publishedOnPjps, 'published marking removed when the figures no longer match');

// the manuscript number in an ID is never its year (a PJPS DOI carries the year, so it matched every article of that year)
const { manuscriptNumber } = require('../src/pipeline');
ok(manuscriptNumber('PJPS-2026-0412') === '0412' && manuscriptNumber('G.P-16941') === '16941' && manuscriptNumber('PJPS-2026') === null && manuscriptNumber('') === null, 'manuscript number without the year');
const other = fullResult();
other.meta.title = 'A different study of something else entirely';
other.images.references = [{ panel: 'Fig 2', figure: 'Fig 2', level: 'high', title: 'Another PJPS article of 2026', doi: '10.36721/PJPS.2026.39.2.REG.501-509.1', source: 'pjps', url: 'https://pjps.pk/article/9' }];
other.screening = screeningSummary(other);
const otherRefreshed = refreshScreeningImages(other, { ...imageReport, references: [{ panelLabel: 'Fig 2', figure: 'Fig 2', level: 'high', title: 'Another PJPS article of 2026', doi: '10.36721/PJPS.2026.39.2.REG.501-509.1', source: 'pjps' }] }, 9);
ok(!otherRefreshed.publishedOnPjps, 'a figure from another 2026 PJPS article is not taken for the manuscript’s own published version');

// Word / PDF, editor version: the title and a section for every module
const blocks = W.screeningBlocks(r, 'editor');
const text = JSON.stringify(blocks);
ok(text.includes(TITLE) && text.includes('PJPS-2026-0412'), 'title and manuscript ID in the report');
const heads = blocks.filter(b => b.h2 || b.h3).map(b => b.h2 || b.h3);
for (const h of ['Summary', '1. References', 'Cited journals', '2. Reference style (PJPS)', '3. In-text citations', '5. Image integrity', '6. PJPS Scribe (language)', '8. Novelty and citation outlook', '9. Author identity (ORCID)', '11. Research-record datasets']) ok(heads.includes(h), `section "${h}"`);
ok(heads.some(h => /^4\./.test(h)) && heads.some(h => /^7\./.test(h)), 'sections 4 and 7');
const card = blocks.find(b => b.scorecard).scorecard.map(x => x.module);
ok(card.includes('1. Cited journals') && card.includes('11. Research-record datasets'), 'scorecard lists every module');
ok(/Not confirmed \(found only in part\)/.test(text), 'reference counts include the unverified');
ok(text.includes("On Beall's list") && text.includes('Posted as a preprint'), 'journal flags and research-record flags in the report');
// author version: Modules 1-3 only
const author = JSON.stringify(W.screeningBlocks(r, 'author'));
ok(!author.includes('Cited journals') && !author.includes('Research-record') && !author.includes('Paper mill'), 'author version keeps to Modules 1-3');

// Module 1 reference report: the manuscript ID with the title, the date and the cited journals
const refReport = JSON.stringify(W.referenceReportBlocks(r));
ok(refReport.includes(`PJPS-2026-0412 — ${TITLE}`) && refReport.includes('2026-11-30'), 'reference report heading');
ok(refReport.includes('Cited journals') && refReport.includes('Intl J Predatory Sci'), 'reference report lists the cited journals');

(async () => {
  const docx = await W.buildDocx(blocks);
  ok(docx.length > 5000 && docx.slice(0, 2).toString() === 'PK', 'Word file built');
  const pdf = await buildPdf(blocks);
  ok(pdf.slice(0, 5).toString() === '%PDF-', 'PDF built');
  ok((await buildPdf(W.screeningBlocks(r, 'author'))).length > 1000, 'author PDF built');
  // a stub (the full report unreadable in R2) is never saved over the full report
  const store = require('../src/reportStore');
  for (const bad of [{ _r2: 'reports/1.json.gz', meta: {} }, { meta: {}, _unavailable: 'R2 down' }]) {
    const e = await store.offload(1, bad).then(() => null, x => x);
    ok(e && e.status === 503, 'stub not written over the full report');
  }
  console.log(`screening-report: ${n} checks passed`);
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
