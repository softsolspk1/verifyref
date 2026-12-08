// imageRefs.js - Module 5 image reference databases. Every figure panel of
//   pjps       published PJPS papers (PDFs from pjps.pk, found through the article pages' citation tags)
//   retracted  open-access papers retracted / corrected / given an expression of concern for image problems
//              (Retraction Watch reasons + Europe PMC; figures from PubMed Central)
//   pmc        open-access papers in pharmacy / pharmacology / medicinal plants from PubMed Central
//   reference  figures uploaded by the Super Admin (PJPS archive PDFs, known problem figures from other sources)
// is fingerprinted the same way as in the editor's browser (64-bit DCT hash, also of five 75% crop windows, chart data)
// and its thumbnail kept on Cloudflare R2. A new manuscript's panels are compared with all of them in every orientation
// (rotated, mirrored), as crops and as enlargements; each candidate is then verified pixel by pixel on the thumbnails.
const crypto = require('crypto');
const db = require('./db');
const R2 = require('./uploads');
const { USER_AGENT, getJson } = require('./http');
const { figuresOfFile, decodeImage, decodeAny } = require('./figureFiles');

const SOURCES = {
  pjps: { name: 'Published PJPS papers', short: 'PJPS published' },
  retracted: { name: 'Papers retracted, corrected or flagged in integrity audits for image problems (open access)', short: 'Retracted / flagged' },
  pmc: { name: 'PubMed Central open-access papers (pharmacy, pharmacology, medicinal plants; blots, histology, microscopy; the 19 PJPS subject areas)', short: 'PubMed Central' },
  publisher: { name: 'Open-access papers of the major publishers (MDPI, Elsevier, Springer Nature / BMC, Wiley, Frontiers, PLOS, Taylor & Francis, SAGE, OUP, CUP, Wolters Kluwer, ACS, Dove, Hindawi)', short: 'Publisher open access' },
  rsiid: { name: 'RSIID — pristine scientific figures (Recod.ai, CC-BY; includes BBBC microscopy)', short: 'RSIID' },
  biofors: { name: 'BioFors — biomedical figure panels with expert duplication annotations (ICCV 2021)', short: 'BioFors' },
  binder: { name: 'BINDER — bio-image near-duplicate examples (Harvard Dataverse, CC0)', short: 'BINDER' },
  reference: { name: 'Reference figures uploaded by the editorial office', short: 'Reference library' }
};
const PJPS = 'https://pjps.pk';
const MAX_FIGURE = 1600;     // longest side, as in the browser
const THUMB = 240;
const WHOLE = 6;             // max differing bits (of 64) for the whole panel
const WINDOW = 5;            // ... for a crop window (stricter: windows are smaller and match more easily by chance)
const VERIFY = 0.8;          // pixel correlation of the aligned thumbnails needed to report a match (Module 5: at least 80 % similar)

let engine = null, forensics = null;
async function lib() {
  if (!engine) { engine = await import('../public/js/images/engine.js'); forensics = await import('../public/js/images/forensics.js'); }
  return { E: engine, F: forensics };
}

// ------------------------------------------------------------------ hashing helpers

const popcnt = v => { v = v - ((v >>> 1) & 0x55555555); v = (v & 0x33333333) + ((v >>> 2) & 0x33333333); return (((v + (v >>> 4)) & 0x0F0F0F0F) * 0x01010101) >>> 24; };
const isHex = h => typeof h === 'string' && /^[0-9a-f]{16}$/.test(h);
const hi = h => parseInt(h.slice(0, 8), 16) >>> 0, lo = h => parseInt(h.slice(8, 16), 16) >>> 0;

// ------------------------------------------------------------------ chart data (shared with images.js)

function pearson(a, b) {
  const n = Math.min(a.length, b.length);
  if (n < 3) return 0;
  let ma = 0, mb = 0;
  for (let i = 0; i < n; i++) { ma += a[i]; mb += b[i]; }
  ma /= n; mb /= n;
  let sab = 0, saa = 0, sbb = 0;
  for (let i = 0; i < n; i++) { const x = a[i] - ma, y = b[i] - mb; sab += x * y; saa += x * x; sbb += y * y; }
  return saa && sbb ? sab / Math.sqrt(saa * sbb) : 0;
}
/**
 * Do two data series carry the same data? Correlation or null. Stricter than public/js/images/forensics.js compareSeries,
 * which compares the few charts of one manuscript: here one series meets about 50,000 bar series and 830,000 curves of
 * the image databases (and the earlier manuscripts), where chance agreement is common. Measured on random charts against
 * the index (Dec 2026): 4 bars matched something on nearly every chart even at 0.9995, 5 bars on 7 of 150, 6 bars on 25
 * of 150 at 0.995 (none at 0.9995), 7 bars on 2 of 150 at 0.995 (none at 0.998), 8 bars at 0.995 on about 1 in 200;
 * curves on 7 of 100 at 0.996 and 1 in 600 at 0.999 even when their steps agree, while a re-scaled copy of a curve reads
 * at about 0.9986: a curve therefore counts at 0.998 with its steps agreeing, and confirmChartHits then wants a second
 * curve of the same chart matching the same source chart, or 0.9995. Report 407 had 30 such chance "matches" with
 * retracted papers.
 */
function sameSeries(a, b) {
  if (a.kind !== b.kind) return null;
  if (a.kind === 'bars') {
    // bars whose heights differ by less than 30 px are read too coarsely to tell (index charts with 14 and 19 px between
    // their shortest and tallest bar matched random ones at 0.9998 and 0.99995)
    const range = v => Math.max(...v) - Math.min(...v);
    if (a.n !== b.n || a.n < 6 || a.spread < 0.12 || b.spread < 0.12 || range(a.v) < 30 || range(b.v) < 30) return null;
    const c = Math.max(pearson(a.v, b.v), pearson(a.v, [...b.v].reverse()));
    return c >= (a.n === 6 ? 0.9995 : a.n === 7 ? 0.999 : 0.998) ? c : null;
  }
  if ((a.wiggle || 0) < 0.06 || (b.wiggle || 0) < 0.06) return null;
  const c = pearson(a.v, b.v);
  if (c < 0.998) return null;
  // the same curve rises and falls at the same places: its steps agree too, not only its overall course
  const d = v => v.slice(1).map((y, i) => y - v[i]);
  return pearson(d(a.v), d(b.v)) >= 0.9 ? c : null;
}
/**
 * Chart matches that stand: hits [{ chart, source, kind, correlation }] (source = the chart they matched). Bars as found; a
 * curve only with a second curve of the same chart matching the same source chart (a copied line chart brings its other
 * curves along), or alone at 0.9995
 */
function confirmChartHits(hits) {
  const lines = new Map();
  for (const h of hits) if (h.kind === 'line') { const k = `${h.chart}|${h.source}`; lines.set(k, (lines.get(k) || 0) + 1); }
  return hits.filter(h => h.kind !== 'line' || h.correlation >= 0.9995 || lines.get(`${h.chart}|${h.source}`) >= 2);
}
const cleanSeries = list => (Array.isArray(list) ? list : []).slice(0, 60).filter(c => c && Array.isArray(c.v) && c.v.length >= 4 && c.v.length <= 64 && c.v.every(Number.isFinite))
  .map(c => ({ label: String(c.label || '').slice(0, 120), kind: c.kind === 'line' ? 'line' : 'bars', n: c.v.length, v: c.v, spread: Number(c.spread) || 0, wiggle: Number(c.wiggle) || 0 }));

// ------------------------------------------------------------------ fingerprinting figures

function encodeThumb(E, img, box) {
  const k = Math.min(1, THUMB / Math.max(box.w, box.h));
  const t = E.resizeRGBA(img, box.w * k, box.h * k, box);
  return require('jpeg-js').encode({ width: t.width, height: t.height, data: Buffer.from(t.data.buffer, t.data.byteOffset, t.data.length) }, 80).data;
}

/** images: [{ width, height, data, label }] -> panels [{ figure, panel, type, blank, hashes[6], series, thumb(Buffer), w, h }] */
async function fingerprintFigures(images, { single = false } = {}) {
  const { E, F } = await lib();
  const out = [];
  for (const raw of images) {
    const k = Math.min(1, MAX_FIGURE / Math.max(raw.width, raw.height));
    const img = k < 1 ? E.resizeRGBA(raw, raw.width * k, raw.height * k) : raw;
    const gray = E.toGray(img);
    // single: the image is already one panel (BioFors, BINDER patches), so it is not split again
    const boxes = single ? [{ x: 0, y: 0, w: img.width, h: img.height }] : E.splitPanels(img);
    boxes.forEach((b, i) => {
      if (b.w < 48 || b.h < 48) return;
      const type = raw.type || E.classify(img, b);
      const h = E.hashPanel(img, b, gray);
      if (h.blank) return;
      const series = type === 'chart' ? F.chartSeries(img, b).map(s => ({ kind: s.kind, n: s.n, v: s.values.map(v => Math.round(v)), spread: Math.round(s.spread * 100) / 100, wiggle: s.wiggle ? Math.round(s.wiggle * 100) / 100 : 0 })) : [];
      out.push({ figure: raw.label, panel: boxes.length > 1 ? `${raw.label}, panel ${i + 1}` : raw.label, type, hashes: [h.hashes[0], ...E.windowHashes(gray, b)], series: series.length ? series : null, thumb: encodeThumb(E, img, b), w: b.w, h: b.h });
    });
  }
  return out;
}

/**
 * Store one paper and its panels (replacing an earlier indexing of the same paper). meta: { doi, title, journal, year,
 * url, pdfUrl, note }. Returns the document row.
 */
async function storeDoc(source, key, meta, images, { status = null, error = null, single = false } = {}) {
  const panels = images.length ? await fingerprintFigures(images, { single }) : [];
  const st = status || (panels.length ? 'done' : 'no-figures');
  const doc = await db.one(`INSERT INTO image_ref_docs(source, source_key, doi, title, journal, year, url, pdf_url, note, status, figures, panels, error, indexed_at)
    VALUES($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, now())
    ON CONFLICT(source, source_key) DO UPDATE SET doi = EXCLUDED.doi, title = EXCLUDED.title, journal = EXCLUDED.journal, year = EXCLUDED.year, url = EXCLUDED.url, pdf_url = EXCLUDED.pdf_url,
      note = EXCLUDED.note, status = EXCLUDED.status, figures = EXCLUDED.figures, panels = EXCLUDED.panels, error = EXCLUDED.error, indexed_at = now() RETURNING *`,
  [source, String(key), meta.doi || null, meta.title ? String(meta.title).slice(0, 600) : null, meta.journal || null, meta.year ? String(meta.year) : null, meta.url || null, meta.pdfUrl || null,
    meta.note ? String(meta.note).slice(0, 1000) : null, st, images.length, panels.length, error]);
  // the earlier indexing: its rows, and its thumbnails on R2 (also those of panels already exported)
  await db.query('DELETE FROM image_refs WHERE doc_id = $1', [doc.id]);
  await dropThumbs(source, doc.id);
  if (panels.length) {
    const thumbs = R2.enabled();
    const keys = panels.map((p, i) => (thumbs ? `image-refs/${source}/${doc.id}/${i + 1}-${crypto.randomBytes(4).toString('hex')}.jpg` : null));
    for (let i = 0; i < panels.length; i += 8) {   // thumbnails to R2, 8 at a time
      await Promise.all(panels.slice(i, i + 8).map((p, k) => keys[i + k] && R2.putObject(keys[i + k], p.thumb, 'image/jpeg').catch(() => { keys[i + k] = null; })));
    }
    const rows = panels.map((p, i) => [doc.id, source, p.figure, p.panel, p.type, p.hashes.join(','), p.series ? JSON.stringify(p.series) : null, keys[i], p.w, p.h]);
    await db.transaction(client => db.bulkInsert(client, 'image_refs', [
      { name: 'doc_id', type: 'int' }, { name: 'source', type: 'text' }, { name: 'figure', type: 'text' }, { name: 'panel', type: 'text' }, { name: 'type', type: 'text' },
      { name: 'hashes', type: 'text' }, { name: 'series', type: 'jsonb' }, { name: 'thumb_key', type: 'text' }, { name: 'w', type: 'int' }, { name: 'h', type: 'int' }], rows, 500));
  }
  // the paper's current panels (exported panels of an earlier indexing fall outside and are no longer reported)
  await db.query('UPDATE image_ref_docs d SET ref_min = r.lo, ref_max = r.hi FROM (SELECT min(id) AS lo, max(id) AS hi FROM image_refs WHERE doc_id = $1) r WHERE d.id = $1', [doc.id]);
  await bumpVersion();
  return { ...doc, panels: panels.length };
}

