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

const TITLE = 'Antioxidant and hepatoprotective activity of Juglans regia leaf extract in rats';
const ref = (index, status) => ({ index, raw: `Author A. Paper ${index}. J Test. 2020;1:1-2.`, status, statusLabel: status, reason: status === 'verified' ? 'Found' : 'Problem', issues: [], notices: [], links: [], matchedIn: [], confidence: 90, parsed: { journal: 'J Test' } });

function fullResult() {
  return {
    kind: 'manuscript', createdAt: '2026-11-30T08:00:00.000Z',
    meta: { title: TITLE, manuscriptCode: 'PJPS-2026-0412', version: 1, authors: [{ name: 'A Khan', family: 'Khan' }] },
    references: { results: [ref(1, 'verified'), ref(2, 'miscited'), ref(3, 'unverified'), ref(4, 'suspicious')], summary: { total: 4, verified: 1, miscited: 1, unverified: 1, suspicious: 1, retracted: 0 } },
    citations: { summary: { missing: 1, uncited: 0, yearMismatch: 0, etAlIssues: 0 }, missing: [{ citation: '(Ali, 2019)', reason: 'not in the list' }], uncited: [], yearMismatch: [], ambiguous: [], etAlIssues: [] },
    journals: { summary: { journals: 2, highRisk: 1, caution: 0, scopus: 1, wos: 1, medline: 0, predatory: 1, hijackedClones: 0, scopusDiscontinued: 0, refsInHighRisk: 1 },
      journals: [{ title: 'Journal of Testing', citedName: 'J Test', issns: ['1234-5678'], refs: [1, 2], indexed: ['Scopus', 'WoS'], indexing: { scopus: { quartile: 'Q2' }, wos: {} }, verdict: 'ok', flags: [] },
        { citedName: 'Intl J Predatory Sci', refs: [4], indexed: [], indexing: {}, verdict: 'high-risk', flags: [{ severity: 'high', message: "On Beall's list" }] }] },
    compliance: { summary: { score: 75, compliant: 3, total: 4, deviations: 1, nonCompliant: 1, inTextIssues: 0 }, inText: { issues: [] }, entries: [{ index: 2, compliant: false, original: 'Author A. Paper 2.', deviations: [{ severity: 'error', message: 'Journal not abbreviated' }], expected: 'Author A (2020). Paper 2. J. Test., 1: 1-2.' }] },
    pattern: { summary: { selfCitationRate: 0, selfCitations: 0, total: 4, homeJournalCitations: 0 }, flags: [], manuscriptAuthors: ['Khan'] },
    indicators: { flags: [] },
    papermill: { risk: { level: 'LOW', score: 1 }, signals: [{ group: 'text', code: 'tortured', severity: 'low', weight: 1, title: 'One tortured phrase', evidence: [] }], overview: [] },
    images: { checkId: 9, summary: { level: 'LOW', findings: 0, panels: 6, references: 1, referenceCharts: 0, byLevel: {} }, findings: [],
      references: [{ panel: 'Fig 1A', figure: 'Fig 1', level: 'high', title: TITLE, doi: '10.36721/PJPS.2026.39.1.REG.0412.1-9', source: 'pjps', url: 'https://pjps.pk/article/412' }] },
    plagiarism: { version: 2, summary: { similarity: 12, internet: 4, publications: 8, submissions: 0, sources: 2, largestSource: 6, level: 'ok', words: 4200 }, sources: [], document: [], filters: {}, checked: { databases: [] } },
    novelty: { summary: { score: 62, band: 'moderate', level: 'warn', closeRecent: 2, outlook: 'average', fiveYearMedian: 8 }, closest: [], forecast: { horizon: [] }, components: { distance: 60, crowding: 40, rarity: null }, method: '' },
    authorIdentity: { summary: { authors: 1, verified: 1, fromManuscript: 1, idsInManuscript: 1, flags: 0, level: 'ok' }, flags: [], authors: [], method: '' },
    language: { summary: { score: 88, level: 'ok', total: 3, spelling: 1, grammar: 1, variant: 'en-GB', words: 4200, byArea: { correctness: 2, clarity: 1, engagement: 0, delivery: 0, style: 0 } }, method: '' },
    researchRecords: { kind: 'research-records', level: 'warn', online: false, searched: 2, summary: 'Found in Preprints (1).', flags: [{ severity: 'low', text: 'Posted as a preprint' }],
      datasets: [{ key: 'preprint', label: 'Preprints', identifiers: [], matches: [{ title: TITLE, year: 2025, score: 0.95, identifier: '10.1101/x' }] }, { key: 'thesis', label: 'Theses', identifiers: [], matches: [] }] }
  };
}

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
  console.log(`screening-report: ${n} checks passed`);
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
