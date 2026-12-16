// views/admin.js - Super Admin: integrity datasets, journal index lists, alert run; audit log and usage statistics
import { api, esc, $, $$, badge, toast, fmtDate, runJob, modal, state } from '../core.js';
import { renderImageDatabases, renderStorage } from './imageDatabases.js';

// imprints that each publisher list includes
const PUB_NOTE = {
  elsevier: 'Elsevier journals, incl. Cell Press, Academic Press, Pergamon, Saunders, Mosby',
  springer: 'Springer Nature journals, incl. Springer, Nature Portfolio, BioMed Central (BMC), Palgrave, Adis',
  wiley: 'John Wiley & Sons journals, incl. Wiley-Blackwell, Wiley-VCH, Hindawi',
  tandf: 'Taylor & Francis journals, incl. Routledge, CRC Press, Dove Medical Press',
  sage: 'SAGE Publications journals',
  mdpi: 'MDPI AG journals',
  oup: 'Oxford University Press journals',
  cup: 'Cambridge University Press journals',
  wkh: 'Wolters Kluwer Health journals, incl. Lippincott Williams & Wilkins and Medknow',
  acs: 'American Chemical Society (ACS) Publications journals',
  ieee: 'IEEE journals and transactions'
};

// Admin > Service health: the Similarity Report's Google search - whether the key and the engine ID reach the server,
// the last answer from Google and a one-search test (Google's own message when it refuses)
function webRow(w) {
  const set = w.googleKey && w.googleCx;
  const t = w.test || w.last;
  const state = !set ? badge(w.googleKey ? 'GOOGLE_CSE_CX missing' : w.googleCx ? 'GOOGLE_CSE_KEY missing' : 'not set up', 'bad')
    : w.googleOffUntil ? badge(w.googleWhy === 'quota' ? 'daily 100 used' : 'key refused', w.googleWhy === 'quota' ? 'warn' : 'bad')
      : t ? badge(t.ok ? 'working' : 'refused', t.ok ? 'good' : 'bad') : badge('set up, not used yet', 'neutral');
  const detail = w.test ? (w.test.ok ? `test search answered (${w.test.results} result(s))` : `Google answered HTTP ${w.test.status}: ${w.test.message || ''}`)
    : w.last ? (w.last.ok ? `last search answered ${fmtDate(w.last.at)}` : `last search refused ${fmtDate(w.last.at)}: ${w.last.message || ''}`) : '';
  const used = w.usedToday != null ? `<div class="muted" style="font-size:12px">Today: ${w.usedToday} of ${w.dailyLimit} searches used; the last ${w.reserved} are kept for the Similarity Report (Module 1 and the Galley Proof Checklist stop before them)</div>` : '';
  return `<tr><td><b>Similarity Report: Google web search</b><div class="muted">Google Programmable Search (GOOGLE_CSE_KEY + GOOGLE_CSE_CX): Google and ResearchGate passages, 26 searches per report, 100 free a day${w.brave ? '; a Brave key is also set and is tried first' : ''}. Now used: ${esc(w.provider || 'none')}.</div></td>
    <td>${state}</td><td class="num">${esc(detail)}${used}${set ? ' <button class="btn btn-sm" id="web-test" title="Makes one real search (one of the 100 a day)">Test</button>' : ''}</td></tr>`;
}

