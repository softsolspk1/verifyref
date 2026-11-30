// test/fixtures/full-screening.js - a Full Screening result with every module filled in (test/screening-report.js)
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

module.exports = { TITLE, fullResult };