async function markDoc(source, key, status, meta = {}, error = null) {
  await db.query(`INSERT INTO image_ref_docs(source, source_key, title, url, status, error, indexed_at) VALUES($1, $2, $3, $4, $5, $6, now())
    ON CONFLICT(source, source_key) DO UPDATE SET status = EXCLUDED.status, error = EXCLUDED.error, indexed_at = now()`, [source, String(key), meta.title || null, meta.url || null, status, error ? String(error).slice(0, 500) : null]);
}

async function deleteDoc(id) {
  const doc = await db.one('SELECT source FROM image_ref_docs WHERE id = $1', [id]);
  if (doc) await dropThumbs(doc.source, id);
  await db.query('DELETE FROM image_ref_docs WHERE id = $1', [id]);
  await bumpVersion();
}

const bumpVersion = () => db.setMeta('imgref_version', `${Date.now()}-${crypto.randomBytes(3).toString('hex')}`);

// ------------------------------------------------------------------ downloads

async function download(url, { timeout = 60000, max = 80e6 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const res = await fetch(url, { signal: controller.signal, headers: { 'User-Agent': USER_AGENT, Accept: '*/*' }, redirect: 'follow' });
    if (!res.ok) return { ok: false, status: res.status };
    if (Number(res.headers.get('content-length') || 0) > max) return { ok: false, status: 413 };
    const buffer = Buffer.from(await res.arrayBuffer());
    return { ok: true, status: res.status, buffer, type: res.headers.get('content-type') || '' };
  } catch (e) {
    return { ok: false, status: 0, error: e.name === 'AbortError' ? 'timeout' : e.message };
  } finally { clearTimeout(timer); }
}

// ------------------------------------------------------------------ source 1: published PJPS papers (pjps.pk)

const metaTag = (html, name) => [...html.matchAll(new RegExp(`<meta[^>]+name="${name}"[^>]+content="([^"]*)"`, 'g'))].map(m => m[1].replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim());

const unescape = t => t.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ');
/** The abstract section of an article page (the description meta tag holds only its first 200 characters) */
function pjpsAbstract(html) {
  const at = html.indexOf('id="sec-abstract"');
  const sec = at >= 0 ? html.slice(at, at + 60000) : '';
  const body = sec.indexOf('prose-serif">');
  const part = body >= 0 ? sec.slice(body + 13).split('</div>')[0] : '';
  const text = unescape(part.replace(/<\/p>|<br\s*\/?>/g, ' ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim().replace(/^Abstract\s*:\s*/i, '');
  return text || unescape((metaTag(html, 'description')[0] || '').replace(/^Abstract:\s*/i, '')).replace(/\s+/g, ' ').trim() || null;
}

/** Article page -> { id, title, doi, year, volume, issue, pages, pdfUrl, url } or null when there is no article with this id */
async function pjpsArticle(id) {
  const url = `${PJPS}/single-article?id=${id}`;
  const r = await download(url, { timeout: 30000, max: 5e6 });
  if (!r.ok) throw new Error(`pjps.pk article page ${id}: HTTP ${r.status || r.error}`);
  const html = r.buffer.toString('utf8');
  const title = metaTag(html, 'citation_title')[0];
  if (!title) return null;
  let pdfUrl = metaTag(html, 'citation_pdf_url')[0] || (html.match(/https:\/\/pjps\.pk\/uploads\/[^"\\\s]+?\.pdf/) || [])[0] || null;
  if (pdfUrl && !/^https?:/.test(pdfUrl)) pdfUrl = `${PJPS}/${pdfUrl.replace(/^\//, '')}`;
  return {
    id, url, title, doi: metaTag(html, 'citation_doi')[0] || null, year: (metaTag(html, 'citation_publication_date')[0] || metaTag(html, 'citation_date')[0] || '').slice(0, 4) || null,
    volume: metaTag(html, 'citation_volume')[0] || null, issue: metaTag(html, 'citation_issue')[0] || null, pages: [metaTag(html, 'citation_firstpage')[0], metaTag(html, 'citation_lastpage')[0]].filter(Boolean).join('-'), pdfUrl,
    authors: metaTag(html, 'citation_author'), keywords: metaTag(html, 'citation_keywords'),
    abstract: pjpsAbstract(html)
  };
}

/** Highest article id linked from the pjps.pk home page and latest-articles page */
async function latestPjpsId() {
  let max = 0;
  for (const u of [`${PJPS}/`, `${PJPS}/articles/latest-articles`]) {
    const r = await download(u, { timeout: 30000, max: 10e6 });
    if (r.ok) for (const m of r.buffer.toString('utf8').matchAll(/single-article\?id=(\d+)/g)) max = Math.max(max, parseInt(m[1], 10));
  }
  if (!max) throw new Error('Could not read the latest article number from pjps.pk');
  // Article in Press papers are not linked from those pages: the numbers after it are tried until 12 in a row are empty
  for (let id = max + 1, misses = 0; misses < 12 && id < max + 400; id++) {
    const a = await pjpsArticle(id).catch(() => null);
    if (a) { max = id; misses = 0; } else misses++;
  }
  return max;
}

/** Article in Press: no volume / issue yet (pjps.pk shows 0 and N/A) */
const inPress = a => !Number(a.volume) || !Number(a.issue);

const pjpsJournal = a => `Pakistan Journal of Pharmaceutical Sciences (pjps.pk, ${inPress(a) ? 'Article in Press' : `Vol. ${a.volume}, No. ${a.issue}${a.pages ? `, pp. ${a.pages}` : ''}`})`;

/** A published PJPS article's full text (its PDF) -> the PJPS text repository, as pjps:<article id> */
async function pjpsText(id, a, pdfBuffer) {
  const { text } = await require('./parse').extractDocument(pdfBuffer, 'article.pdf', 'application/pdf');
  return require('./corpus').addDoc({ kind: 'publication', sourceKey: `pjps:${id}`, title: String(a.title || '').replace(/\s+/g, ' ').trim(),
    meta: { journal: pjpsJournal(a), year: a.year || null, doi: a.doi || null, url: a.url, via: 'PJPS website' }, text });
}

/**
 * The article in the PJPS dataset (pjps_articles), with its full text in the PJPS text repository: the PDF's text, or
 * the abstract when there is no PDF or it cannot be read. pdfBuffer: the PDF when the caller has downloaded it already.
 */
async function savePjpsArticle(a, pdfBuffer = null) {
  const words = async docId => (docId ? (await db.one('SELECT words FROM corpus_docs WHERE id = $1', [docId]))?.words || null : null);
  let n = null, from = null;
  if (a.pdfUrl && !pdfBuffer) { const pdf = await download(a.pdfUrl, { timeout: 120000 }); if (pdf.ok) pdfBuffer = pdf.buffer; }
  if (pdfBuffer) { n = await words(await pjpsText(a.id, a, pdfBuffer).catch(() => null)); if (n) from = 'pdf'; }
  if (!n && a.abstract) {
    n = await words(await require('./corpus').addDoc({ kind: 'publication', sourceKey: `pjps:${a.id}`, title: String(a.title || '').replace(/\s+/g, ' ').trim(),
      meta: { journal: pjpsJournal(a), year: a.year || null, doi: a.doi || null, url: a.url, via: 'PJPS website' }, text: a.abstract }).catch(() => null));
    if (n) from = 'abstract';
  }
  await db.query(`INSERT INTO pjps_articles(article_id, title, authors, year, volume, issue, pages, in_press, doi, keywords, abstract, url, pdf_url, words, text_from, loaded_at)
    VALUES($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, now())
    ON CONFLICT (article_id) DO UPDATE SET title = EXCLUDED.title, authors = EXCLUDED.authors, year = EXCLUDED.year, volume = EXCLUDED.volume, issue = EXCLUDED.issue,
      pages = EXCLUDED.pages, in_press = EXCLUDED.in_press, doi = EXCLUDED.doi, keywords = EXCLUDED.keywords, abstract = EXCLUDED.abstract, url = EXCLUDED.url,
      pdf_url = EXCLUDED.pdf_url, words = COALESCE(EXCLUDED.words, pjps_articles.words), text_from = COALESCE(EXCLUDED.text_from, pjps_articles.text_from), loaded_at = now()`,
  [a.id, String(a.title).replace(/\s+/g, ' ').trim(), (a.authors || []).join('; ') || null, a.year, a.volume, a.issue, a.pages || null, inPress(a), a.doi ? a.doi.toLowerCase() : null,
    (a.keywords || []).join('; ') || null, a.abstract || null, a.url, a.pdfUrl, n, from]);
  return { words: n, from };
}

/** Article count and newest load of the PJPS dataset (meta pjpsa_count / pjpsa_loaded_at: Admin > Datasets, desktop sync) */
async function pjpsDatasetMeta() {
  const r = await db.one('SELECT COUNT(*)::int AS n, MAX(loaded_at) AS at FROM pjps_articles');
  await db.setMeta('pjpsa_count', r.n);
  if (r.at) await db.setMeta('pjpsa_loaded_at', new Date(r.at).toISOString());
  return r.n;
}

/**
 * Load every pjps.pk article into the PJPS dataset, from article id 1 up to the latest (Article in Press included).
 * Continues where the last run stopped (meta pjpsa_next); ids the Module 5 indexing found without an article are not
 * fetched again (except the newest, which may not be online yet). Stops after `limit` articles or `budgetMs`; returns
 * done: true once every id up to the latest has been tried.
 */
async function loadPjpsArticles({ from = null, to = null, limit = Infinity, budgetMs = Infinity, concurrency = 3, force = false } = {}, update = () => {}) {
  const started = Date.now();
  const top = to || await latestPjpsId();
  // only a run that continues from the stored position moves it (a range given by the caller leaves it as it is)
  const resume = !from;
  const start = from || parseInt((await db.getMeta('pjpsa_next')) || '1', 10) || 1;
  const have = new Set(force ? [] : (await db.all('SELECT article_id FROM pjps_articles WHERE words IS NOT NULL')).map(r => r.article_id));
  const empty = new Set((await db.all("SELECT source_key FROM image_ref_docs WHERE source = 'pjps' AND status = 'missing' AND source_key ~ '^[0-9]+$'"))
    .map(r => Number(r.source_key)).filter(id => id <= top - 40));
  const ids = [];
  for (let id = start; id <= top && ids.length < limit; id++) if (!have.has(id) && !empty.has(id)) ids.push(id);
  const out = { from: start, to: top, last: ids[ids.length - 1] || null, queued: ids.length, articles: 0, fullTexts: 0, abstracts: 0, missing: 0, errors: [], stoppedEarly: false, done: false };
  // the next run starts at the lowest id not finished, so a stopped run repeats nothing and skips nothing
  const finished = new Set();
  let next = 0, low = 0;
  const advance = async () => {
    const k = low;
    while (low < ids.length && finished.has(ids[low])) low++;
    if (resume && low !== k) await db.setMeta('pjpsa_next', low < ids.length ? ids[low] : ids[ids.length - 1] + 1);
  };
  const worker = async () => {
    while (next < ids.length) {
      if (Date.now() - started > budgetMs) { out.stoppedEarly = true; return; }
      const id = ids[next++];
      try {
        const a = await pjpsArticle(id);
        if (!a) out.missing++;
        else {
          const r = await savePjpsArticle(a);
          out.articles++;
          if (r.from === 'pdf') out.fullTexts++; else if (r.from === 'abstract') out.abstracts++;
        }
      } catch (e) { out.errors.push(`${id}: ${e.message}`); }
      finished.add(id);
      await advance();
      update(`PJPS article ${id}: ${out.articles} articles loaded (${out.fullTexts} full texts, ${out.abstracts} abstracts only), ${next} of ${ids.length}`, 5 + next / Math.max(1, ids.length) * 93);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, ids.length || 1) }, worker));
  if (!out.stoppedEarly && ids.length < limit) { out.done = true; if (resume) await db.setMeta('pjpsa_next', top + 1); }
  out.total = await pjpsDatasetMeta();
  out.errors = out.errors.slice(0, 30);
  return out;
}

async function indexPjpsArticle(id) {
  const a = await pjpsArticle(id);
  if (!a) { await markDoc('pjps', id, 'missing', { url: `${PJPS}/single-article?id=${id}` }); return { id, status: 'missing' }; }
  const meta = { doi: a.doi, title: a.title, journal: 'Pakistan Journal of Pharmaceutical Sciences', year: a.year, url: a.url, pdfUrl: a.pdfUrl, note: [a.volume && `Vol. ${a.volume}`, a.issue && `No. ${a.issue}`, a.pages && `pp. ${a.pages}`].filter(Boolean).join(', ') };
  if (!a.pdfUrl) { await storeDoc('pjps', id, meta, [], { status: 'no-figures', error: 'No PDF on the article page' }); return { id, status: 'no-pdf' }; }
  const pdf = await download(a.pdfUrl, { timeout: 120000 });
  if (!pdf.ok) { await storeDoc('pjps', id, meta, [], { status: 'error', error: `PDF download failed (${pdf.status || pdf.error})` }); return { id, status: 'error' }; }
  // its full text joins the PJPS text repository: a manuscript PJPS has already published (Article in Press or an issue)
  // is then found by the similarity report and named as already published (src/pipeline.js markPublishedOnPjps)
  // ... and the PJPS dataset (pjps_articles)
  await savePjpsArticle(a, pdf.buffer).then(pjpsDatasetMeta).catch(() => null);
  const { images } = await figuresOfFile('article.pdf', pdf.buffer);
  const doc = await storeDoc('pjps', id, meta, images);
  return { id, status: doc.status, figures: images.length, panels: doc.panels };
}

/**
 * Index PJPS articles: ids from..to (default: everything newer than the newest indexed id, up to the latest on
 * pjps.pk). Articles already indexed are skipped unless force. Stops after `limit` articles or `budgetMs`.
 */
async function indexPjps({ from = null, to = null, limit = 200, force = false, budgetMs = Infinity, concurrency = 3, retryRecent = 0 } = {}, update = () => {}) {
  const started = Date.now();
  const top = to || await latestPjpsId();
  let start = from;
  if (!start) {
    const r = await db.one("SELECT MAX(source_key::int) AS m FROM image_ref_docs WHERE source = 'pjps' AND source_key ~ '^[0-9]+$'");
    start = r?.m ? r.m + 1 : Math.max(1, top - limit + 1);
  }
  // retryRecent: the newest ids not online yet when last tried (an article number reserved before publication) are tried again
  if (retryRecent) start = Math.min(start, top - retryRecent + 1);
  const done = new Set(force ? [] : (await db.all("SELECT source_key, status FROM image_ref_docs WHERE source = 'pjps' AND status IN ('done', 'no-figures', 'missing')"))
    .filter(r => !(retryRecent && r.status === 'missing' && Number(r.source_key) > top - retryRecent)).map(r => r.source_key));
  const ids = [];
  for (let id = top; id >= start && ids.length < limit; id--) if (!done.has(String(id))) ids.push(id);   // newest first
  const out = { from: start, to: top, queued: ids.length, articles: 0, missing: 0, figures: 0, panels: 0, errors: [], stoppedEarly: false };
  let next = 0;
  const worker = async () => {
    while (next < ids.length) {
      if (Date.now() - started > budgetMs) { out.stoppedEarly = true; return; }
      const id = ids[next++];
      try {
        const r = await indexPjpsArticle(id);
        if (r.status === 'missing') out.missing++; else { out.articles++; out.figures += r.figures || 0; out.panels += r.panels || 0; }
      } catch (e) {
        out.errors.push(`${id}: ${e.message}`);
        await markDoc('pjps', id, 'error', { url: `${PJPS}/single-article?id=${id}` }, e.message).catch(() => {});
      }
      update(`PJPS article ${id}: ${out.articles} papers, ${out.panels} panels indexed (${next}/${ids.length})`, 5 + next / Math.max(1, ids.length) * 93);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, ids.length || 1) }, worker));
  out.errors = out.errors.slice(0, 30);
  return out;
}

// ------------------------------------------------------------------ source 2: retracted / corrected papers with image problems

// image problems, and paper-mill retractions in the PJPS subject areas (their figures recur in other mill papers)
const IMAGE_REASONS = /image|paper mill/i;

async function indexRetracted({ limit = 100, force = false, budgetMs = Infinity, concurrency = 3 } = {}, update = () => {}) {
  const started = Date.now();
  await require('./datasetStore').ensureLocal('public-images/');
  const PUB = require('./publicImageData');
  const all = PUB.cases({ oa: true, per: 1e6 }).cases.filter(c => c.pmcid && c.reasons.some(r => IMAGE_REASONS.test(r)));
  if (!all.length) throw new Error('The list of retracted papers with image problems is not available (data/public-images/retracted_image_cases.json - run scripts/fetch-public-image-data.js or sync the data folder to R2).');
  // strongest cases first: duplication / manipulation / fabrication, retractions before corrections, newest first
  const rank = c => (c.reasons.some(r => /Duplication|Manipulation|Falsification|Plagiarism of Image/.test(r)) ? 0 : c.reasons.some(r => /image/i.test(r)) ? 1 : 2) * 2 + (/Retraction/i.test(c.nature) ? 0 : 1);
  all.sort((a, b) => rank(a) - rank(b) || String(b.date).localeCompare(String(a.date)));
  // done, or confirmed without figures; failures and pre-fallback "no figures" are retried once a day at most
  const rows = force ? [] : await db.all("SELECT source_key, status, error, indexed_at > now() - interval '1 day' AS recent FROM image_ref_docs WHERE source = 'retracted'");
  const done = new Set(rows.filter(r => r.status === 'done' || (r.status === 'no-figures' && r.error === NO_FIGURES) || r.recent).map(r => r.source_key));
  const list = all.filter(c => !done.has(c.pmcid)).slice(0, limit);
  const out = { available: all.length, indexedBefore: done.size, queued: list.length, papers: 0, figures: 0, panels: 0, errors: [], stoppedEarly: false };
  let next = 0;
  const worker = async () => {
    while (next < list.length) {
      if (Date.now() - started > budgetMs) { out.stoppedEarly = true; return; }
      const c = list[next++];
      const meta = { doi: c.doi, title: c.title, journal: c.journal, year: String(c.date || '').slice(0, 4), url: `https://pmc.ncbi.nlm.nih.gov/articles/${c.pmcid}/`, note: `${c.nature} (${c.date}): ${c.reasons.join('; ')}` };
      await indexPmcPaper('retracted', c.pmcid, meta, out);
      update(`${c.pmcid}: ${out.papers} papers, ${out.panels} panels indexed (${next}/${list.length})`, 5 + next / Math.max(1, list.length) * 93);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, list.length || 1) }, worker));
  out.errors = out.errors.slice(0, 30);
  return out;
}