export async function renderAdmin(view) {
  const ds = await api('/api/admin/datasets');
  const desk = state.app.desktop;
  // View button for a dataset that has rows (read-only, searchable table)
  const viewBtn = (table, count, publisher = '') => (count ? ` <button class="btn btn-sm" data-dsview="${table}"${publisher ? ` data-pub="${publisher}"` : ''}>View</button>` : '');
  view.innerHTML = `
    <div class="page-head"><div><h1>Datasets, journal lists &amp; PJPS rules</h1><p>Integrity datasets used by every check, and the licensed journal index lists used by Journal Check and Find a Journal.${desk ? ' On the desktop these are copies synchronised from the web platform, which is what makes the offline checks possible.' : ' Desktop computers download copies of all of these at synchronisation for offline use.'}</p></div></div>


    <div class="card">
      <div class="card-head">
        <div>
          <h2>All available datasets</h2>
          <p class="muted" style="margin:4px 0 0">All integrity datasets and journal index lists with current row counts and uploaded dates.</p>
        </div>
        <div class="row">
          <button class="btn btn-sm" id="refresh">${desk ? 'Download from source now' : 'Refresh now'}</button>
          ${desk ? '' : '<button class="btn btn-sm" id="alerts">Run alerts now</button>'}
        </div>
      </div>
      <div class="table-wrap"><table class="t">
        <thead>
          <tr>
            <th>Dataset Name</th>
            <th>Type</th>
            <th class="num">Rows</th>
            <th>Uploaded date</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td><b>Retraction Watch</b><div class="muted">Retractions, expressions of concern and corrections (via Crossref)</div></td>
            <td>Integrity</td>
            <td class="num">${ds.retractionWatch?.count ? Number(ds.retractionWatch.count).toLocaleString() : '0'}</td>
            <td>${ds.retractionWatch?.loadedAt ? fmtDate(ds.retractionWatch.loadedAt) : badge('not loaded', 'warn')}</td>
            <td>${ds.retractionWatch?.count ? badge('active', 'good') : badge('pending', 'warn')}${viewBtn('retractions', ds.retractionWatch?.count)}</td>
          </tr>
          <tr>
            <td><b>Beall's list</b><div class="muted">Potential predatory publishers, standalone journals and hijacked journals</div></td>
            <td>Integrity</td>
            <td class="num">${ds.beall?.count ? Number(ds.beall.count).toLocaleString() : '0'}</td>
            <td>${ds.beall?.loadedAt ? fmtDate(ds.beall.loadedAt) : badge('not loaded', 'warn')}</td>
            <td>${ds.beall?.count ? badge('active', 'good') : badge('pending', 'warn')}${viewBtn('predatory', ds.beall?.count)}</td>
          </tr>
          <tr>
            <td><b>Problematic Paper Screener</b><div class="muted">Tortured phrases and scientific fingerprint detection (Cabanac et al.)</div></td>
            <td>Integrity</td>
            <td class="num">${ds.screener?.count ? Number(ds.screener.count).toLocaleString() : '0'}</td>
            <td>${ds.screener?.loadedAt ? fmtDate(ds.screener.loadedAt) : badge('not loaded', 'warn')}</td>
            <td>${ds.screener?.count ? badge('active', 'good') : badge('pending', 'warn')}${viewBtn('pps_fingerprints', ds.screener?.count)}</td>
          </tr>
          <tr>
            <td><b>FDA Orange Book</b><div class="muted">Approved Drug Products with Therapeutic Equivalence Evaluations (active ingredients, dosage forms, routes, NDA/ANDA numbers)</div></td>
            <td>Integrity</td>
            <td class="num">${(ds.fdaOrangeBook?.count || 0).toLocaleString()}</td>
            <td>${ds.fdaOrangeBook?.loadedAt ? fmtDate(ds.fdaOrangeBook.loadedAt) : badge('not loaded', 'warn')}</td>
            <td>${ds.fdaOrangeBook?.count ? badge('active', 'good') : badge('pending', 'warn')}${viewBtn('fda_orange_book', ds.fdaOrangeBook?.count)}</td>
          </tr>
          ${[
            ['NLM Catalog journal list', 'NCBI list of journals in PubMed and the NCBI databases: full titles, NLM / ISO abbreviations and ISSNs (journal resolution, Module 2 abbreviation check)', ds.nlm, 'nlm_journals'],
            ['DOAJ journal list', 'Directory of Open Access Journals: every DOAJ-listed journal with publisher, APC, licence and review process (Journal Check, predatory screening)', ds.doaj, 'doaj_journals'],
            ['Crossref journal title list', 'Every journal that registers DOIs with Crossref, with ISSNs and publisher (Module 1: is the cited journal real?)', ds.crossrefJournals, 'crossref_journals'],
            ['ISSN List of Title Word Abbreviations (LTWA)', 'Official ISO 4 word abbreviations (Module 2: expected abbreviation for journals not in the NLM Catalog)', ds.ltwa, 'ltwa_words'],
            ['Free-mail &amp; disposable e-mail domains', 'Public free-mail providers and throw-away mailbox domains (Module 4: author and suggested-reviewer addresses)', ds.emailDomains, 'email_domains'],
            ['JabRef journal abbreviations', 'Curated title → abbreviation lists of the JabRef project (CC0: life sciences, Index Medicus, ACS, engineering, mathematics …). Module 2: expected abbreviation for journals not in the NLM Catalog, before the word-by-word LTWA form', ds.jabrefAbbrevs, 'journal_abbrevs'],
            ['Stop Predatory Journals', 'Community list of predatory publishers, standalone journals and hijacked journals with the genuine website (archived since 2018; stored with Beall’s list). Modules 1 and 4', ds.stopPredatory, 'predatory'],
            ['PubMed Central journal list', 'Every journal that deposits its articles in PMC, with agreement status and embargo (NCBI). Module 1: “PMC” in the indexing line; journals that stopped participating are noted', ds.pmcJournals, 'pmc_journals'],
            ['Web of Science collections (Wikidata)', 'The Web of Science index (SCIE, SSCI, AHCI, ESCI) of about 15,000 journals, recorded on Wikidata (CC0) from the Clarivate Master Journal List, refreshed monthly. Fills the Clarivate Master Journal List row below until the Clarivate files are uploaded (an upload is never replaced). Modules 1 and 4: the exact WoS index of each cited journal', ds.wosWikidata, null],
            ['Papers flagged in integrity audits', 'Papers with major problems found in published audits and not (yet) retracted — Bioengineered paper-mill audit (Zenodo 15671466): image overlap, incorrect primers, missing ethics approval. Modules 1, 3 and 4; their figures go into the Module 5 retracted / flagged image database', ds.flaggedPapers, 'flagged_papers'],
            ['Journals withdrawn from DOAJ', 'DOAJ change logs (CC BY-SA, 2014 onwards): every withdrawal with its date and reason, downloaded monthly. Module 1 Journal Check: withdrawal for misconduct / not following best practice is a caution; ceasing or a dead website is noted only; a journal back in DOAJ is not flagged', ds.doajWithdrawn, null],
            ['miRBase microRNAs', 'Every mature microRNA by species (miRBase). Module 4: a named microRNA that is not known in the species studied (a human microRNA measured in rats), or that does not exist', ds.mirbase, 'mirbase']
          ].map(([name, desc, d, table]) => `<tr>
            <td><b>${name}</b><div class="muted">${desc}</div></td>
            <td>Journal index</td>
            <td class="num">${d?.count ? Number(d.count).toLocaleString() : '0'}</td>
            <td>${d?.loadedAt ? fmtDate(d.loadedAt) : badge('not loaded', 'warn')}</td>
            <td>${d?.count ? badge('active', 'good') : badge('pending', 'warn')}${table ? viewBtn(table, d?.count) : ''}</td>
          </tr>`).join('')}
          ${(b => `<tr>
            <td><b>PubMed Central full texts (similarity repository)</b><div class="muted">Open-access full texts from PubMed Central in the PJPS subject areas, loaded in bulk (about 2.25 million papers, newest first) and kept on cloud storage. The Similarity Report compares every manuscript with them. The count grows as each round of 50,000 papers is published.</div></td>
            <td>Similarity</td>
            <td class="num">${b?.docs ? `${Number(b.docs).toLocaleString()} papers${b.entries ? `<div class="muted">${b.entries >= 1e9 ? `${(b.entries / 1e9).toFixed(2)} billion` : `${(b.entries / 1e6).toFixed(1)} million`} index entries</div>` : ''}` : '0'}</td>
            <td>${b?.builtAt ? fmtDate(b.builtAt) : desk ? badge('web platform', 'neutral') : badge('not loaded', 'warn')}</td>
            <td>${b?.docs ? badge('active', 'good') : desk ? `${badge('web platform', 'neutral')}<div class="muted">Searched on the web platform</div>` : badge('pending', 'warn')}${viewBtn('pmc_fulltexts', b?.docs)}</td>
          </tr>`)(ds.pmcFullTexts)}
          ${(p => `<tr>
            <td><b>PJPS</b><div class="muted">Every article published on pjps.pk (Pakistan Journal of Pharmaceutical Sciences, 2007 onwards, Article in Press included): title, authors, volume and issue, DOI, keywords and abstract, with its full text in the PJPS text repository. The Similarity Report compares every manuscript with them and names a manuscript PJPS has already published. New articles are added by the daily update.</div></td>
            <td>Similarity</td>
            <td class="num">${p.count ? `${Number(p.count).toLocaleString()} articles${p.fullTexts ? `<div class="muted">${Number(p.fullTexts).toLocaleString()} full texts</div>` : ''}` : '0'}</td>
            <td>${p.loadedAt ? fmtDate(p.loadedAt) : badge('not loaded', 'warn')}</td>
            <td>${p.count ? badge('active', 'good') : badge('pending', 'warn')}${p.count && p.next && p.next > 1 && !desk ? `<div class="muted">Loading continues from article ${Number(p.next).toLocaleString()}</div>` : ''}${viewBtn('pjps_articles', p.count)}${desk ? '' : ` <button class="btn btn-sm" id="pjps-load">${p.count ? 'Continue loading' : 'Load all articles'}</button>`}</td>
          </tr>`)(ds.pjpsArticles || {})}
          ${(o => `<tr>
            <td><b>OpenAlex journal list</b><div class="muted">Every journal in OpenAlex (about 220,000) with all ISSNs, publisher, country, open-access and DOAJ status, APC, output and citation metrics (Journal Check when offline or when OpenAlex does not answer). Refreshed monthly.</div></td>
            <td>Journal index</td>
            <td class="num">${o.count ? Number(o.count).toLocaleString() : '0'}</td>
            <td>${o.loadedAt ? fmtDate(o.loadedAt) : badge('not loaded', 'warn')}</td>
            <td>${o.downloading ? `${badge('downloading', 'info')}<div class="muted">${Number(o.downloading.journals).toLocaleString()} journals so far</div>` : o.count ? badge('active', 'good') : !desk && !o.keyConfigured ? `${badge('needs API key', 'warn')}<div class="muted">Set OPENALEX_API_KEY (free at openalex.org)</div>` : badge('pending', 'warn')}${o.downloading ? '' : viewBtn('openalex_journals', o.count)}</td>
          </tr>`)(ds.openalexJournals || {})}
          ${(p => `<tr>
            <td><b>Major publisher journal lists</b><div class="muted">Every journal of the 11 major publishers and of Dove Medical Press (Dovepress, Taylor &amp; Francis Group: 137 journals, the 68 it publishes now taken from dovepress.com), imprints included (OpenAlex publisher hierarchy + Crossref title list). Confirms the publisher of a cited journal; these publishers register every article with Crossref, so an article missing there is a stronger warning. Refreshed monthly.</div></td>
            <td>Journal index</td>
            <td class="num">${p.count ? Number(p.count).toLocaleString() : '0'}</td>
            <td>${p.loadedAt ? fmtDate(p.loadedAt) : badge('not loaded', 'warn')}</td>
            <td>${p.count ? badge('active', 'good') : badge('pending', 'warn')}${viewBtn('publisher_journals', p.count)}${desk ? '' : ` <button class="btn btn-sm" id="pubj-load">${p.count ? 'Reload' : 'Load now'}</button>`}</td>
          </tr>
          ${(p.publishers || []).map(x => `<tr>
            <td style="padding-left:28px">&#8627; <b>${esc(x.name)}</b><div class="muted">${esc(PUB_NOTE[x.key] || `Journals of ${x.name}`)}</div></td>
            <td>Publisher list</td>
            <td class="num">${Number(x.count || 0).toLocaleString()}</td>
            <td>${p.loadedAt ? fmtDate(p.loadedAt) : badge('not loaded', 'warn')}</td>
            <td>${x.count ? badge('active', 'good') : badge('pending', 'warn')}${viewBtn('publisher_journals', x.count, x.key)}</td>
          </tr>`).join('')}`)(ds.publisherJournals || {})}
          <tr>
            <td><b>ICLAC Register of Misidentified Cell Lines</b><div class="muted">Cross-contaminated and misidentified human cell lines (ICLAC v14)</div></td>
            <td>Integrity</td>
            <td class="num">${(ds.iclac?.count || 581).toLocaleString()}</td>
            <td>${badge('Built-in (v14)', 'good')}</td>
            <td>${badge('active', 'good')}</td>
          </tr>
          <tr>
            <td><b>PubChem, ClinicalTrials.gov, Cellosaurus, Unpaywall &amp; ROR</b><div class="muted">Live look-ups: compound identity (CID, InChIKey), trial registration, cell-line identity and contamination (Module 4), legal open-access full text for claim checks (Module 3), institutions (Module 4)</div></td>
            <td>Integrity</td>
            <td class="num">Live APIs + Cache</td>
            <td>${badge('Live API', 'good')}</td>
            <td>${badge('active', 'good')}</td>
          </tr>
          <tr>
            <td><b>ORCID registry</b><div class="muted">Live look-ups in the public ORCID registry (about 20 million researcher records): iDs written in the manuscript (check digit, registered, owner's name), name + institution search for the other authors, employments, record age and claimed works; matched to the same iD's OpenAlex profile (publications, h-index, topics). Full Screening section 8 and Module 4</div></td>
            <td>Authors</td>
            <td class="num">Live API + Cache (7 days)</td>
            <td>${badge('Live API', 'good')}</td>
            <td>${badge('active', 'good')}</td>
          </tr>
          ${ds.lists.map(l => {
            const parts = (l.label || '').split(' — ');
            const title = parts[0];
            const desc = l.filename ? l.filename : (parts[1] || '');
            return `<tr>
              <td><b>${esc(title)}</b>${desc ? `<div class="muted">${esc(desc)}</div>` : ''}</td>
              <td>Journal list</td>
              <td class="num">${l.row_count ? Number(l.row_count).toLocaleString() : '—'}</td>
              <td>${l.uploaded_at ? fmtDate(l.uploaded_at) : badge('not uploaded', 'neutral')}</td>
              <td>${l.row_count ? badge('loaded', 'good') : badge('not uploaded', 'neutral')}</td>
            </tr>`;
          }).join('')}
        </tbody>
      </table></div>
      <p class="muted" style="margin:10px 0 0">${desk ? 'Synchronised from the web platform; use “Sync & offline queue” to update.' : 'Downloadable datasets refresh automatically every 7 days. Alerts and retraction monitoring run daily.'}</p>
      <div id="refresh-progress"></div>
    </div>

    ${literatureCard(ds.researchRecords, desk)}

    ${researchRecordsCard(ds.researchRecords, desk)}

    <div class="card" id="image-sources">
      <div class="card-head"><h2>Image Integrity sources</h2><span class="muted">Used by Module 5</span></div>
      <div class="muted">Loading…</div>
    </div>

    <div class="card" id="image-dbs"></div>

    <div class="card" id="storage"></div>

    <div class="card" id="pjps-rules">
      <div class="card-head"><h2>PJPS rules</h2><span class="muted">Used by Module 1 and Module 4</span></div>
      <div class="grid grid-2">
        <div class="field"><label>Recent references (Module 1)</label>
          <div class="row">At least <input id="rule-share" type="number" min="0" max="100" style="width:80px">% of references from the last <input id="rule-years" type="number" min="1" max="20" style="width:70px"> years</div>
          <div class="hint">A warning is shown in Check Bibliography when a manuscript falls below this share. 0 switches the warning off.</div>
          <button class="btn btn-sm" id="rule-save" style="margin-top:8px">Save rule</button></div>
        <div class="field"><label>Extra tortured phrases (Module 4)</label>
          <textarea id="tp-list" rows="6" class="mono" placeholder="tortured phrase = correct term&#10;e.g. medication conveyance = drug delivery"></textarea>
          <div class="hint">One per line, “phrase = correct term”. Added to the <span id="tp-builtin"></span> built-in phrases from the Problematic Paper Screener.</div>
          <button class="btn btn-sm" id="tp-save" style="margin-top:8px">Save phrases</button></div>
      </div>
    </div>

    <div class="card">
      <div class="card-head">
        <div>
          <h2>Journal index lists management</h2>
          ${desk ? '<p class="muted">Lists are uploaded by the Super Admin on the web platform.</p>' : `<p class="muted">Scopus, Web of Science (Clarivate), JCR, EBSCO, HEC HJRS, Index Copernicus and Google Scholar Metrics lists are licensed or behind logins, so upload the current CSV files your journal has access to. Columns are detected automatically (title, ISSN, eISSN, quartile, category). Excel files: save as <b>CSV UTF-8</b> first.</p>`}
        </div>
      </div>
      ${desk ? '' : `<ul class="muted" style="font-size:13px;margin:0 0 12px">
        <li><b>SJR</b>: scimagojr.com → Journal Rankings → Download data (gives Scopus quartiles).</li>
        <li><b>Scopus source list</b>: Elsevier “Scopus Sources” page → download the source list workbook → save as CSV (include the conference proceedings sheet for conference coverage).</li>
        <li><b>Web of Science</b>: scimagojr.com → Journal Rankings → “Only WoS Journals” → Download data.</li>
        <li><b>JCR</b>: Journal Citation Reports export (needs a JCR subscription).</li>
        <li><b>HEC HJRS</b>: hjrs.hec.gov.pk → journal list export (Category W/X/Y).</li>
        <li><b>Clarivate Master Journal List</b>: mjl.clarivate.com → sign in (free) → Downloads → the SCIE, SSCI, AHCI and ESCI files. Upload one file whose name contains the collection, or paste them into one sheet with a <b>Collection</b> column. Shows the exact Web of Science index.</li>
        <li><b>Index Copernicus</b>: journals.indexcopernicus.com → ICI Journals Master List → export the journals with their ICV value.</li>
        <li><b>Google Scholar Metrics</b>: scholar.google.com → Metrics → Top publications (by category) → copy the tables (title, h5-index, h5-median) into one sheet with a <b>Category</b> column.</li>
        <li><b>EBSCO</b>: ebsco.com/title-lists → download the title list of each database you need (Excel). To load several databases, paste them into one sheet and add a <b>Database</b> column, then save as CSV. A new upload replaces the previous EBSCO list.</li>
      </ul>`}
      <div class="table-wrap"><table class="t">
        <thead>
          <tr>
            <th>Dataset Name</th>
            <th class="num">Rows</th>
            <th>Uploaded date</th>
            <th>Actions</th>
          </tr>
        </thead>
        <tbody>
        ${ds.lists.map(l => {
          const parts = (l.label || '').split(' — ');
          const title = parts[0];
          const desc = l.filename ? l.filename : (parts[1] || '');
          return `<tr>
            <td><b>${esc(title)}</b>${desc ? `<div class="muted">${esc(desc)}</div>` : ''}</td>
            <td class="num">${l.row_count ? Number(l.row_count).toLocaleString() : '—'}</td>
            <td>${l.uploaded_at ? fmtDate(l.uploaded_at) : badge('not uploaded', 'neutral')}</td>
            <td class="row" style="flex-wrap:nowrap">${l.row_count ? `<button class="btn btn-sm" data-view="${l.type}">View</button>` : ''}${desk ? '' : `${l.type === 'ebsco' ? `<button class="btn btn-sm" id="dl-ebsco">Download from source</button>` : ''}${l.type === 'hec_blacklist' ? `<button class="btn btn-sm btn-primary" data-add="${l.type}">Add journal</button>` : ''}<label class="btn btn-sm" style="margin:0">${/^(scopus|scopus_discontinued|rw_hijacked)$/.test(l.type) ? 'Upload CSV / XLSX' : 'Upload CSV'}<input type="file" accept="${/^(scopus|scopus_discontinued|rw_hijacked)$/.test(l.type) ? '.csv,.txt,.xlsx' : '.csv,.txt'}" hidden data-list="${l.type}"></label>${l.row_count ? `<button class="btn btn-sm btn-ghost btn-danger" data-rm="${l.type}">✕</button>` : ''}`}</td>
          </tr>`;
        }).join('')}
        </tbody>
      </table></div>
    </div>
    ${desk ? '' : '<div class="card" id="health"><div class="card-head"><h2>Service health</h2><span class="muted">checking…</span></div></div>'}`;

  if (!desk) api('/api/admin/health').then(({ grammar: g, web }) => {
    const row = s => `<tr><td><b>PJPS Scribe grammar server${s.role === 'standby' ? ' (standby)' : ''}</b><div class="muted">LanguageTool: about 12,400 grammar rules (its own 6,100 and 6,325 PJPS rules for medical and pharmaceutical writing, 2,453 of them research spelling slips), a 378,000-word research vocabulary and its n-gram model of confused words; without it the in-house rules work alone</div></td><td>${s.ok ? badge('answering', 'good') : badge('not answering', 'bad')}</td><td class="num">${s.ok ? `${s.ms} ms` : esc(s.error || '')}</td></tr>`;
    $('#health', view).innerHTML = `<div class="card-head"><h2>Service health</h2><span class="muted">${g.ok ? 'All checks can run' : g.configured ? 'Grammar server down: PJPS Scribe uses the in-house rules only' : 'No grammar server configured'}</span></div>
      <table class="t">${g.servers.map(row).join('') || '<tr><td colspan="3" class="muted">LANGUAGETOOL_URL is not set.</td></tr>'}</table>
      ${web ? `<table class="t" style="margin-top:10px" id="web-health">${webRow(web)}</table>` : ''}
      <p class="muted" style="margin:10px 0 0">${g.servers.some(s => s.role === 'standby') ? 'When the main server does not answer, the standby is used.' : 'A standby server can be added with LANGUAGETOOL_STANDBY_URL.'} Admins are notified by the daily check when no grammar server answers.${g.lastError ? ` Last failure: ${esc(g.lastError)} (${fmtDate(g.lastErrorAt)}).` : ''}</p>`;
    $('#health', view).addEventListener('click', async e => {
      if (!e.target.closest('#web-test')) return;
      e.target.disabled = true; e.target.textContent = 'Testing…';
      try { const d = await api('/api/admin/health?test=web'); $('#web-health', view).innerHTML = webRow(d.web); } catch (err) { toast(err.message, 'error'); }
    });
  }).catch(() => { $('#health', view).innerHTML = ''; });
  renderImageDatabases($('#image-dbs', view), { desk });
  renderStorage($('#storage', view), { desk });
  api('/api/settings/age-rule').then(d => { $('#rule-share', view).value = d.rule.minShare; $('#rule-years', view).value = d.rule.years; }).catch(() => {});
  api('/api/settings/tortured').then(d => { $('#tp-list', view).value = d.list.map(x => `${x.phrase} = ${x.correct}`).join('\n'); $('#tp-builtin', view).textContent = d.builtIn; }).catch(() => {});
  api('/api/admin/image-sources').then(({ datasets, knowledge, benchmark: b, cases }) => {
    $('#image-sources', view).innerHTML = `<div class="card-head"><h2>Image Integrity sources</h2><span class="muted">Used by Module 5</span></div>
      <table class="t">
        <tr><td><b>ImageTwin &amp; Proofig knowledge base</b><div class="muted">${knowledge.sources.map(esc).join(' · ')} — finding types, risk and false-alarm guidance, decision matrix, author query letters</div></td><td class="num">${knowledge.files.toLocaleString()} files</td><td>${knowledge.updatedAt ? fmtDate(knowledge.updatedAt) : badge('not loaded', 'warn')}</td></tr>
        <tr><td><b>Retracted papers with image problems</b><div class="muted">Retraction Watch (Crossref) + Europe PMC open-access flags</div></td><td class="num">${cases ? cases.total.toLocaleString() + ' papers' : '—'}</td><td>${cases ? fmtDate(cases.fetchedAt) : badge('not loaded', 'warn')}</td></tr>
        <tr><td><b>Engine benchmark</b><div class="muted">Forgeries generated from the RSIID pristine images</div></td><td class="num">${b ? b.images + ' images' : '—'}</td><td>${b ? fmtDate(b.runAt) : badge('not run', 'warn')}</td></tr>
        ${datasets.map(d => `<tr><td><a href="${esc(d.url)}" target="_blank" rel="noopener"><b>${esc(d.name)}</b></a><div class="muted">${esc(d.license)} · ${esc(d.scale)}</div></td><td colspan="2">${esc(d.status)}<div><b>${esc(d.searchable || '')}</b></div><div class="muted">${esc(d.access)}</div></td></tr>`).join('')}
      </table>
      <p class="muted" style="margin:10px 0 0">Loaded with <code>node scripts/fetch-public-image-data.js</code> and <code>node scripts/benchmark-public-images.mjs</code>; the knowledge base is read from <code>data/new</code>. The data folder is kept on Cloudflare R2 (below), and the web platform copies these files from there.</p>`;
  }).catch(() => { $('#image-sources', view).innerHTML = ''; });
  $('#rule-save', view).onclick = () => api('/api/settings/age-rule', { method: 'PUT', body: { minShare: $('#rule-share', view).value, years: $('#rule-years', view).value } }).then(() => toast('Rule saved')).catch(e => toast(e.message, 'error'));
  $('#tp-save', view).onclick = () => {
    const list = $('#tp-list', view).value.split('\n').map(l => l.split('=')).filter(p => p.length === 2).map(([a, b]) => ({ phrase: a.trim(), correct: b.trim() }));
    api('/api/settings/tortured', { method: 'PUT', body: { list } }).then(d => toast(`${d.list.length} phrase(s) saved`)).catch(e => toast(e.message, 'error'));
  };
  $('#refresh', view).onclick = async () => {
    try {
      const { jobId } = await api('/api/admin/datasets/refresh', { body: {} });
      await runJob(jobId, $('#refresh-progress', view), 'Refreshing datasets (this takes a few minutes)');
      toast('Datasets refreshed');
      renderAdmin(view);
    } catch (e) { toast(e.message, 'error'); }
  };
  if ($('#alerts', view)) $('#alerts', view).onclick = async () => {
    try {
      const { jobId } = await api('/api/admin/alerts/run', { body: {} });
      const r = await runJob(jobId, $('#refresh-progress', view), 'Running alerts and retraction monitoring');
      toast(`${r.follows} alert(s) checked, ${r.notices} notice(s), ${r.retractions} retraction notice(s)`);
    } catch (e) { toast(e.message, 'error'); }
  };
  if ($('#dl-ebsco', view)) $('#dl-ebsco', view).onclick = async () => {
    try {
      const { jobId } = await api('/api/admin/lists/ebsco/download', { body: {} });
      await runJob(jobId, $('#refresh-progress', view), 'Downloading and compiling EBSCO title lists');
      toast('EBSCO dataset updated');
      renderAdmin(view);
    } catch (e) { toast(e.message, 'error'); }
  };
  $$('[data-list]', view).forEach(inp => (inp.onchange = async () => {
    const f = inp.files[0];
    if (!f) return;
    const fd = new FormData();
    fd.append('file', f);
    toast(`Uploading ${f.name}…`);
    try {
      const d = await api(`/api/admin/lists/${inp.dataset.list}`, { form: fd });
      toast(`${d.rows.toLocaleString()} journals imported`);
      renderAdmin(view);
    } catch (e) { toast(e.message, 'error'); }
  }));
  $$('[data-rm]', view).forEach(b => (b.onclick = async () => {
    if (!confirm('Remove this list?')) return;
    await api(`/api/admin/lists/${b.dataset.rm}`, { method: 'DELETE' });
    renderAdmin(view);
  }));
  $$('[data-view]', view).forEach(b => (b.onclick = () => viewList(ds.lists.find(l => l.type === b.dataset.view), { desk, onChange: () => renderAdmin(view) })));
  $$('[data-add]', view).forEach(b => (b.onclick = () => addJournalForm(ds.lists.find(l => l.type === b.dataset.add), () => renderAdmin(view))));
  const pjpsLoad = $('#pjps-load', view);
  if (pjpsLoad) pjpsLoad.onclick = async () => {
    try {
      const { jobId } = await api('/api/admin/datasets/pjps/load', { body: {} });
      await runJob(jobId, $('#refresh-progress', view), 'Loading the PJPS articles from pjps.pk (a few hundred per server run; continues where it stopped)');
      toast('PJPS articles loaded');
      renderAdmin(view);
    } catch (e) { toast(e.message, 'error'); renderAdmin(view); }
  };
  $$('[data-dsview]', view).forEach(b => (b.onclick = () => viewDataset(b.dataset.dsview, b.dataset.pub || '')));
  wireResearchRecords(view);
  if ($('#pubj-load', view)) $('#pubj-load', view).onclick = async () => {
    try {
      const { jobId } = await api('/api/admin/datasets/publishers/load', { body: {} });
      const r = await runJob(jobId, $('#refresh-progress', view), 'Downloading the major publisher journal lists (about 2 minutes)');
      toast(`${Number(r.count).toLocaleString()} journals loaded`);
      renderAdmin(view);
    } catch (e) { toast(e.message, 'error'); }
  };
}

