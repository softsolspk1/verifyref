// http.js - polite HTTP client: timeouts, retry on 429/5xx, per-host concurrency, PostgreSQL cache, offline detection
const db = require('./db');
const cfg = require('./config');
const { CONTACT_EMAIL } = cfg;

const USER_AGENT = `PJPSReferenceChecker/2.0 (Softsols Pakistan; mailto:${CONTACT_EMAIL})`;

// Per-host concurrency limits (public APIs ask for politeness)
const HOST_LIMITS = {
  'api.crossref.org': 5,
  'api.openalex.org': 8,
  // NCBI allows 3 requests a second without an API key, 10 with one (NCBI_API_KEY, free at ncbi.nlm.nih.gov/account)
  'eutils.ncbi.nlm.nih.gov': cfg.NCBI_API_KEY ? 8 : 2,
  'www.ebi.ac.uk': 8,
  'api.semanticscholar.org': 1,
  'export.arxiv.org': 1,
  'dblp.org': 2,
  'openlibrary.org': 2,
  'www.googleapis.com': 1,
  'api.ies.ed.gov': 2,
  'api.datacite.org': 3,
  'doi.org': 5,
  'doaj.org': 2,
  'pub.orcid.org': 3,
  'query.wikidata.org': 2,
  'portal.issn.org': 2,
  'archive.org': 2,
  'pubchem.ncbi.nlm.nih.gov': 4,
  'clinicaltrials.gov': 4,
  'serpapi.com': 2
};
const DEFAULT_LIMIT = 4;

// Two lanes per host. The similarity search and the other text modules of a Full Screening send hundreds of requests
// (inBackground); the reference lookups of Module 1, which the report waits for, used to queue behind them at Europe
// PMC and PubMed (45 references: 49 s alone, 380 s next to the similarity search). Background requests may hold only
// part of a host's slots, and a freed slot goes to a waiting reference lookup first.
const { AsyncLocalStorage } = require('async_hooks');
const lane = new AsyncLocalStorage();
/** Run fn with every request it makes (and those of the promises it starts) in the background lane */
const inBackground = fn => lane.run('background', fn);
const hosts = new Map();
const hostState = host => {
  let s = hosts.get(host);
  if (!s) {
    const limit = HOST_LIMITS[host] || DEFAULT_LIMIT;
    // one slot is kept for the foreground (with 1 slot there is none to keep; the foreground still goes first)
    s = { limit, lowMax: Math.max(1, limit - 1), active: 0, activeLow: 0, high: [], low: [] };
    hosts.set(host, s);
  }
  return s;
};
const canRun = (s, low) => s.active < s.limit && (!low || s.activeLow < s.lowMax);
const start = (s, low) => { s.active++; if (low) s.activeLow++; };

function acquire(host, low = false) {
  const s = hostState(host);
  if (canRun(s, low) && !(low ? s.low.length || s.high.length : s.high.length)) { start(s, low); return Promise.resolve(); }
  return new Promise(resolve => (low ? s.low : s.high).push(resolve));
}

function release(host, low = false) {
  const s = hostState(host);
  s.active = Math.max(0, s.active - 1);
  if (low) s.activeLow = Math.max(0, s.activeLow - 1);
  while (s.high.length && canRun(s, false)) { start(s, false); s.high.shift()(); }
  while (s.low.length && canRun(s, true)) { start(s, true); s.low.shift()(); }
}

const sleep = ms => new Promise(r => setTimeout(r, ms));
// diagnostics (timing a first run): PJPS_HTTP_NOCACHE=1 answers every request from the network, still storing the answers
const NO_CACHE_READ = /^(1|true|yes)$/i.test(process.env.PJPS_HTTP_NOCACHE || '');

// ---- Connectivity. The desktop edition works offline: once the network is unreachable, requests are answered from
// the cache (or fail immediately) instead of waiting for timeouts and retries; a probe re-checks every 30 s.
const NETWORK_ERRORS = /ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ENETUNREACH|EHOSTUNREACH|ENETDOWN|ECONNRESET|fetch failed|network/i;
let online = true;
let lastProbe = 0;
const listeners = [];
function setOnline(v) {
  if (v === online) return;
  online = v;
  for (const fn of listeners) { try { fn(v); } catch (e) { /* ignore */ } }
}
const isOnline = () => online;
const onConnectivity = fn => listeners.push(fn);
/** Actively test connectivity (cheap request to a highly available host) */
// Testing aid: SIMULATE_OFFLINE=1 makes the desktop behave as if the network were down
const simulatedOffline = () => cfg.DESKTOP && process.env.SIMULATE_OFFLINE === '1';