// ------------------------------------------------------------------ source 4: PubMed Central open-access papers in PJPS's field

const PMC_QUERY = '(pharmacology[MeSH Terms] OR pharmaceutical[tiab] OR pharmaceutics[tiab] OR "medicinal plants"[tiab] OR phytochemical[tiab] OR "drug delivery"[tiab]) AND open access[filter]';
// biomedical papers with the figure types where duplication is found most (blots, histology, microscopy, flow cytometry)
const PMC_BIOMED_QUERY = '("western blot"[tiab] OR "western blotting"[tiab] OR immunohistochemistry[tiab] OR histopathology[tiab] OR immunofluorescence[tiab] OR "flow cytometry"[tiab] OR "electrophoretic mobility"[tiab]) AND open access[filter]';
const PMC_BANDS = [
  { id: 'pharmacy', query: PMC_QUERY, offsetKey: 'imgref_pmc_offset' },
  { id: 'biomedical', query: PMC_BIOMED_QUERY, offsetKey: 'imgref_pmc_offset_biomed' },
  // one band per PJPS subject area (src/subjects.js), so the figures a manuscript is compared with cover its field
  ...require('./subjects').SUBJECTS.map(x => ({ id: x.id, query: require('./subjects').pmcImageQuery(x), offsetKey: `imgref_pmc_offset_${x.id}` }))
];
const eutils = (tool, params) => {
  const key = require('./config').NCBI_API_KEY;
  return `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/${tool}.fcgi?${new URLSearchParams({ ...params, retmode: 'json', tool: 'pjps-integrity', ...(key ? { api_key: key } : {}) })}`;
};

/**
 * Open-access figures of PubMed Central papers in pharmacy, pharmacology and medicinal plants (newest first), the
 * openly available part of the corpus ImageTwin / Proofig compare against. Continues where the last run stopped.
 */
