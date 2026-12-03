// test/similarity-internet.js - the similarity report's internet sources (3 Dec 2026): Google (the web search key set up),
// Google Scholar and ResearchGate for the passages no literature index has. The search services are replaced by stand-ins
// (no key, no network). A ResearchGate page counts as an internet source by its passages; a Google Scholar hit as a
// publication; a CAPTCHA from Google Scholar stops its searches for the report. node test/similarity-internet.js
const assert = require('assert');
const cfg = require('../src/config');
cfg.GOOGLE_CSE_KEY = 'test-key'; cfg.GOOGLE_CSE_CX = 'test-cx'; cfg.BRAVE_API_KEY = ''; cfg.SERPAPI_KEY = '';
const WEB = require('../src/webSearch');
const S = require('../src/sources');
const calls = [];
WEB.phraseSearch = async (phrase, n, extra = '') => {
  calls.push(['web', phrase, extra]);
  if (extra === 'site:researchgate.net') return { ok: true, results: [{ url: 'https://www.researchgate.net/publication/123_Copied_article', title: 'Copied article (PDF)' }] };
  if (/ward of a teaching hospital/.test(phrase)) return { ok: true, results: [{ url: 'https://www.mdpi.com/2079-6382/1/2/3', title: 'An MDPI page' }] };
  return { ok: true, results: [] };
};
let scholarAsked = 0;
S.scholarDirect = async q => {
  scholarAsked++;
  if (/dissolution was tested in/.test(q)) return { ok: true, results: [{ title: '[PDF] A pharmaceutics thesis', link: 'https://eprints.example.edu/thesis.pdf' }] };
  if (scholarAsked >= 3) return { ok: false, blocked: true, error: 'Google Scholar asked for a CAPTCHA' };
  return { ok: true, results: [] };
};
const P = require('../src/checks/plagiarism');

(async () => {
  const phrases = ['patients were admitted to the ward of a teaching hospital', 'the dissolution was tested in phosphate buffer at', 'samples were stored in amber glass vials until', 'the tablets were compressed on a single punch', 'the zone of inhibition was measured with a', 'ethanol extract was concentrated under reduced pressure to'];
  const windows = phrases.map((phrase, j) => ({ j, phrase, from: j * 8, to: j * 8 + 8 }));
  const stats = { searchErrors: 0, webSearches: 0 };
  const got = await P.internetSearch(windows, { late: () => false, update: () => {}, isSelf: () => false, stats });
  const by = via => got.filter(x => x.rec.via === via);
  assert.strictEqual(by('Web (Google Programmable Search)').length, 1, 'the web page found by Google');
  assert.strictEqual(by('Web (Google Programmable Search)')[0].rec.type, 'internet');
  assert.strictEqual(P.viaLabel('Web (Google Programmable Search)'), 'Internet (Google)');
  const sch = by('Google Scholar');
  assert.ok(sch.length === 1 && sch[0].rec.type === 'publication' && sch[0].rec.title === 'A pharmaceutics thesis', `Google Scholar hit: ${JSON.stringify(sch)}`);
  assert.strictEqual(P.viaLabel('Google Scholar'), 'Google Scholar');
  console.log('  ✓ Google (the web) and Google Scholar hits are sources: an internet page, a publication');
  assert.ok(stats.scholarBlocked && scholarAsked < 5, `a CAPTCHA stops Google Scholar for the report (${scholarAsked} asked)`);
  console.log('  ✓ a CAPTCHA from Google Scholar stops its searches for the report');
  const rg = by('ResearchGate');
  assert.ok(rg.length >= 1 && rg.every(x => x.rec.type === 'internet' && x.rec.webUrl === null && x.rec.journal === 'researchgate.net'), `ResearchGate: ${JSON.stringify(rg)}`);
  assert.ok(calls.some(c => c[2] === 'site:researchgate.net'), 'ResearchGate searched through the web search');
  assert.ok(!rg.some(x => got.some(y => y !== x && y.w === x.w && y.rec.via !== 'ResearchGate')), 'ResearchGate only for passages nothing else found');
  assert.strictEqual(P.viaLabel('ResearchGate'), 'Internet (ResearchGate)');
  console.log('  ✓ ResearchGate (site:researchgate.net) for the passages still not found, counted by its passages (the page is not read)');
  assert.ok(stats.webSearches >= 1 && stats.rgSearches >= 1 && stats.scholarSearches >= 1);
  console.log('similarity internet sources test passed');
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