async function probe() {
  lastProbe = Date.now();
  if (simulatedOffline()) { setOnline(false); return false; }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    await fetch('https://api.crossref.org/', { method: 'HEAD', signal: controller.signal });
    setOnline(true);
  } catch (e) {
    setOnline(false);
  } finally { clearTimeout(timer); }
  return online;
}

// Hosts that rate-limited us: hostname -> time until which they are not called
const cooldown = new Map();
// Time until which the OpenAlex API key is left off (its daily budget is spent), and the URL without it
let openalexKeyOut = 0;
// OpenAlex charges per request (USD 0.001 a search): the key has a daily budget, requests without it share USD 0.10 a day
// per network address. What is left (from its response headers), and the time until which no budget is left at all
let openalexLeftUsd = null, openalexOut = 0;
/** { leftUsd (null = not known yet), out: true while no OpenAlex request can be paid } */
const openalexBudget = () => ({ leftUsd: openalexLeftUsd, out: openalexOut > Date.now() });
const withoutKey = url => url.replace(/([?&])api_key=[^&]*&?/, '$1').replace(/[?&]$/, '');

// Two-tier cache: in-process LRU in front of the PostgreSQL cache table
const MEM_MAX = 5000;
const mem = new Map();
function memGet(key) {
  const hit = mem.get(key);
  if (!hit) return null;
  if (hit.expires < Date.now()) { mem.delete(key); return null; }
  mem.delete(key); mem.set(key, hit); // refresh LRU position
  return hit.value;
}
function memSet(key, value, expires) {
  mem.set(key, { value, expires });
  if (mem.size > MEM_MAX) mem.delete(mem.keys().next().value);
}

// With Cloudflare R2 a response of CACHE_R2_MIN bytes or more is kept on R2 (gzipped) and the row holds only
// { "__r2": "<object key>" }; smaller ones stay in the row, where they are read fastest. Without R2 (desktop) every
// response stays in the row.
const zlib = require('zlib');
const CACHE_R2_MIN = 2048;
const r2 = () => require('./uploads');
const cacheObjectKey = key => { const h = require('crypto').createHash('sha256').update(key).digest('hex'); return `cache/${h.slice(0, 2)}/${h}.json.gz`; };

async function cacheGet(key) {
  const m = memGet(key);
  if (m) return m;
  try {
    const row = await db.one('SELECT value, expires_at FROM cache WHERE key = $1', [key]);
    if (row && Number(row.expires_at) > Date.now()) {
      const value = row.value?.__r2 ? JSON.parse(zlib.gunzipSync(await r2().getObject(row.value.__r2)).toString('utf8')) : row.value;
      memSet(key, value, Number(row.expires_at));
      return value;
    }
  } catch (e) { /* cache is best-effort: a missing R2 object is a cache miss */ }
  return null;
}
function cacheSet(key, value, expires) {
  memSet(key, value, expires);
  const json = JSON.stringify(value);
  const save = v => db.query('INSERT INTO cache(key, value, expires_at) VALUES($1, $2, $3) ON CONFLICT(key) DO UPDATE SET value = EXCLUDED.value, expires_at = EXCLUDED.expires_at', [key, v, expires]);
  if (json.length >= CACHE_R2_MIN && r2().enabled()) {
    const objectKey = cacheObjectKey(key);
    r2().putObject(objectKey, zlib.gzipSync(json), 'application/gzip').then(() => save(JSON.stringify({ __r2: objectKey }))).catch(() => save(json).catch(() => {}));
  } else save(json).catch(() => {});
}

/** Expired rows go, with their R2 objects */
async function purgeCache({ budgetMs = 30000 } = {}) {
  const now = Date.now(), until = now + budgetMs;
  if (r2().enabled()) {
    // the R2 objects of expired rows are deleted 16 at a time, then their rows; the rows without an R2 object go at
    // once. (One object at a time, the run ended before any row was deleted and expired rows piled up for days.)
    while (Date.now() < until) {
      const gone = await db.all("SELECT key, value->>'__r2' AS k FROM cache WHERE expires_at < $1 AND value ? '__r2' LIMIT 500", [now]);
      if (!gone.length) break;
      let next = 0;
      await Promise.all(Array.from({ length: 16 }, async () => { while (next < gone.length) await r2().deleteObject(gone[next++].k).catch(() => {}); }));
      await db.query('DELETE FROM cache WHERE key = ANY($1::text[])', [gone.map(g => g.key)]);
    }
    await db.query("DELETE FROM cache WHERE expires_at < $1 AND NOT (value ? '__r2')", [now]);
    return;
  }
  await db.query('DELETE FROM cache WHERE expires_at < $1', [now]);
}