const RETRY_MS = 10 * 60 * 1000;
async function indexPmc({ limit = 100, band = null, force = false, budgetMs = Infinity, concurrency = 3, restart = false } = {}, update = () => {}) {
  const started = Date.now();
  // the search bands take turns (pharmacy, biomedical, then the PJPS subject areas); each keeps its own position
  const turn = parseInt((await db.getMeta('imgref_pmc_turn')) || '0', 10);
  const b = PMC_BANDS.find(x => x.id === band) || PMC_BANDS[turn % PMC_BANDS.length];
  if (!band) await db.setMeta('imgref_pmc_turn', turn + 1);
  const query = b.query;
  let offset = restart ? 0 : parseInt((await db.getMeta(b.offsetKey)) || '0', 10);
  const done = new Set(force ? [] : (await db.all("SELECT source_key FROM image_ref_docs WHERE source = 'pmc' AND status IN ('done', 'no-figures', 'error')")).map(r => r.source_key));
  const out = { band: b.id, query, papers: 0, figures: 0, panels: 0, skipped: 0, retried: 0, errors: [], stoppedEarly: false, total: null };
  // earlier failures and pre-fallback "no figures" first
  const retries = await retryList('pmc', Math.floor(limit / 4));
  out.retried = 0;
  // retried papers often failed because PMC was throttling: each can take minutes of waits, so the retries are logged
  // and stop after RETRY_MS (the rest are tried in a later round); a silent half hour looked like a stalled job
  const retryUntil = started + RETRY_MS;
  for (const r of retries) {
    if (Date.now() - started > budgetMs) { out.stoppedEarly = true; break; }
    if (Date.now() > retryUntil) break;
    await indexPmcPaper('pmc', r.source_key, r, out);
    out.retried++;
    update(`retry ${r.source_key}: ${out.papers} papers, ${out.panels} panels indexed (earlier failure ${out.retried}/${retries.length})`, 5);
  }
  limit -= out.retried;
  const list = [];
  while (list.length < limit) {
    const r = await download(eutils('esearch', { db: 'pmc', term: query, retstart: offset, retmax: 200, sort: 'pub_date' }), { timeout: 30000 });
    if (!r.ok) throw new Error(`PubMed Central search failed (${r.status || r.error})`);
    const res = JSON.parse(r.buffer.toString('utf8')).esearchresult || {};
    out.total = parseInt(res.count, 10) || 0;
    const ids = res.idlist || [];
    if (!ids.length) break;
    for (const id of ids) { offset++; if (done.has(`PMC${id}`)) out.skipped++; else if (list.length < limit) list.push(id); else { offset--; break; } }
    if (list.length >= limit) break;
  }
  // titles, journals, DOIs of the batch
  const meta = new Map();
  for (let i = 0; i < list.length; i += 100) {
    const r = await download(eutils('esummary', { db: 'pmc', id: list.slice(i, i + 100).join(',') }), { timeout: 30000 });
    if (!r.ok) continue;
    const res = JSON.parse(r.buffer.toString('utf8')).result || {};
    for (const id of list.slice(i, i + 100)) {
      const s = res[id];
      if (s) meta.set(id, { title: String(s.title || '').replace(/<[^>]+>/g, ''), journal: s.fulljournalname || s.source, year: String(s.pubdate || '').slice(0, 4), doi: (s.articleids || []).find(a => a.idtype === 'doi')?.value || null });
    }
  }
  let next = 0;
  const worker = async () => {
    while (next < list.length) {
      if (Date.now() - started > budgetMs) { out.stoppedEarly = true; return; }
      const id = list[next++], pmcid = `PMC${id}`;
      const m = { ...(meta.get(id) || {}), url: `https://pmc.ncbi.nlm.nih.gov/articles/${pmcid}/`, note: 'PubMed Central open-access subset' };
      await indexPmcPaper('pmc', pmcid, m, out);
      update(`${pmcid}: ${out.papers} papers, ${out.panels} panels indexed (${next}/${list.length})`, 5 + next / Math.max(1, list.length) * 93);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, list.length || 1) }, worker));
  // papers not reached because of the time budget are picked up next time
  await db.setMeta(b.offsetKey, Math.max(0, offset - (list.length - next)));
  out.errors = out.errors.slice(0, 30);
  return out;
}

// ------------------------------------------------------------------ public image-integrity research datasets (local archives)
// The archives live in the data folder (mirrored on R2); they are read file by file (src/archiveReader.js).

const path = require('path');
const AR = require('./archiveReader');
const dataFile = (...p) => path.join(require('./config').DATA_DIR, ...p);
const fsExists = f => { try { return require('fs').statSync(f).size > 0; } catch { return false; } };

async function decodeNamed(name, buf) {
  try { return await decodeAny(buf); } catch { return null; }
}

/**
 * RSIID (Recod.ai Scientific Image Integrity Dataset, zenodo.org/records/15095089): the pristine CC-licensed scientific
 * figures the forgeries were made from (PNG / TIFF, incl. BBBC microscopy) and the figure templates. One entry per figure.
 */
async function indexRsiid({ limit = Infinity, force = false, budgetMs = Infinity } = {}, update = () => {}) {
  const started = Date.now();
  const files = [[dataFile('public-images', 'rsiid', 'artificial_forgery_src_data.zip'), /^srcDataset\/\d+\.(png|tif)$/i, 'pristine figure'],
    [dataFile('public-images', 'rsiid', 'template.zip'), /^template_figures\/\d+\.(jpe?g|png)$/i, 'figure template']].filter(([f]) => fsExists(f));
  if (!files.length) throw new Error('The RSIID archives are not in the data folder (public-images/rsiid). Download them from zenodo.org/records/15095089 or run npm run datasets:pull.');
  const done = new Set(force ? [] : (await db.all("SELECT source_key FROM image_ref_docs WHERE source = 'rsiid' AND status <> 'error'")).map(r => r.source_key));
  const todo = files.flatMap(([zip, re, kind]) => AR.zipEntries(zip).filter(e => re.test(e.name) && !done.has(e.name)).map(e => ({ zip, e, kind })));
  const list = todo.slice(0, limit);
  const out = { available: todo.length + done.size, indexedBefore: done.size, queued: list.length, figures: 0, panels: 0, errors: [], stoppedEarly: false };
  for (const [i, { zip, e, kind }] of list.entries()) {
    if (Date.now() - started > budgetMs) { out.stoppedEarly = true; break; }
    try {
      const img = await decodeNamed(e.name, AR.zipRead(zip, e));
      const label = `RSIID ${kind} ${path.basename(e.name).replace(/\.[a-z]+$/i, '')}`;
      const doc = await storeDoc('rsiid', e.name, { title: label, journal: 'RSIID (Recod.ai), CC-BY 4.0', url: 'https://zenodo.org/records/15095089', note: 'Pristine open-licence scientific figure used to build the RSIID forgery benchmark' },
        img && img.width >= 48 && img.height >= 48 ? [{ ...img, label }] : [], img ? {} : { status: 'error', error: 'Could not decode the image' });
      out.figures++; out.panels += doc.panels;
    } catch (err) { out.errors.push(`${e.name}: ${err.message}`); }
    if (i % 10 === 0) update(`RSIID: ${out.figures} figures, ${out.panels} panels (${i + 1}/${list.length})`, 5 + (i + 1) / list.length * 93);
  }
  out.errors = out.errors.slice(0, 30);
  return out;
}

const BIOFORS_TYPES = { 'Blot/Gel': 'blot', Microscopy: 'fluorescence', 'Flow-cytometry': 'chart', FACS: 'chart', Macroscopy: 'photo' };

/**
 * BioFors (Sabir et al., ICCV 2021): 47,805 figure panels from 1,031 biomedical papers with expert annotations of
 * external duplication (EDD), internal duplication (IDD) and cut / sharp transitions (CSTD). One entry per paper; panels
 * named in the annotations are labelled, so a match says whether the experts marked that panel as duplicated.
 */
async function indexBiofors({ limit = Infinity, force = false, budgetMs = Infinity } = {}, update = () => {}) {
  const started = Date.now();
  const dir = dataFile('benchmark', 'biofors');
  const tar = path.join(dir, 'biofors.tar');
  if (!fsExists(tar)) throw new Error('The BioFors archive is not in the data folder (benchmark/biofors/biofors.tar). Request it from the authors (vimal.isi.edu/ekraam-2021-biofors) or run npm run datasets:pull.');
  const readJson = f => { try { return JSON.parse(require('fs').readFileSync(path.join(dir, 'ann', f), 'utf8')); } catch { return {}; } };
  const cls = readJson('classification.json'), edd = readJson('edd_gt.json'), idd = readJson('idd_gt.json'), cstd = readJson('cstd_gt.json');
  const marked = id => {
    const m = new Map();
    const add = (f, what) => m.set(f, [...new Set([...(m.get(f) || []), what])]);
    for (const pair of Object.keys(edd[id] || {})) pair.split(' ').forEach(f => add(f, 'duplicated in another panel'));
    for (const f of Object.keys(idd[id] || {})) add(f, 'duplicated area inside the panel');
    for (const f of Object.keys(cstd[id] || {})) add(f, 'cut / sharp transition');
    return m;
  };
  const done = new Set(force ? [] : (await db.all("SELECT source_key FROM image_ref_docs WHERE source = 'biofors' AND status <> 'error'")).map(r => r.source_key));
  const out = { papers: 0, panels: 0, annotatedPapers: 0, skippedDone: 0, errors: [], stoppedEarly: false };
  let cur = null, files = [];
  const flush = async () => {
    if (!cur || !files.length) return;
    const id = cur, list = files;
    cur = null; files = [];
    if (done.has(id)) { out.skippedDone++; return; }
    const ann = marked(id);
    const images = [];
    for (const { name, data } of list) {
      const img = await decodeNamed(name, data);
      if (!img || img.width < 48 || img.height < 48) continue;
      const flags = ann.get(name);
      images.push({ ...img, label: `Panel ${name.replace(/\.png$/, '')}${flags ? ` [BioFors annotation: ${flags.join(', ')}]` : ''}`, type: BIOFORS_TYPES[cls[id]?.[name]] || null });
    }
    const counts = [Object.keys(edd[id] || {}).length && `${Object.keys(edd[id]).length} duplicated panel pair(s)`, Object.keys(idd[id] || {}).length && `${Object.keys(idd[id]).length} panel(s) with internal duplication`, Object.keys(cstd[id] || {}).length && `${Object.keys(cstd[id]).length} panel(s) with cut / sharp transitions`].filter(Boolean);
    if (counts.length) out.annotatedPapers++;
    const doc = await storeDoc('biofors', id, { title: `BioFors paper ${id}`, journal: 'BioFors (ICCV 2021) — biomedical papers', url: 'https://vimal.isi.edu/ekraam-2021-biofors', note: counts.length ? `Expert annotations: ${counts.join('; ')}` : 'No manipulation annotated by the BioFors experts' }, images, { single: true });
    out.papers++; out.panels += doc.panels;
    update(`BioFors paper ${id}: ${out.papers} papers, ${out.panels} panels indexed`, Math.min(98, 5 + out.papers / 1031 * 93));
  };
  try {
    await AR.tarEach(tar, n => /^biofors_images\/\d+\/[^/]+\.png$/i.test(n), async (name, data) => {
      const [, id, file] = name.match(/^biofors_images\/(\d+)\/([^/]+)$/);
      if (id !== cur) {
        await flush();
        if (out.papers >= limit || Date.now() - started > budgetMs) { out.stoppedEarly = out.papers >= limit ? false : true; throw Object.assign(new Error('stop'), { stop: true }); }
        cur = id;
      }
      if (!done.has(id)) files.push({ name: file, data });
    });
    await flush();
  } catch (e) { if (!e.stop) throw e; }
  out.errors = out.errors.slice(0, 30);
  return out;
}

/**
 * BINDER (Bio-Image Near-Duplicate Examples Repository, doi:10.7910/DVN/9YTD9Z): image patches and their manipulated
 * near-duplicates. The zip must be downloaded by hand (Harvard Dataverse guestbook) into public-images/binder/.
 */