// ------------------------------------------------------------------ research-record datasets

const RR_ORDER = ['thesis', 'preprint', 'clinical_trial', 'regulatory', 'chem_bio', 'grant', 'patent'];
// the bibliographic databases, each its own dataset (its own card on this page)
const RR_LIT = ['rsc', 'proquest', 'cochrane', 'jstor', 'cinahl', 'biosis', 'sportdiscus'];

/** One row per dataset: name, source, rows, date, load / upload / clear */
function rrRows(kinds, keys, desk) {
  return keys.map(k => kinds[k]).filter(Boolean).map(d => `<tr>
          <td><b>${esc(d.label)}</b><div class="muted">${esc(d.about)}</div></td>
          <td>${esc(d.source)}${d.sources.filter(s => /^Upload: /.test(s.source)).map(s => `<div class="muted">${esc(s.source)} · ${Number(s.count).toLocaleString()}${desk ? '' : ` <a href="#" data-rr-clear="${d.key}" data-src="${esc(s.source)}" title="Remove the rows of this upload">remove</a>`}</div>`).join('')}</td>
          <td class="num">${Number(d.count || 0).toLocaleString()}${d.sourceTotal ? `<div class="muted">of ${Number(d.sourceTotal).toLocaleString()} at the source</div>` : ''}</td>
          <td>${d.loadedAt ? fmtDate(d.loadedAt) : badge('not loaded', 'warn')}</td>
          <td>${d.count ? badge('active', 'good') : badge('pending', 'warn')}${d.count ? ` <button class="btn btn-sm" data-dsview="rr_${d.key}">View</button>` : ''}
            ${desk ? '' : `<div class="row" style="gap:6px;margin-top:6px;flex-wrap:wrap">
              <button class="btn btn-sm" data-rr-load="${d.key}" data-restart="${d.complete || d.count >= d.max ? '1' : ''}">${!d.count ? 'Load from source' : d.complete || d.count >= d.max ? 'Reload' : 'Continue loading'}</button>
              <label class="btn btn-sm">Upload CSV<input type="file" accept=".csv,.txt" data-rr-upload="${d.key}" hidden></label>
              ${d.count ? `<button class="btn btn-sm btn-ghost" data-rr-clear="${d.key}" title="Remove every record of this dataset">Clear</button>` : ''}</div>`}</td>
        </tr>`).join('');
}