/**
 * Fetch a URL. Returns { ok, status, data, text, error, url }.
 * options: { json=true, headers, method, timeout, ttl (seconds, 0 = no cache), retries, body, redirect, private }
 * private: the URL carries words of an unpublished manuscript (similarity phrase searches). The response is cached
 * under a SHA-256 of the URL, never the URL itself, and only what private(data) keeps of it (the public records
 * found), so neither the cache table nor R2 holds any manuscript text. private: true without a function: not cached.
 */
async function request(url, options = {}) {
  const {
    json = true,
    headers = {},
    method = 'GET',
    timeout = 15000,
    ttl = 7 * 24 * 3600,
    retries = 2,
    body,
    redirect = 'follow',
    private: privateKeep = null
  } = options;

  const keep = typeof privateKeep === 'function' ? privateKeep : null;
  const cacheKey = method !== 'GET' || ttl <= 0 || (privateKeep && !keep) ? null
    : keep ? `p:${require('crypto').createHash('sha256').update(url).digest('hex')}` : `${json ? 'j' : 't'}:${url}`;
  if (cacheKey && !NO_CACHE_READ) {
    const cached = await cacheGet(cacheKey);
    if (cached) return cached;
  }

  if (simulatedOffline()) { setOnline(false); return { ok: false, status: 0, error: 'offline', offline: true }; }
  // every NCBI E-utilities call carries the API key when there is one (the cache key stays the URL without it)
  if (cfg.NCBI_API_KEY && /^https:\/\/eutils\.ncbi\.nlm\.nih\.gov\//.test(url) && !/[?&]api_key=/.test(url)) url = `${url}${url.includes('?') ? '&' : '?'}api_key=${encodeURIComponent(cfg.NCBI_API_KEY)}`;
  if (cfg.DESKTOP && !online) {
    if (Date.now() - lastProbe < 30000 || !(await probe())) return { ok: false, status: 0, error: 'offline', offline: true };
  }

  // an address that is not a valid URL (a reference's "https://Cnki:Sun:..." identifier) fails this lookup only; it used
  // to throw "Invalid URL" and stop the whole screening
  let host;
  try { host = new URL(url).hostname; } catch (e) { return { ok: false, status: 0, error: 'Invalid URL', invalidUrl: true }; }
  // OpenAlex with our key once its daily budget is spent: the free shared allowance still answers, so the key is left off
  // until the budget resets (midnight UTC) instead of failing every lookup of Modules 1, 3, 4 and the similarity report
  if (host === 'api.openalex.org' && openalexKeyOut > Date.now() && /[?&]api_key=/.test(url)) return request(withoutKey(url), options);
  // neither the key nor the free allowance has budget left: answered at once instead of a refused request per lookup
  if (host === 'api.openalex.org' && openalexOut > Date.now()) return { ok: false, status: 429, error: 'OpenAlex daily budget spent', budget: true };
  // A host that keeps answering "too many requests" is skipped for a while instead of retried for every lookup
  const cool = cooldown.get(host);
  if (cool && cool > Date.now()) return { ok: false, status: 429, error: 'rate-limited (cooling down)' };
  let attempt = 0;
  let result;
  const low = lane.getStore() === 'background';
  while (true) {
    await acquire(host, low);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
      const res = await fetch(url, {
        method,
        body,
        redirect,
        signal: controller.signal,
        headers: {
          'User-Agent': USER_AGENT,
          Accept: json ? 'application/json' : '*/*',
          ...headers
        }
      });
      const text = method === 'HEAD' ? '' : await res.text();
      result = { ok: res.ok, status: res.status, url: res.url, headers: Object.fromEntries(res.headers) };
      if (!online) setOnline(true);
      if (json && res.ok) {
        try { result.data = JSON.parse(text); } catch (e) { result.ok = false; result.error = 'Invalid JSON'; }
      } else {
        result.text = text;
      }
    } catch (err) {
      const detail = `${err.message} ${err.cause?.code || ''} ${err.cause?.message || ''}`;
      result = { ok: false, status: 0, error: err.name === 'AbortError' ? 'timeout' : err.message };
      if (cfg.DESKTOP && err.name !== 'AbortError' && NETWORK_ERRORS.test(detail) && !(await probe())) {
        return { ok: false, status: 0, error: 'offline', offline: true };
      }
    } finally {
      clearTimeout(timer);
      release(host, low);
    }

    // the key's daily budget is spent ("Insufficient budget"): not a rate limit to wait out, so no retries and no cooldown
    // of the host - the same request goes again without the key
    if (result.status === 429 && host === 'api.openalex.org' && /[?&]api_key=/.test(url) && /budget/i.test(result.text || '')) {
      const after = parseInt(result.headers?.['retry-after'] || '0', 10);
      openalexKeyOut = Date.now() + Math.min(Math.max(after, 600), 86400) * 1000;
      console.warn(`OpenAlex: the API key's daily budget is spent; using the free allowance for ${Math.round(Math.min(Math.max(after, 600), 86400) / 3600)} h`);
      return request(withoutKey(url), options);
    }
    // the key itself is refused (expired, cancelled or mistyped): the free allowance answers without it, so the key is
    // left off for a day instead of every OpenAlex lookup failing until someone removes it from the settings
    if ((result.status === 401 || result.status === 403) && host === 'api.openalex.org' && /[?&]api_key=/.test(url)) {
      openalexKeyOut = Date.now() + 86400000;
      console.warn(`OpenAlex: the API key was refused (HTTP ${result.status}); using the free allowance without it for 24 h`);
      return request(withoutKey(url), options);
    }
    if (host === 'api.openalex.org') {
      const left = parseFloat(result.headers?.['x-ratelimit-remaining-usd']);
      if (Number.isFinite(left)) openalexLeftUsd = left;
      // the free allowance is spent too: no OpenAlex request until it resets (the callers go on without OpenAlex)
      if (result.status === 429 && /budget/i.test(result.text || '')) {
        const after = parseInt(result.headers?.['retry-after'] || '0', 10);
        openalexOut = Date.now() + Math.min(Math.max(after, 600), 86400) * 1000;
        openalexLeftUsd = 0;
        console.warn(`OpenAlex: no daily budget left (key and free allowance); not asked for ${Math.round(Math.min(Math.max(after, 600), 86400) / 3600)} h`);
        return { ...result, ok: false, error: 'OpenAlex daily budget spent', budget: true };
      }
    }
    const retryable = result.status === 429 || result.status >= 500 || result.status === 0;
    if (!retryable || attempt >= retries) break;
    attempt++;
    const retryAfter = parseInt(result.headers?.['retry-after'] || '0', 10);
    await sleep(Math.min(retryAfter > 0 ? retryAfter * 1000 : 800 * 2 ** attempt, 8000));
  }

  if (result.status === 429) {
    const after = parseInt(result.headers?.['retry-after'] || '0', 10);
    cooldown.set(host, Date.now() + Math.min(Math.max(after * 1000, 3 * 60000), 15 * 60000));
  } else if (result.ok) cooldown.delete(host);

  // Cache successes and definitive "not found" answers, never transient errors
  if (cacheKey && keep && result.ok && json) {
    let data = null;
    try { data = keep(result.data); } catch (e) { data = null; }
    if (data) cacheSet(cacheKey, { ok: true, status: result.status, data }, Date.now() + ttl * 1000);
  } else if (cacheKey && !keep && (result.ok || result.status === 404)) {
    const stored = { ...result };
    delete stored.headers;
    if (!json && stored.text && stored.text.length > 500000) stored.text = stored.text.slice(0, 500000);
    cacheSet(cacheKey, stored, Date.now() + ttl * 1000);
  }
  return result;
}

