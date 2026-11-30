// db.js - PostgreSQL storage. Server/web: node-postgres pool (Neon, Supabase…). Desktop: embedded PGlite
// (PostgreSQL compiled to WebAssembly) in the user's profile folder, so both editions share one schema and one SQL dialect.
require('./config');

const EMBEDDED = !!process.env.PGLITE_DIR;

let pool = null;   // pg.Pool (server)
let lite = null;   // PGlite instance (desktop)

if (EMBEDDED) {
  const { PGlite } = require('@electric-sql/pglite');
  lite = new PGlite(process.env.PGLITE_DIR);
} else {
  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL is not set. Add your PostgreSQL connection string to .env');
  }
  const { Pool } = require('pg');
  pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    max: parseInt(process.env.DB_POOL_MAX || (process.env.VERCEL ? '5' : '8'), 10),
    idleTimeoutMillis: 30000
  });
  pool.on('error', err => console.error('PostgreSQL pool error:', err.message));
  // On Vercel, close idle connections before an instance is suspended
  try { require('@vercel/functions').attachDatabasePool(pool); } catch (e) { /* not on Vercel */ }
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'editor',          -- super_admin | editor | researcher
  status TEXT NOT NULL DEFAULT 'active',        -- active | suspended
  journal TEXT,
  editor_role TEXT,
  orcid TEXT,
  co_editors TEXT,
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  approved_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS issues (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS checks (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  issue_id INTEGER REFERENCES issues(id) ON DELETE SET NULL,
  kind TEXT NOT NULL,                    -- manuscript | references | citations | reviewer-report | restyle | verify | evidence | format | journal-finder | conferences | assistant | authors
  manuscript_code TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  title TEXT,
  ref_total INTEGER DEFAULT 0,
  verified INTEGER DEFAULT 0,
  suspicious INTEGER DEFAULT 0,
  unverified INTEGER DEFAULT 0,
  miscited INTEGER DEFAULT 0,
  retracted INTEGER DEFAULT 0,
  missing_citations INTEGER DEFAULT 0,
  uncited_references INTEGER DEFAULT 0,
  journal_flags INTEGER DEFAULT 0,
  self_citation_rate REAL DEFAULT 0,
  problems JSONB,
  result JSONB,                          -- full result (NULL when saved as "counts only")
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_checks_user ON checks(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_checks_ms ON checks(user_id, manuscript_code, version);

CREATE TABLE IF NOT EXISTS retractions (
  doi TEXT PRIMARY KEY,
  retraction_doi TEXT,
  retraction_date TEXT,
  nature TEXT,
  reason TEXT,
  title TEXT,
  journal TEXT,
  journal_norm TEXT
);
CREATE INDEX IF NOT EXISTS idx_retractions_journal ON retractions(journal_norm);

-- Problematic Paper Screener fingerprints (Cabanac et al.): tortured phrases and SCIgen text; terms are ANDed
CREATE TABLE IF NOT EXISTS pps_fingerprints (
  kind TEXT NOT NULL,                    -- tortured | scigen | mathgen | suspect
  terms TEXT NOT NULL,                   -- JSON array of lower-case phrases that must all appear
  expected TEXT,
  papers INT
);
CREATE INDEX IF NOT EXISTS idx_pps_kind ON pps_fingerprints(kind);

CREATE TABLE IF NOT EXISTS predatory (
  id SERIAL PRIMARY KEY,
  kind TEXT NOT NULL,                    -- publisher | journal | hijacked
  name TEXT NOT NULL,
  name_norm TEXT NOT NULL,
  url TEXT,
  domain TEXT,
  genuine_url TEXT,
  source TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_predatory_name ON predatory(name_norm);
CREATE INDEX IF NOT EXISTS idx_predatory_domain ON predatory(domain);
ALTER TABLE predatory ADD COLUMN IF NOT EXISTS papers INT;          -- citejacked: papers the Problematic Paper Screener found citing the hijacked version

CREATE TABLE IF NOT EXISTS fda_orange_book (
  id SERIAL PRIMARY KEY,
  ingredient TEXT NOT NULL,
  ingredient_norm TEXT NOT NULL,
  dosage_form_route TEXT,
  trade_name TEXT NOT NULL,
  trade_name_norm TEXT NOT NULL,
  applicant TEXT,
  strength TEXT,
  appl_type TEXT,
  appl_no TEXT,
  product_no TEXT,
  te_code TEXT,
  approval_date TEXT,
  rld TEXT,
  rs TEXT,
  type TEXT,
  applicant_full_name TEXT
);
CREATE INDEX IF NOT EXISTS idx_fda_ob_ing_norm ON fda_orange_book(ingredient_norm);
CREATE INDEX IF NOT EXISTS idx_fda_ob_trade_norm ON fda_orange_book(trade_name_norm);
CREATE INDEX IF NOT EXISTS idx_fda_ob_appl_no ON fda_orange_book(appl_no);

-- NLM Catalog journal list (NCBI J_Entrez.txt + J_Medline.txt): full titles, NLM/ISO abbreviations, ISSNs. Used for
-- journal resolution (Module 1), the authoritative abbreviation check (Module 2) and cited-journal checks (Module 4)
CREATE TABLE IF NOT EXISTS nlm_journals (
  nlm_id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  title_norm TEXT NOT NULL,
  med_abbr TEXT,
  iso_abbr TEXT,
  abbr_norm TEXT,
  issn TEXT,
  eissn TEXT,
  pubmed BOOLEAN NOT NULL DEFAULT false   -- listed in J_Medline.txt (journals cited in PubMed)
);
CREATE INDEX IF NOT EXISTS idx_nlm_title ON nlm_journals(title_norm);
CREATE INDEX IF NOT EXISTS idx_nlm_abbr ON nlm_journals(abbr_norm);
CREATE INDEX IF NOT EXISTS idx_nlm_issn ON nlm_journals(issn);
CREATE INDEX IF NOT EXISTS idx_nlm_eissn ON nlm_journals(eissn);

-- Directory of Open Access Journals (doaj.org/csv): full journal list, replaces one live API call per cited journal
CREATE TABLE IF NOT EXISTS doaj_journals (
  issn TEXT,
  eissn TEXT,
  title TEXT NOT NULL,
  title_norm TEXT NOT NULL,
  publisher TEXT,
  country TEXT,
  url TEXT,
  apc TEXT,
  license TEXT,
  review TEXT,
  weeks INTEGER,
  added TEXT
);
CREATE INDEX IF NOT EXISTS idx_doaj_issn ON doaj_journals(issn);
CREATE INDEX IF NOT EXISTS idx_doaj_eissn ON doaj_journals(eissn);
CREATE INDEX IF NOT EXISTS idx_doaj_title ON doaj_journals(title_norm);

-- ISSN List of Title Word Abbreviations (ISO 4): word or prefix ("pharmac-") -> abbreviation; Module 2 fallback when
-- a journal is not in the NLM Catalog
CREATE TABLE IF NOT EXISTS ltwa_words (
  word TEXT NOT NULL,                    -- lower case, without the trailing "-" of a prefix
  prefix BOOLEAN NOT NULL DEFAULT false,
  abbrev TEXT,                           -- NULL = not abbreviated ("n.a.")
  langs TEXT
);
CREATE INDEX IF NOT EXISTS idx_ltwa_word ON ltwa_words(word);

-- Crossref title list (ftp.crossref.org/titlelist): every journal that registers DOIs with Crossref
CREATE TABLE IF NOT EXISTS crossref_journals (
  crossref_id TEXT,
  title TEXT NOT NULL,
  title_norm TEXT NOT NULL,
  publisher TEXT,
  issn TEXT,
  eissn TEXT,
  doi TEXT
);
CREATE INDEX IF NOT EXISTS idx_crj_title ON crossref_journals(title_norm);
CREATE INDEX IF NOT EXISTS idx_crj_issn ON crossref_journals(issn);
CREATE INDEX IF NOT EXISTS idx_crj_eissn ON crossref_journals(eissn);

-- OpenAlex journal list (api.openalex.org/sources, type journal): identity, every ISSN, publisher, open-access and DOAJ
-- status, output and citation metrics. Filled page by page into the _stage copy, which replaces it once complete.
CREATE TABLE IF NOT EXISTS openalex_journals (
  openalex_id TEXT NOT NULL,             -- S... without the https://openalex.org/ prefix
  title TEXT NOT NULL,
  title_norm TEXT NOT NULL,
  issn_l TEXT,
  issns TEXT,                            -- every ISSN, space-separated
  publisher TEXT,
  homepage TEXT,
  country TEXT,
  is_oa BOOLEAN,
  in_doaj BOOLEAN,
  apc_usd INTEGER,
  works INTEGER,
  cited_by BIGINT,
  h_index INTEGER,
  mean_citedness DOUBLE PRECISION,       -- 2-year mean citedness
  first_year INTEGER,
  last_year INTEGER,
  works_by_year JSONB                    -- [[year, works], ...] for the last eight years
);
CREATE INDEX IF NOT EXISTS idx_oaj_title ON openalex_journals(title_norm);
CREATE INDEX IF NOT EXISTS idx_oaj_issnl ON openalex_journals(issn_l);
CREATE INDEX IF NOT EXISTS idx_oaj_issns ON openalex_journals USING gin (string_to_array(issns, ' '));
CREATE TABLE IF NOT EXISTS openalex_journals_stage (LIKE openalex_journals);

-- Journal lists of the major publishers (Elsevier, Springer Nature, Wiley, Taylor & Francis, SAGE, MDPI, OUP, CUP,
-- Wolters Kluwer Health, ACS, IEEE): OpenAlex publisher hierarchy (imprints included) plus the Crossref title list
CREATE TABLE IF NOT EXISTS publisher_journals (
  publisher_key TEXT NOT NULL,           -- elsevier | springer | wiley | tandf | sage | mdpi | oup | cup | wkh | acs | ieee
  publisher TEXT NOT NULL,               -- group name, e.g. Elsevier
  imprint TEXT,                          -- registered publisher / imprint, e.g. Cell Press
  title TEXT NOT NULL,
  title_norm TEXT NOT NULL,
  issns TEXT,                            -- every ISSN, space-separated
  openalex_id TEXT,
  homepage TEXT,
  works INTEGER,
  source TEXT NOT NULL                   -- openalex | crossref
);
CREATE INDEX IF NOT EXISTS idx_pubj_title ON publisher_journals(title_norm);
CREATE INDEX IF NOT EXISTS idx_pubj_issns ON publisher_journals USING gin (string_to_array(issns, ' '));
CREATE INDEX IF NOT EXISTS idx_pubj_key ON publisher_journals(publisher_key);

-- Free-mail and disposable (throw-away) e-mail domains, Module 4 author and reviewer checks
CREATE TABLE IF NOT EXISTS email_domains (
  domain TEXT PRIMARY KEY,
  kind TEXT NOT NULL                     -- freemail | disposable
);

-- Cellosaurus cell lines with a "Problematic cell line" note (contaminated / misidentified / misclassified), one row per
-- name or synonym, so Module 4 checks them without the Cellosaurus API (offline on the desktop)
CREATE TABLE IF NOT EXISTS cello_problematic (
  name_key TEXT NOT NULL,                -- lower case, no spaces / hyphens / dots ("Hep-G2" -> "hepg2")
  name TEXT NOT NULL,
  primary_name TEXT NOT NULL,
  accession TEXT NOT NULL,
  problematic TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_cello_key ON cello_problematic(name_key);

-- Curated journal abbreviations (JabRef abbreviation lists, CC0): full title -> abbreviation, for journals the NLM
-- Catalog does not list (Module 2: expected abbreviation before falling back to the word-by-word LTWA form)
CREATE TABLE IF NOT EXISTS journal_abbrevs (
  title TEXT NOT NULL,
  title_norm TEXT NOT NULL,
  abbrev TEXT NOT NULL,                  -- dotted ISO 4 form ("Pak. J. Pharm. Sci.")
  list TEXT                              -- JabRef list the entry came from (lifescience, medicus, acs ...)
);
CREATE INDEX IF NOT EXISTS idx_jabbrev_title ON journal_abbrevs(title_norm);

-- Papers flagged for integrity problems in published audits and not (yet) retracted, e.g. the Bioengineered
-- paper-mill audit (Zenodo 15671466): image overlap, incorrect primers, missing ethics approval
CREATE TABLE IF NOT EXISTS flagged_papers (
  doi TEXT NOT NULL,
  pmid TEXT,
  title TEXT,
  journal TEXT,
  year TEXT,
  issue TEXT,                            -- what the auditors found
  image BOOLEAN NOT NULL DEFAULT false,  -- an image problem (duplication / overlap / splicing)
  source TEXT NOT NULL,
  url TEXT
);
CREATE INDEX IF NOT EXISTS idx_flagged_doi ON flagged_papers(doi);

-- miRBase mature microRNAs: one row per name without species prefix, arm or paralog number ("mir-21", "let-7a") with the
-- species it is annotated in ("hsa mmu rno ..."); Module 4 checks that a named microRNA exists in the species studied
CREATE TABLE IF NOT EXISTS mirbase (
  mir_key TEXT PRIMARY KEY,
  species TEXT NOT NULL
);

-- research-record datasets (src/researchRecords.js): theses, preprints, clinical trials, regulatory dossiers, chemical &
-- biological records, grant records and patents, from free sources or uploaded CSV files; titles and identifiers only
CREATE TABLE IF NOT EXISTS research_records (
  kind TEXT NOT NULL,                    -- thesis | preprint | clinical_trial | regulatory | chem_bio | grant | patent
  record_id TEXT NOT NULL,
  source TEXT NOT NULL,
  title TEXT NOT NULL,
  title_norm TEXT NOT NULL,
  authors TEXT,                          -- authors, sponsor, investigator, applicant or inventor
  year TEXT,
  identifier TEXT,                       -- DOI, NCT number, application, patent or grant number, InChIKey
  url TEXT,
  details TEXT,
  loaded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (kind, record_id)
);
CREATE INDEX IF NOT EXISTS idx_rrec_identifier ON research_records(identifier);

-- PJPS dataset: every article published on pjps.pk (issues and Article in Press), one row per article page
-- (single-article?id=). Its full text (or abstract when there is no PDF) is in the PJPS text repository as pjps:<id>
CREATE TABLE IF NOT EXISTS pjps_articles (
  article_id INTEGER PRIMARY KEY,
  title TEXT NOT NULL,
  authors TEXT,
  year TEXT,
  volume TEXT,
  issue TEXT,
  pages TEXT,
  in_press BOOLEAN NOT NULL DEFAULT false,
  doi TEXT,
  keywords TEXT,
  abstract TEXT,
  url TEXT,
  pdf_url TEXT,
  words INTEGER,                         -- words of the text in the repository (NULL: none could be read)
  text_from TEXT,                        -- pdf | abstract
  loaded_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_pjps_articles_doi ON pjps_articles(doi);

CREATE TABLE IF NOT EXISTS journal_lists (
  list_type TEXT PRIMARY KEY,
  filename TEXT,
  row_count INTEGER,
  uploaded_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS journal_list_entries (
  list_type TEXT NOT NULL,
  issn TEXT,
  eissn TEXT,
  title TEXT,
  title_norm TEXT,
  data JSONB
);
CREATE INDEX IF NOT EXISTS idx_jle_issn ON journal_list_entries(list_type, issn);
CREATE INDEX IF NOT EXISTS idx_jle_eissn ON journal_list_entries(list_type, eissn);
CREATE INDEX IF NOT EXISTS idx_jle_title ON journal_list_entries(list_type, title_norm);

CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT
);

CREATE TABLE IF NOT EXISTS cache (
  key TEXT PRIMARY KEY,
  value JSONB,
  expires_at BIGINT
);
CREATE INDEX IF NOT EXISTS idx_cache_expires ON cache(expires_at);

CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  input JSONB,
  status TEXT NOT NULL DEFAULT 'queued',  -- queued | running | done | error
  progress INTEGER NOT NULL DEFAULT 0,
  step TEXT,
  result JSONB,
  error TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  heartbeat TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_jobs_created ON jobs(created_at);

-- Super Admin user management (v3)
ALTER TABLE users ADD COLUMN IF NOT EXISTS permissions JSONB;              -- module keys; NULL = role defaults
ALTER TABLE users ADD COLUMN IF NOT EXISTS allow_web BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE users ADD COLUMN IF NOT EXISTS allow_desktop BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE users ALTER COLUMN allow_desktop SET DEFAULT true;
ALTER TABLE users ADD COLUMN IF NOT EXISTS offline_days INTEGER NOT NULL DEFAULT 14;
ALTER TABLE users ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE users ADD COLUMN IF NOT EXISTS designation TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS created_by INTEGER;
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN IF NOT EXISTS remote_id INTEGER;             -- desktop: id of this user on the web platform
ALTER TABLE users ADD COLUMN IF NOT EXISTS offline_until TIMESTAMPTZ;     -- desktop: offline sign-in allowed until
ALTER TABLE users ADD COLUMN IF NOT EXISTS email_alerts BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE checks ADD COLUMN IF NOT EXISTS uid TEXT;                     -- stable id shared by web and desktop copies
ALTER TABLE checks ADD COLUMN IF NOT EXISTS origin TEXT NOT NULL DEFAULT 'web';
ALTER TABLE checks ADD COLUMN IF NOT EXISTS synced_at TIMESTAMPTZ;
ALTER TABLE checks ADD COLUMN IF NOT EXISTS pending_online INTEGER NOT NULL DEFAULT 0;
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS partial JSONB;                    -- finished stages of a running job: a resumed run skips them
ALTER TABLE checks ADD COLUMN IF NOT EXISTS embedded_in INTEGER;            -- an image report made inside a Full Screening Report: shown only there
ALTER TABLE checks ADD COLUMN IF NOT EXISTS screening_error TEXT;          -- an image report whose Full Screening stopped with an error: why (shown on it)
ALTER TABLE checks ALTER COLUMN uid SET DEFAULT md5(random()::text || clock_timestamp()::text);
UPDATE checks SET uid = md5(id::text || random()::text || clock_timestamp()::text) WHERE uid IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_checks_uid ON checks(uid);

CREATE TABLE IF NOT EXISTS audit_log (
  id SERIAL PRIMARY KEY,
  actor_id INTEGER,
  actor_email TEXT,
  action TEXT NOT NULL,
  target TEXT,
  details JSONB,
  ip TEXT,
  channel TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_log(created_at);

CREATE TABLE IF NOT EXISTS devices (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT,
  token_hash TEXT NOT NULL UNIQUE,
  app_version TEXT,
  revoked BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS follows (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,                    -- author | topic | conference | citations
  key TEXT NOT NULL,                     -- OpenAlex author/source id, topic text, ORCID
  label TEXT,
  state JSONB,
  last_checked TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(user_id, kind, key)
);

CREATE TABLE IF NOT EXISTS notifications (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,                    -- retraction | citation | topic | author | conference | queue | system
  title TEXT NOT NULL,
  body TEXT,
  link TEXT,
  data JSONB,
  read BOOLEAN NOT NULL DEFAULT false,
  emailed BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, read, created_at);

CREATE TABLE IF NOT EXISTS community_conferences (
  id SERIAL PRIMARY KEY,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  acronym TEXT,
  country TEXT,
  url TEXT,
  topics TEXT,
  indexed_in TEXT,
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- PJPS v4: authors of retracted papers (Module 4 author signals)
ALTER TABLE retractions ADD COLUMN IF NOT EXISTS authors TEXT;
ALTER TABLE retractions ADD COLUMN IF NOT EXISTS institution TEXT;
ALTER TABLE retractions ADD COLUMN IF NOT EXISTS country TEXT;
-- retracted papers looked up by title (references cited without a DOI)
CREATE INDEX IF NOT EXISTS idx_retractions_title_key ON retractions ((regexp_replace(lower(title), '[^a-z0-9]+', '', 'g')));

-- PJPS v4: fingerprints of every screened manuscript (duplicate submissions, re-used figures)
CREATE TABLE IF NOT EXISTS fingerprints (
  id SERIAL PRIMARY KEY,
  check_id INTEGER REFERENCES checks(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  manuscript_code TEXT,
  kind TEXT NOT NULL,                    -- text | image
  title TEXT,
  data JSONB NOT NULL,                   -- text: { shingles:[int], title, abstract } ; image: { hashes:[{ h, label }] }
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_fingerprints_kind ON fingerprints(kind, created_at);

-- Similarity report: full-text scans by the external similarity service (src/externalSimilarity.js). The callbacks of
-- the service (scan completed, each exported result) are kept here until the report has read them; rows older than a
-- day are deleted. text_hash finds the scan of the same text again when a stopped job resumes.
CREATE TABLE IF NOT EXISTS ext_scans (
  scan_id TEXT PRIMARY KEY,
  text_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'submitted',     -- submitted | completed | error | exported
  completed JSONB,
  results JSONB NOT NULL DEFAULT '{}',
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ext_scans_hash ON ext_scans(text_hash, created_at);
CREATE TABLE IF NOT EXISTS ext_tokens (
  id TEXT PRIMARY KEY,
  token TEXT NOT NULL,
  expires TIMESTAMPTZ NOT NULL
);

-- Module 5 image reference databases: published PJPS papers, open-access papers retracted / corrected for image
-- problems, and reference figures uploaded by the Super Admin. One row per paper (image_ref_docs) and per panel.
CREATE TABLE IF NOT EXISTS image_ref_docs (
  id SERIAL PRIMARY KEY,
  source TEXT NOT NULL,                  -- pjps | retracted | reference
  source_key TEXT NOT NULL,              -- pjps.pk article id, PMCID, or upload id
  doi TEXT,
  title TEXT,
  journal TEXT,
  year TEXT,
  url TEXT,
  pdf_url TEXT,
  note TEXT,                             -- retraction reasons, uploader note
  status TEXT NOT NULL,                  -- done | no-figures | missing | error
  figures INTEGER NOT NULL DEFAULT 0,
  panels INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  indexed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (source, source_key)
);
CREATE INDEX IF NOT EXISTS idx_image_ref_docs_status ON image_ref_docs(source, status);

CREATE TABLE IF NOT EXISTS image_refs (
  id SERIAL PRIMARY KEY,
  doc_id INTEGER NOT NULL REFERENCES image_ref_docs(id) ON DELETE CASCADE,
  source TEXT NOT NULL,
  figure TEXT,                           -- "Image 3" / PMC figure label
  panel TEXT,                            -- "Image 3, panel 2"
  type TEXT,                             -- blot | fluorescence | histology | chart | grayscale | photo
  hashes TEXT NOT NULL,                  -- 6 x 16 hex: whole panel, then 5 crop windows (centre, 4 corners), upright
  series JSONB,                          -- chart data (bars / curve) for graph re-use
  thumb_key TEXT,                        -- R2 object key of the JPEG thumbnail
  w INTEGER, h INTEGER
);
CREATE INDEX IF NOT EXISTS idx_image_refs_doc ON image_refs(doc_id);
-- With Cloudflare R2 the fingerprints and chart data of indexed panels are moved into index segments on R2
-- (src/imageRefs.js exportIndex); the row keeps what a match shows. hashes IS NULL = exported.
ALTER TABLE image_refs ALTER COLUMN hashes DROP NOT NULL;
CREATE INDEX IF NOT EXISTS idx_image_refs_unexported ON image_refs(id) WHERE hashes IS NOT NULL;

-- Image index segments on R2: panel ids min_id..max_id with their fingerprints (key) and chart data (charts_key)
CREATE TABLE IF NOT EXISTS image_index_segments (
  id SERIAL PRIMARY KEY,
  key TEXT NOT NULL,
  charts_key TEXT,
  min_id INTEGER NOT NULL,
  max_id INTEGER NOT NULL,
  panels INTEGER NOT NULL,
  charts INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- The panels' display data (paper, figure, panel label, type, thumbnail key, size) also moves to R2 with the segment, in
-- gzipped JSON chunks <meta_key>-<n>.json.gz whose first panel ids are meta_index; the exported rows are then deleted
ALTER TABLE image_index_segments ADD COLUMN IF NOT EXISTS meta_key TEXT;
ALTER TABLE image_index_segments ADD COLUMN IF NOT EXISTS meta_index TEXT;
-- The panel ids of a paper's current indexing (a re-indexed or removed paper's panels on R2 are recognised by them)
ALTER TABLE image_ref_docs ADD COLUMN IF NOT EXISTS ref_min INTEGER;
ALTER TABLE image_ref_docs ADD COLUMN IF NOT EXISTS ref_max INTEGER;

-- Every dataset file kept on Cloudflare R2 (data folder mirror, raw snapshots of downloaded datasets, uploaded lists)
CREATE TABLE IF NOT EXISTS dataset_files (
  name TEXT PRIMARY KEY,                 -- path below the "datasets/" prefix, e.g. files/new/README.md, raw/doaj.csv
  size BIGINT NOT NULL,
  sha256 TEXT NOT NULL,
  content_type TEXT,
  source TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS offline_queue (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,                    -- recheck (a saved check with pending references) | job (a whole online-only tool run)
  check_id INTEGER,
  input JSONB,
  label TEXT,
  status TEXT NOT NULL DEFAULT 'waiting', -- waiting | running | done | error
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  done_at TIMESTAMPTZ
);

-- Integrity Suite (v5): what each screened submission looked like, for cross-submission checks (no manuscript text is
-- stored: sentences are kept as hashes only)
CREATE TABLE IF NOT EXISTS integrity_records (
  id SERIAL PRIMARY KEY,
  check_id INTEGER REFERENCES checks(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  manuscript_code TEXT,
  title TEXT,
  authors JSONB,                         -- ["Given Family"]
  emails JSONB,
  affiliations JSONB,
  reviewer_emails JSONB,
  cited_dois JSONB,
  sentence_hashes JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_integrity_records_created ON integrity_records(created_at);

-- Peer-review integrity: hashed review texts and reviewer identities, to find recycled reviews and reviewer rings
CREATE TABLE IF NOT EXISTS review_records (
  id SERIAL PRIMARY KEY,
  check_id INTEGER REFERENCES checks(id) ON DELETE CASCADE,
  manuscript_code TEXT,
  reviewer_name TEXT,
  reviewer_email TEXT,
  sentence_hashes JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Integrity cases: investigation workflow with a full event history (audit trail)
CREATE TABLE IF NOT EXISTS cases (
  id SERIAL PRIMARY KEY,
  manuscript_code TEXT,
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',   -- open | investigating | awaiting_author | committee | closed
  priority TEXT NOT NULL DEFAULT 'normal', -- low | normal | high | urgent
  risk_level TEXT,
  category TEXT,
  assigned_to INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  outcome TEXT,
  check_ids JSONB NOT NULL DEFAULT '[]',
  due_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_cases_status ON cases(status, updated_at);

CREATE TABLE IF NOT EXISTS case_events (
  id SERIAL PRIMARY KEY,
  case_id INTEGER NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,                    -- created | note | status | assign | query | response | decision | link | report
  body TEXT,
  data JSONB,
  actor_id INTEGER,
  actor_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_case_events_case ON case_events(case_id, created_at);

-- Published article monitoring: retractions, corrections and concerns for PJPS articles, and archive rescreening
CREATE TABLE IF NOT EXISTS monitored_articles (
  id SERIAL PRIMARY KEY,
  doi TEXT NOT NULL UNIQUE,
  title TEXT,
  journal TEXT,
  year INTEGER,
  authors TEXT,
  manuscript_code TEXT,
  status TEXT NOT NULL DEFAULT 'ok',     -- ok | corrected | concern | retracted | cites-retracted
  events JSONB NOT NULL DEFAULT '[]',
  cited_retracted JSONB NOT NULL DEFAULT '[]',
  added_by INTEGER,
  last_checked TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Research Integrity API: keys for PJPS submission software and external journals (only a hash is stored)
CREATE TABLE IF NOT EXISTS api_keys (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  prefix TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  scopes JSONB NOT NULL DEFAULT '[]',
  webhook_url TEXT,
  revoked BOOLEAN NOT NULL DEFAULT false,
  last_used TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- PJPS text repository (src/corpus.js): catalogue of the texts kept in R2 and their fingerprint index
CREATE TABLE IF NOT EXISTS corpus_docs (
  id SERIAL PRIMARY KEY,
  kind TEXT NOT NULL,
  source_key TEXT NOT NULL UNIQUE,
  title TEXT,
  meta JSONB,
  words INTEGER NOT NULL DEFAULT 0,
  r2_key TEXT,
  text TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS corpus_hashes (
  h BIGINT NOT NULL,
  doc_id INTEGER NOT NULL REFERENCES corpus_docs(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_corpus_hashes_h ON corpus_hashes(h);
CREATE INDEX IF NOT EXISTS idx_corpus_hashes_doc ON corpus_hashes(doc_id);

-- Module 6 PJPS Scribe: the writer's documents, personal dictionary, AI usage per day and the AI answer cache
CREATE TABLE IF NOT EXISTS language_docs (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL DEFAULT 'Untitled document',
  body TEXT NOT NULL DEFAULT '',
  original TEXT NOT NULL DEFAULT '',     -- the text as uploaded / first written, for the tracked-changes Word file
  settings JSONB,                        -- { variant, goals, dismissed: [keys], disabled: [rule ids] }
  words INTEGER NOT NULL DEFAULT 0,
  score INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_language_docs_user ON language_docs(user_id, updated_at DESC);
CREATE TABLE IF NOT EXISTS language_dictionary (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  word TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, word)
);
CREATE TABLE IF NOT EXISTS language_usage (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day DATE NOT NULL,
  calls INTEGER NOT NULL DEFAULT 0,
  input_tokens BIGINT NOT NULL DEFAULT 0,
  output_tokens BIGINT NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, day)
);
CREATE TABLE IF NOT EXISTS language_ai_cache (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Preliminary Review Sheet: the journal's desk-review form, filled from the uploaded manuscript and corrected by the editor
CREATE TABLE IF NOT EXISTS review_sheets (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ms_no TEXT,
  title TEXT,
  filename TEXT,
  outcome TEXT,
  data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_review_sheets_user ON review_sheets(user_id, updated_at DESC);

-- Galley Proof Checklist: the journal's pre-typesetting checklist, answered from the accepted manuscript (src/galley/checklist.js)
CREATE TABLE IF NOT EXISTS galley_checklists (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ms_no TEXT,
  title TEXT,
  filename TEXT,
  outcome TEXT,
  data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_galley_checklists_user ON galley_checklists(user_id, updated_at DESC);
`;

// One-off data migrations from the editor-approval model (v2) to Super Admin management (v3)
const MIGRATE = `
UPDATE users SET role = 'super_admin' WHERE role = 'admin';
UPDATE users SET status = 'active' WHERE status = 'approved';
UPDATE users SET status = 'suspended' WHERE status IN ('pending', 'rejected', 'disabled');
UPDATE users SET allow_desktop = true WHERE role = 'super_admin' AND allow_desktop = false AND created_by IS NULL;
`;

async function rawQuery(sql, params = []) {
  if (lite) return lite.query(sql, params);
  return pool.query(sql, params);
}

let ready = null;
function init() {
  if (!ready) {
    ready = (async () => {
      if (lite) await lite.exec(SCHEMA);
      else await pool.query(SCHEMA);
      if ((await rawQuery("SELECT value FROM meta WHERE key = 'schema_v3'")).rows.length === 0) {
        if (lite) await lite.exec(MIGRATE); else await pool.query(MIGRATE);
        await rawQuery("INSERT INTO meta(key, value) VALUES('schema_v3', now()::text) ON CONFLICT(key) DO NOTHING");
      }
      // 3.1: desktop application for every account type (once; the Super Admin can still remove it per user afterwards)
      if ((await rawQuery("SELECT value FROM meta WHERE key = 'desktop_all_v1'")).rows.length === 0) {
        await rawQuery('UPDATE users SET allow_desktop = true WHERE allow_desktop = false');
        await rawQuery("INSERT INTO meta(key, value) VALUES('desktop_all_v1', now()::text) ON CONFLICT(key) DO NOTHING");
      }
      // Trigram index for the author-name search in Retraction Watch (ILIKE '%surname%' would otherwise scan every row).
      // Optional: skipped where the pg_trgm extension is unavailable
      if (!lite) {
        await rawQuery('CREATE EXTENSION IF NOT EXISTS pg_trgm')
          .then(() => rawQuery('CREATE INDEX IF NOT EXISTS idx_retractions_authors_trgm ON retractions USING gin (authors gin_trgm_ops)'))
          .catch(e => console.warn('pg_trgm not available, author retraction search stays unindexed:', e.message));
      }
      return true;
    })().catch(e => { ready = null; throw e; });
  }
  return ready;
}

async function query(sql, params = []) {
  await init();
  return rawQuery(sql, params);
}
async function one(sql, params) {
  const r = await query(sql, params);
  return r.rows[0] || null;
}
async function all(sql, params) {
  const r = await query(sql, params);
  return r.rows;
}

/** Run fn(client) inside a transaction; client.query(sql, params) */
async function transaction(fn) {
  await init();
  if (lite) return lite.transaction(tx => fn({ query: (sql, params) => tx.query(sql, params) }));
  const client = await pool.connect();
  // a connection that drops while the transaction holds it emits 'error' on the client: without a listener that ends
  // the whole process; with it the transaction fails (its next query rejects) and the broken connection is discarded
  let broken = null;
  const onError = e => { broken = e; };
  client.on('error', onError);
  try {
    await client.query('BEGIN');
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (e) {
    if (!broken) await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.removeListener('error', onError);
    client.release(broken || undefined);
  }
}

async function getMeta(key) {
  const row = await one('SELECT value FROM meta WHERE key = $1', [key]);
  return row ? row.value : null;
}
async function setMeta(key, value) {
  await query('INSERT INTO meta(key, value) VALUES($1, $2) ON CONFLICT(key) DO UPDATE SET value = EXCLUDED.value', [key, String(value)]);
}

/**
 * Fast bulk insert using unnest() — columns: [{name, type}], rows: array of arrays.
 * Sends rows in chunks to stay below parameter/packet limits.
 */
async function bulkInsert(client, table, columns, rows, chunk = 5000) {
  for (let i = 0; i < rows.length; i += chunk) {
    const part = rows.slice(i, i + chunk);
    const arrays = columns.map((_, ci) => part.map(r => (r[ci] === undefined ? null : r[ci])));
    const sql = `INSERT INTO ${table}(${columns.map(c => c.name).join(', ')})
      SELECT * FROM unnest(${columns.map((c, ci) => `$${ci + 1}::${c.type}[]`).join(', ')})`;
    await client.query(sql, arrays);
  }
}

async function close() {
  if (lite) await lite.close();
  else if (pool) await pool.end();
}

module.exports = { pool, EMBEDDED, init, query, one, all, transaction, getMeta, setMeta, bulkInsert, close };