/** Royal Society of Chemistry, ProQuest Dissertations and Theses, Cochrane, JSTOR, CINAHL, BIOSIS and SPORTDiscus */
function literatureCard(rr, desk) {
  const kinds = rr?.kinds || {};
  return `<div class="card" id="rr-lit-card">
      <div class="card-head"><div><h2>Bibliographic databases</h2>
        <p class="muted" style="margin:4px 0 0">Royal Society of Chemistry, ProQuest Dissertations and Theses, Cochrane Library, JSTOR, CINAHL, BIOSIS and SPORTDiscus, each its own dataset, used in every Full Screening (title and DOIs of the manuscript). Records are loaded from the free indexes that hold their content (Crossref, DataCite, PubMed, Europe PMC), up to ${Number(Object.values(kinds)[0]?.max || 5000).toLocaleString()} each${desk ? '' : '; ProQuest, CINAHL, BIOSIS and SPORTDiscus have no free API, so records exported from a subscription (CSV with a <b>Title</b> column) can be uploaded beside them'}.</p></div></div>
      <div class="table-wrap"><table class="t">
        <thead><tr><th>Dataset Name</th><th>Source</th><th class="num">Rows</th><th>Loaded date</th><th>Status</th></tr></thead>
        <tbody>${rrRows(kinds, RR_LIT, desk)}</tbody>
      </table></div>
      <div id="rr-lit-progress"></div>
    </div>`;
}