async function indexBinder({ limit = Infinity, force = false, budgetMs = Infinity } = {}, update = () => {}) {
  const started = Date.now();
  const dir = dataFile('public-images', 'binder');
  const zip = (() => { try { return require('fs').readdirSync(dir).filter(f => /\.zip$/i.test(f)).map(f => path.join(dir, f))[0]; } catch { return null; } })();
  if (!zip) throw new Error('BINDER is not in the data folder. Download BINDER_2020_7_9.zip from https://doi.org/10.7910/DVN/9YTD9Z (the site asks for a name and e-mail) into data/public-images/binder/, then run this again.');
  const groups = new Map();
  for (const e of AR.zipEntries(zip)) {
    if (!/\.(png|jpe?g|tiff?|bmp)$/i.test(e.name) || /__MACOSX|\/\./.test(e.name)) continue;
    const g = path.posix.dirname(e.name);
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(e);
  }
  const done = new Set(force ? [] : (await db.all("SELECT source_key FROM image_ref_docs WHERE source = 'binder' AND status <> 'error'")).map(r => r.source_key));
  const list = [...groups].filter(([g]) => !done.has(g)).slice(0, limit);
  const out = { folders: groups.size, queued: list.length, patches: 0, panels: 0, errors: [], stoppedEarly: false };
  for (const [i, [g, entries]] of list.entries()) {
    if (Date.now() - started > budgetMs) { out.stoppedEarly = true; break; }
    // large folders are stored in parts of 400 patches
    for (let k = 0; k < entries.length; k += 400) {
      const images = [];
      for (const e of entries.slice(k, k + 400)) {
        const img = await decodeNamed(e.name, AR.zipRead(zip, e)).catch(() => null);
        if (img && img.width >= 32 && img.height >= 32) images.push({ ...img, label: path.posix.basename(e.name) });
      }
      const key = entries.length > 400 ? `${g}#${k / 400 + 1}` : g;
      const doc = await storeDoc('binder', key, { title: `BINDER ${g}`, journal: 'BINDER (Harvard Dataverse, CC0)', url: 'https://doi.org/10.7910/DVN/9YTD9Z', note: 'Bio-image near-duplicate examples (rotation, scale, crop, contrast, compression)' }, images, { single: true });
      out.patches += images.length; out.panels += doc.panels;
    }
    update(`BINDER ${g}: ${out.patches} patches indexed (${i + 1}/${list.length})`, 5 + (i + 1) / list.length * 93);
  }
  return out;
}

// ------------------------------------------------------------------ source 3: reference figures uploaded by the Super Admin

