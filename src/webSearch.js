// webSearch.js - exact-phrase web search for the similarity report (Turnitin's "Internet sources"). Uses the first
// provider configured: Brave Search API (BRAVE_API_KEY, Search plan: USD 5 per 1,000 searches, USD 5 free credit a
// month), Google Programmable Search (GOOGLE_CSE_KEY + GOOGLE_CSE_CX; 100 searches a day free) or SerpApi (Google
// results; SERPAPI_KEY). SerpApi comes last: its searches are few (250 a month on the free plan) and kept for Google Scholar. Only the phrase is
// sent, never the manuscript, and it is cached only under a hash with the links found (http.js "private").
const cfg = require('./config');
const { getJson } = require('./http');
const S = require('./sources');

// what is kept in the cache of a phrase search: the links and titles found, nothing of the query
const keepLinks = (list, url, title, snippet) => d => ({ results: (list(d) || []).slice(0, 10).map(o => ({ url: o[url] || null, title: o[title] || null, snippet: String(o[snippet] || '').replace(/<[^>]+>/g, '').slice(0, 300) })) });

// a refused key (expired subscription, credit used up) is left off for a day and the next provider is used
let braveDeadUntil = 0;
const braveOn = () => !!cfg.BRAVE_API_KEY && braveDeadUntil <= Date.now();
// Google's free 100 searches a day: once used up (or the key refused) Google is left off until its allowance comes back
// (midnight US Pacific time, 08:00 UTC), and the report says the web was not searched
let googleDeadUntil = 0, googleWhy = '', googleLast = null; // googleLast: the last answer from Google, for Admin > Service health
const googleOn = () => !!(cfg.GOOGLE_CSE_KEY && cfg.GOOGLE_CSE_CX) && googleDeadUntil <= Date.now();
const nextGoogleDay = () => { const d = new Date(); d.setUTCHours(8, 0, 0, 0); if (d.getTime() <= Date.now()) d.setUTCDate(d.getUTCDate() + 1); return d.getTime(); };
const googleUsedUp = () => !!(cfg.GOOGLE_CSE_KEY && cfg.GOOGLE_CSE_CX) && googleDeadUntil > Date.now();
const provider = () => (braveOn() ? 'Brave Search' : googleOn() ? 'Google Programmable Search' : S.scholarEnabled() ? 'SerpApi (Google)' : null);
const enabled = () => !!provider();

/** Results for an exact phrase: { ok, results: [{ url, title }], error? } */
// extra: search operators after the phrase ("filetype:pdf")
// quoted: false searches the words, not the exact phrase (a last, looser search)
/**
 * Google's 100 free searches a day, counted in the database so every server copy (Vercel runs several) sees the same
 * count; the last GOOGLE_CSE_RESERVE of them (52: two reports) are kept for the Similarity Report, so Module 1's
 * reference searches and the Galley Proof Checklist cannot use up the day before a report runs (16 Dec 2026: the
 * reference searches used the whole allowance). -> true when this search may go (it is counted).
 */
const googleDay = () => `google-cse:${new Date(Date.now() - 8 * 3600000).toISOString().slice(0, 10)}`;
const googleLimit = () => Math.max(1, parseInt(process.env.GOOGLE_CSE_DAILY || 100, 10) || 100);
const googleReserve = () => Math.min(googleLimit(), Math.max(0, parseInt(process.env.GOOGLE_CSE_RESERVE ?? 52, 10) || 0));
async function googleTake(purpose) {
  const cap = purpose === 'similarity' ? googleLimit() : googleLimit() - googleReserve();
  if (cap <= 0) return false;
  try {
    const row = await require('./db').one("INSERT INTO meta(key, value) VALUES($1, '1') ON CONFLICT(key) DO UPDATE SET value = (CAST(meta.value AS INTEGER) + 1)::text WHERE CAST(meta.value AS INTEGER) < $2 RETURNING value", [googleDay(), cap]);
    return !!row;
  } catch (e) { return true; } // no database to count in: the search goes
}
const googleUsed = async () => { try { return parseInt(await require('./db').getMeta(googleDay()), 10) || 0; } catch (e) { return null; } };