/** Theses, preprints, clinical trials, regulatory dossiers, chemical & biological records, grants and patents, with the check */
function researchRecordsCard(rr, desk) {
  const kinds = rr?.kinds || {};
  const n = Object.keys(kinds).length || 14;
  return `<div class="card" id="rr-card">
      <div class="card-head"><div><h2>Research record datasets</h2>
        <p class="muted" style="margin:4px 0 0">Theses, preprints, clinical trials, regulatory dossiers, chemical and biological records, grant records and patents. Each is loaded from a free public source in the PJPS subject areas (up to ${Number(Object.values(kinds)[0]?.max || 5000).toLocaleString()} records each; titles and identifiers only)${desk ? '' : ', and CSV files of local sources (HEC theses, DRAP dossiers, HEC / PSF grants …) can be uploaded beside them: a <b>Title</b> column is needed; ID / number, authors, year, DOI or URL columns are found by their names'}. A manuscript is checked against these and the bibliographic databases below (all ${n}) in every Full Screening, or here.</p></div></div>
      <div class="table-wrap"><table class="t">
        <thead><tr><th>Dataset Name</th><th>Source</th><th class="num">Rows</th><th>Loaded date</th><th>Status</th></tr></thead>
        <tbody>${rrRows(kinds, RR_ORDER, desk)}</tbody>
      </table></div>
      <div id="rr-progress"></div>
      <h3 style="margin-top:18px">Check a manuscript against these datasets</h3>
      <p class="muted" style="margin:0 0 8px">Upload the manuscript (or enter its title and paste its text). The trial registration, patent, grant and FDA application numbers, preprint, RSC, Cochrane and JSTOR DOIs and InChIKeys written in it are looked up, and its title is compared with every record${desk ? ' (the live sources are asked too when this computer is online)' : ', in the stored records and live at the sources'}.</p>
      <div class="row" style="gap:12px;flex-wrap:wrap;align-items:flex-end">
        <div class="field" style="margin:0;min-width:240px"><label for="rr-file">Manuscript file (optional)</label><input type="file" id="rr-file" accept=".docx,.doc,.pdf,.odt,.rtf,.txt"></div>
        <div class="field" style="margin:0;flex:1;min-width:280px"><label for="rr-title">Title</label><input id="rr-title" placeholder="Manuscript title"></div>
      </div>
      <div class="field" style="margin-top:10px"><label for="rr-text">Text (optional: abstract, methods, funding and ethics statements)</label><textarea id="rr-text" rows="3" placeholder="e.g. The trial was registered at ClinicalTrials.gov (NCT05804071) … funded by NIH grant R01 GM123456"></textarea></div>
      <div class="row" style="gap:8px"><button class="btn btn-primary btn-sm" id="rr-check">Check against all ${n} datasets</button></div>
      <div id="rr-result" style="margin-top:12px"></div>
    </div>`;
}