/** files: [{ name, buffer }], meta: { title, doi, journal, year, note, url } */
async function indexUpload(files, meta = {}) {
  const images = [], skipped = [];
  for (const f of files) {
    const r = await figuresOfFile(f.name, f.buffer);
    images.push(...r.images.map((im, i) => ({ ...im, label: files.length > 1 ? `${f.name.replace(/\.[a-z]+$/i, '')} – ${im.label}` : im.label || `Image ${i + 1}` })));
    skipped.push(...r.skipped.map(s => ({ ...s, name: `${f.name}: ${s.name}` })));
  }
  const key = `upload-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
  const doc = await storeDoc('reference', key, { ...meta, title: meta.title || files.map(f => f.name).join(', ') }, images);
  return { doc, figures: images.length, panels: doc.panels, skipped: skipped.slice(0, 50) };
}

// ------------------------------------------------------------------ matching

let index = null;   // { version, n, ids: Int32Array, h: Uint32Array(n*12), mih, loadedAt }
let charts = null;  // { version, list: [{ id, series }] }

// --- index segments on Cloudflare R2
// The fingerprints (6 x 64 bits) and chart data of indexed panels are moved from the database into segment files on R2
// (exportIndex); the database keeps the row a match displays (paper, figure label, thumbnail). A segment is
//   "PJIX" | format 1 | count  (3 x uint32, little-endian) | ids (count x int32) | hashes (count x 12 x uint32)
// with the chart data in a second, gzipped JSON file [[id, series], ...]. Panels not yet exported are read from the
// database, so a search always covers every indexed panel. Without R2 (desktop) nothing is exported.
const zlib = require('zlib');
const SEG_MAGIC = 0x58494a50;   // "PJIX"
const segCache = new Map();     // segment id -> { ids, h }  (segments never change once written)
const segChartCache = new Map(); // segment id -> [{ id, series }]

function packSegment(ids, h, n) {
  const buf = Buffer.alloc(12 + n * 4 + n * 48);
  buf.writeUInt32LE(SEG_MAGIC, 0); buf.writeUInt32LE(1, 4); buf.writeUInt32LE(n, 8);
  for (let i = 0; i < n; i++) buf.writeInt32LE(ids[i], 12 + i * 4);
  const o = 12 + n * 4;
  for (let i = 0; i < n * 12; i++) buf.writeUInt32LE(h[i], o + i * 4);
  return buf;
}

function unpackSegment(buf) {
  if (buf.length < 12 || buf.readUInt32LE(0) !== SEG_MAGIC || buf.readUInt32LE(4) !== 1) throw new Error('not an image index segment');
  const n = buf.readUInt32LE(8);
  if (buf.length !== 12 + n * 52) throw new Error('image index segment is truncated');
  const ids = new Int32Array(n), h = new Uint32Array(n * 12), o = 12 + n * 4;
  for (let i = 0; i < n; i++) ids[i] = buf.readInt32LE(12 + i * 4);
  for (let i = 0; i < n * 12; i++) h[i] = buf.readUInt32LE(o + i * 4);
  return { ids, h };
}

async function readSegment(seg) {
  if (!segCache.has(seg.id)) segCache.set(seg.id, unpackSegment(await R2.getObject(seg.key)));
  return segCache.get(seg.id);
}

async function readSegmentCharts(seg) {
  if (!seg.charts_key) return [];
  if (!segChartCache.has(seg.id)) segChartCache.set(seg.id, JSON.parse(zlib.gunzipSync(await R2.getObject(seg.charts_key)).toString('utf8')).map(([id, series]) => ({ id, series })));
  return segChartCache.get(seg.id);
}

/** Panel rows -> { ids, h, n } of the panels whose fingerprints are searched (chart panels are matched by their data) */
function hashRows(rows) {
  const ids = new Int32Array(rows.length), h = new Uint32Array(rows.length * 12);
  let n = 0;
  for (const r of rows) {
    if (r.type === 'chart') continue;
    const hs = String(r.hashes || '').split(',');
    if (hs.length !== 6 || !hs.every(isHex)) continue;
    ids[n] = r.id;
    hs.forEach((x, j) => { h[n * 12 + j * 2] = hi(x); h[n * 12 + j * 2 + 1] = lo(x); });
    n++;
  }
  return { ids, h, n };
}

async function loadIndex() {
  const version = (await db.getMeta('imgref_version')) || '0';
  if (index && index.version === version) return index;
  // panels still in the database first, then the segments: a panel exported in between is in both and counted once
  const recent = hashRows(await db.all("SELECT id, type, hashes FROM image_refs WHERE hashes IS NOT NULL AND type IS DISTINCT FROM 'chart' ORDER BY id"));
  const segs = R2.enabled() ? await db.all('SELECT * FROM image_index_segments ORDER BY min_id') : [];
  const parts = await Promise.all(segs.map(readSegment));
  for (const k of segCache.keys()) if (!segs.some(s => s.id === k)) segCache.delete(k);   // merged away
  const dup = recent.n ? new Set(recent.ids.subarray(0, recent.n)) : null;
  const total = parts.reduce((a, p) => a + p.ids.length, 0) + recent.n;
  const ids = new Int32Array(total), h = new Uint32Array(total * 12);
  let n = 0;
  for (const p of parts) {
    if (!dup) { ids.set(p.ids, n); h.set(p.h, n * 12); n += p.ids.length; continue; }
    for (let i = 0; i < p.ids.length; i++) {
      if (dup.has(p.ids[i])) continue;
      ids[n] = p.ids[i]; h.set(p.h.subarray(i * 12, i * 12 + 12), n * 12); n++;
    }
  }
  ids.set(recent.ids.subarray(0, recent.n), n); h.set(recent.h.subarray(0, recent.n * 12), n * 12); n += recent.n;
  index = { version, n, ids, h, mih: mihIndex(n, h), segments: segs.length, loadedAt: Date.now() };
  charts = null;
  return index;
}

async function loadCharts() {
  const idx = await loadIndex();
  if (charts && charts.version === idx.version) return charts;
  const rows = await db.all('SELECT id, series FROM image_refs WHERE series IS NOT NULL');
  const segs = R2.enabled() ? await db.all('SELECT * FROM image_index_segments WHERE charts_key IS NOT NULL ORDER BY min_id') : [];
  const seen = new Set(rows.map(r => r.id));
  const fromSegs = (await Promise.all(segs.map(readSegmentCharts))).flat().filter(c => !seen.has(c.id));
  charts = { version: idx.version, list: [...fromSegs.map(c => ({ id: c.id, series: cleanSeries(c.series) })), ...rows.map(r => ({ id: r.id, series: cleanSeries(r.series) }))] };
  return charts;
}

/**
 * Move the fingerprints and chart data of panels still held in the database into new segments on R2 (oldest first,
 * up to `batch` panels per segment), then clear them from the rows. minPanels: leave fewer waiting panels where they are
 * (the daily run on Vercel waits for a few thousand, so it does not write a small segment every day).
 */
async function exportIndex({ batch = 100000, minPanels = 1, log = () => {} } = {}) {
  if (!R2.enabled()) return { skipped: 'Cloudflare R2 is not configured' };
  const out = { segments: 0, panels: 0, charts: 0 };
  for (;;) {
    const rows = await db.all(`SELECT ${META_COLS}, hashes, series FROM image_refs WHERE hashes IS NOT NULL ORDER BY id LIMIT $1`, [batch]);
    if (!rows.length || rows.length < minPanels) break;
    const { ids, h, n } = hashRows(rows);
    const chartList = rows.filter(r => r.series).map(r => [r.id, r.series]);
    const tag = `${rows[0].id}-${rows[rows.length - 1].id}-${crypto.randomBytes(3).toString('hex')}`;
    const key = `imgindex/seg-${tag}.bin`, chartsKey = chartList.length ? `imgindex/seg-${tag}-charts.json.gz` : null;
    await R2.putObject(key, packSegment(ids, h, n));
    if (chartsKey) await R2.putObject(chartsKey, zlib.gzipSync(JSON.stringify(chartList)), 'application/gzip');
    // read back before clearing the rows: the database copy is only dropped once R2 holds an identical one
    const check = unpackSegment(await R2.getObject(key));
    if (check.ids.length !== n || (n && (check.ids[n - 1] !== ids[n - 1] || check.h[n * 12 - 1] !== h[n * 12 - 1]))) throw new Error(`image index segment ${key} did not read back correctly`);
    // the panels' display data goes with them (read back in writeMeta); the rows are then deleted from the database
    const meta = await writeMeta(tag, rows);
    await db.transaction(async client => {
      await setDocRanges(client, [...new Set(rows.map(r => r.doc_id))]);
      await client.query('INSERT INTO image_index_segments(key, charts_key, min_id, max_id, panels, charts, meta_key, meta_index) VALUES($1, $2, $3, $4, $5, $6, $7, $8)', [key, chartsKey, rows[0].id, rows[rows.length - 1].id, n, chartList.length, meta.key, JSON.stringify(meta.index)]);
      await client.query('DELETE FROM image_refs WHERE id = ANY($1::int[])', [rows.map(r => r.id)]);
    });
    out.segments++; out.panels += n; out.charts += chartList.length;
    log(`image index: segment ${key} (${n} panels, ${chartList.length} charts) on R2`);
    if (rows.length < batch) break;
  }
  if (out.segments) { await bumpVersion(); Object.assign(out, await compactIndex({ log })); }
  return out;
}

/**
 * Keep the number of segments small: when there are more than maxSegments, the smallest are merged into one of at most
 * mergeLimit panels. Panels of papers removed or re-indexed since are left out of the merged segment.
 */
async function compactIndex({ maxSegments = 40, mergeLimit = 300000, log = () => {} } = {}) {
  if (!R2.enabled()) return { merged: 0 };
  const all = await db.all('SELECT * FROM image_index_segments ORDER BY panels, id');
  if (all.length <= maxSegments) return { merged: 0 };
  // segments with their panel data on R2 (all of them once scripts/image-refs-to-r2.js has run)
  const segs = all.filter(s => s.meta_key);
  const pick = [];
  let size = 0;
  for (const s of segs) { if (pick.length >= 2 && size + s.panels > mergeLimit) break; pick.push(s); size += s.panels; }
  if (pick.length < 2) return { merged: 0 };
  const parts = await Promise.all(pick.map(readSegment));
  const chartParts = (await Promise.all(pick.map(readSegmentCharts))).flat();
  const minId = Math.min(...pick.map(s => s.min_id)), maxId = Math.max(...pick.map(s => s.max_id));
  // current panels: their paper still indexed and the id within its ref_min..ref_max
  const metaRows = new Map();
  for (const s of pick) for (const n of metaChunksFor(s, -Infinity, Infinity)) for (const [id, r] of await readMetaChunk(s.meta_key, n)) metaRows.set(id, r);
  const docs = new Map((await db.all('SELECT id, ref_min, ref_max FROM image_ref_docs WHERE id = ANY($1::int[])', [[...new Set([...metaRows.values()].map(r => r.doc_id))]])).map(d => [d.id, d]));
  const alive = new Set([...metaRows.values()].filter(r => { const d = docs.get(r.doc_id); return d && d.ref_min !== null && r.id >= d.ref_min && r.id <= d.ref_max; }).map(r => r.id));
  const ids = new Int32Array(size), h = new Uint32Array(size * 12);
  let n = 0;
  for (const p of parts) for (let i = 0; i < p.ids.length; i++) {
    if (!alive.has(p.ids[i])) continue;
    ids[n] = p.ids[i]; h.set(p.h.subarray(i * 12, i * 12 + 12), n * 12); n++;
  }
  const chartList = chartParts.filter(c => alive.has(c.id)).map(c => [c.id, c.series]);
  const tag = `${minId}-${maxId}-${crypto.randomBytes(3).toString('hex')}`;
  const key = `imgindex/seg-${tag}.bin`, chartsKey = chartList.length ? `imgindex/seg-${tag}-charts.json.gz` : null;
  await R2.putObject(key, packSegment(ids, h, n));
  if (chartsKey) await R2.putObject(chartsKey, zlib.gzipSync(JSON.stringify(chartList)), 'application/gzip');
  if (unpackSegment(await R2.getObject(key)).ids.length !== n) throw new Error(`merged image index segment ${key} did not read back correctly`);
  const meta = await writeMeta(tag, [...metaRows.values()].filter(r => alive.has(r.id)).sort((a, b) => a.id - b.id));
  await db.transaction(async client => {
    await client.query('INSERT INTO image_index_segments(key, charts_key, min_id, max_id, panels, charts, meta_key, meta_index) VALUES($1, $2, $3, $4, $5, $6, $7, $8)', [key, chartsKey, minId, maxId, n, chartList.length, meta.key, JSON.stringify(meta.index)]);
    await client.query('DELETE FROM image_index_segments WHERE id = ANY($1::int[])', [pick.map(s => s.id)]);
  });
  await bumpVersion();
  for (const s of pick) {
    await R2.deleteObject(s.key);
    if (s.charts_key) await R2.deleteObject(s.charts_key);
    for (let c = 0; c < JSON.parse(s.meta_index || '[]').length; c++) await R2.deleteObject(`${s.meta_key}-${c}.json.gz`).catch(() => null);
  }
  log(`image index: ${pick.length} segments merged into ${key} (${n} panels)`);
  return { merged: pick.length };
}

// --- panel display data on R2
// An exported panel's row (paper, figure, panel label, type, thumbnail key, size) is kept with its segment on R2 in
// gzipped JSON chunks of META_CHUNK panels, and the row is deleted from the database (7-9 Nov 2026: 617,000 rows, 158 MB of
// Neon). A paper's current panels are those with ids in its ref_min..ref_max range: panels of a re-indexed or removed
// paper stay in their segment until it is merged, but are no longer reported.
const META_CHUNK = 5000;
const META_COLS = 'id, doc_id, source, figure, panel, type, thumb_key, w, h';
const metaRow = r => [r.id, r.doc_id, r.source, r.figure, r.panel, r.type, r.thumb_key, r.w, r.h];
const fromMeta = a => ({ id: a[0], doc_id: a[1], source: a[2], figure: a[3], panel: a[4], type: a[5], thumb_key: a[6], w: a[7], h: a[8] });
const metaChunkCache = new Map();   // chunk key -> Map(id -> row); chunks never change once written

/** Write rows (sorted by id) as meta chunks for a segment tag; read back before the rows may be deleted -> { key, index } */
async function writeMeta(tag, rows) {
  const key = `imgindex/seg-${tag}-meta`, index = [];
  for (let i = 0, n = 0; i < rows.length; i += META_CHUNK, n++) {
    const part = rows.slice(i, i + META_CHUNK);
    await R2.putObject(`${key}-${n}.json.gz`, zlib.gzipSync(JSON.stringify(part.map(metaRow))), 'application/gzip');
    index.push(part[0].id);
  }
  for (let n = 0; n < index.length; n++) {
    const back = JSON.parse(zlib.gunzipSync(await R2.getObject(`${key}-${n}.json.gz`)).toString('utf8'));
    const want = rows.slice(n * META_CHUNK, (n + 1) * META_CHUNK);
    if (back.length !== want.length || back[back.length - 1][0] !== want[want.length - 1].id) throw new Error(`panel data ${key}-${n} did not read back correctly`);
  }
  return { key, index };
}

async function readMetaChunk(key, n) {
  const k = `${key}-${n}.json.gz`;
  if (!metaChunkCache.has(k)) {
    const rows = JSON.parse(zlib.gunzipSync(await R2.getObject(k)).toString('utf8')).map(fromMeta);
    if (metaChunkCache.size > 80) metaChunkCache.delete(metaChunkCache.keys().next().value);
    metaChunkCache.set(k, new Map(rows.map(r => [r.id, r])));
  }
  return metaChunkCache.get(k);
}

/** Chunk numbers of a segment that may hold ids lo..hi */
function metaChunksFor(seg, lo, hi) {
  const index = JSON.parse(seg.meta_index || '[]'), out = [];
  for (let n = 0; n < index.length; n++) if (index[n] <= hi && (n + 1 >= index.length || index[n + 1] > lo)) out.push(n);
  return out;
}

/**
 * Current panels by id, with their paper: the rows still in the database, then the segments' panel data on R2.
 * Returns Map(id -> { id, doc_id, source, figure, panel, type, thumb_key, w, h, doi, title, journal, year, url, note })
 */
async function refRows(ids) {
  ids = [...new Set(ids.map(Number))];
  const found = new Map();
  if (!ids.length) return found;
  for (const r of await db.all(`SELECT ${META_COLS} FROM image_refs WHERE id = ANY($1::int[])`, [ids])) found.set(r.id, r);
  const rest = ids.filter(i => !found.has(i));
  if (rest.length && R2.enabled()) {
    const segs = await db.all('SELECT * FROM image_index_segments WHERE meta_key IS NOT NULL ORDER BY min_id');
    for (const id of rest) {
      for (const s of segs) {
        if (id < s.min_id || id > s.max_id) continue;
        let r = null;
        for (const n of metaChunksFor(s, id, id)) { r = (await readMetaChunk(s.meta_key, n)).get(id); if (r) break; }
        if (r) { found.set(id, { ...r, onR2: true }); break; }
      }
    }
  }
  const docIds = [...new Set([...found.values()].map(r => r.doc_id))];
  const docs = new Map((await db.all('SELECT id, doi, title, journal, year, url, note, ref_min, ref_max FROM image_ref_docs WHERE id = ANY($1::int[])', [docIds])).map(d => [d.id, d]));
  const out = new Map();
  for (const [id, r] of found) {
    const d = docs.get(r.doc_id);
    if (!d) continue;   // paper removed
    if (r.onR2 && !(d.ref_min !== null && id >= d.ref_min && id <= d.ref_max)) continue;   // an earlier indexing of the paper
    const { onR2, ...row } = r;
    out.set(id, { ...row, doi: d.doi, title: d.title, journal: d.journal, year: d.year, url: d.url, note: d.note });
  }
  return out;
}

/**
 * Keep each paper's ref_min..ref_max on the panels it has in the database now (before exported rows are deleted): a
 * paper indexed again (its rows above the old range) gets the new range, otherwise the range is widened
 */
async function setDocRanges(client, docIds) {
  if (!docIds.length) return;
  await client.query(`UPDATE image_ref_docs d SET
      ref_min = CASE WHEN d.ref_min IS NULL OR d.ref_max IS NULL OR r.lo > d.ref_max THEN r.lo ELSE LEAST(d.ref_min, r.lo) END,
      ref_max = CASE WHEN d.ref_min IS NULL OR d.ref_max IS NULL OR r.lo > d.ref_max THEN r.hi ELSE GREATEST(d.ref_max, r.hi) END
    FROM (SELECT doc_id, min(id) AS lo, max(id) AS hi FROM image_refs WHERE doc_id = ANY($1::int[]) GROUP BY doc_id) r WHERE d.id = r.doc_id`, [docIds]);
}

/** Remove every thumbnail of a paper on R2 (also those of panels already exported) */
async function dropThumbs(source, docId) {
  if (!R2.enabled()) return;
  const list = await R2.listObjects(`image-refs/${source}/${docId}/`).catch(() => []);
  for (let i = 0; i < list.length; i += 8) await Promise.all(list.slice(i, i + 8).map(o => R2.deleteObject(o.key).catch(() => null)));
}

// --- multi-index hashing: exact search that does not slow down as the databases grow
// Each 64-bit hash is cut into four 16-bit chunks. Two hashes at most 7 bits apart differ in at most 1 bit in at least
// one chunk (pigeonhole), so looking up every chunk value within 1 bit (17 values per chunk) finds every reference
// panel the full comparison would accept (WHOLE = 6, WINDOW = 5): the candidates below are then compared exactly as before.

const chunk = (h, l, c) => (c === 0 ? h >>> 16 : c === 1 ? h & 0xffff : c === 2 ? l >>> 16 : l & 0xffff);

/** CSR table per chunk position over `count` hashes read by at(i) -> [hi, lo] */
function chunkTable(count, at) {
  const tables = [];
  for (let c = 0; c < 4; c++) {
    const offsets = new Uint32Array(65537);
    for (let i = 0; i < count; i++) { const [h, l] = at(i); offsets[chunk(h, l, c) + 1]++; }
    for (let v = 0; v < 65536; v++) offsets[v + 1] += offsets[v];
    const fill = offsets.slice(0, 65536), entries = new Int32Array(count);
    for (let i = 0; i < count; i++) { const [h, l] = at(i); entries[fill[chunk(h, l, c)]++] = i; }
    tables.push({ offsets, entries });
  }
  return tables;
}

/** whole: the whole-panel hash of every reference panel; windows: its five crop-window hashes (entry = panel * 5 + window) */
function mihIndex(n, h) {
  return {
    whole: chunkTable(n, i => [h[i * 12], h[i * 12 + 1]]),
    windows: chunkTable(n * 5, e => { const o = Math.floor(e / 5) * 12 + (e % 5 + 1) * 2; return [h[o], h[o + 1]]; })
  };
}

function lookup(tables, qh, ql, add) {
  for (let c = 0; c < 4; c++) {
    const v = chunk(qh, ql, c), { offsets, entries } = tables[c];
    for (let b = -1; b < 16; b++) {
      const key = b < 0 ? v : v ^ (1 << b);
      for (let i = offsets[key], end = offsets[key + 1]; i < end; i++) add(entries[i]);
    }
  }
}

/** Reference panel positions (ascending, as in a full scan) that may match a manuscript panel: Q = 8 orientations, W = 5 windows */
function mihCandidates(mih, Q, W) {
  const set = new Set();
  for (let k = 0; k < 8; k++) {
    lookup(mih.whole, Q[k * 2], Q[k * 2 + 1], i => set.add(i));                        // whole panel
    lookup(mih.windows, Q[k * 2], Q[k * 2 + 1], e => set.add(Math.floor(e / 5)));     // a crop of the published panel
  }
  if (W) for (let j = 0; j < 5; j++) lookup(mih.whole, W[j * 2], W[j * 2 + 1], i => set.add(i)); // the published panel is a crop
  return Int32Array.from(set).sort();
}

/**
 * Candidate matches for the manuscript panels: [{ panel, ref, how: whole|crop|contains, k (orientation 0-7), window, distance }].
 * panels: [{ id, hashes: [8 hex], windows: [5 hex] }]
 */
function candidates(idx, panels, limitPerPanel = 8, { scan = false } = {}) {
  const out = [];
  for (const p of panels) {
    if (!Array.isArray(p.hashes) || p.hashes.length !== 8 || !p.hashes.every(isHex)) continue;
    const Q = p.hashes.flatMap(x => [hi(x), lo(x)]);
    const W = (Array.isArray(p.windows) && p.windows.length === 5 && p.windows.every(isHex)) ? p.windows.flatMap(x => [hi(x), lo(x)]) : null;
    const found = [];
    // only the reference panels the chunk index can match (the same result as comparing with every panel: see mihIndex)
    const positions = scan || !idx.mih ? null : mihCandidates(idx.mih, Q, W);
    const total = positions ? positions.length : idx.n;
    for (let i = 0; i < total; i++) {
      const r = positions ? positions[i] : i;
      const o = r * 12;
      let best = null;
      // whole panel, any orientation
      for (let k = 0; k < 8; k++) {
        const d = popcnt(Q[k * 2] ^ idx.h[o]) + popcnt(Q[k * 2 + 1] ^ idx.h[o + 1]);
        if (d <= WHOLE && (!best || d < best.distance)) best = { how: 'whole', k, window: null, distance: d };
      }
      if (!best || best.distance > 2) {
        // the manuscript panel is a crop of the published one (any orientation)
        for (let j = 1; j < 6; j++) for (let k = 0; k < 8; k++) {
          const d = popcnt(Q[k * 2] ^ idx.h[o + j * 2]) + popcnt(Q[k * 2 + 1] ^ idx.h[o + j * 2 + 1]);
          if (d <= WINDOW && (!best || d < best.distance)) best = { how: 'crop', k, window: j - 1, distance: d };
        }
        // the published panel is a crop of the manuscript panel
        if (W) for (let j = 0; j < 5; j++) {
          const d = popcnt(W[j * 2] ^ idx.h[o]) + popcnt(W[j * 2 + 1] ^ idx.h[o + 1]);
          if (d <= WINDOW && (!best || d < best.distance)) best = { how: 'contains', k: 0, window: j, distance: d };
        }
      }
      if (best) found.push({ panel: p.id, ref: idx.ids[r], ...best });
    }
    found.sort((a, b) => a.distance - b.distance);
    out.push(...found.slice(0, limitPerPanel));
  }
  return out;
}

// --- pixel verification on the thumbnails

const WIN_BOX = (w, h, j, f = 0.75) => { const cw = Math.round(w * f), ch = Math.round(h * f), dx = w - cw, dy = h - ch; const [x, y] = [[dx / 2, dy / 2], [0, 0], [dx, 0], [0, dy], [dx, dy]][j]; return { x: Math.round(x), y: Math.round(y), w: cw, h: ch }; };

function ncc64(a, b) {
  const n = a.length;
  let ma = 0, mb = 0;
  for (let i = 0; i < n; i++) { ma += a[i]; mb += b[i]; }
  ma /= n; mb /= n;
  let sab = 0, saa = 0, sbb = 0;
  for (let i = 0; i < n; i++) { const x = a[i] - ma, y = b[i] - mb; sab += x * y; saa += x * x; sbb += y * y; }
  return saa > 1 && sbb > 1 ? sab / Math.sqrt(saa * sbb) : 0;
}

const fromDataUrl = s => { const m = /^data:image\/(?:jpeg|png);base64,(.+)$/.exec(String(s || '')); return m ? Buffer.from(m[1], 'base64') : null; };

async function verify(E, qThumb, rThumb, c) {
  try {
    const q = decodeImage(qThumb), r = decodeImage(rThumb);
    if (!q || !r) return null;
    const gq = E.toGray(q), gr = E.toGray(r);
    const qBox = c.how === 'contains' ? WIN_BOX(gq.w, gq.h, c.window) : { x: 0, y: 0, w: gq.w, h: gq.h };
    const rBox = c.how === 'crop' ? WIN_BOX(gr.w, gr.h, c.window) : { x: 0, y: 0, w: gr.w, h: gr.h };
    const a = E.orient(E.resizeGray(gq, 48, 48, qBox), c.k % 4, c.k >= 4).g;
    const b = E.resizeGray(gr, 48, 48, rBox).g;
    return ncc64(a, b);
  } catch { return null; }
}

/** Pixel correlation (-1..1) of two thumbnails (data URLs or buffers) aligned as candidate c ({ how, k, window }), or null */
async function verifyThumbs(qThumb, rThumb, c) {
  const q = Buffer.isBuffer(qThumb) ? qThumb : fromDataUrl(qThumb), r = Buffer.isBuffer(rThumb) ? rThumb : fromDataUrl(rThumb);
  if (!q || !r) return null;
  const { E } = await lib();
  return verify(E, q, r, c);
}

async function refThumb(key) {
  if (!key || !R2.enabled()) return null;
  const res = await fetch(R2.presign('GET', key)).catch(() => null);
  return res && res.ok ? Buffer.from(await res.arrayBuffer()) : null;
}

const describe = c => {
  const rot = (c.k % 4) * 90, parts = [];
  if (c.k >= 4) parts.push('mirrored');
  if (rot) parts.push(`rotated ${rot > 180 ? rot - 360 : rot}°`);
  if (c.how === 'crop') parts.push('cropped from the published figure');
  if (c.how === 'contains') parts.push('the published figure is a crop of this panel');
  return parts.length ? parts.join(', ') : 'same orientation';
};

/**
 * Compare manuscript panels (and chart data) with all reference databases.
 * panels: [{ id, label, hashes[8], windows[5], thumb (data URL) }]; charts: browser seriesFingerprints.
 * Returns { matches: [...], charts: [...], searched: { panels, refs, bySource } }
 */
async function matchManuscript(panels, chartList = []) {
  const idx = await loadIndex();
  const { E } = await lib();
  const searched = { panels: panels.length, refs: idx.n, bySource: await sourceCounts() };
  const cands = idx.n ? candidates(idx, panels) : [];
  const matches = [];
  if (cands.length) {
    const refIds = [...new Set(cands.map(c => c.ref))].slice(0, 400);
    const byId = await refRows(refIds);
    const panelById = new Map(panels.map(p => [p.id, p]));
    const thumbs = new Map();
    for (const c of cands) {
      const ref = byId.get(c.ref);
      if (!ref) continue;
      const p = panelById.get(c.panel);
      const q = fromDataUrl(p?.thumb);
      if (!thumbs.has(ref.id)) thumbs.set(ref.id, await refThumb(ref.thumb_key));
      const rt = thumbs.get(ref.id);
      const corr = q && rt ? await verify(E, q, rt, c) : null;
      // at least 80 % similar pixel by pixel; without pictures to compare, only near-identical whole-panel fingerprints
      if (corr === null ? c.distance > 2 || c.how !== 'whole' : corr < VERIFY) continue;
      matches.push({
        panel: c.panel, panelLabel: p?.label || c.panel, refId: ref.id, source: ref.source, sourceName: SOURCES[ref.source]?.short || ref.source,
        figure: ref.panel || ref.figure, doi: ref.doi, title: ref.title, journal: ref.journal, year: ref.year, url: ref.url, note: ref.note, how: c.how, distance: c.distance,
        correlation: corr === null ? null : Math.round(corr * 100) / 100, similarity: corr === null ? null : Math.round(corr * 100), k: c.k, window: c.window ?? null,
        transform: { rotation: (c.k % 4) * Math.PI / 2, flip: c.k >= 4, scale: 1 }, description: describe(c),
        level: (corr ?? (c.distance <= 2 ? 1 : 0)) >= 0.9 && c.distance <= 4 ? 'high' : 'medium', hasThumb: !!rt
      });
    }
  }
  // one row per (panel, paper): keep the closest
  const best = new Map();
  for (const m of matches.sort((a, b) => (b.correlation ?? 0) - (a.correlation ?? 0) || a.distance - b.distance)) {
    const k = `${m.panel}|${m.doi || m.title}`;
    if (!best.has(k)) best.set(k, m);
  }
  const chartOut = [];
  const mine = cleanSeries(chartList);
  if (mine.length) {
    const cs = await loadCharts();
    let hits = [];
    for (const r of cs.list) for (const s of r.series) for (const m of mine) { const c = sameSeries(m, s); if (c) hits.push({ chart: m.label, refId: r.id, source: r.id, kind: m.kind, correlation: Math.round(c * 10000) / 10000 }); }
    hits = confirmChartHits(hits).map(({ source, kind, ...h }) => ({ ...h, correlation: Math.round(h.correlation * 1000) / 1000 }));
    if (hits.length) {
      const byId = await refRows(hits.map(h => h.refId));
      const seen = new Set();
      for (const h of hits.sort((a, b) => b.correlation - a.correlation)) {
        const r = byId.get(h.refId);
        if (!r || seen.has(`${h.chart}|${r.id}`)) continue;
        seen.add(`${h.chart}|${r.id}`);
        chartOut.push({ ...h, source: r.source, sourceName: SOURCES[r.source]?.short || r.source, figure: r.panel, doi: r.doi, title: r.title, journal: r.journal, year: r.year, url: r.url, note: r.note });
      }
    }
  }
  return { matches: [...best.values()].slice(0, 60), charts: chartOut.slice(0, 30), searched };
}

// ------------------------------------------------------------------ status / browsing

async function sourceCounts() {
  const rows = await db.all(`SELECT source, COUNT(*) FILTER (WHERE status = 'done')::int AS papers, COALESCE(SUM(panels), 0)::int AS panels, COALESCE(SUM(figures), 0)::int AS figures,
      COUNT(*) FILTER (WHERE status = 'error')::int AS errors, COUNT(*) FILTER (WHERE status IN ('missing', 'no-figures'))::int AS empty, MAX(indexed_at) AS updated
    FROM image_ref_docs GROUP BY source`);
  return Object.fromEntries(Object.keys(SOURCES).map(s => { const r = rows.find(x => x.source === s) || {}; return [s, { name: SOURCES[s].name, papers: r.papers || 0, figures: r.figures || 0, panels: r.panels || 0, errors: r.errors || 0, empty: r.empty || 0, updated: r.updated || null }]; }));
}

async function status() {
  const bySource = await sourceCounts();
  const maxPjps = await db.one("SELECT MAX(source_key::int) AS m FROM image_ref_docs WHERE source = 'pjps' AND source_key ~ '^[0-9]+$' AND status <> 'error'");
  return { bySource, newestPjpsId: maxPjps?.m || null, thumbnails: R2.enabled() ? 'Cloudflare R2' : 'not stored (R2 not configured)', thresholds: { whole: WHOLE, window: WINDOW, verify: VERIFY } };
}

async function listDocs({ source = '', q = '', status: st = '', page = 1, per = 25 } = {}) {
  per = Math.min(Math.max(parseInt(per, 10) || 25, 1), 100);
  page = Math.max(parseInt(page, 10) || 1, 1);
  const args = [], where = [];
  if (SOURCES[source]) { args.push(source); where.push(`source = $${args.length}`); }
  if (st) { args.push(st); where.push(`status = $${args.length}`); }
  if (q) { args.push(`%${q}%`); where.push(`(title ILIKE $${args.length} OR doi ILIKE $${args.length} OR source_key ILIKE $${args.length})`); }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = (await db.one(`SELECT COUNT(*)::int AS n FROM image_ref_docs ${w}`, args)).n;
  const docs = await db.all(`SELECT id, source, source_key, doi, title, journal, year, url, note, status, figures, panels, error, indexed_at FROM image_ref_docs ${w} ORDER BY indexed_at DESC LIMIT ${per} OFFSET ${(page - 1) * per}`, args);
  return { total, page, per, docs };
}

// ------------------------------------------------------------------ source 7: open-access papers of the major publishers

/** Figures of one open-access PMC paper into the database (shared by the PubMed Central and publisher sources) */
async function indexPmcPaper(source, pmcid, meta, out) {
  const AF = require('./authorFigures');
  try {
    const figs = await AF.figuresOf(pmcid);   // retries PMC, falls back to Europe PMC; throws when neither answered
    const images = [];
    for (const f of figs) {
      const r = await download(f.url, { timeout: 45000, max: 30e6 });
      const img = r.ok ? await decodeAny(r.buffer) : null;
      if (img && img.width >= 80 && img.height >= 80) images.push({ ...img, label: f.label });
    }
    const doc = await storeDoc(source, pmcid, meta, images, figs.length ? {} : { status: 'no-figures', error: NO_FIGURES });
    out.papers++; out.figures += images.length; out.panels += doc.panels;
  } catch (e) {
    out.errors.push(`${pmcid}: ${e.message}`);
    await markDoc(source, pmcid, 'error', meta, e.message).catch(() => {});
  }
}
// recorded when PMC and Europe PMC both answered and the paper really has no figures (not retried)
const NO_FIGURES = 'No figures in the article (PMC and Europe PMC)';

/**
 * Papers recorded as failed, or as figure-less before figure fetching retried and fell back to Europe PMC (PMC throttling
 * made many look empty). At most `limit`, oldest attempt first; a paper retried today is left for later.
 */
async function retryList(source, limit) {
  if (limit <= 0) return [];
  return db.all(`SELECT source_key, doi, title, journal, year, url, note FROM image_ref_docs
    WHERE source = $1 AND (status = 'error' OR (status = 'no-figures' AND error IS DISTINCT FROM $2)) AND indexed_at < now() - interval '1 day'
    ORDER BY indexed_at LIMIT $3`, [source, NO_FIGURES, limit]);
}

// Europe PMC PUBLISHER field; IEEE has almost no papers in PMC and is checked through Crossref only
const OA_PUBLISHERS = ['MDPI', 'Elsevier', 'Springer', 'Nature', 'BioMed Central', 'Wiley', 'Frontiers Media', 'Public Library of Science', 'Taylor & Francis',
  'SAGE', 'Oxford University Press', 'Cambridge University Press', 'Wolters Kluwer', 'American Chemical Society', 'Dove Medical Press', 'Hindawi'];
const OA_TOPICS = '(pharmacology OR pharmaceutical OR pharmaceutics OR "drug delivery" OR "medicinal plant" OR phytochemical OR "western blot" OR immunohistochemistry OR histopathology OR "flow cytometry")';

/**
 * Open-access figures from the journals of the major publishers (MDPI, Elsevier, Springer Nature / BMC, Wiley, Frontiers,
 * PLOS, Taylor & Francis, SAGE, OUP, CUP, Wolters Kluwer, ACS, Dove, Hindawi) in pharmacy and biomedicine, newest first.
 * The publishers take turns; each keeps its own Europe PMC cursor, so a run continues where the last one stopped.
 */
async function indexPublisherOa({ limit = 100, publishers = OA_PUBLISHERS, budgetMs = Infinity, concurrency = 3, restart = false } = {}, update = () => {}) {
  const started = Date.now();
  const state = restart ? {} : JSON.parse((await db.getMeta('imgref_pub_cursors')) || '{}');
  const done = new Set((await db.all("SELECT source_key FROM image_ref_docs WHERE source = 'publisher' AND status IN ('done', 'no-figures')")).map(r => r.source_key));
  const out = { papers: 0, figures: 0, panels: 0, skipped: 0, retried: 0, errors: [], stoppedEarly: false, byPublisher: {} };
  const list = (await retryList('publisher', Math.floor(limit / 4))).map(r => ({ pmcid: r.source_key, meta: r }));
  out.retried = list.length;
  const perPublisher = Math.max(1, Math.ceil((limit - list.length) / publishers.length));
  for (const p of publishers) {
    const st = state[p] || { cursor: '*', done: false, total: null };
    let taken = 0;
    while (!st.done && taken < perPublisher && list.length < limit && Date.now() - started < budgetMs) {
      const q = `PUBLISHER:"${p}" AND OPEN_ACCESS:y AND IN_PMC:y AND HAS_FT:y AND ${OA_TOPICS}`;
      const r = await getJson(`https://www.ebi.ac.uk/europepmc/webservices/rest/search?format=json&resultType=core&pageSize=100&sort=P_PDATE_D%20desc&cursorMark=${encodeURIComponent(st.cursor)}&query=${encodeURIComponent(q)}`, { ttl: 0, timeout: 45000, retries: 2 });
      if (!r.ok) { out.errors.push(`${p}: Europe PMC search failed (${r.status || r.error})`); break; }
      st.total = r.data?.hitCount ?? st.total;
      const results = r.data?.resultList?.result || [];
      const nextCursor = r.data?.nextCursorMark;
      let used = 0;
      for (const x of results) {
        used++;
        if (!x.pmcid || done.has(x.pmcid) || list.some(l => l.pmcid === x.pmcid)) { out.skipped++; continue; }
        list.push({ pmcid: x.pmcid, meta: { doi: x.doi || null, title: x.title, journal: x.journalInfo?.journal?.title || x.journalTitle || null, year: x.pubYear || null, url: `https://pmc.ncbi.nlm.nih.gov/articles/${x.pmcid}/`, note: `Open access, ${p} (${x.license || 'licence on the article page'})` } });
        if (++taken >= perPublisher || list.length >= limit) break;
      }
      // the cursor moves on only when the whole page was used, so nothing on it is skipped
      if (used >= results.length) {
        const end = !results.length || !nextCursor || nextCursor === st.cursor;
        st.cursor = nextCursor || st.cursor;
        st.done = end;
      } else break;
    }
    state[p] = st;
    out.byPublisher[p] = taken;
  }
  await db.setMeta('imgref_pub_cursors', JSON.stringify(state));
  let next = 0;
  const worker = async () => {
    while (next < list.length) {
      if (Date.now() - started > budgetMs) { out.stoppedEarly = true; return; }
      const { pmcid, meta } = list[next++];
      await indexPmcPaper('publisher', pmcid, meta, out);
      update(`${pmcid}: ${out.papers} papers, ${out.panels} panels indexed (${next}/${list.length})`, 5 + next / Math.max(1, list.length) * 93);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, list.length || 1) }, worker));
  out.available = Object.fromEntries(publishers.map(p => [p, state[p]?.total ?? null]));
  out.errors = out.errors.slice(0, 30);
  return out;
}

