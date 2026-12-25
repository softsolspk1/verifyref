// checks/plagiarism.js - similarity (originality) report of a manuscript, laid out like Turnitin's: one Similarity Index,
// broken down into Internet sources and Publications, a numbered list of primary sources whose percentages add up to the
// index, and the manuscript text highlighted in each source's colour, every match shown next to the source's own wording.
//
//   1. Filters as in Turnitin's defaults: the bibliography and quotations are compared and no small match is excluded
//      (matches of FLOOR words or more are kept); the editor excludes the bibliography, quotes, small matches (by word
//      count) and small sources (by word count or percentage). Replaced and hidden characters are read through and
//      flagged. In-text citation markers ([12], (Smith et al., 2020)) are ignored on both sides, so a copied
//      sentence whose citation was changed or removed is still one match.
//   2. Source discovery, as Turnitin compares every sentence: the PJPS repository of published texts; the open-access
//      full texts of papers on the same subject; then every stretch of WINDOW words not matched yet - aligned on the
//      sentences, so a copied sentence always fills a searched stretch - is searched as an exact phrase in Europe PMC
//      (open-access full texts and all PubMed abstracts) and, for what it does not know, in OpenAlex's index of
//      publisher full texts (open and paywalled) and, with a web search key, on the web.
//   3. Matching: the texts found are compared with the whole manuscript in overlapping K-word sequences (Unicode
//      normalised, lower case, punctuation and plural "s" ignored); runs separated by at most GAP different words are
//      joined, so lightly reworded sentences still count as one match. Sentences reworded further (other word order and
//      endings, synonyms, paraphrasing tools) are matched sentence by sentence: the same rare words, or the same meaning by
//      sentence embeddings on this server (rewordedSentences); such matches are marked "paraphrased".
//   4. Attribution (public/js/shared/similarity.js, shared with the report view): every matched word is credited to one
//      source only, the source with the most matched text first (Turnitin's "primary sources"), so the source
//      percentages add up to the Similarity Index. The view can exclude sources and raise the minimum match length.
// Privacy - no repository: the manuscript is never stored or indexed. Earlier unpublished PJPS submissions are compared
// only when the editor turns it on for this report ("Submitted works", opt-in): their text is read from the confidential
// report of their own Full Screening, picked by the sampled hashes Module 4 keeps of every screened manuscript. Only 8-word passages are sent to the search services, and their
// answers are cached under a hash of the query with the public records found, never the passage itself (http.js).
// Coverage: open-access literature, PubMed abstracts, publisher full texts indexed by OpenAlex (passage search only when
// paywalled) and the open web with a search key. Turnitin's own archive of student papers is not available.
const path = require('path');
const { pathToFileURL } = require('url');
const { getJson, getText } = require('../http');
const { titleSimilarity, cleanDoi } = require('../text');
const cfg = require('../config');
const corpus = require('../corpus');
const WEB = require('../webSearch');
const EXT = require('../externalSimilarity');

const EPMC = 'https://www.ebi.ac.uk/europepmc/webservices/rest';
const WEB_PHRASES = Math.max(0, parseInt(cfg.WEB_PHRASES || 20, 10) || 0); // passages no literature index has, searched on the web per report (60 until 28 Nov 2026: a key's free searches lasted ~16 reports)
const MAX_SOURCES = 25;      // sources found by several passages, read in full where open
const VERIFY_SOURCES = 40;   // Europe PMC papers found by one passage, read to confirm the passage (free)
// papers of the PJPS text repository (kept by PJPS and the PubMed Central bulk) compared per report, most shared text first.
// 30 until 3 Dec 2026: on report 131 (Turnitin 35%) the repository matched 16.8% of the words with 30 papers, 28.2% with
// 80 and 34.3% with 150 (the papers past 30 still added words: the small matches Turnitin counts from dozens of sources)
// The desktop receives its papers from the web platform in one answer (at most 4.5 MB on Vercel): 30 there
const REPO_SOURCES = Math.max(10, parseInt(process.env.REPO_SOURCES || (cfg.DESKTOP ? 30 : 150), 10) || 150);
// of those, the papers sharing most text are also compared sentence by sentence for reworded text; the rest word for word
const REPO_REWORDED = 40;
const WINDOW = 8;            // words per searched passage
const PHRASE_GROUP = 3;      // neighbouring passages asked together first (a group without a hit needs no single searches)
const OPENALEX_PHRASES = Math.max(0, parseInt(cfg.OPENALEX_PHRASES || 150, 10) || 0); // OpenAlex full-text searches per report ($0.001 each beyond the free allowance)
// words per compared sequence: 8 from version 7 (20 Dec 2026, as Turnitin compares in 8-word strings): two texts match
// only where 8 words in a row agree (case, punctuation, plural forms and citation markers ignored); 5 until then
const K = 8;
const GAP = 2;               // different words allowed inside one match
const COMMON = 25;           // a passage found in more papers than this is stock wording: credited to the first paper only
const OPENALEX_RESERVE_USD = 0.3; // OpenAlex budget kept for the reference checks of the day (Module 1)
// time kept on a search's last run for OpenAlex, Wikipedia, the web and the comparison of the sources found
const LIT_RESERVE_MS = 90000; // 60000 until 3 Dec 2026: too little for the internet searches, the sources found and the reference list
const WIKI_PHRASES = Math.max(0, parseInt(cfg.WIKI_PHRASES || 120, 10) || 0); // passages no literature index has, searched in Wikipedia per report (free)
const WIKI = 'https://en.wikipedia.org/w/api.php';
// regional and repository literature (free, no paid key): DOAJ's open-access journals (many outside PubMed: Pakistani and
// other regional journals, PJPS itself) and CORE's university repositories and theses, searched by passage in their
// abstracts; the papers found are compared whole. REGIONAL_PHRASES passages per report, REGIONAL_GROUP per query
const REGIONAL_PHRASES = Math.max(0, parseInt(process.env.REGIONAL_PHRASES || 80, 10) || 0);
const REGIONAL_GROUP = 4;
const REGIONAL_SOURCES = 15;  // papers found this way compared per report
const DOAJ = 'https://doaj.org/api/search/articles/';
// what is kept in the cache of a Wikipedia phrase search: the article titles found, nothing of the query
const keepWiki = d => ({ query: { searchinfo: { totalhits: d?.query?.searchinfo?.totalhits || 0 }, search: (d?.query?.search || []).map(x => ({ title: x.title })) } });
const MAX_TEXT = 200000;     // characters of the manuscript shown highlighted in the report
const MAX_PASSAGES = 12;     // matches kept per source with the source's own wording

let SIM = null; // public/js/shared/similarity.js (ES module, loaded once)
const shared = async () => SIM || (SIM = await import(pathToFileURL(path.join(__dirname, '../../public/js/shared/similarity.js')).href));
const MIN_MATCH = 8;         // = SIM.MIN_MATCH: the shortest match of reports before version 5
// = SIM.FLOOR: the shortest match kept and counted; the editor's small-match filter raises it. 8 words from version 6:
// with 5 (version 5) stock phrases of 5-7 words ("in the treatment of DKD", "play a role in the progression of") made
// up a third of the index - report 481 (G.P-16128) 34% against Turnitin's 19%; at 8 words it is about 21%, and report
// 131 (Turnitin 35%) loses under 2 points (15 Dec 2026). From version 7 words are compared in 8-word sequences too (K).
const FLOOR = 8;

const STOP = new Set(('a an the and or of in on at to for from by with without as is are was were be been being this that these those it its their there '
  + 'which who whom whose than then into onto over under between among within during after before about above below also such may might can could '
  + 'should would will shall not no nor but if so very more most less least all any each both either neither other others some same than too '
  + 'we our us they them he she his her i you your one two three using used use based study studies present results result showed shown show').split(' '));
// abbreviations that end in a full stop without ending the sentence
const ABBREV = /^(?:al|e\.g|i\.e|fig|figs|vs|approx|ca|no|nos|vol|eq|ref|refs|dr|prof|st|sp|spp|var|cf|resp|etc|viz|min|max|conc|temp|wt|vol)\.$/i;

/**
 * Character spans of in-text citation markers (shared/similarity.js, also used for the match groups): their words are not
 * compared, so a copied sentence with another citation still matches.
 */
const citeSpans = text => SIM.citeSpans(text);
const inSpans = (spans, at) => {
  let lo = 0, hi = spans.length - 1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (spans[mid][1] <= at) lo = mid + 1; else if (spans[mid][0] > at) hi = mid - 1; else return true; }
  return false;
};

/**
 * The manuscript as words with character offsets (shared tokenizer); the bibliography is cut off, quoted words and
 * citation markers are marked. seq: positions of the compared words (not citations); keys: their K-word sequences.
 */
function prepare(body, bibliography = '') {
  let text = String(body || '');
  // the reference list is compared too, as a section of its own ("References"), as Turnitin does; the editor's "exclude
  // bibliography" filter leaves that section out. A list still inside the text (under its heading) is that section.
  const bib = text.search(/\n\s*(?:\d{1,2}\.?\s*)?(references|bibliography|literature cited|works cited|reference list)\s*:?\s*\n/i);
  const list = String(bibliography || '').trim();
  if (!(bib > text.length * 0.3) && list) text = `${text.replace(/\s+$/, '')}\n\nReferences\n${list}\n`;
  const bibliographyFound = bib > text.length * 0.3 || !!list;
  // quotations of five words or more ("…", “…”) are excluded from matching, as Turnitin's "exclude quotes"
  const quoted = [];
  for (const m of text.matchAll(/[“"]([^“”"\n]{20,1500})[”"]/g)) if (m[1].trim().split(/\s+/).length >= 5) quoted.push([m.index, m.index + m[0].length]);
  const cites = citeSpans(text);
  const words = SIM.tokenize(text).map(w => ({ ...w, quoted: inSpans(quoted, w.start), cite: inSpans(cites, w.start) }));
  const seq = [];
  words.forEach((w, i) => { if (!w.cite) seq.push(i); });
  const keys = [];
  for (let j = 0; j + K <= seq.length; j++) keys.push(seq.slice(j, j + K).map(i => words[i].n).join(' '));
  return { text, words, seq, keys, bibliographyFound, quotedWords: words.filter(w => w.quoted).length, citeWords: words.filter(w => w.cite).length };
}

// a source's title as plain text: its markup taken off, escaped or not ("Reduced &lt;i&gt;VEPH1&lt;/i&gt; expression" from Europe PMC)
const plainTitle = t => String(t || '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/<[^>]+>/g, '').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

/**
 * A source text without its reference list (from 25 Dec 2026): the manuscript's sentences are compared with what the
 * source itself wrote, not with the titles of the works it cites ("is a common subtype of acute ischemic stroke" matched
 * a cited title). The list is the last "References" heading past 60% of the text followed by dated entries; texts read
 * from PDFs or web pages have it inside a line. The reference list of the manuscript is matched entry by entry (4b).
 */
function withoutReferences(text) {
  const t = String(text || '');
  let cut = -1;
  for (const m of t.matchAll(/(^|[\s.:>])(references|bibliography|literature cited|works cited|reference list)\b\s*:?/gi)) {
    if (m.index < t.length * 0.6) continue;
    // "references" in lower case is a heading only on a line of its own, not inside a sentence
    if (/^\p{Ll}/u.test(m[2]) && m[1] !== '\n' && m.index > 0) continue;
    if ((t.slice(m.index, m.index + 600).match(/\b(?:19|20)\d{2}\b/g) || []).length >= 2) cut = m.index;
  }
  return cut > 0 ? t.slice(0, cut) : t;
}

/** A source text as compared words (its reference list and citation markers left out): [{ raw, n }] */
function comparable(text) {
  const t = withoutReferences(text);
  const cites = citeSpans(t);
  return SIM.tokenize(t).filter(w => !inSpans(cites, w.start));
}

async function pool(items, n, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); } }));
  return out;
}