function rrResult(d) {
  const row = m => (m.missing
    ? `<tr><td colspan="5">${badge('not found', 'bad')} ${esc(m.note)}</td></tr>`
    : `<tr><td>${m.url ? `<a href="${esc(m.url)}" target="_blank" rel="noopener"><b>${esc(m.title)}</b></a>` : `<b>${esc(m.title)}</b>`}<div class="muted">${esc([m.authors, m.details].filter(Boolean).join(' · '))}</div></td>
        <td>${esc(m.identifier || m.record_id || '')}</td><td>${esc(m.year || '')}</td>
        <td>${m.basis === 'identifier' ? badge('same identifier', 'bad') : badge(`title ${Math.round((m.score || 0) * 100)}%`, m.score >= 0.8 ? 'bad' : 'warn')}</td>
        <td>${m.live ? badge(m.source || 'live', 'info') : `<span class="muted">${esc(m.source || 'stored')}</span>`}</td></tr>`);
  const shown = d.datasets.filter(x => x.matches.length || x.identifiers.length);
  return `<div class="alert ${d.datasets.some(x => x.matches.some(m => !m.missing)) ? 'alert-warn' : 'alert-good'}"><b>${esc(d.summary)}</b>${d.online ? '' : ' Offline: only the stored records were searched.'}</div>
    ${shown.map(x => `<div style="margin-top:12px"><h4 style="margin:0 0 6px">${esc(x.label)}${x.identifiers.length ? ` <span class="muted" style="font-weight:400">— in the manuscript: ${x.identifiers.map(esc).join(', ')}</span>` : ''}</h4>
      ${x.matches.length ? `<div class="table-wrap"><table class="t"><tr><th>Record</th><th>Identifier</th><th>Year</th><th>Match</th><th>Source</th></tr>${x.matches.map(row).join('')}</table></div>` : '<p class="muted" style="margin:0">No record found for these identifiers.</p>'}</div>`).join('')}`;
}

function wireResearchRecords(view) {
  const card = $('#rr-card', view);
  if (!card) return;
  // the buttons of both cards (the bibliographic databases and the research records)
  const lit = $('#rr-lit-card', view);
  for (const c of [card, lit].filter(Boolean)) wireRrButtons(view, c, c === lit ? $('#rr-lit-progress', c) : $('#rr-progress', c));
  wireRrCheck(card);
}

function wireRrButtons(view, card, progress) {
  $$('[data-rr-load]', card).forEach(b => (b.onclick = async () => {
    try {
      const { jobId } = await api(`/api/admin/research-records/${b.dataset.rrLoad}/load`, { body: { restart: !!b.dataset.restart } });
      const r = await runJob(jobId, progress, `Loading the ${b.closest('tr').querySelector('b').textContent} from its free source (a few minutes)`);
      toast(`${r.label}: ${Number(r.count).toLocaleString()} records`);
      renderAdmin(view);
    } catch (e) { toast(e.message, 'error'); }
  }));
  $$('[data-rr-upload]', card).forEach(inp => (inp.onchange = async () => {
    const f = inp.files[0];
    if (!f) return;
    const fd = new FormData();
    fd.append('file', f);
    toast(`Uploading ${f.name}…`);
    try {
      const d = await api(`/api/admin/research-records/${inp.dataset.rrUpload}/upload`, { form: fd });
      toast(`${d.label}: ${d.added.toLocaleString()} records added`);
      renderAdmin(view);
    } catch (e) { toast(e.message, 'error'); }
  }));
  $$('[data-rr-clear]', card).forEach(b => (b.onclick = async e => {
    e.preventDefault();
    const src = b.dataset.src || '';
    if (!window.confirm(src ? `Remove the records of “${src}”?` : 'Remove every record of this dataset?')) return;
    try {
      await api(`/api/admin/research-records/${b.dataset.rrClear}${src ? `?source=${encodeURIComponent(src)}` : ''}`, { method: 'DELETE' });
      renderAdmin(view);
    } catch (err) { toast(err.message, 'error'); }
  }));
}