/**
 * Daily growth of the image databases on the web platform (second cron): retracted cases first (until all are in),
 * then the publishers' open-access papers, then PubMed Central, each with part of the time budget.
 */
async function growImageDatabases({ budgetMs = 240000 } = {}) {
  const started = Date.now();
  const left = share => Math.max(0, Math.min(share, budgetMs - (Date.now() - started)));
  const out = {};
  // newly published PJPS papers first (figures and full text), so a manuscript already published is recognised the next day
  out.pjps = await indexPjps({ limit: 25, budgetMs: left(budgetMs * 0.3), concurrency: 2, retryRecent: 40 }).catch(e => ({ error: e.message }));
  out.retracted = await indexRetracted({ limit: 60, budgetMs: left(budgetMs * 0.4) }).catch(e => ({ error: e.message }));
  out.publisher = await indexPublisherOa({ limit: 50, budgetMs: left(budgetMs * 0.3) }).catch(e => ({ error: e.message }));
  out.pmc = await indexPmc({ limit: 40, budgetMs: left(budgetMs) }).catch(e => ({ error: e.message }));
  // fingerprints move to R2 once a few thousand panels are waiting (a small daily segment would only add files)
  out.exported = await exportIndex({ minPanels: 5000, batch: 50000 }).catch(e => ({ error: e.message }));
  const brief = o => (o && !o.error ? { papers: o.papers, panels: o.panels, errors: (o.errors || []).length } : o);
  return { pjps: out.pjps && !out.pjps.error ? { articles: out.pjps.articles, panels: out.pjps.panels, errors: (out.pjps.errors || []).length } : out.pjps, retracted: brief(out.retracted), publisher: brief(out.publisher), pmc: brief(out.pmc), exported: out.exported, seconds: Math.round((Date.now() - started) / 1000) };
}