// the source's reference list, tables and figure captions are kept: Turnitin compares them too, and a manuscript's
// bibliography matches mostly the reference lists of papers that cite the same works
const stripXml = x => String(x || '').replace(/<xref\b[^>]*ref-type="bibr"[^>]*>[\s\S]*?<\/xref>/g, ' ')
  .replace(/<[^>]+>/g, ' ').replace(/&[a-z#0-9]+;/gi, ' ').replace(/\[[\s,;–-]*\]/g, ' ').replace(/\s+/g, ' ');
const stripHtml = x => String(x || '').replace(/<(script|style|noscript|nav|header|footer)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&[a-z#0-9]+;/gi, ' ').replace(/\s+/g, ' ');

// what is kept in the cache of a passage search (http.js "private"): the papers found, nothing of the query
const keepEpmc = d => ({ hitCount: d?.hitCount || 0, resultList: { result: (d?.resultList?.result || []).map(x => ({ title: x.title, journalTitle: x.journalTitle, pubYear: x.pubYear, doi: x.doi, pmcid: x.pmcid, pmid: x.pmid })) } });
const keepOpenAlex = d => ({ results: (d?.results || []).map(x => ({ id: x.id, title: x.title, doi: x.doi, publication_year: x.publication_year, primary_location: { source: { display_name: x.primary_location?.source?.display_name || null } }, open_access: { oa_url: x.open_access?.oa_url || null }, ids: { pmcid: x.ids?.pmcid || null } })) });

/** Text of a literature source: Europe PMC full text (open access) or the abstract */
async function sourceText(c) {
  if (c.fullText && c.fullText.length > 2000) return { text: c.fullText, scope: 'full text' };
  if (c.webUrl) {
    const r = await getText(c.webUrl, { ttl: 7 * 86400, timeout: 20000, retries: 0 });
    const html = r.ok && /html|text\/plain/i.test(r.headers?.['content-type'] || 'text/html') ? String(r.text || '') : '';
    const t = stripHtml(html);
    if (t.length > 300) return { text: t, scope: 'web page' };
    if (!c.abstract) return { text: '', scope: 'web page' };
  }
  if (c.pmcid) {
    const r = await getText(`${EPMC}/${c.pmcid}/fullTextXML`, { ttl: 30 * 86400, timeout: 30000, retries: 1 });
    const t = r.ok ? stripXml(String(r.text || '')) : '';
    if (t.length > 2000) return { text: t, scope: 'full text' };
  }
  if (c.oaPdf && /^https?:/.test(c.oaPdf)) {
    const pdf = await require('../http').getBuffer(c.oaPdf, { timeout: 30000 }).catch(() => null);
    if (pdf?.ok && pdf.buffer.slice(0, 5).toString() === '%PDF-' && pdf.buffer.length < 30 * 1024 * 1024) {
      const pages = await require('../tools/fulltext').filePages(pdf.buffer, 'source.pdf').catch(() => null);
      // words broken at the end of a PDF line ("pharma- ceutical") are joined again
      const t = (pages || []).map(p => p.text).join(' ').replace(/(\p{Ll})-\s+(\p{Ll})/gu, '$1$2').replace(/\s+/g, ' ');
      if (t.length > 2000) return { text: t, scope: 'full text (open-access PDF)' };
    }
  }
  if (c.abstract) return { text: c.abstract, scope: 'abstract' };
  const q = c.pmid ? `EXT_ID:${c.pmid} AND SRC:MED` : c.doi ? `DOI:"${c.doi}"` : null;
  if (!q) return { text: '', scope: null };
  const r = await getJson(`${EPMC}/search?format=json&resultType=core&pageSize=1&query=${encodeURIComponent(q)}`, { ttl: 30 * 86400, timeout: 20000, retries: 1 });
  const x = r.ok ? r.data?.resultList?.result?.[0] : null;
  return { text: stripXml(x?.abstractText || ''), scope: 'abstract' };
}

/** Join matched runs separated by at most GAP words, then drop runs shorter than FLOOR words */
function finishRuns(hit, words) {
  for (let k = 0; k < hit.length;) {
    if (!hit[k]) { k++; continue; }
    let e = k;
    while (e < hit.length && hit[e]) e++;
    let g = e;
    while (g < hit.length && !hit[g] && g - e < GAP + 1) g++;
    if (g < hit.length && hit[g] && g - e <= GAP) for (let j = e; j < g; j++) hit[j] = 1;
    else k = e;
  }
  const passages = [];
  for (let k = 0; k < hit.length;) {
    if (!hit[k]) { k++; continue; }
    let e = k;
    while (e < hit.length && hit[e]) e++;
    if (e - k < FLOOR) for (let j = k; j < e; j++) hit[j] = 0;
    else passages.push({ from: k, to: e, words: e - k, text: words.slice(k, e).map(x => x.raw).join(' ') });
    k = e;
  }
  return passages;
}

/** A citation marker between two matched words belongs to the match (it was not compared) */
function bridgeCites(hit, mine) {
  for (let k = 0; k < mine.length;) {
    if (!mine[k].cite) { k++; continue; }
    let e = k;
    while (e < mine.length && mine[e].cite) e++;
    if (k > 0 && hit[k - 1] && e < mine.length && hit[e]) for (let j = k; j < e; j++) hit[j] = 1;
    k = e;
  }
}

/**
 * Words of the manuscript inside K-word sequences that also occur in the source (quoted words too: the report leaves them
 * out unless the editor includes quotations), and for every match the source's own wording (Turnitin's side-by-side view)
 */
function overlap(prep, theirs) {
  const mine = prep.words, seq = prep.seq;
  const tw = comparable(theirs);
  const pos = new Map();
  for (let k = 0; k + K <= tw.length; k++) { const key = tw.slice(k, k + K).map(x => x.n).join(' '); if (!pos.has(key)) pos.set(key, k); }
  const hit = new Uint8Array(mine.length);
  for (let j = 0; j < prep.keys.length; j++) if (pos.has(prep.keys[j])) for (let t = j; t < j + K; t++) hit[seq[t]] = 1;
  bridgeCites(hit, mine);
  const passages = finishRuns(hit, mine).sort((a, b) => b.words - a.words);
  // where each match sits in the source: its first matching sequence, and the source text of the same length from there
  const jOf = new Map(seq.map((i, j) => [i, j]));
  for (const p of passages.slice(0, MAX_PASSAGES)) {
    for (let i = p.from; i + K <= p.to; i++) {
      const j = jOf.get(i);
      if (j === undefined || j >= prep.keys.length) continue;
      const at = pos.get(prep.keys[j]);
      if (at === undefined) continue;
      const lead = seq.slice(jOf.get(p.from) ?? j, j).length; // compared words of the match before this sequence
      const from = Math.max(0, at - lead);
      p.source = tw.slice(from, Math.min(tw.length, from + p.words + 3)).map(x => x.raw).join(' ');
      break;
    }
  }
  return { hit, passages };
}

// ------------------------------------------------------------------ reworded sentences (Turnitin's "minor changes")

// word endings removed before sentences are compared, so "increased" / "increase" / "increasingly" agree
const SUFFIX = /(?:ational|izations?|isations?|ations?|ements?|ments?|ities|ity|ness|ingly|ings?|edly|ed|ly|ies|es|ive|ous|al|er)$/;
const stem = n => { if (n.length <= 4) return n; const s = n.replace(SUFFIX, ''); return s.length >= 3 ? s : n; };
const contentWord = n => n.length >= 3 && !STOP.has(n) && !/^\d+$/.test(n);
const PARA = { min: 6, shared: 4, length: 0.6, accept: 0.6, agree: 0.7, meaning: 0.3, cosine: 0.8 }; // see scripts/benchmark-similarity.js
// the sentence model that confirms reworded sentences: the local one (PARA above), or a Workers AI model
// (PJPS_PARA_EMBED_MODEL) with its own cosines - the same precision on the MRPC paraphrase pairs as the local model's
// 0.7 / 0.8 (scripts/benchmark-paraphrase.js --calibrate 0.7,0.8, 30 Nov 2026: paraphrases found 85 -> 93% and 63 -> 84%)
// Since 3 Dec 2026 the Workers AI model is used whenever Workers AI is set up (PJPS_PARA_EMBED_MODEL=off: the local model)
const PARA_MODEL = (() => {
  const W = require('../workersAi');
  const set = String(process.env.PJPS_PARA_EMBED_MODEL || '').trim();
  if (/^(?:off|local|none)$/i.test(set)) return null;
  return W.modelName(set) || (W.enabled() ? '@cf/baai/bge-large-en-v1.5' : null);
})();
const PARA_COSINES = { '@cf/baai/bge-large-en-v1.5': { agree: 0.795, cosine: 0.841 } };

/** Sentences of a word list, as [from, to) word positions; long ones are cut in pieces of about 40 words */
function sentencesOf(words) {
  const out = [];
  let a = 0;
  const close = b => { for (let n = Math.ceil((b - a) / 45), k = 0; k < n; k++) out.push([a + Math.floor(k * (b - a) / n), a + Math.floor((k + 1) * (b - a) / n)]); a = b; };
  for (let k = 0; k + 1 < words.length; k++) {
    const w = words[k].raw;
    if (/[.!?]["”’)\]]?$/.test(w) && !ABBREV.test(w) && /^[\p{Lu}\d(“"]/u.test(words[k + 1].raw)) close(k + 1);
  }
  if (a < words.length) close(words.length);
  return out.filter(([p, q]) => q > p);
}

/**
 * Sentences of the manuscript that a source states in other words - the same specific words in another order, other
 * endings, synonyms or a paraphrasing tool's substitutions (Turnitin highlights them as matches with minor changes).
 * A manuscript sentence is matched to the source sentence (or two adjacent ones: tools split and join sentences) whose
 * specific words it shares most, weighted by how rare each word is in the two texts. With sentence embeddings (tools/embed.js,
 * on this server) the pair must also mean the same: shared weight >= PARA.accept and cosine >= PARA.agree, or shared weight
 * >= PARA.meaning and cosine >= PARA.cosine; without them, shared weight >= PARA.accept. Thresholds fitted on SpinBot output
 * against papers on the same subject (scripts/benchmark-similarity.js).
 * Sentences already mostly matched word for word are skipped. -> [{ from, to, source }] in manuscript word positions
 */
async function rewordedSentences(prep, tw, hit, { meaning = true, trace = null } = {}) {
  const mine = prep.words;
  const unitsOf = (words, skipCite) => sentencesOf(words).map(([p, q]) => {
    const ws = words.slice(p, q).filter(w => !(skipCite && w.cite)).map(w => w.n).filter(contentWord).map(stem);
    return { p, q, set: new Set(ws) };
  });
  const M = unitsOf(mine, true).filter(u => u.set.size >= PARA.min && !mine.slice(u.p, u.q).some(w => w.quoted) && (() => { let h = 0; for (let k = u.p; k < u.q; k++) h += hit[k]; return h < (u.q - u.p) * 0.6; })());
  if (!M.length) return [];
  const S1 = unitsOf(tw, false).filter(u => u.set.size >= 3);
  // a source sentence, and each pair of adjacent ones
  const S = [...S1, ...S1.slice(1).map((u, i) => ({ p: S1[i].p, q: u.q, set: new Set([...S1[i].set, ...u.set]), pair: true }))];
  const df = new Map();
  for (const u of [...M, ...S1]) for (const t of u.set) df.set(t, (df.get(t) || 0) + 1);
  const n = M.length + S1.length;
  const idf = t => Math.log(1 + n / (df.get(t) || 1));
  const weight = set => { let s = 0; for (const t of set) s += idf(t); return s; };
  const inv = new Map();
  S.forEach((u, i) => { u.w = weight(u.set); for (const t of u.set) { if (!inv.has(t)) inv.set(t, []); inv.get(t).push(i); } });
  const cands = [];
  for (const u of M) {
    const wm = weight(u.set);
    const acc = new Map();
    for (const t of u.set) for (const i of inv.get(t) || []) { const a = acc.get(i) || { n: 0, w: 0 }; a.n++; a.w += idf(t); acc.set(i, a); }
    let best = null;
    for (const [i, a] of acc) {
      const s = S[i];
      // a restatement keeps about the length of its source: a short sentence is not matched into a long one, or back
      if (a.n < PARA.shared || Math.min(u.set.size, s.set.size) < Math.max(u.set.size, s.set.size) * PARA.length) continue;
      // weighted overlap on the smaller side, kept honest by the larger side (a pair of sentences must not absorb anything)
      const score = Math.min(a.w / Math.min(wm, s.w), 2 * a.w / (wm + s.w) + (s.pair ? 0 : 0.1));
      if (!best || score > best.score) best = { i, score };
    }
    if (best && best.score >= PARA.meaning) cands.push({ u, s: S[best.i], score: best.score });
  }
  let sure = cands.filter(c => c.score >= PARA.accept);
  if (meaning && cands.length) {
    const E = require('../tools/embed');
    const text = (words, p, q) => words.slice(p, q).map(w => w.raw).join(' ');
    const texts = cands.flatMap(c => [text(mine, c.u.p, c.u.q), text(tw, c.s.p, c.s.q)]);
    let th = PARA;
    let vecs = PARA_MODEL && PARA_COSINES[PARA_MODEL] ? await E.embedWith(PARA_MODEL, texts) : null;
    if (vecs) th = { ...PARA, ...PARA_COSINES[PARA_MODEL] };
    else vecs = await E.embed(texts).catch(() => null);
    if (vecs) {
      cands.forEach((c, k) => { c.cosine = E.dot(vecs[2 * k], vecs[2 * k + 1]); });
      // both: the same specific words and the same meaning. A cosine alone (with a third of the words shared) matched
      // sentences that only speak of the same subject - an aim "to investigate risk factors ... and evaluate edaravone"
      // credited to a paper that never wrote it (25 Dec 2026)
      sure = cands.filter(c => c.score >= th.accept && c.cosine >= th.agree);
    }
  }
  if (trace) for (const c of cands) trace.push({ from: c.u.p, to: c.u.q, score: c.score, cosine: c.cosine ?? null });
  return sure.map(c => ({ from: c.u.p, to: c.u.q, source: tw.slice(c.s.p, c.s.q).map(w => w.raw).join(' ') }));
}

/**
 * overlap() and the reworded sentences: the manuscript's words a source contains word for word or in other words.
 * Passages made mostly of reworded sentences are marked paraphrased, with the source's sentence as its wording.
 */
async function match(prep, theirs, opts = {}) {
  const o = overlap(prep, theirs);
  const tw = comparable(theirs);
  const rew = await rewordedSentences(prep, tw, o.hit, opts);
  if (!rew.length) return o;
  const hit = o.hit.slice();
  const para = new Uint8Array(hit.length);
  for (const r of rew) for (let k = r.from; k < r.to; k++) if (!prep.words[k].cite || (k > r.from && k < r.to - 1)) { if (!hit[k]) para[k] = 1; hit[k] = 1; }
  bridgeCites(hit, prep.words);
  const passages = finishRuns(hit, prep.words).sort((a, b) => b.words - a.words).map(p => {
    let pw = 0;
    for (let k = p.from; k < p.to; k++) pw += para[k];
    const exact = o.passages.find(q => q.from <= p.from && q.to >= p.to);
    if (pw * 2 < p.words) return exact ? { ...p, source: exact.source } : { ...p, source: o.passages.find(q => q.from >= p.from && q.to <= p.to)?.source };
    return { ...p, paraphrased: true, source: rew.filter(r => r.to > p.from && r.from < p.to).map(r => r.source).join(' … ').slice(0, 600) };
  });
  return { hit, passages };
}

/**
 * Earlier PJPS submissions sharing text with the manuscript (opt-in "Submitted works"): the screened manuscripts whose
 * sampled 6-word hashes (Module 4 fingerprints) share at least minShared with this one, most shared first, with their
 * text from the confidential similarity report of their Full Screening. Other versions of the same manuscript (same
 * manuscript ID) and the report being run again are left out. An earlier upload of this same manuscript without a
 * manuscript ID (the same authors, and the same title or the same text, as Module 4 decides) is marked sameWork: the
 * similarity report does not count it (report 319: 100% from check 296, the same file uploaded earlier that day).
 * -> [{ checkId, manuscriptCode, title, date, shared, sameWork, text }]
 */
async function earlierSubmissions(body, { meta = {}, excludeCode = null, excludeCheckIds = [], limit = 10, minShared = 3 } = {}) {
  const db = require('../db');
  const store = require('../reportStore');
  const mine = new Set(require('../papermill').shingles(body));
  if (!mine.size) return [];
  const skip = new Set(excludeCheckIds.filter(Boolean).map(Number));
  const familyOf = name => String(name || '').trim().split(/\s+/).pop().toLowerCase();
  const myFamilies = new Set((meta.authors || []).map(a => familyOf(a.family || a.name)).filter(Boolean));
  const rows = await db.all("SELECT check_id, manuscript_code, title, data, created_at FROM fingerprints WHERE kind = 'text' AND check_id IS NOT NULL ORDER BY created_at DESC LIMIT 5000");
  const best = new Map();
  for (const r of rows) {
    if (skip.has(Number(r.check_id)) || (excludeCode && r.manuscript_code && r.manuscript_code === excludeCode)) continue;
    const theirs = r.data?.shingles || [];
    let n = 0;
    for (const h of theirs) if (mine.has(h)) n++;
    const overlap = theirs.length ? n / Math.min(mine.size, theirs.length) : 0;
    const tsim = meta.title && r.title ? titleSimilarity(meta.title, r.title) : 0;
    // two different manuscript IDs are two submissions (the same paper submitted again under a new ID stays counted)
    const sameWork = !(excludeCode && r.manuscript_code && r.manuscript_code !== excludeCode)
      && (tsim >= 0.9 || overlap >= 0.9) && (r.data?.authors || []).some(a => myFamilies.has(familyOf(a)));
    if (n >= minShared && n > (best.get(r.check_id)?.shared || 0)) best.set(r.check_id, { checkId: r.check_id, manuscriptCode: r.manuscript_code || null, title: r.title || null, date: r.created_at, shared: n, sameWork });
  }
  const out = [];
  for (const c of [...best.values()].sort((a, b) => b.shared - a.shared).slice(0, limit)) {
    if (c.sameWork) { out.push(c); continue; }
    const row = await db.one('SELECT result FROM checks WHERE id = $1', [c.checkId]).catch(() => null);
    const res = row ? await store.load(row.result) : null;
    const text = (res?.plagiarism?.document || []).map(d => d.t).join('');
    if (text.split(/\s+/).length >= 200) out.push({ ...c, text });
  }
  return out;
}

/**
 * The matches of the external full-text similarity service as report sources: its positions (characters of the text
 * submitted, which is prep.text) become word ranges of the report, so its sources are credited, highlighted and
 * filtered like the others. Which side of its comparison is the submitted text is checked on the identical matches
 * (the words must agree); when neither side fits, the identical matches are found again by their wording.
 * -> [{ key, type, title, url, via, compared, hit, passages }]
 */
function externalSources(ext, prep) {
  const words = prep.words, text = prep.text;
  const ends = words.map(w => w.end);
  const firstWordEndingAfter = c => { let lo = 0, hi = words.length; while (lo < hi) { const m = (lo + hi) >> 1; if (ends[m] <= c) lo = m + 1; else hi = m; } return lo; };
  const toWords = (s, len) => { const a = firstWordEndingAfter(s); let b = a; while (b < words.length && words[b].start < s + len) b++; return [a, b]; };
  const normWords = t => SIM.tokenize(t).map(x => x.n);
  const segs = (res, k, side) => { const c = res.comparison?.[k]?.[side]?.chars; return c ? c.starts.map((s, i) => [s, c.lengths[i] || 0]) : []; };
  // n-gram index of the manuscript for the fallback
  const KEY = 5, at = new Map();
  for (let i = 0; i + KEY <= words.length; i++) { const key = words.slice(i, i + KEY).map(w => w.n).join(' '); if (!at.has(key)) at.set(key, i); }
  const out = [];
  for (const item of ext.items || []) {
    const res = ext.results?.[item.id];
    if (!res) continue;
    // which side is the manuscript: the identical matches must read the same on both sides
    const agree = (mine, theirs) => {
      const pairs = segs(res, 'identical', mine).map((s, i) => [s, segs(res, 'identical', theirs)[i]]).filter(p => p[1]).slice(0, 12);
      if (!pairs.length) return 0;
      return pairs.filter(([[a, al], [b, bl]]) => { const x = normWords(text.slice(a, a + al)), y = normWords(String(res.value).slice(b, b + bl)); return x.length && x.join(' ') === y.join(' '); }).length / pairs.length;
    };
    const sides = [['source', 'suspected'], ['suspected', 'source']].map(([m, t]) => ({ m, t, score: agree(m, t) })).sort((a, b) => b.score - a.score);
    const hit = new Uint8Array(words.length);
    const passages = [];
    const addRange = (a, b, src, kind) => { if (b <= a) return; for (let k = a; k < b; k++) hit[k] = 1; passages.push({ from: a, to: b, words: b - a, text: words.slice(a, b).map(w => w.raw).join(' ').slice(0, 600), source: String(src || '').replace(/\s+/g, ' ').trim().slice(0, 600), ...(kind === 'relatedMeaning' ? { paraphrased: true } : {}) }); };
    if (sides[0].score >= 0.6) {
      const { m, t } = sides[0];
      for (const kind of ['identical', 'minorChanges', 'relatedMeaning']) {
        const mine = segs(res, kind, m), theirs = segs(res, kind, t);
        mine.forEach(([s, len], i) => { if (s + len > text.length + 5) return; const [a, b] = toWords(s, len); const th = theirs[i]; addRange(a, b, th ? String(res.value).slice(th[0], th[0] + th[1]) : '', kind); });
      }
    } else {
      // positions do not fit the text: find the identical passages by their wording
      for (const [s, len] of segs(res, 'identical', 'suspected').concat(segs(res, 'identical', 'source'))) {
        const w = normWords(String(res.value).slice(s, s + len));
        if (w.length < KEY) continue;
        const i = at.get(w.slice(0, KEY).join(' '));
        if (i === undefined) continue;
        let e = i;
        while (e < words.length && e - i < w.length && words[e].n === w[e - i]) e++;
        if (e - i >= KEY) addRange(i, e, String(res.value).slice(s, s + len), 'identical');
      }
    }
    if (!passages.length) continue;
    // neighbouring pieces of one match form one passage (as the in-house matching joins runs)
    passages.sort((a, b) => a.from - b.from);
    const joined = [];
    for (const p of passages) {
      const last = joined[joined.length - 1];
      if (last && p.from <= last.to + GAP) { last.to = Math.max(last.to, p.to); last.words = last.to - last.from; last.text = words.slice(last.from, last.to).map(w => w.raw).join(' ').slice(0, 600); last.source = `${last.source} … ${p.source}`.slice(0, 600); last.paraphrased = last.paraphrased || p.paraphrased; }
      else joined.push({ ...p });
    }
    const host = (() => { try { return item.url ? new URL(item.url).hostname.replace(/^www\./, '') : null; } catch (e) { return null; } })();
    const db = item.kind !== 'internet';
    out.push({ key: `ext:${item.url || item.id}`, type: db ? 'submission' : 'internet', title: item.title || host || (db ? 'Submitted document (external database)' : 'Web page'),
      journal: db ? 'External database of submitted documents' : host, year: item.metadata?.publishDate ? String(item.metadata.publishDate).slice(0, 4) : null, doi: null, url: item.url || null,
      via: db ? 'Full-text similarity service (database of submitted documents)' : 'Full-text similarity service (web and publications)', compared: 'full text, paraphrase included (external service)',
      hit, passages: joined.sort((a, b) => b.words - a.words) });
  }
  return out;
}

/** Stable repository key of a source found by the search */
const sourceKeyOf = c => (c.pmcid ? `pmc:${c.pmcid}` : c.pmid ? `pmid:${c.pmid}` : c.doi ? `doi:${String(c.doi).toLowerCase()}` : c.url ? `url:${c.url}` : `title:${String(c.title || '').toLowerCase().slice(0, 200)}`);

// ------------------------------------------------------------------ passages searched and papers on the same subject

/**
 * The stretches of WINDOW compared words searched as exact phrases, aligned on the sentences: one at the start of every
 * sentence, then every WINDOW words, and one ending with the sentence - so a copied sentence (or its longer part) always
 * fills a searched stretch. Quoted text, stretches already matched by a compared full text, and stretches without
 * content (function words or figures only) are left out.
 */
function searchWindows(prep, covered) {
  const { words: mine, seq } = prep;
  const starts = [0];
  for (let j = 0; j + 1 < seq.length; j++) {
    const w = mine[seq[j]].raw;
    if (/[.!?]["”’)\]]?$/.test(w) && !ABBREV.test(w) && /^[\p{Lu}\d(“"]/u.test(mine[seq[j + 1]].raw)) starts.push(j + 1);
  }
  starts.push(seq.length);
  const out = [];
  const seen = new Set();
  const add = j => {
    if (j < 0 || j + WINDOW > seq.length || seen.has(j)) return;
    seen.add(j);
    const w = windowAt(prep, j, covered);
    if (w) out.push(w);
  };
  for (let s = 0; s + 1 < starts.length; s++) {
    const a = starts[s], b = starts[s + 1];
    if (b - a < WINDOW) { add(a); continue; }
    for (let j = a; j + WINDOW <= b; j += WINDOW) add(j);
    if ((b - a) % WINDOW >= WINDOW / 2) add(b - WINDOW);
  }
  return { windows: out, seen };
}

/** The WINDOW compared words from seq position j, as a search phrase, or null when quoted, covered or without content */
function windowAt(prep, j, covered) {
  const idx = prep.seq.slice(j, j + WINDOW);
  if (idx.length < WINDOW) return null;
  const w = idx.map(i => prep.words[i]);
  if (w.some(x => x.quoted)) return null;
  if (covered && idx.filter(i => covered[i]).length >= WINDOW / 2) return null;
  const content = w.filter(x => !STOP.has(x.n) && x.n.length >= 4 && !/^\d/.test(x.n)).length;
  if (content < 3 || w.filter(x => /\d/.test(x.n)).length > 3) return null;
  const phrase = w.map(x => x.raw.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')).filter(Boolean).join(' ').replace(/"/g, '');
  return phrase.split(' ').length < WINDOW - 1 ? null : { j, from: idx[0], to: idx[WINDOW - 1] + 1, phrase };
}

/** n items spread evenly over a list */
const spread = (list, n) => (list.length <= n ? list.slice() : Array.from({ length: n }, (_, i) => list[Math.floor(i * list.length / n)]));

/** A passage made safe inside a quoted query-string phrase (DOAJ, CORE): letters, digits, spaces and hyphens only */
const queryPhrase = p => String(p).replace(/[^\p{L}\p{N}\s-]/gu, ' ').replace(/\s+/g, ' ').trim();

// what is kept in the cache of a regional search: the records found, nothing of the query
const keepDoaj = d => ({ results: (d?.results || []).slice(0, 5).map(x => ({ bibjson: { title: x.bibjson?.title, year: x.bibjson?.year, abstract: String(x.bibjson?.abstract || '').slice(0, 6000),
  journal: { title: x.bibjson?.journal?.title }, identifier: (x.bibjson?.identifier || []).filter(i => i.type === 'doi'), link: (x.bibjson?.link || []).filter(l => l.type === 'fulltext').slice(0, 2) } })) });
const keepCore = d => ({ results: (d?.results || []).slice(0, 3).map(w => ({ id: w.id, title: w.title, doi: w.doi, yearPublished: w.yearPublished, publisher: w.publisher, documentType: w.documentType,
  journals: (w.journals || []).slice(0, 1).map(j => ({ title: j.title })), links: (w.links || []).filter(l => l.type === 'display'), downloadUrl: w.downloadUrl, abstract: String(w.abstract || '').slice(0, 6000),
  fullText: typeof w.fullText === 'string' ? w.fullText.slice(0, 400000) : null })) });

/**
 * Papers in DOAJ journals and CORE repositories whose abstract holds one of these passages (asked together, one query
 * per source) -> records for compare(): full text (CORE), the open full-text link (DOAJ: web page or PDF), else the abstract
 */
async function regionalSearch(phrases) {
  const ps = phrases.map(queryPhrase).filter(p => p.split(' ').length >= WINDOW - 1);
  if (!ps.length) return [];
  const out = [];
  const [doaj, core] = await Promise.all([
    getJson(`${DOAJ}${encodeURIComponent(`bibjson.abstract:(${ps.map(p => `"${p}"`).join(' OR ')})`)}?pageSize=5`, { ttl: 30 * 86400, timeout: 20000, retries: 1, private: keepDoaj }),
    cfg.CORE_API_KEY ? getJson(`https://api.core.ac.uk/v3/search/works/?q=${encodeURIComponent(ps.map(p => `abstract:"${p}"`).join(' OR '))}&limit=3`,
      { headers: { Authorization: `Bearer ${cfg.CORE_API_KEY}` }, ttl: 30 * 86400, timeout: 25000, retries: 1, private: keepCore }) : null
  ]);
  for (const x of doaj?.ok ? doaj.data?.results || [] : []) {
    const b = x.bibjson || {};
    if (!b.title) continue;
    const doi = cleanDoi((b.identifier || []).find(i => i.type === 'doi')?.id) || null;
    const links = (b.link || []).filter(l => /^https?:/.test(l.url || ''));
    const pdf = links.find(l => /pdf/i.test(l.content_type || '') || /\.pdf($|\?)/i.test(l.url));
    const html = links.find(l => l !== pdf);
    out.push({ type: 'publication', title: b.title, journal: b.journal?.title || null, year: parseInt(b.year, 10) || null, doi, abstract: b.abstract || '',
      oaPdf: pdf?.url || null, webUrl: !pdf && html ? html.url : null, via: 'DOAJ (open-access journals)', url: doi ? `https://doi.org/${doi}` : links[0]?.url || null });
  }
  for (const w of core?.ok ? core.data?.results || [] : []) {
    if (!w.title) continue;
    const doi = cleanDoi(w.doi) || null;
    const thesis = /thesis/i.test(w.documentType || '');
    out.push({ type: thesis ? 'internet' : 'publication', title: w.title, journal: w.journals?.[0]?.title || w.publisher || (thesis ? 'Thesis (CORE)' : null), year: w.yearPublished || null, doi,
      fullText: w.fullText && w.fullText.length > 2000 && !/^Not available/i.test(w.fullText) ? w.fullText : null, oaPdf: w.downloadUrl || null, abstract: w.abstract || '',
      via: 'CORE (repositories and theses)', url: w.links?.[0]?.url || (doi ? `https://doi.org/${doi}` : `https://core.ac.uk/works/${w.id}`) });
  }
  return out;
}

/** Open-access papers on the manuscript's subject (Europe PMC, by the words of its title), compared in full */
async function topicNeighbours(text, meta = {}, n = 20) {
  const title = meta.title || String(text).split('\n').find(l => l.trim().split(/\s+/).length >= 6) || '';
  const words = [...new Set(SIM.tokenize(title).map(x => x.raw.toLowerCase().replace(/[^\p{L}\p{N}-]/gu, '')).filter(w => w.length >= 5 && !STOP.has(SIM.norm(w))))];
  for (const k of [6, 4, 3]) {
    if (words.length < 2) break;
    const q = `(${words.slice(0, k).map(w => `"${w}"`).join(' AND ')}) AND OPEN_ACCESS:y AND HAS_FT:y`;
    // the title of an unpublished manuscript: cached under a hash only
    const r = await getJson(`${EPMC}/search?format=json&resultType=lite&pageSize=${n}&query=${encodeURIComponent(q)}`, { ttl: 7 * 86400, timeout: 25000, retries: 1, private: keepEpmc });
    const res = (r.ok && r.data?.resultList?.result) || [];
    if (res.length >= 5 || k === 3) return res.filter(x => x.pmcid).map(x => ({ type: 'publication', title: x.title, journal: x.journalTitle || null, year: x.pubYear || null, doi: x.doi || null, pmcid: x.pmcid, pmid: x.pmid || null, via: 'Europe PMC (same subject)', url: `https://europepmc.org/article/PMC/${x.pmcid}` }));
  }
  return [];
}

const epmcRecord = x => ({ type: 'publication', title: x.title, journal: x.journalTitle || null, year: x.pubYear || null, doi: x.doi || null, pmcid: x.pmcid || null, pmid: x.pmid || null, via: 'Europe PMC',
  url: x.pmcid ? `https://europepmc.org/article/PMC/${x.pmcid}` : x.pmid ? `https://pubmed.ncbi.nlm.nih.gov/${x.pmid}/` : x.doi ? `https://doi.org/${x.doi}` : null });

// ------------------------------------------------------------------ reference list

/** Where the reference list starts: its heading (at) and the line after it (after), or null - the last such heading past 30 % of the text */
function bibliographyAt(text) {
  let found = null;
  for (const m of String(text).matchAll(/\n\s*(?:\d{1,2}\.?\s*)?(?:references|bibliography|literature cited|works cited|reference list)\s*:?\s*\n/gi)) if (m.index > text.length * 0.3) found = { at: m.index, after: m.index + m[0].length };
  return found;
}

/** The entries of the manuscript's reference list (one per line, after its heading), as word ranges: [{ from, to, raw }] */
function referenceEntries(prep) {
  const { text, words } = prep;
  const start = bibliographyAt(text)?.after ?? -1;
  if (start < 0) return [];
  const firstAt = c => { let lo = 0, hi = words.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (words[mid].start < c) lo = mid + 1; else hi = mid; } return lo; };
  const out = [];
  let at = start;
  for (const line of text.slice(start).split('\n')) {
    const from = firstAt(at), to = firstAt(at + line.length);
    at += line.length + 1;
    if (to - from >= 5) out.push({ from, to, raw: line.trim() });
  }
  return out;
}

/**
 * Whether the external full-text comparison (paid per scan) runs for a report, and on which text: when the editor asked
 * for it or the in-house Similarity Index reaches min; the text up to the reference list (matched in-house), so a scan
 * costs fewer credits. -> { text } to scan, or { skipped: why } (null when the service is not set up)
 */
function externalPlan(text, { requested = false, inHouse = 0, enabled = true, min = cfg.EXTERNAL_SIMILARITY_MIN, incomplete = null } = {}) {
  if (!enabled) return { text: null, skipped: null };
  // an in-house search stopped by the time limit gives too low an index to decide on: the editor is told so
  if (!requested && incomplete) return { text: null, incomplete: true, skipped: `not decided for this report: the in-house search was stopped by the time limit (${incomplete.searched} of ${incomplete.windows} passages searched), so its Similarity Index (${inHouse}%) is incomplete - run the report again to finish the search, or ask for the external comparison` };
  if (!requested && !(inHouse >= min)) return { text: null, skipped: `not used for this report: the in-house Similarity Index (${inHouse}%) is under ${min}%, and the editor did not ask for it` };
  const bib = bibliographyAt(text);
  return { text: bib ? text.slice(0, bib.at) : text, skipped: null };
}

/** A text as compared words in one string, with a space at each end (to look for a word sequence in it) */
const normText = t => ` ${SIM.tokenize(t).map(w => w.n).join(' ')} `;

/** Does a source (normText) list the work of a parsed reference entry: its whole title, and its first author's name */
function citesWork(norm, ref) {
  const title = SIM.tokenize(ref?.title || '').map(w => w.n);
  if (title.length < 4 || !norm.includes(` ${title.join(' ')} `)) return false;
  const first = SIM.norm(ref.authors?.[0]?.family || '');
  return first.length < 2 || norm.includes(` ${first} `);
}

/**
 * The cited work's own record, or null: Crossref (by the entry's DOI, else by its title, author, year and journal), then
 * for a book Open Library and Google Books (same title and first author; any edition, so not the year)
 */
async function citedWork(ref) {
  const S = require('../sources');
  const title = ref?.title || '';
  if (SIM.tokenize(title).length < 3) return null;
  const sameTitle = x => x && Math.max(titleSimilarity(title, x.title || ''), titleSimilarity(title, x.shortTitle || '')) >= 0.85;
  const same = x => sameTitle(x) && (!ref.year || !x.year || Math.abs(x.year - ref.year) <= 1);
  if (ref.doi) {
    const r = await S.crossrefDoi(ref.doi).catch(() => null);
    if (same(r?.record)) return r.record;
  }
  const r = await S.crossrefSearch(ref).catch(() => null);
  const rec = (r?.records || []).find(same);
  if (rec) return rec;
  const first = SIM.norm(ref.authors?.[0]?.family || '');
  const sameBook = x => sameTitle(x) && (!first || (x.authors || []).some(a => SIM.norm(a.family || '') === first));
  for (const find of [S.openLibrarySearch, S.googleBooksSearch]) {
    const b = await find(ref).catch(() => null);
    const book = (b?.records || []).find(sameBook);
    if (book) return book;
  }
  return null;
}

// ------------------------------------------------------------------ main

/**
 * input: { body, meta }  ->  { kind: 'plagiarism', version: 4, summary: { similarity, internet, publications, ... },
 *   sources: [{ key, no, type, percent, ranges, passages: [{ from, to, words, text, source }], ... }], alsoMatched,
 *   document: [{ t, s }], settings: { excluded, minWords }, filters, selfMatches, checked, privacy, method }
 */
async function checkPlagiarism({ body, bibliography = '', meta = {}, submissions = null, external = false, deadline = Infinity, canResume = false }, update = () => {}) {
  await shared();
  // past the deadline (a server that stops long runs) the searches still waiting are skipped and the report is made from
  // what was found; it says so. The searches are cached, so a later run of the same text gets further. canResume: another
  // run of the same job follows (src/pipeline.js), so a search stopped by the time limit returns { unfinished } instead of a report.
  const late = () => { if (Date.now() < deadline) return false; stats.timeLimited = true; return true; };
  const prep = prepare(body, bibliography);
  const mine = prep.words;
  if (mine.length < 200) return { kind: 'plagiarism', error: 'The manuscript text is too short or not available for a similarity check.' };
  // the manuscript's own published version or preprint is not plagiarism (title or DOI of the manuscript)
  const selfMatches = [];
  // except its version already published by PJPS itself (pjps.pk, Article in Press or an issue): counted, as Turnitin would,
  // and named in the report (publishedOnPjps) - the journal must see that the manuscript is already out
  const pjpsCopy = c => /pjps\.pk/i.test(c.url || '') || /^10\.36721\/PJPS/i.test(String(c.doi || ''));
  const isSelf = c => {
    if (pjpsCopy(c)) return false;
    const self = (meta.title && c.title && titleSimilarity(meta.title, c.title) >= 0.9) || (meta.doi && c.doi && String(meta.doi).toLowerCase() === String(c.doi).toLowerCase());
    if (self && !selfMatches.some(s => s.title === c.title)) selfMatches.push({ title: c.title, journal: c.journal || null, year: c.year || null, doi: c.doi || null, url: c.url || null });
    return self;
  };
  const covered = new Uint8Array(mine.length); // words already matched by a compared full text: not searched again
  const texts = new Map(); // source key -> its text, for the reference list (4c)
  const markCovered = hit => hit.forEach((h, k) => { if (h) covered[k] = 1; });
  // a search's timeout and retries fit the time left before `end` (each waited up to 25 s with two retries: a run went on
  // a minute past its deadline, and a job past Vercel's limit is stopped without its report)
  const within = (cap, end = deadline) => { const r = end - Date.now(); return { timeout: Math.max(2000, Math.min(cap, r)), retries: r > 3 * cap ? 1 : 0 }; };
  const stats = { queries: 0, searchErrors: 0, webSearches: 0, wikiSearches: 0, openalexSearches: 0, regionalSearches: 0, regionalCompared: 0, windows: 0, windowsFound: 0, neighbours: 0, common: 0, searched: 0, timeLimited: false };

  // the external comparison the editor asked for needs only the text: started now, it runs while the in-house search does
  // (it used to start after it, adding its whole wait to the report). The same scan (found again by its text) is used below.
  let extStop = false;
  const early = external && EXT.enabled() ? externalPlan(prep.text, { requested: true }) : null;
  const extEarly = early?.text ? EXT.scanText(early.text, { deadline, stop: () => extStop }) : null;

  // 1. the PJPS text repository: published papers and web pages kept by earlier checks (never unpublished submissions)
  // and 2. papers on the same subject, side by side (2 leaves out what 1 compares; both only mark the words they match)
  update('Comparing with the PJPS text repository and papers on the same subject');
  const neighboursFound = topicNeighbours(prep.text, meta).catch(() => []);
  const repo = (await corpus.candidates(prep.text, { excludeCode: meta.manuscriptCode || null, limit: REPO_SOURCES }).catch(() => [])).filter(d => d.kind !== 'submission' && !isSelf({ title: d.title, doi: d.meta?.doi, url: d.meta?.url }));
  const repoKeys = new Set(repo.map(d => d.sourceKey));
  const repoRank = new Map(repo.map((d, i) => [d.sourceKey, i]));
  const repoDone = pool(repo, 8, async d => {
    if (late()) return null;
    // open-access full texts kept before reference lists were compared (no meta.withRefs) are read again with them
    if (/^pmc:/.test(d.sourceKey) && !d.meta?.withRefs) {
      const t = await sourceText({ pmcid: d.sourceKey.slice(4) }).catch(() => null);
      if (t?.text && t.scope === 'full text') {
        d.text = t.text;
        d.meta = { ...(d.meta || {}), withRefs: true };
        await corpus.addDoc({ kind: d.kind, sourceKey: d.sourceKey, title: d.title, meta: d.meta, text: t.text }).catch(() => null);
      }
    }
    const o = repoRank.get(d.sourceKey) < REPO_REWORDED ? await match(prep, d.text) : overlap(prep, d.text);
    if (!o.passages.length) return null;
    texts.set(d.sourceKey, d.text);
    const m = d.meta || {};
    markCovered(o.hit);
    return { key: d.sourceKey, type: d.kind, title: d.title, journal: m.journal || null, year: m.year || null, doi: m.doi || null, url: m.url || null,
      via: `${m.via || 'Repository'} (PJPS repository)`, compared: `${m.scope || 'text'} (PJPS repository)`, hit: o.hit, passages: o.passages };
  });

  // 1b. earlier PJPS submissions, only when the editor turned it on (submissions = [] when on and none share text)
  // earlier uploads of this same manuscript are named, not counted
  const sameManuscript = (submissions || []).filter(d => d.sameWork).map(d => ({ checkId: d.checkId, title: d.title || null, date: d.date || null }));
  const subsDone = pool((submissions || []).filter(d => !d.sameWork), 2, async d => {
    const o = await match(prep, d.text);
    if (!o.passages.length) return null;
    texts.set(`check:${d.checkId}`, d.text);
    markCovered(o.hit);
    return { key: `check:${d.checkId}`, type: 'submission', title: `${d.manuscriptCode ? `${d.manuscriptCode} - ` : ''}${d.title || 'Earlier PJPS submission'}`, journal: 'Earlier PJPS submission',
      year: d.date ? new Date(d.date).getFullYear() : null, checkId: d.checkId, via: 'Earlier PJPS submissions (opt-in)', compared: 'full text (confidential PJPS report)', hit: o.hit, passages: o.passages };
  });

  // 2. papers on the same subject: their open-access full texts compared with the whole manuscript
  const compared = [];
  const readText = new Map(); // source key -> scope of the text read and compared ('full text', 'abstract', ...)
  const compare = async c => {
    const key = sourceKeyOf(c);
    if (repoKeys.has(key) || compared.some(x => x.key === key) || isSelf(c)) return null;
    const t = await sourceText(c);
    if (!t.text) return null;
    readText.set(key, t.scope);
    // every published source text read is kept in the repository, so later checks compare with it directly
    await corpus.addDoc({ kind: c.type, sourceKey: key, title: c.title, meta: { journal: c.journal, year: c.year, doi: c.doi, url: c.url, via: c.via, scope: t.scope, withRefs: true }, text: t.text }).catch(() => null);
    const o = await match(prep, t.text);
    if (!o.passages.length) return null;
    texts.set(key, t.text);
    markCovered(o.hit);
    const out = { key, type: c.type, title: c.title, journal: c.journal, year: c.year, doi: c.doi, url: c.url, via: c.via, compared: t.scope, hit: o.hit, passages: o.passages };
    compared.push(out);
    return out;
  };
  const neighbours = await neighboursFound;
  update(`Comparing with ${repo.length} repository paper(s) and ${neighbours.length} paper(s) on the same subject`);
  const [fromRepoAll, fromSubsAll] = await Promise.all([repoDone, subsDone, pool(neighbours, 6, async c => { if (late()) return; stats.neighbours++; await compare(c); })]);
  const fromRepo = fromRepoAll.filter(Boolean), fromSubs = fromSubsAll.filter(Boolean);

  // 3. every stretch not matched yet is searched as an exact phrase - as Turnitin compares every sentence. Europe PMC
  // (open-access full texts and all PubMed abstracts) first; what it does not know goes to OpenAlex's full-text index
  // (publisher full texts, open and paywalled, up to OPENALEX_PHRASES searches) and, with a search key, to the web
  const { windows, seen } = searchWindows(prep, covered);
  stats.windows = windows.length;
  const found = new Map(); // source key -> { rec, windows: Set of seq positions }
  const hitWindow = (w, rec) => {
    if (isSelf(rec)) return;
    const key = sourceKeyOf(rec);
    const c = found.get(key) || { rec, windows: new Set() };
    c.windows.add(w.j);
    found.set(key, c);
  };
  const epmcPhrase = async (w, end = deadline) => {
    stats.queries++;
    const r = await getJson(`${EPMC}/search?format=json&resultType=lite&pageSize=5&query=${encodeURIComponent(`"${w.phrase}"`)}`, { ttl: 30 * 86400, ...within(25000, end), private: keepEpmc });
    if (!r.ok) { stats.searchErrors++; return null; }
    const res = (r.data?.resultList?.result || []).filter(x => !isSelf({ title: x.title, doi: x.doi }));
    if (!res.length) return [];
    w.found = true;
    // stock wording found in many papers: one paper is enough to show it, the others would only add noise
    const common = (r.data?.hitCount || 0) > COMMON;
    if (common) stats.common++;
    for (const x of common ? res.slice(0, 1) : res) hitWindow(w, epmcRecord(x));
    return res;
  };
  update(`Searching ${windows.length} passages of the manuscript in the published literature`);
  // on the last run a search may have (no next run to hand over to) the literature search stops LIT_RESERVE_MS early, so
  // a long manuscript is still searched in OpenAlex, Wikipedia and the web and its sources compared, instead of the
  // literature search taking the whole run
  const litUntil = Number.isFinite(deadline) && !canResume ? deadline - LIT_RESERVE_MS : deadline;
  const litLate = () => { if (Date.now() < litUntil) return false; stats.timeLimited = true; return true; };
  const unknown = [];
  let done = 0;
  // most passages are found nowhere: neighbouring passages are first asked together ("a" OR "b" OR "c", a count only);
  // only a group with a hit is searched passage by passage. Same matches, about a third of the searches (they were the
  // longest part of the report)
  const groups = [];
  for (let i = 0; i < windows.length; i += PHRASE_GROUP) groups.push(windows.slice(i, i + PHRASE_GROUP));
  await pool(groups, 8, async g => {
    if (litLate()) return;
    let any = true;
    if (g.length > 1) {
      stats.queries++;
      const r = await getJson(`${EPMC}/search?format=json&resultType=idlist&pageSize=1&query=${encodeURIComponent(g.map(w => `"${w.phrase}"`).join(' OR '))}`, { ttl: 30 * 86400, ...within(25000, litUntil), private: d => ({ hitCount: d?.hitCount || 0 }) });
      if (r.ok && !(r.data?.hitCount > 0)) any = false;
    }
    for (const w of g) {
      if (any && litLate()) return;
      stats.searched++;
      w.litSearched = true;
      const res = any ? await epmcPhrase(w, litUntil) : [];
      if (++done % 50 < 1) update(`Searching passages in the published literature (${done}/${windows.length})`);
      if (!res || !res.length) unknown.push(w);
    }
  });
  // a match seldom stops at the edge of a searched stretch: the stretches straddling each edge of a found one are searched
  // too, so a copied passage is credited in full, not only the words that fell inside one window
  const edges = [];
  for (const w of windows.filter(x => x.found)) {
    for (const j of [w.j - WINDOW / 2, w.j + WINDOW / 2]) {
      if (j < 0 || j + WINDOW > prep.seq.length || seen.has(j)) continue;
      seen.add(j);
      const x = windowAt(prep, j, null);
      if (x) edges.push(x);
    }
  }
  if (edges.length) update(`Following ${edges.length} matches to their full length`);
  await pool(edges, 8, w => (litLate() ? null : epmcPhrase(w, litUntil)));
  // passages the literature search did not reach are searched in the other indexes like those it did not find
  for (const w of windows) if (!w.litSearched && !w.found) unknown.push(w);
  windows.push(...edges);

  // OpenAlex full text (paid per search beyond its free daily allowance): spread over the passages Europe PMC lacked
  // each OpenAlex full-text search is paid from a small daily budget that Module 1 also needs: the phrase searches stop
  // while less than OPENALEX_RESERVE_USD is left
  const oaLeft = require('../http').openalexBudget();
  const oaList = oaLeft.out ? [] : spread(unknown, oaLeft.leftUsd === null ? OPENALEX_PHRASES : Math.max(0, Math.min(OPENALEX_PHRASES, Math.floor((oaLeft.leftUsd - OPENALEX_RESERVE_USD) / 0.001))));
  if (oaLeft.out || oaList.length < Math.min(OPENALEX_PHRASES, unknown.length)) stats.openalexBudget = true;
  if (oaList.length) update(`Searching ${oaList.length} passages in publisher full texts`);
  let oaSpent = false; // OpenAlex's daily budget used up (HTTP 429): the remaining searches would all fail
  await pool(oaList, 8, async w => {
    const left = require('../http').openalexBudget();
    if (oaSpent || late() || left.out || (left.leftUsd !== null && left.leftUsd < OPENALEX_RESERVE_USD)) { if (!late()) stats.openalexBudget = true; return; }
    stats.openalexSearches++;
    const r = await getJson(`https://api.openalex.org/works?filter=fulltext.search:${encodeURIComponent(`"${w.phrase}"`)}&per-page=5&select=id,title,doi,publication_year,primary_location,open_access,ids${cfg.OPENALEX_API_KEY ? `&api_key=${cfg.OPENALEX_API_KEY}` : ''}`, { ttl: 30 * 86400, ...within(25000), private: keepOpenAlex });
    if (!r.ok) { stats.searchErrors++; if (r.status === 429) { oaSpent = true; stats.openalexBudget = true; } return; }
    const res = (r.data?.results || []).filter(x => !isSelf({ title: x.title, doi: cleanDoi(x.doi) }));
    if (!res.length) return;
    w.found = true;
    for (const x of res) hitWindow(w, { type: 'publication', title: x.title, journal: x.primary_location?.source?.display_name || null, year: x.publication_year || null, doi: cleanDoi(x.doi) || null,
      pmcid: x.ids?.pmcid ? String(x.ids.pmcid).replace(/^.*\//, '') : null, oaPdf: x.open_access?.oa_url || null, via: 'OpenAlex (publisher full texts)', url: x.doi || x.id });
  });
  // Wikipedia (Turnitin's most frequent internet source; free, exact-phrase search) for passages no literature index has.
  // An article behind several passages is read in full below, like an open-access paper
  const wikiList = spread(unknown.filter(w => !w.found), WIKI_PHRASES);
  if (wikiList.length) update(`Searching ${wikiList.length} passages in internet sources`);
  await pool(wikiList, 4, async w => {
    if (late()) return;
    stats.wikiSearches++;
    const r = await getJson(`${WIKI}?action=query&list=search&format=json&srlimit=3&srprop=&srsearch=${encodeURIComponent(`"${w.phrase}"`)}`, { ttl: 30 * 86400, ...within(20000), private: keepWiki });
    if (!r.ok) { stats.searchErrors++; return; }
    const res = (r.data?.query?.search || []).filter(x => !isSelf({ title: x.title }));
    if (!res.length) return;
    w.found = true;
    for (const x of (r.data.query.searchinfo.totalhits > COMMON ? res.slice(0, 1) : res)) {
      const page = encodeURIComponent(String(x.title).replace(/ /g, '_'));
      hitWindow(w, { type: 'internet', title: `${x.title} - Wikipedia`, journal: 'en.wikipedia.org', year: null, doi: null, webUrl: `https://en.wikipedia.org/api/rest_v1/page/html/${page}`, via: 'Wikipedia', url: `https://en.wikipedia.org/wiki/${page}` });
    }
  });
  // regional journals (DOAJ) and repositories and theses (CORE), free: passages no index has found yet, asked a few at
  // a time; every paper found is compared whole (only the words it really shares count, so a loose hit costs nothing)
  const regional = spread(unknown.filter(w => !w.found), REGIONAL_PHRASES);
  if (regional.length) {
    update(`Searching ${regional.length} passages in regional journals and repositories`);
    const groups = [];
    for (let i = 0; i < regional.length; i += REGIONAL_GROUP) groups.push(regional.slice(i, i + REGIONAL_GROUP));
    const recs = new Map();
    await pool(groups, 2, async g => {
      if (late()) return;
      stats.regionalSearches++;
      const res = await regionalSearch(g.map(w => w.phrase)).catch(() => { stats.searchErrors++; return []; });
      for (const rec of res) if (!isSelf(rec) && !recs.has(sourceKeyOf(rec))) recs.set(sourceKeyOf(rec), rec);
    });
    await pool([...recs.values()].slice(0, REGIONAL_SOURCES), 3, async rec => { if (late()) return; stats.regionalCompared++; await compare(rec); });
  }
  // 3e. internet sources, as Turnitin's: Google (the web), Google Scholar and ResearchGate, for passages no index above
  // has. Each is searched as far as its key allows (internetSearch); a page that can be read is compared whole below,
  // a ResearchGate page (closed to programs) counts by the passages found on it
  const net = await internetSearch(unknown.filter(w => !w.found), { late, update, isSelf, stats });
  for (const { w, rec } of net) hitWindow(w, rec);
  stats.windowsFound = windows.filter(w => w.found).length;

  // 4. the sources behind several passages are read in full where they are open (exact extent of the match); for the
  // others - paywalled papers, or one passage only - the passages found in them are the match
  const bySize = [...found.values()].sort((a, b) => b.windows.size - a.windows.size);
  update(`Comparing the manuscript with ${Math.min(bySize.length, MAX_SOURCES)} source(s) found`);
  const fullTried = new Set();
  await pool(bySize.filter(c => c.windows.size >= 2).slice(0, MAX_SOURCES), 3, async c => {
    if (late()) return;
    const got = await compare({ ...c.rec, webUrl: c.rec.webUrl || null });
    if (got) fullTried.add(sourceKeyOf(c.rec));
  });
  // a phrase search is not word for word (Europe PMC and OpenAlex skip stop words and punctuation, and stem): a Europe PMC
  // paper found by one passage is read too (its abstract at least, free) and counts only by the words it really has.
  // A whole aim of the manuscript credited to a paper that does not contain it (25 Dec 2026) came from such a hit
  await pool(bySize.filter(c => c.windows.size < 2 && /^Europe PMC/.test(c.rec.via || '')).slice(0, VERIFY_SOURCES), 4, async c => {
    if (late()) return;
    const got = await compare({ ...c.rec, webUrl: null });
    if (got) fullTried.add(sourceKeyOf(c.rec));
  });
  // a source whose text was read and does not contain the passages is not credited with them: its full text, or the
  // abstract of a Europe PMC record (Europe PMC searches only the abstracts of papers without an open full text)
  const disproved = c => { const sc = readText.get(sourceKeyOf(c.rec)); return !!sc && (sc !== 'abstract' || /^Europe PMC/.test(c.rec.via || '')); };
  const windowByJ = new Map(windows.map(w => [w.j, w]));
  const phraseSources = [];
  for (const c of bySize) {
    const key = sourceKeyOf(c.rec);
    if (fullTried.has(key) || repoKeys.has(key) || compared.some(x => x.key === key) || disproved(c)) continue;
    const hit = new Uint8Array(mine.length);
    for (const j of c.windows) { const w = windowByJ.get(j); for (let k = w.from; k < w.to; k++) hit[k] = 1; }
    const passages = finishRuns(hit, mine);
    if (!passages.length) continue;
    phraseSources.push({ key, type: c.rec.type, title: c.rec.title, journal: c.rec.journal, year: c.rec.year, doi: c.rec.doi, url: c.rec.url, via: c.rec.via, compared: 'matching passages (full text not open)', hit, passages: passages.sort((a, b) => b.words - a.words) });
  }

  const own = [...fromSubs, ...fromRepo, ...compared, ...phraseSources];

  // 4b. the reference list, entry by entry, as Turnitin matches a bibliography: an entry is matched in full to every
  // compared source that lists the same work (its title, and its first author), whatever the citation style - word
  // sequences alone match only the title, as styles order authors, year, volume and pages differently. An entry no
  // compared source has is matched to the cited work's own bibliographic record (Crossref), as Turnitin matches it to
  // the work's own pages.
  const entries = referenceEntries(prep);
  const refStats = { entries: entries.length, inSources: 0, citedWork: 0 };
  if (entries.length) {
    update(`Matching the ${entries.length} entries of the reference list`);
    const { parseReferenceEntry } = require('../parse');
    const touched = new Set();
    const addEntry = (src, e, note) => {
      for (let k = e.from; k < e.to; k++) src.hit[k] = 1;
      (src.refPassages = src.refPassages || []).push({ from: e.from, to: e.to, source: note });
      touched.add(src);
    };
    const withText = own.filter(x => texts.has(x.key)).map(x => ({ x, norm: normText(texts.get(x.key)) }));
    const missing = [];
    entries.forEach((e, i) => {
      e.ref = parseReferenceEntry(e.raw, i + 1);
      const hits = withText.filter(s => citesWork(s.norm, e.ref));
      for (const s of hits) addEntry(s.x, e, "The same reference, in this source's reference list");
      if (hits.length) refStats.inSources++; else missing.push(e);
    });
    await pool(missing, 4, async e => {
      if (late()) return;
      const rec = await citedWork(e.ref).catch(() => null);
      if (!rec || isSelf(rec)) return;
      // only the entry's title is the cited work's own wording (its page writes the authors, journal and pages otherwise):
      // the whole entry credited here made a ninth of report 481's index (G.P-16128, 15 Dec 2026)
      const tt = SIM.tokenize(e.ref.title || '').map(w => w.n), et = mine.slice(e.from, e.to).map(w => w.n);
      const at = tt.length >= 4 ? et.findIndex((x, k) => tt.every((y, j) => et[k + j] === y)) : -1;
      if (at < 0) return;
      const key = rec.doi ? `doi:${String(rec.doi).toLowerCase()}` : rec.url ? `url:${rec.url}` : `title:${String(rec.title).toLowerCase().slice(0, 200)}`;
      let src = own.find(o => o.key === key || (o.doi && rec.doi && String(o.doi).toLowerCase() === String(rec.doi).toLowerCase()));
      if (!src) {
        src = { key, type: 'publication', title: rec.title, journal: rec.journal || rec.publisher || null, year: rec.year || null, doi: rec.doi || null, url: rec.doi ? `https://doi.org/${rec.doi}` : rec.url || null,
          via: `${rec.source || 'Crossref'} (the cited work)`, compared: 'bibliographic record of the cited work', hit: new Uint8Array(mine.length), passages: [] };
        own.push(src);
      }
      addEntry(src, { from: e.from + at, to: e.from + at + tt.length }, `The cited work: ${[rec.title, rec.journal || rec.publisher, rec.year].filter(Boolean).join(', ')}`);
      refStats.citedWork++;
    });
    // the sources' matches again, the reference entries joined to them
    for (const src of touched) {
      const old = src.passages;
      src.passages = finishRuns(src.hit.slice(), mine).sort((a, b) => b.words - a.words)
        .map(p => old.find(q => q.from <= p.from && q.to >= p.to) || { ...p, source: src.refPassages.filter(r => r.to > p.from && r.from < p.to).map(r => r.source).slice(0, 3).join(' … ') || undefined });
      delete src.refPassages;
    }
  }

  // primary sources (shared with the report view: public/js/shared/similarity.js)
  const primary = () => own.map(src => ({
    key: src.key, type: src.type, title: plainTitle(src.title), journal: src.journal || null, year: src.year || null, doi: src.doi || null, url: src.url || null, checkId: src.checkId || null,
    via: src.via, compared: src.compared, matchedWords: src.passages.reduce((a, p) => a + p.words, 0),
    ranges: src.passages.map(p => [p.from, p.to]).sort((a, b) => a[0] - b[0]),
    passages: src.passages.slice(0, MAX_PASSAGES).map(p => ({ from: p.from, to: p.to, words: p.words, text: p.text.slice(0, 600), ...(p.source ? { source: p.source.slice(0, 600) } : {}), ...(p.paraphrased ? { paraphrased: true } : {}) }))
  }));
  // word ranges inside quotation marks: left out of the matches unless the editor includes quotations
  const quoted = [];
  mine.forEach((w, k) => { if (!w.quoted) return; const last = quoted[quoted.length - 1]; if (last && last[1] === k) last[1] = k + 1; else quoted.push([k, k + 1]); });
  // the reference list is left out by default (from version 8, 25 Dec 2026): a list of titles and authors is not the
  // manuscript's writing; the editor includes it in Filters
  const excludeSections = SIM.sectionsOf(prep.text, mine, mine.length).some(x => x.key === 'references') ? ['references'] : [];
  const viewOf = all => SIM.recompute(all, prep.text, { tokens: mine, total: mine.length, maxText: MAX_TEXT, quoted, includeQuotes: true, minWords: FLOOR, excludeSections });

  // 4c. the external full-text comparison (paid per scan), only when it matters: the editor asked for it, or the in-house
  // Similarity Index reaches EXTERNAL_SIMILARITY_MIN. It gets the text without the reference list (matched in 4b), so a
  // scan costs fewer credits; its sources join the others, and one the in-house search found too keeps one entry.
  // a search stopped by the time limit goes on in the next run of the job: the external service is decided on the whole search
  if (stats.timeLimited && canResume) { extStop = true; return { kind: 'plagiarism', unfinished: `Similarity: ${stats.searched} of ${stats.windows} passages searched - the search goes on in the next run` }; }
  const inHouse = viewOf(primary()).summary.similarity;
  // the manuscript's own PJPS-published version found in-house: the paid comparison would only find it again
  const publishedInHouse = viewOf(primary()).sources.some(x => pjpsCopy(x) && meta.title && titleSimilarity(meta.title, x.title || '') >= 0.85);
  const plan = externalPlan(prep.text, { requested: external, inHouse, enabled: EXT.enabled() && !(publishedInHouse && !external), incomplete: stats.timeLimited ? { searched: stats.searched, windows: stats.windows } : null });
  if (plan.text && extEarly) update('Full-text comparison: waiting for the external similarity service');
  const ext = plan.text ? await (extEarly && plan.text === early.text ? extEarly : EXT.scanText(plan.text, { update, deadline })) : null;
  extStop = true;
  // a scan still running at the time limit is waited for in the next run (found again by its text, not submitted twice)
  if (ext?.pending && canResume) return { kind: 'plagiarism', unfinished: 'Similarity: waiting for the external full-text comparison - it goes on in the next run' };
  const extSkipped = plan.skipped;
  if (ext?.error && /credit/i.test(ext.error)) ext.error = 'not used for this report';
  const extSources = ext && !ext.error ? externalSources(ext, prep) : [];
  const sameAs = (a, b) => (a.url && b.url && String(a.url).replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '') === String(b.url).replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, ''));
  for (const x of extSources) {
    const twin = own.find(o => sameAs(o, x));
    if (!twin) { own.push(x); continue; }
    x.hit.forEach((h, k) => { if (h) twin.hit[k] = 1; });
    twin.passages = finishRuns(twin.hit.slice(), mine).sort((a, b) => b.words - a.words).map(p => twin.passages.find(q => q.from <= p.from && q.to >= p.to) || x.passages.find(q => q.from <= p.from && q.to >= p.to) || p);
  }

  // 5. the report's numbers
  const view = viewOf(primary());
  const s = view.summary;

  const subsOn = Array.isArray(submissions);
  const subsCompared = subsOn ? submissions.length - sameManuscript.length : 0;
  const extUsed = !!(ext && !ext.error);
  const databases = [...(extUsed ? [`External full-text similarity service: the text without the reference list compared with web pages and publications, paraphrase included (${extSources.length} source(s) matched${external ? '; asked for by the editor' : ''})`] : ext?.error ? [`External full-text similarity service: not used for this report (${ext.error})`] : extSkipped ? [`External full-text similarity service: ${extSkipped}`] : []),
    ...(stats.timeLimited ? [`Time limit reached: ${stats.searched} of ${stats.windows} passages were searched before the report had to be saved; the passages searched are kept, so running the report again searches further`] : []),
    ...(subsOn ? [`Earlier PJPS submissions (opt-in): ${subsCompared} sharing text with this manuscript compared in full${sameManuscript.length ? `; ${sameManuscript.length} earlier upload(s) of this same manuscript not counted` : ''}`] : []), 'PJPS text repository (published papers and web pages kept by earlier checks)', 'Europe PMC (open-access full texts and all PubMed abstracts)', 'Open-access full texts of papers on the same subject',
    ...(stats.regionalSearches ? [`Regional open-access journals (DOAJ) and repositories and theses (CORE): ${stats.regionalSearches} searches of passages in abstracts, ${stats.regionalCompared} paper(s) compared whole`] : []),
    ...(stats.openalexSearches ? [`OpenAlex index of publisher full texts (${stats.openalexSearches} passage searches${stats.openalexBudget ? '; stopped: the daily OpenAlex search budget is used up - add funds at openalex.org/pricing' : ''})`] : []), ...(stats.wikiSearches ? [`Wikipedia (${stats.wikiSearches} passage searches)`] : []), ...(WEB.enabled() ? [`The web (${WEB.provider()}, ${stats.webSearches} passage searches)`] : ['The wider web: not searched (no web search key: SerpApi, Brave Search or Google Programmable Search)']),
    ...(stats.scholarSearches ? [`Google Scholar (${stats.scholarSearches} passage searches${stats.scholarBlocked ? '; stopped: Google asked for a CAPTCHA' : ''})`] : stats.scholarBlocked ? ['Google Scholar: not searched (Google asked for a CAPTCHA)'] : []),
    ...(stats.rgSearches ? [`ResearchGate (${stats.rgSearches} passage searches through the web search)`] : WEB.enabled() ? [] : ['ResearchGate: not searched (it is reached through the web search)'])];
  return hideServiceNames({
    kind: 'plagiarism',
    version: 8, // 4: bibliography compared as a section, quotations included by default; 5: matches from 5 words kept, small matches not excluded by default, flags (Turnitin's defaults); 6: matches from 8 words (Turnitin's totals); 7: compared in 8-word sequences (Turnitin's strings); 8: bibliography excluded by default, function words trimmed from match edges, source reference lists and unconfirmed phrase hits left out
    floor: FLOOR,
    summary: s,
    repository: subsOn ? `not stored: this manuscript was not added to any repository; earlier PJPS submissions were compared at the editor's request (${subsCompared} sharing text)` : 'not stored: this manuscript was not added to any repository, and earlier unpublished PJPS submissions were not compared (no-repository setting, as in Turnitin)',
    submissions: { compared: subsOn || extSources.some(x => x.type === 'submission'), candidates: subsCompared, matched: fromSubs.length + extSources.filter(x => x.type === 'submission').length },
    external: ext ? { used: extUsed, requested: !!external, inHouse, sources: extSources.length, paraphrased: extSources.some(x => x.passages.some(p => p.paraphrased)), aiText: extUsed ? EXT.aiEstimate(ext.completed) : null, ...(ext.error ? { error: ext.error } : {}) } : extSkipped ? { used: false, requested: false, inHouse, threshold: cfg.EXTERNAL_SIMILARITY_MIN, skipped: extSkipped } : null,
    privacy: {
      stored: false,
      statement: `The manuscript was not stored, indexed or added to any repository.${subsOn ? ' At the editor\'s request it was compared with earlier PJPS submissions, read from their own confidential reports inside PJPS.' : ''} Its text is kept only inside this confidential report, which a later report reads only when an editor turns on the comparison with earlier PJPS submissions. ${extUsed || ext?.pending ? `The text without the reference list was compared by an external full-text similarity service under a no-storage setting: it was not added to that service's database and the scan expires there after ${2} hours. Apart from that, only` : 'Only'} separate 8-word passages were sent to the literature and web search services, which return the papers that contain them; their answers are cached under an irreversible hash of the query, without the passage. The uploaded file is deleted once it has been read.`
    },
    sources: view.sources,
    alsoMatched: view.alsoMatched,
    document: view.document,
    sections: view.sections,
    groups: view.groups,
    quoted,
    // quotations included (Turnitin's default), the bibliography excluded (version 8); the editor changes both in Filters
    settings: { excluded: [], minWords: FLOOR, excludeSections, minPercent: 0, minSourceWords: 0, includeQuotes: true },
    // Turnitin's flags: replaced characters and hidden characters (read through by the comparison)
    flags: SIM.textFlags(prep.text),
    filters: { bibliography: excludeSections.length ? 'excluded (the reference list is not compared; include it in Filters)' : prep.bibliographyFound ? 'included (the reference list is compared; exclude it in Filters)' : 'no reference list found', quotes: `included (${prep.quotedWords} quoted words)`, smallMatches: `not excluded (Turnitin's default; the shortest match counted is ${FLOOR} words)`, citations: `ignored inside matches (${prep.citeWords} words of in-text citations)` },
    selfMatches,
    sameManuscript,
    // the manuscript is already published by PJPS (pjps.pk): its published version, counted in the index above
    publishedOnPjps: view.sources.filter(x => pjpsCopy(x) && meta.title && titleSimilarity(meta.title, x.title || '') >= 0.85).slice(0, 3)
      .map(x => ({ title: x.title, doi: x.doi || null, url: x.url || null, year: x.year || null, journal: x.journal || null, percent: x.percent })),
    checked: { references: refStats, passages: stats.windows, passagesFound: stats.windowsFound, commonPhrases: stats.common, queries: stats.queries, openalexSearches: stats.openalexSearches, webSearches: stats.webSearches, scholarSearches: stats.scholarSearches || 0, rgSearches: stats.rgSearches || 0, wikiSearches: stats.wikiSearches, neighbours: stats.neighbours, candidates: found.size, sourcesCompared: compared.length, repositoryMatches: fromRepo.length, repository: await corpus.stats().catch(() => ({})), submissionsCompared: subsCompared, searchErrors: stats.searchErrors, timeLimited: stats.timeLimited, passagesSearched: stats.searched, databases },
    coverage: `${extUsed ? 'The text (without the reference list) with an external full-text similarity service (web pages, publications, paraphrase detection); ' : ''}Open-access literature and all PubMed abstracts (Europe PMC), publisher full texts indexed by OpenAlex (${OPENALEX_PHRASES} passage searches at most per report), regional open-access journals (DOAJ) and repositories and theses (CORE) (${REGIONAL_PHRASES} passages at most),Wikipedia (${WIKI_PHRASES} passage searches at most), ${WEB.enabled() ? `the open web (${WEB.provider()}) and ResearchGate (${WEB_PHRASES} + ${RG_PHRASES} passage searches at most${stats.webAiPicked ? ', the passages chosen by AI as the most likely copied from web pages' : ''})` : WEB.googleUsedUp() ? (WEB.googleWhy() === 'refused' ? 'not the open web or ResearchGate (Google refused the search key: see Admin > Service health)' : "not the open web or ResearchGate for this report (the day's 100 free Google searches were used; they come back at 08:00 UTC, 1 pm in Pakistan)") : 'not the open web or ResearchGate (add a web search key: Google Programmable Search, Brave Search or SerpApi)'}, Google Scholar (${SCHOLAR_PHRASES} passage searches at most). ${subsOn ? 'Earlier PJPS submissions were compared (opt-in).' : 'Earlier unpublished PJPS submissions were not compared (opt-in, off).'} Turnitin's own archive of student papers is not available.`,
    method: `Like Turnitin's similarity report: the whole manuscript was compared with the open full texts of papers on the same subject, then every remaining ${WINDOW}-word stretch, aligned on the sentences (${stats.windows} passages), was searched as an exact phrase; open sources were compared with the whole text in ${K}-word sequences (case, punctuation, plural forms and in-text citation markers ignored; up to ${GAP} different words inside one match; sentences restated in other words matched by their specific words and meaning, marked paraphrased), paywalled ones by the passages found in them. The bibliography and quotations are compared (the editor can exclude either), and matches of ${FLOOR} words or more are counted (shorter stock phrases are not; the editor can exclude larger small matches). Each entry of the reference list is matched whole to every source listing the same work (title and first author, whatever the citation style), or else its title to the cited work's own record (Crossref, Open Library, Google Books)${refStats.entries ? ` - ${refStats.inSources + refStats.citedWork} of ${refStats.entries} entries matched` : ''}. Every matched word is credited to one primary source, so the source percentages add up to the Similarity Index.`
  });
}

// ------------------------------------------------------------------ internet sources: Google, Google Scholar, ResearchGate

// passages searched per report in each, beyond the literature indexes. The searches are few: a free Google Programmable
// Search key has 100 a day, SerpApi's free plan 250 a month (shared with Module 1's Google Scholar checks)
const SCHOLAR_PHRASES = Math.max(0, parseInt(process.env.SCHOLAR_PHRASES || 8, 10) || 0);
const RG_PHRASES = Math.max(0, parseInt(process.env.RG_PHRASES || 6, 10) || 0);
const onResearchGate = url => /(?:^|\.)researchgate\.net$/i.test((() => { try { return new URL(url).hostname; } catch (e) { return ''; } })());

/**
 * The n passages to send to Google, chosen by the AI (Workers AI) among those no literature index had: background facts,
 * definitions and descriptions of diseases, drugs, plants and standard methods are what manuscripts copy from web pages;
 * the authors' own results and generic wording are not worth a search. Without the AI (or WEB_AI_PICK=off), or when it
 * gives no usable answer, the passages are taken evenly through the manuscript as before. Only the passages are sent.
 */
async function pickForWeb(list, n, stats) {
  if (list.length <= n) return list.slice();
  const W = require('../workersAi');
  if (!W.enabled() || /^(?:off|0|false|no)$/i.test(process.env.WEB_AI_PICK || '')) return spread(list, n);
  const cand = spread(list, Math.min(list.length, 80));
  const model = W.modelName(process.env.WEB_AI_PICK_MODEL) || '@cf/meta/llama-4-scout-17b-16e-instruct';
  const schema = { type: 'object', properties: { picks: { type: 'array', items: { type: 'integer' } } }, required: ['picks'], additionalProperties: false };
  try {
    const r = await W.chat({
      model,
      system: `You help a journal's similarity checker spend a few web searches well. From numbered passages of a research manuscript, choose the ${n} most likely to have been copied word for word from an existing web page or article: background facts, definitions, descriptions of a disease, drug, plant, organism or technique, standard method descriptions, statements of what is known. Do not choose the authors' own new results (numbers measured in this study), passages that are mostly numbers, or generic wording any paper could use. Answer with JSON only, following this schema: ${JSON.stringify(schema)} - picks are the passage numbers, best first.`,
      user: cand.map((w, i) => `${i + 1}. ${w.phrase}`).join('\n'),
      schema, maxTokens: 400, timeout: 30000
    });
    const picks = [...new Set((r.json?.picks || []).map(k => k - 1).filter(k => Number.isInteger(k) && k >= 0 && k < cand.length))].slice(0, n);
    if (picks.length < Math.min(n, 3)) return spread(list, n);
    const chosen = picks.map(k => cand[k]);
    // the AI chose fewer than asked for: the rest evenly through the manuscript
    for (const w of spread(list.filter(w => !chosen.includes(w)), n - chosen.length)) chosen.push(w);
    stats.webAiPicked = (stats.webAiPicked || 0) + picks.length;
    return chosen;
  } catch (e) {
    console.warn(`Similarity: AI choice of web passages unavailable (${String(e.message).slice(0, 120)})`);
    return spread(list, n);
  }
}

/**
 * Internet sources for the passages no literature index has, as Turnitin's: the web through Google (or the search key
 * set up), Google Scholar (exact phrase in the full texts it indexes) and ResearchGate (its uploaded copies of articles,
 * many from regional journals no database holds). A ResearchGate page cannot be read by a program, so it counts by the
 * passages found on it. -> [{ w, rec }] (the passage, the source record); stats gets webSearches / scholarSearches / rgSearches
 */
async function internetSearch(windows, { late, update, isSelf, stats }) {
  const S = require('../sources');
  const out = [];
  const record = (o, kind) => {
    let host = '';
    try { host = new URL(o.url).hostname.replace(/^www\./, ''); } catch (e) { return null; }
    if (onResearchGate(o.url)) return { type: 'internet', title: o.title || 'ResearchGate', journal: 'researchgate.net', year: null, doi: null, webUrl: null, via: 'ResearchGate', url: o.url };
    if (kind === 'scholar') return { type: 'publication', title: String(o.title || host).replace(/^\[(?:PDF|HTML|BOOK|B)\]\s*/i, ''), journal: host, year: o.year || null, doi: null, webUrl: /\.pdf($|\?)/i.test(o.url) ? null : o.url, via: 'Google Scholar', url: o.url };
    return { type: 'internet', title: o.title || host, journal: host, year: null, doi: null, webUrl: /\.pdf($|\?)/i.test(o.url) ? null : o.url, via: `Web (${WEB.provider()})`, url: o.url };
  };
  const take = (w, results, kind, n = 3) => {
    for (const o of results.slice(0, n)) {
      if (!o.url || isSelf({ title: o.title })) continue;
      const rec = record(o, kind);
      if (!rec) continue;
      w.found = true;
      out.push({ w, rec });
    }
  };
  const open = () => windows.filter(w => !w.found);
  // only SerpApi left for the web: its few monthly searches go first to Google Scholar
  const serpOnly = WEB.provider() === 'SerpApi (Google)';

  // 1. Google (the web): the passages chosen by the AI, so the few daily searches go to the sentences most likely copied
  if (WEB.enabled()) {
    const list = await pickForWeb(open(), serpOnly ? Math.min(WEB_PHRASES, 4) : WEB_PHRASES, stats);
    if (list.length) update(`Searching ${list.length} passages on the web`);
    await pool(list, 2, async w => {
      if (late()) return;
      stats.webSearches++;
      const r = await WEB.phraseSearch(w.phrase, 5, '', { purpose: 'similarity' });
      if (!r.ok) { if (r.error !== 'skipped') stats.searchErrors++; return; }
      take(w, r.results, 'web');
    });
  }

  // 2. Google Scholar: through SerpApi, else read directly (Google may answer with a CAPTCHA: then no more this report)
  const viaSerp = S.scholarEnabled(), direct = !viaSerp && S.scholarDirectEnabled();
  if ((viaSerp || direct) && SCHOLAR_PHRASES) {
    const list = spread(open(), SCHOLAR_PHRASES);
    if (list.length) update(`Searching ${list.length} passages in Google Scholar`);
    let blocked = false;
    await pool(list, 2, async w => {
      if (late() || blocked) return;
      stats.scholarSearches = (stats.scholarSearches || 0) + 1;
      let results = [];
      if (viaSerp) {
        const r = await S.serpSearch('google_scholar', `"${w.phrase}"`, 5, { private: true }).catch(e => ({ ok: false, error: e.message }));
        if (!r.ok) { stats.searchErrors++; if ([401, 403, 429].includes(r.status)) blocked = true; return; }
        results = (r.data?.organic_results || []).map(o => ({ url: o.link || o.resources?.[0]?.link, title: o.title }));
      } else {
        const r = await S.scholarDirect(`"${w.phrase}"`).catch(e => ({ ok: false, error: e.message }));
        if (r.blocked) { blocked = true; stats.scholarBlocked = true; return; }
        if (!r.ok) { stats.searchErrors++; return; }
        results = (r.results || []).map(o => ({ url: o.link || o.resources?.[0]?.link, title: o.title }));
      }
      take(w, results.filter(o => o.url), 'scholar');
    });
  }

  // 3. ResearchGate, through the web search (site:researchgate.net), for the passages still not found
  if (WEB.enabled() && RG_PHRASES) {
    const list = await pickForWeb(open(), serpOnly ? Math.min(RG_PHRASES, 2) : RG_PHRASES, stats);
    if (list.length) update(`Searching ${list.length} passages in ResearchGate`);
    await pool(list, 2, async w => {
      if (late()) return;
      stats.rgSearches = (stats.rgSearches || 0) + 1;
      const r = await WEB.phraseSearch(w.phrase, 5, 'site:researchgate.net', { purpose: 'similarity' });
      if (!r.ok) { if (r.error !== 'skipped') stats.searchErrors++; return; }
      take(w, r.results.filter(o => onResearchGate(o.url)), 'web');
    });
  }
  return out;
}

// ------------------------------------------------------------------ the services behind the report are not named

/** "Found via" of a source, as the editor sees it: the kind of source, never the search service or database behind it */
function viaLabel(v) {
  const s = String(v || '');
  if (!s) return s;
  if (/PJPS repository/i.test(s)) return 'PJPS text repository';
  if (/Earlier PJPS submissions|Full-text similarity service/i.test(s)) return s;
  if (/the cited work/i.test(s)) return 'Bibliographic record of the cited work';
  if (/same subject/i.test(s)) return 'Open-access literature (same subject)';
  // the editor asked to see Google, Google Scholar and ResearchGate among the internet sources (3 Dec 2026)
  if (/^ResearchGate$/.test(s)) return 'Internet (ResearchGate)';
  if (/^Google Scholar$/.test(s)) return 'Google Scholar';
  if (/^Web \((?:SerpApi \(Google\)|Google Programmable Search)\)/.test(s)) return 'Internet (Google)';
  if (/^(?:Web\b|Wikipedia)/i.test(s)) return 'Internet';
  if (/OpenAlex|publisher/i.test(s)) return 'Publisher full texts';
  if (/^DOAJ/i.test(s)) return 'Open-access journals';
  if (/^CORE\b/.test(s)) return 'Repositories and theses';
  return 'Published literature';
}
const SERVICE_TEXT = [
  [/Europe PMC \(open-access full texts and all PubMed abstracts\)/g, 'Open-access literature and biomedical abstracts'],
  [/Open-access literature and all PubMed abstracts \(Europe PMC\)/g, 'Open-access literature and biomedical abstracts'],
  [/;? ?stopped: the daily OpenAlex search budget is used up - add funds at openalex\.org\/pricing/g, '; stopped: the daily search allowance was used up'],
  [/OpenAlex index of publisher full texts/g, 'Publisher full texts'],
  [/publisher full texts indexed by OpenAlex/g, 'publisher full texts'],
  [/The web \((?:Brave Search|SerpApi \(Google\)|Google Programmable Search), /g, 'Web pages ('],
  [/the open web \((?:Brave Search|SerpApi \(Google\)|Google Programmable Search)\)/g, 'the open web'],
  [/The wider web: not searched \(no web search key: SerpApi, Brave Search or Google Programmable Search\)/g, 'The wider web: not searched'],
  [/The web: not searched \(no web search key: SerpApi, Brave Search or Google Programmable Search\)/g, 'The wider web: not searched'],
  [/not the open web \(add a web search key: SerpApi, Brave Search or Google Programmable Search\)/g, 'not the wider web'],
  [/^Wikipedia \((\d+) passage searches\)$/g, 'Encyclopedia articles ($1 passage searches)'],
  [/Wikipedia \((\d+) passage searches at most\)/g, 'encyclopedia articles ($1 passage searches at most)'],
  [/ \(Crossref, Open Library, Google Books\)/g, ''],
  [/([Rr])egional open-access journals \(DOAJ\) and repositories and theses \(CORE\)/g, '$1egional open-access journals, repositories and theses'],
  [/\b(?:Europe PMC|OpenAlex|Crossref|Open Library|Google Books|Semantic Scholar|SerpApi|Brave Search|Google Programmable Search)\b/g, 'the literature index'],
  [/\bPubMed\b/g, 'biomedical']
];
const plainText = t => SERVICE_TEXT.reduce((s, [re, by]) => s.replace(re, by), String(t || ''));

/**
 * A similarity report without the names of the search services and databases behind it (the editor sees kinds of
 * source: internet, publications, publisher full texts, the PJPS repository). Applied to new reports and, on reading,
 * to reports saved before. Returns the same object.
 */
function hideServiceNames(pl) {
  if (!pl || pl.kind !== 'plagiarism') return pl;
  for (const list of [pl.sources, pl.alsoMatched]) for (const s of list || []) if (s && s.via) s.via = viaLabel(s.via);
  if (Array.isArray(pl.checked?.databases)) pl.checked.databases = pl.checked.databases.map(plainText);
  if (pl.coverage) pl.coverage = plainText(pl.coverage);
  if (pl.method) pl.method = plainText(pl.method);
  return pl;
}

/**
 * The report with the editor's filters, recomputed for display or export (shared with the view): sources excluded, a
 * higher minimum match length (Turnitin), sections left out of the comparison (iThenticate's "exclude abstract /
 * methods") and sources under a percentage left out (Turnitin's "exclude sources under x %")
 */
async function applySettings(pl, { excluded = [], minWords = null, excludeSections = [], minPercent = 0, minSourceWords = 0, includeQuotes = false } = {}) {
  await shared();
  if (!pl || pl.error || (pl.version || 0) < 3) return pl;
  const text = (pl.document || []).map(d => d.t).join('');
  const all = [...(pl.sources || []), ...(pl.alsoMatched || [])].map(x => ({ ...x, excluded: undefined, small: undefined }));
  const floor = pl.floor || MIN_MATCH; // the shortest match the report kept
  const min = Math.max(floor, Math.min(200, parseInt(minWords, 10) || floor));
  const minSrc = Math.max(0, Math.min(500, parseInt(minSourceWords, 10) || 0));
  const keys = new Set(all.map(x => x.key));
  const ex = [...new Set([].concat(excluded || []))].filter(k => keys.has(k));
  const tokens = SIM.tokenize(text);
  const secKeys = new Set(SIM.sectionsOf(text, tokens, pl.summary.words).map(s => s.key));
  const exSec = [...new Set([].concat(excludeSections || []))].filter(k => secKeys.has(k) && k !== 'body');
  const minPct = Math.max(0, Math.min(10, Number(minPercent) || 0));
  const inclQ = !!includeQuotes && !!pl.quoted?.length;
  const view = SIM.recompute(all, text, { tokens, total: pl.summary.words, excluded: ex, minWords: min, excludeSections: exSec, minPercent: minPct, minSourceWords: minSrc, quoted: pl.quoted || [], includeQuotes: inclQ });
  const qWords = (pl.quoted || []).reduce((a, [p, q]) => a + q - p, 0);
  const { sources: _s, smallSources: _p, sections: _c, ...filters } = pl.filters || {};
  return { ...pl, summary: view.summary, sources: view.sources, alsoMatched: view.alsoMatched, document: view.document, sections: view.sections, groups: view.groups,
    settings: { excluded: ex, minWords: min, excludeSections: exSec, minPercent: minPct, minSourceWords: minSrc, includeQuotes: inclQ },
    filters: { ...filters, smallMatches: min > floor ? `excluded (fewer than ${min} words)` : pl.floor ? `not excluded (Turnitin's default; the shortest match counted is ${floor} words)` : `excluded (fewer than ${min} words)`,
      ...(secKeys.has('references') ? { bibliography: exSec.includes('references') ? 'excluded by the editor' : 'included (the reference list is compared)' } : {}), ...(pl.quoted ? { quotes: `${inclQ ? 'included' : 'excluded'} (${qWords} quoted words)` } : {}),
      ...(ex.length ? { sources: `${ex.length} source(s) excluded by the editor` } : {}),
      ...(minPct || minSrc ? { smallSources: `sources under ${[minPct ? `${minPct}%` : '', minSrc ? `${minSrc} words` : ''].filter(Boolean).join(' or ')} excluded` } : {}),
      ...(exSec.length ? { sections: `excluded from the comparison: ${view.sections.filter(x => x.excluded).map(x => x.label).join(', ')}` } : {}) } };
}

/** The primary sources (then the sources whose words all went to larger ones) as CSV, for the editorial file */
function toCsv(pl) {
  const F = require('../format');
  const row = x => [x.no ?? '', x.no ? x.percent : 0, x.words ?? 0, x.matchedWords ?? '', String(x.title || '').replace(/<[^>]+>/g, ''), x.type === 'submission' ? 'Submitted work' : 'Internet source / publication',
    x.journal || '', x.year || '', x.doi || '', x.url || '', x.via || '', x.compared || '', x.no ? '' : x.excluded ? 'excluded by the editor' : x.small ? 'under the small-source filter' : 'all words credited to larger sources'];
  return F.toCsv(['No.', 'Similarity %', 'Words credited', 'Words matched', 'Source', 'Type', 'Journal / site', 'Year', 'DOI', 'Link', 'Found via', 'Compared', 'Not counted because'],
    [...(pl.sources || []), ...(pl.alsoMatched || [])].map(row));
}

module.exports = {
  hideServiceNames, checkPlagiarism, earlierSubmissions, internetSearch, pickForWeb, viaLabel, externalSources, externalPlan, referenceEntries, citesWork, citedWork, applySettings, toCsv, prepare, overlap, match, rewordedSentences, PARA, finishRuns, citeSpans, searchWindows, shared };