function wireRrCheck(card) {
  $('#rr-check', card).onclick = async () => {
    const out = $('#rr-result', card), btn = $('#rr-check', card);
    const fd = new FormData();
    const f = $('#rr-file', card).files[0];
    if (f) fd.append('file', f);
    fd.append('title', $('#rr-title', card).value.trim());
    fd.append('text', $('#rr-text', card).value);
    btn.disabled = true;
    out.innerHTML = '<div class="muted">Checking every research-record dataset…</div>';
    try { out.innerHTML = rrResult(await api('/api/research-records/check', { form: fd })); }
    catch (e) { out.innerHTML = ''; toast(e.message, 'error'); }
    finally { btn.disabled = false; }
  };
}

/** Read-only, searchable, paged view of a stored dataset (Retraction Watch, NLM, DOAJ, publisher lists ...) */
function viewDataset(table, publisher) {
  const head = c => c.replace(/_/g, ' ').replace(/^\w/, x => x.toUpperCase());
  const cell = (c, v) => {
    if (v === null || v === undefined || v === '') return '<span class="muted">&mdash;</span>';
    if (typeof v === 'boolean') return v ? 'yes' : 'no';
    const t = String(v);
    if (c === 'doi') return `<a href="https://doi.org/${encodeURI(t)}" target="_blank" rel="noopener">${esc(t)}</a>`;
    if (/url|homepage/.test(c) && /^https?:\/\//.test(t)) return `<a href="${esc(t)}" target="_blank" rel="noopener">${esc(t.replace(/^https?:\/\//, '').slice(0, 50))}</a>`;
    return esc(t.slice(0, 160)) + (t.length > 160 ? '&hellip;' : '');
  };
  modal(`<div class="card-head"><div><h2 style="margin:0" id="dv-title">Dataset</h2><div class="muted" id="dv-sub"></div></div><button class="btn btn-sm btn-ghost" data-close>&#10005;</button></div>
    <div class="row" style="margin:12px 0"><input type="search" id="dv-q" placeholder="Search" style="flex:1"><button class="btn btn-sm" id="dv-go">Search</button></div>
    <div id="dv-body"><div class="progress">Loading&hellip;</div></div>`, {
    onMount: el => {
      let page = 1, q = '';
      const body = $('#dv-body', el);
      const load = async () => {
        try {
          const d = await api(`/api/admin/datasets/${table}/rows?page=${page}&q=${encodeURIComponent(q)}${publisher ? `&publisher=${encodeURIComponent(publisher)}` : ''}`);
          $('#dv-title', el).textContent = d.label;
          const pages = Math.max(1, Math.ceil(d.total / d.size));
          $('#dv-sub', el).textContent = `${d.total.toLocaleString()} ${q ? 'matching ' : ''}rows${d.search === false ? ' · newest first' : ''}`;
          // a list kept on cloud storage (the PMC full texts) is paged only
          if (d.search === false) $('#dv-q', el).closest('.row').hidden = true;
          if (d.message && !d.rows.length) { body.innerHTML = `<p class="muted">${esc(d.message)}</p>`; return; }
          body.innerHTML = d.rows.length ? `<div class="table-wrap"><table class="t"><tr>${d.cols.map(c => `<th>${esc(head(c))}</th>`).join('')}</tr>
            ${d.rows.map(r => `<tr>${d.cols.map(c => `<td>${cell(c, r[c])}</td>`).join('')}</tr>`).join('')}</table></div>
            <div class="row" style="justify-content:space-between;margin-top:10px"><span class="muted">Page ${page.toLocaleString()} of ${pages.toLocaleString()}</span>
            <span class="row"><button class="btn btn-sm" id="dv-prev" ${page <= 1 ? 'disabled' : ''}>Previous</button><button class="btn btn-sm" id="dv-next" ${page >= pages ? 'disabled' : ''}>Next</button></span></div>`
            : '<p class="muted">No rows match.</p>';
          if ($('#dv-prev', el)) $('#dv-prev', el).onclick = () => { page--; load(); };
          if ($('#dv-next', el)) $('#dv-next', el).onclick = () => { page++; load(); };
        } catch (e) { body.innerHTML = `<p class="muted">${esc(e.message)}</p>`; }
      };
      const search = () => { q = $('#dv-q', el).value.trim(); page = 1; load(); };
      $('#dv-go', el).onclick = search;
      $('#dv-q', el).onkeydown = e => { if (e.key === 'Enter') search(); };
      load();
    }
  });
}

/** Add one journal to the HEC / institutional blacklist (no published source: journals are added as PJPS finds them) */
function addJournalForm(list, onSaved) {
  const field = (id, label, attrs = '') => `<div class="field"><label for="${id}">${label}</label><input id="${id}" ${attrs}></div>`;
  modal(`<div class="card-head"><div><h2 style="margin:0">Add a journal to the blacklist</h2><div class="muted">${esc((list?.label || '').split(' — ')[0])}</div></div><button class="btn btn-sm btn-ghost" data-close>✕</button></div>
    <form id="bl-form" style="margin-top:12px">
      ${field('bl-title', 'Journal title', 'placeholder="e.g. International Journal of Advanced Pharmacy Research" maxlength="500"')}
      <div class="grid grid-2">${field('bl-issn', 'Print ISSN', 'placeholder="1234-5678" maxlength="9"')}${field('bl-eissn', 'Online ISSN (eISSN)', 'placeholder="1234-5678" maxlength="9"')}</div>
      <div class="grid grid-2">${field('bl-publisher', 'Publisher', 'maxlength="500"')}${field('bl-website', 'Website', 'placeholder="https://" maxlength="500"')}</div>
      <div class="field"><label for="bl-reason">Reason</label><textarea id="bl-reason" rows="3" maxlength="500" placeholder="e.g. Predatory: no peer review, fake impact factor (HEC notice of 12 Oct 2026)"></textarea></div>
      <div class="hint">Give the title or an ISSN (both is best: cited journals are matched by ISSN, then by exact title). Journals added here stay when a CSV of the list is uploaded.</div>
      <div class="row" style="justify-content:flex-end;margin-top:12px"><button type="button" class="btn" data-close>Cancel</button><button type="submit" class="btn btn-primary" id="bl-save">Add to blacklist</button></div>
    </form>`, {
    onMount: (el, close) => {
      $('#bl-title', el).focus();
      $('#bl-form', el).onsubmit = async e => {
        e.preventDefault();
        const v = id => $(`#${id}`, el).value.trim();
        const body = { title: v('bl-title'), issn: v('bl-issn'), eissn: v('bl-eissn'), publisher: v('bl-publisher'), website: v('bl-website'), reason: v('bl-reason') };
        if (!body.title && !body.issn && !body.eissn) return toast('Give the journal title or its ISSN', 'error');
        $('#bl-save', el).disabled = true;
        try {
          await api(`/api/admin/lists/${list.type}/entries`, { body });
          toast(`${body.title || body.issn || body.eissn} added to the blacklist`);
          close();
          onSaved();
        } catch (err) { toast(err.message, 'error'); $('#bl-save', el).disabled = false; }
      };
    }
  });
}

/** Read-only, searchable, paged view of an uploaded journal list (journals added by hand can be removed) */
function viewList(list, { desk = false, onChange = () => {} } = {}) {
  modal(`<div class="card-head"><div><h2 style="margin:0">${esc(list.label)}</h2><div class="muted">${list.filename ? `${esc(list.filename)} · ` : ''}${Number(list.row_count).toLocaleString()} journals</div></div><button class="btn btn-sm btn-ghost" data-close>✕</button></div>
    <div class="row" style="margin:12px 0"><input type="search" id="lv-q" placeholder="Search title or ISSN" style="flex:1"><button class="btn btn-sm" id="lv-go">Search</button></div>
    <div id="lv-body"><div class="progress">Loading…</div></div>`, {
    onMount: el => {
      let page = 1, q = '';
      const body = $('#lv-body', el);
      const load = async () => {
        try {
          const d = await api(`/api/admin/lists/${list.type}/entries?page=${page}&q=${encodeURIComponent(q)}`);
          // columns: the first few that have a value in this page and are short enough to read in a table
          const cols = [];
          for (const r of d.rows) for (const k of Object.keys(r.data || {})) if (!cols.includes(k) && !/^(Id|Manual)$/.test(k) && String(r.data[k] || '').trim() && !/^[\s\S]*\n/.test(k) && cols.length < 8) cols.push(k);
          const removable = r => !desk && r.data?.Manual === 'yes' && r.data?.Id;
          const anyRemovable = d.rows.some(removable);
          const pages = Math.max(1, Math.ceil(d.total / d.size));
          body.innerHTML = d.rows.length ? `<div class="table-wrap"><table class="t"><tr>${cols.map(c => `<th>${esc(c.slice(0, 40))}</th>`).join('')}${anyRemovable ? '<th></th>' : ''}</tr>
            ${d.rows.map(r => `<tr>${cols.map(c => `<td>${esc(String((r.data || {})[c] ?? '').slice(0, 120))}</td>`).join('')}${anyRemovable ? `<td>${removable(r) ? `<button class="btn btn-sm btn-ghost btn-danger" data-entry-rm="${esc(r.data.Id)}" title="Remove from the list">Remove</button>` : ''}</td>` : ''}</tr>`).join('')}</table></div>
            <div class="row" style="justify-content:space-between;margin-top:10px"><span class="muted">${d.total.toLocaleString()} ${q ? 'matching ' : ''}journals · page ${page} of ${pages.toLocaleString()}</span>
            <span class="row"><button class="btn btn-sm" id="lv-prev" ${page <= 1 ? 'disabled' : ''}>Previous</button><button class="btn btn-sm" id="lv-next" ${page >= pages ? 'disabled' : ''}>Next</button></span></div>`
            : '<p class="muted">No journals match.</p>';
          $$('[data-entry-rm]', el).forEach(b => (b.onclick = async () => {
            if (!confirm('Remove this journal from the list?')) return;
            try { await api(`/api/admin/lists/${list.type}/entries/${encodeURIComponent(b.dataset.entryRm)}`, { method: 'DELETE' }); toast('Journal removed'); onChange(); load(); }
            catch (e) { toast(e.message, 'error'); }
          }));
          if ($('#lv-prev', el)) $('#lv-prev', el).onclick = () => { page--; load(); };
          if ($('#lv-next', el)) $('#lv-next', el).onclick = () => { page++; load(); };
        } catch (e) { body.innerHTML = `<p class="muted">${esc(e.message)}</p>`; }
      };
      const search = () => { q = $('#lv-q', el).value.trim(); page = 1; load(); };
      $('#lv-go', el).onclick = search;
      $('#lv-q', el).onkeydown = e => { if (e.key === 'Enter') search(); };
      load();
    }
  });
}

const ACTION = { login: 'Signed in', 'login-failed': 'Failed sign-in', 'desktop-login': 'Linked a desktop', 'desktop-login-failed': 'Failed desktop sign-in', 'user-created': 'Created user', 'user-updated': 'Updated user', 'user-suspended': 'Suspended user', 'user-activated': 'Activated user', 'user-deleted': 'Deleted user', 'password-reset': 'Reset password', 'password-changed': 'Changed password', 'device-revoked': 'Revoked device', 'list-uploaded': 'Uploaded list', 'list-removed': 'Removed list' };

export async function renderAudit(view) {
  if (state.app.desktop) { view.innerHTML = '<div class="page-head"><div><h1>Audit log &amp; usage</h1></div></div><div class="card">The audit log and usage statistics are kept on the web platform.</div>'; return; }
  const [{ entries }, stats] = await Promise.all([api('/api/admin/audit?limit=300'), api('/api/admin/stats?days=30')]);
  const { KIND_LABEL } = await import('./activity.js');
  const t = stats.totals;
  view.innerHTML = `
    <div class="page-head"><div><h1>Audit log &amp; usage</h1><p>Sign-ins, account and permission changes, and how the tools were used in the last ${stats.days} days.</p></div></div>
    <div class="kpis">
      <div class="kpi"><div class="n">${t.users}</div><div class="l">Users</div></div>
      <div class="kpi good"><div class="n">${t.active}</div><div class="l">Active</div></div>
      <div class="kpi info"><div class="n">${t.desktop_users}</div><div class="l">With desktop access</div></div>
      <div class="kpi"><div class="n">${t.devices}</div><div class="l">Linked computers</div></div>
    </div>
    <div class="grid grid-2">
      <div class="card"><h3>Runs by tool</h3><table class="t"><tr><th>Tool</th><th class="num">Runs</th><th class="num">References</th><th class="num">Suspicious</th><th class="num">Retracted</th></tr>
        ${stats.byKind.map(k => `<tr><td>${esc(KIND_LABEL[k.kind] || k.kind)}</td><td class="num">${k.runs}</td><td class="num">${k.refs}</td><td class="num">${k.suspicious}</td><td class="num">${k.retracted}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">No runs yet.</td></tr>'}</table></div>
      <div class="card"><h3>Runs by user</h3><table class="t"><tr><th>User</th><th class="num">Runs</th><th class="num">References</th><th>Last run</th></tr>
        ${stats.byUser.map(u => `<tr><td>${esc(u.name)}<div class="muted">${esc(u.email)}</div></td><td class="num">${u.runs}</td><td class="num">${u.refs}</td><td>${u.last_run ? fmtDate(u.last_run) : '—'}</td></tr>`).join('')}</table></div>
    </div>
    <div class="card"><h3>Audit log</h3><div class="table-wrap"><table class="t"><tr><th>When</th><th>Who</th><th>Action</th><th>Target</th><th>Channel</th><th>IP</th></tr>
      ${entries.map(e => `<tr><td>${new Date(e.created_at).toLocaleString()}</td><td>${esc(e.actor_email || '—')}</td><td>${badge(ACTION[e.action] || e.action, /failed|suspend|delete|revoke/.test(e.action) ? 'warn' : 'neutral')}</td><td>${esc(e.target || '')}${e.details ? `<div class="muted" style="font-size:12px">${esc(Object.entries(e.details).map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : v}`).join(' · '))}</div>` : ''}</td><td>${esc(e.channel || '')}</td><td class="muted">${esc(e.ip || '')}</td></tr>`).join('')}
    </table></div></div>`;
}