/** A paper's current panels: rows still in the database and its exported panels' data on R2 */
async function panelsOf(docId) {
  const shape = r => ({ id: r.id, figure: r.figure, panel: r.panel, type: r.type, w: r.w, h: r.h, has_thumb: !!r.thumb_key });
  const out = new Map((await db.all(`SELECT ${META_COLS} FROM image_refs WHERE doc_id = $1`, [docId])).map(r => [r.id, shape(r)]));
  const d = await db.one('SELECT ref_min, ref_max FROM image_ref_docs WHERE id = $1', [docId]);
  if (d && d.ref_min !== null && R2.enabled()) {
    const segs = await db.all('SELECT * FROM image_index_segments WHERE meta_key IS NOT NULL AND min_id <= $2 AND max_id >= $1', [d.ref_min, d.ref_max]);
    for (const s of segs) for (const n of metaChunksFor(s, d.ref_min, d.ref_max)) {
      for (const r of (await readMetaChunk(s.meta_key, n)).values()) if (r.doc_id === docId && r.id >= d.ref_min && r.id <= d.ref_max && !out.has(r.id)) out.set(r.id, shape(r));
    }
  }
  return [...out.values()].sort((a, b) => a.id - b.id);
}
const thumbKey = async id => (await refRows([id])).get(Number(id))?.thumb_key || null;

module.exports = {
  SOURCES, indexRsiid, indexBiofors, indexBinder, fingerprintFigures, storeDoc, deleteDoc, indexPjps, indexPjpsArticle, pjpsArticle, pjpsText, savePjpsArticle, loadPjpsArticles, pjpsDatasetMeta, latestPjpsId, indexRetracted, indexPmc, indexPublisherOa, growImageDatabases, indexUpload,
  matchManuscript, candidates, verifyThumbs, VERIFY, loadIndex, loadCharts, exportIndex, compactIndex, packSegment, unpackSegment, refRows, writeMeta, setDocRanges, META_COLS, status, sourceCounts, listDocs, panelsOf, thumbKey, refThumb, pearson, sameSeries, confirmChartHits, cleanSeries
};