const getJson = (url, opts) => request(url, { ...opts, json: true });
const getText = (url, opts) => request(url, { ...opts, json: false });

async function getBuffer(url, options = {}) {
  const { headers = {}, timeout = 60000 } = options;
  let host;
  try { host = new URL(url).hostname; } catch (e) { return { ok: false, status: 0, error: 'Invalid URL', invalidUrl: true }; }
  const low = lane.getStore() === 'background';
  await acquire(host, low);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko)',
        ...headers
      }
    });
    if (!res.ok) return { ok: false, status: res.status, error: `HTTP ${res.status}` };
    const ab = await res.arrayBuffer();
    return { ok: true, status: res.status, buffer: Buffer.from(ab) };
  } catch (err) {
    return { ok: false, status: 0, error: err.name === 'AbortError' ? 'timeout' : err.message };
  } finally {
    clearTimeout(timer);
    release(host, low);
  }
}

// Purge expired cache rows occasionally
setInterval(() => { purgeCache().catch(() => {}); }, 6 * 3600 * 1000).unref();

module.exports = { openalexBudget, request, inBackground, getJson, getText, getBuffer, USER_AGENT, sleep, isOnline, onConnectivity, probe, cacheGet, cacheSet, purgeCache, cacheObjectKey, CACHE_R2_MIN };