// purpose: 'similarity' (the Similarity Report, which may use the reserved searches) or 'other'
async function phraseSearch(phrase, n = 5, extra = '', { quoted = true, purpose = 'other' } = {}) {
  const p = String(phrase).replace(/"/g, '');
  const q = `${quoted ? `"${p}"` : p}${extra ? ` ${extra}` : ''}`;
  if (provider() === 'SerpApi (Google)') {
    const r = await S.serpSearch('google', q, n, { private: true }).catch(e => ({ ok: false, error: e.message }));
    if (r.skipped) return { ok: false, error: 'skipped' };
    return r.ok ? { ok: true, results: (r.data?.organic_results || []).map(o => ({ url: o.link, title: o.title })) } : { ok: false, error: r.error };
  }
  // a fresh answer comes back as the provider sent it, a cached one as keepLinks kept it: both read the same way (fresh
  // answers were read as empty before 6 Nov 2026, so a passage was only found when it was searched a second time)
  const linksOf = (r, keep) => (Array.isArray(r.data?.results) ? r.data.results : keep(r.data).results);
  if (braveOn()) {
    const keep = keepLinks(d => d?.web?.results, 'url', 'title', 'description');
    const r = await getJson(`https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(q)}&count=${n}`, { headers: { 'X-Subscription-Token': cfg.BRAVE_API_KEY, Accept: 'application/json' }, ttl: 30 * 86400, timeout: 20000, retries: 1, private: keep });
    if ([401, 402, 403].includes(r.status) || (r.status === 429 && /quota|plan|credit/i.test(r.text || ''))) {
      braveDeadUntil = Date.now() + 86400000;
      console.warn(`Brave Search: the key was refused (HTTP ${r.status}); left off for 24 h`);
      return provider() ? phraseSearch(phrase, n, extra, { quoted, purpose }) : { ok: false, error: 'skipped' };
    }
    return r.ok ? { ok: true, results: linksOf(r, keep) } : { ok: false, error: r.error || `HTTP ${r.status}` };
  }
  if (googleOn()) {
    const keep = keepLinks(d => d?.items, 'link', 'title', 'snippet');
    const url = `https://www.googleapis.com/customsearch/v1?key=${encodeURIComponent(cfg.GOOGLE_CSE_KEY)}&cx=${encodeURIComponent(cfg.GOOGLE_CSE_CX)}&num=${Math.min(10, n)}&q=${encodeURIComponent(q)}`;
    // a search answered before (cached 30 days) costs nothing; a new one needs a place in the day's allowance
    const cached = await require('./http').cacheGet(`p:${require('crypto').createHash('sha256').update(url).digest('hex')}`).catch(() => null);
    if (!cached && !(await googleTake(purpose))) {
      if (purpose === 'similarity') { googleDeadUntil = nextGoogleDay(); googleWhy = 'quota'; }
      return { ok: false, error: 'skipped' };
    }
    // (no retry: a refused search would cost a second one)
    const r = await getJson(url, { ttl: 30 * 86400, timeout: 20000, retries: 0, private: keep });
    // 429 / "dailyLimitExceeded": the day's 100 searches are used; 400 "API key not valid" / 403: the key is refused
    if (r.status === 429 || (r.status === 403 && /limit|quota/i.test(r.text || '')) || ((r.status === 400 || r.status === 403) && /key|forbidden|disabled|permission/i.test(r.text || ''))) {
      googleDeadUntil = r.status === 429 || /limit|quota/i.test(r.text || '') ? nextGoogleDay() : Date.now() + 86400000;
      googleWhy = r.status === 429 || /limit|quota/i.test(r.text || '') ? 'quota' : 'refused';
      // every server copy stops too: the day's count is set to the limit
      if (googleWhy === 'quota') require('./db').setMeta(googleDay(), googleLimit()).catch(() => {});
      googleLast = { ok: false, at: new Date().toISOString(), status: r.status, message: googleMessage(r) };
      console.warn(`Google Programmable Search: HTTP ${r.status} (${r.status === 429 ? 'daily allowance used' : 'key refused'}); left off until ${new Date(googleDeadUntil).toISOString()}`);
      return provider() ? phraseSearch(phrase, n, extra, { quoted, purpose }) : { ok: false, error: 'skipped' };
    }
    googleLast = r.ok ? { ok: true, at: new Date().toISOString(), status: r.status } : { ok: false, at: new Date().toISOString(), status: r.status, message: googleMessage(r) };
    return r.ok ? { ok: true, results: linksOf(r, keep) } : { ok: false, error: r.error || `HTTP ${r.status}` };
  }
  return { ok: false, error: 'no web search provider configured' };
}

/** Google's own words when it refuses a search ("This project does not have the access to Custom Search JSON API") */
function googleMessage(r) {
  try { return JSON.parse(r.text || '{}').error?.message || r.error || `HTTP ${r.status}`; } catch (e) { return String(r.text || r.error || `HTTP ${r.status}`).slice(0, 300); }
}

/** What the web search can do now (Admin > Service health); test: true makes one real search (one of Google's 100 a day) */
async function status({ test = false } = {}) {
  const out = { googleKey: !!cfg.GOOGLE_CSE_KEY, googleCx: !!cfg.GOOGLE_CSE_CX, brave: !!cfg.BRAVE_API_KEY, provider: provider(),
    usedToday: await googleUsed(), dailyLimit: googleLimit(), reserved: googleReserve(),
    googleOffUntil: googleDeadUntil > Date.now() ? new Date(googleDeadUntil).toISOString() : null, googleWhy: googleDeadUntil > Date.now() ? googleWhy : null, last: googleLast };
  if (test && out.googleKey && out.googleCx) {
    await googleTake('similarity');
    const getRaw = require('./http').getJson;
    const r = await getRaw(`https://www.googleapis.com/customsearch/v1?key=${encodeURIComponent(cfg.GOOGLE_CSE_KEY)}&cx=${encodeURIComponent(cfg.GOOGLE_CSE_CX)}&num=3&q=${encodeURIComponent('"pharmaceutical sciences"')}`, { ttl: 0, timeout: 20000, retries: 0 });
    out.test = r.ok ? { ok: true, results: (r.data?.items || []).length, total: r.data?.searchInformation?.totalResults || null } : { ok: false, status: r.status, message: googleMessage(r) };
    if (r.ok) { googleDeadUntil = 0; googleLast = { ok: true, at: new Date().toISOString(), status: r.status }; } else googleLast = { ok: false, at: new Date().toISOString(), status: r.status, message: out.test.message };
  }
  return out;
}

module.exports = { phraseSearch, enabled, provider, googleUsedUp, status, googleWhy: () => (googleDeadUntil > Date.now() ? googleWhy : '') };
