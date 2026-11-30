// routes/core.js - document intake, Reference / Citation / full manuscript checks, saved checks and their exports,
// editor report (decision summary, letters, revision comparison), Journal Check, Reviewer Finder,
// Reviewer report check and issue reports.
const express = require('express');
const cfg = require('../config');
const db = require('../db');
const auth = require('../auth');
const { permissionsOf } = require('../modules');
const { defineJob, createJob, getJob, attachToJob, jobInput, jobPreview } = require('../jobs');
const P = require('../parse');
const { runCheck, saveCheck, loadCheck, loadShared } = require('../pipeline');
const { checkJournal } = require('../checks/journal');
const { findReviewers } = require('../editor/reviewers');
const { checkReviewerReport } = require('../editor/reviewerReport');
const R = require('../editor/reports');
const F = require('../format');
const W = require('../docx');
const { isOnline } = require('../http');
const { enqueue, registerQueued } = require('../queue');
const { createUpload } = require('../uploads');

const router = express.Router();
const upload = require('../uploads').upload();
const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const user = auth.requireUser;
const mod = auth.requireModule;
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

function sendFile(res, buffer, filename, type) {
  res.setHeader('Content-Type', type);
  res.setHeader('Content-Disposition', `attachment; filename="${filename.replace(/[^\w.\-]+/g, '_')}"`);
  res.send(buffer);
}

// ------------------------------------------------------------------ document intake

/** Presigned upload slot on Cloudflare R2 for a file too large to send through the server ({ enabled: false } when not configured) */
router.post('/uploads', user, wrap(async (req, res) => {
  res.json({ success: true, ...createUpload(req.user.id, req.body || {}) });
}));

/** Upload a manuscript / reference file: returns text, detected metadata, body & reference section */
router.post('/extract', user, upload.single('file'), wrap(async (req, res) => {
  if (!req.file) return res.status(400).json({ success: false, message: 'No file uploaded.' });
  const doc = await P.extractDocument(req.file.buffer, req.file.originalname, req.file.mimetype).catch(e => { res.status(400).json({ success: false, message: e.message }); return null; });
  if (!doc) return;
  if (doc.entries) {
    return res.json({ success: true, filename: req.file.originalname, format: doc.format, structured: doc.entries, referencesText: doc.entries.map(e => e.raw).join('\n'), bodyText: '', meta: {}, referenceCount: doc.entries.length });
  }
  const sec = P.findReferenceSection(doc.text);
  // no reference list found: a file of references (Module 1), or a manuscript whose list could not be found - then its
  // paragraphs are the manuscript text, not references
  let noList = false;
  if (!sec.found) {
    const parts = P.splitReferences(doc.text).entries;
    noList = doc.text.split(/\s+/).length >= 300 && parts.filter(P.looksLikeReference).length < parts.length * 0.5;
  }
  const body = sec.found ? sec.body : noList ? doc.text : '';
  const refsText = sec.found ? sec.references : noList ? '' : doc.text;
  const { entries } = P.splitReferences(refsText);
  res.json({
    success: true, filename: req.file.originalname, format: doc.format,
    fullManuscript: body.trim().length > 500, noReferenceList: noList,
    referencesText: refsText, bodyText: body, meta: body ? P.extractManuscriptMeta(body) : {}, referenceCount: refsText ? entries.length : 0,
    // the figures' format and resolution for the Preliminary Review Sheet: the screening job gets the text only
    figureCheck: body ? await require('../review/sheet').measureFigures(req.file.buffer, req.file.originalname).catch(() => null) : null
  });
}));

router.post('/parse', user, (req, res) => {
  let text = req.body.text || '';
  let bodyText = '';
  // a whole manuscript: take the list under the References heading
  if (req.body.full) {
    const sec = P.findReferenceSection(text);
    if (sec.found) { text = sec.references; bodyText = sec.body; }
  }
  const { entries, strategy } = P.splitReferences(text, req.body.strategy || 'auto');
  res.json({ success: true, strategy, bodyText, references: entries.map((e, i) => P.parseReferenceEntry(e, i + 1)) });
});

// ------------------------------------------------------------------ checks (Reference / Citation / full manuscript)

const CHECK_MODULE = { manuscript: 'manuscript', references: 'references', citations: 'citations' };

router.post('/checks', user, wrap(async (req, res) => {
  const b = req.body || {};
  const kind = CHECK_MODULE[b.kind] ? b.kind : 'manuscript';
  if (!permissionsOf(req.user).includes(CHECK_MODULE[kind])) return res.status(403).json({ success: false, message: 'Your account does not have access to this tool.' });
  if (!b.text && !b.referencesText && !(b.entries || []).length) return res.status(400).json({ success: false, message: 'Provide a manuscript or a reference list.' });
  // a browser tab opened before an update still runs the old screening form, which can skip Module 5 without saying so
  if (kind === 'manuscript' && req.get('sec-fetch-site') && !b.imagesHandled) return res.status(409).json({ success: false, message: 'This page is out of date — press Ctrl+F5 to reload it, then run the Full Screening again.' });
  // re-runs are started by POST /checks/:id/recheck only, after the access check (recheckOwner reads another user's reports)
  const { recheckOf, recheckOwner, recheckChain, ...input } = b;
  const job = await createJob(req.user.id, 'check', { ...input, kind });
  res.json({ success: true, jobId: job.id, offline: cfg.DESKTOP && !isOnline() });
}));

async function runAndSaveCheck(b, { userId, update, stage, deadline, jobId, attempt, preview }) {
  const result = await runCheck({ ...b, userId }, update, { stage, deadline, jobId, attempt, preview });
  const shingles = result._shingles;
  delete result._shingles;
  // an image report attached by the browser while the screening ran (Module 5 alongside the other modules)
  if (result._imagesEmbedded) b = { ...b, imagesEmbedded: true };
  delete result._imagesEmbedded;
  if (b.save !== false) {
    await saveCheck(userId, result, { issueId: b.issueId || null, saveMode: b.saveMode || 'full' });
    // the image report the screening made itself belongs to this report only (not listed separately)
    if (b.imagesEmbedded && result.images?.checkId && result.id) await db.query("UPDATE checks SET embedded_in = $1 WHERE id = $2 AND user_id = $3 AND kind = $4", [result.id, result.images.checkId, userId, 'images']);
    if (shingles) await require('../papermill').storeFingerprint({ checkId: result.id, userId, meta: result.meta, shingles, text: b.bodyText || b.text }).catch(e => console.error('Fingerprint not stored:', e.message));
    if (b.recheckOf) result.changes = await changesSince(b.recheckOwner || userId, b.recheckOf, result);
    // Desktop: references that could not be verified offline are re-checked when the connection returns
    if (cfg.DESKTOP && result.references?.summary?.pending && result.id && (b.saveMode || 'full') === 'full') {
      await enqueue(userId, { kind: 'recheck', checkId: result.id, label: `Online verification: ${result.meta.manuscriptCode || result.meta.title || 'check #' + result.id}` });
      result.queuedForOnline = result.references.summary.pending;
    }
  }
  return result;
}
defineJob('check', runAndSaveCheck);

/** Module 1 re-check: what changed since the earlier run of the same reference list */
async function changesSince(userId, prevId, result) {
  // the new report is already saved: an earlier report that cannot be read just now gives no comparison, not an error
  const prev = await loadCheck(userId, prevId).catch(() => null);
  const before = new Map((prev?.result?.references?.results || []).map(r => [r.raw.trim(), r]));
  const rows = [];
  for (const r of result.references.results) {
    const p = before.get(r.raw.trim());
    if (!p) rows.push({ index: r.index, change: 'new', after: r.statusLabel, raw: r.raw });
    else if (p.status !== r.status || !!p.retraction !== !!r.retraction) rows.push({ index: r.index, change: 'status', before: p.statusLabel, after: r.statusLabel, raw: r.raw, reason: r.reason });
    before.delete(r.raw.trim());
  }
  for (const p of before.values()) rows.push({ index: p.index, change: 'removed', before: p.statusLabel, raw: p.raw });
  return { previousId: prevId, previousDate: prev?.row?.created_at || null, rows };
}

/** Re-check a saved bibliography check; the new report lists only what changed */
router.post('/checks/:id/recheck', user, wrap(async (req, res) => {
  const c = await checkOr404(req, res);
  if (!c) return;
  if (!['references', 'manuscript'].includes(c.row.kind)) return res.status(400).json({ success: false, message: 'Only bibliography checks can be re-checked.' });
  const refs = c.result.references?.results || [];
  const referencesText = refs.map(r => r.raw).join('\n');
  // scope 'full': the complete Full Screening Report again, from the manuscript text kept in the saved report (the
  // highlighted text of its similarity report) and the same reference list; the figures keep their Module 5 report
  if (req.body?.scope === 'full') {
    if (c.row.kind !== 'manuscript') return res.status(400).json({ success: false, message: 'Only a Full Screening Report can be run again in full.' });
    const bodyText = (c.result.plagiarism?.document || []).map(d => d.t).join('');
    if (bodyText.split(/\s+/).length < 200) return res.status(409).json({ success: false, needsFile: true, message: 'This report does not keep the manuscript text, so it cannot be run again in full. Upload the manuscript again on the Full Screening page.' });
    const job = await createJob(req.user.id, 'check', {
      kind: 'manuscript', bodyText, referencesText, meta: { ...c.result.meta, version: null },
      imagesCheckId: c.result.images?.checkId || null, imagesHandled: true, imagesNote: c.result.images?.checkId ? null : c.result.imagesNote || null,
      recheckOf: c.row.id, recheckOwner: c.row.user_id, recheckChain: [...(c.result.recheckChain || []), c.result.changes?.previousId].filter(Boolean), issueId: c.row.issue_id, compareSubmissions: !!c.result.plagiarism?.submissions?.compared,
      externalCompare: !!c.result.plagiarism?.external?.requested
    });
    return res.json({ success: true, jobId: job.id, scope: 'full' });
  }
  const job = await createJob(req.user.id, 'check', { kind: 'references', referencesText, meta: { ...c.result.meta, version: null }, recheckOf: c.row.id, recheckOwner: c.row.user_id, issueId: c.row.issue_id });
  res.json({ success: true, jobId: job.id, scope: 'references' });
}));
registerQueued('check', runAndSaveCheck);

/** The browser's Module 5 report (or why there is none) for a Full Screening running alongside it */
router.post('/jobs/:id/images', user, wrap(async (req, res) => {
  const b = req.body || {};
  const fields = b.imagesCheckId ? { imagesCheckId: parseInt(b.imagesCheckId, 10), imagesEmbedded: !!b.imagesEmbedded } : { imagesNote: String(b.imagesNote || 'The image analysis could not be completed.').slice(0, 300) };
  if (fields.imagesCheckId && !(await db.one("SELECT 1 FROM checks WHERE id = $1 AND user_id = $2 AND kind = 'images'", [fields.imagesCheckId, req.user.id]))) return res.status(404).json({ success: false, message: 'Image report not found.' });
  // a note never replaces a report the server already attached when it saved it (POST /api/images with jobId)
  if (fields.imagesNote && (await jobInput(req.params.id).catch(() => null))?.imagesCheckId) return res.json({ success: true });
  const ok = await attachToJob(req.params.id, req.user.id, fields);
  res.json({ success: ok, ...(ok ? {} : { message: 'The screening has already finished.' }) });
}));

router.get('/jobs/:id', user, wrap(async (req, res) => {
  const j = await getJob(req.params.id, req.user.id);
  if (!j) return res.status(404).json({ success: false, message: 'Job not found or expired.' });
  let result;
  if (j.status === 'done') {
    result = j.result;
    // Converted files are downloaded separately (GET /api/jobs/:id/file)
    if (result?.file) result = { ...result, file: { name: result.file.name, available: true } };
  }
  // a provisional result (the Full Screening before its similarity report), sent once per version: ?preview=<last at>
  let preview;
  if (j.status === 'running' && j.preview_at && req.query.preview !== undefined && req.query.preview !== j.preview_at) preview = await jobPreview(j.id).catch(() => null) || undefined;
  res.json({ success: true, status: j.status, progress: j.progress, step: j.step, error: j.error, result, ...(preview ? { preview } : {}) });
}));

router.get('/checks', user, wrap(async (req, res) => {
  const params = [req.user.id];
  let where = 'user_id = $1';
  if (req.query.issue) { params.push(req.query.issue); where += ` AND issue_id = $${params.length}`; }
  if (req.query.code) { params.push(req.query.code); where += ` AND manuscript_code = $${params.length}`; }
  if (req.query.kind) { params.push(String(req.query.kind).split(',')); where += ` AND kind = ANY($${params.length}::text[])`; }
  where += ' AND embedded_in IS NULL';   // image reports made inside a Full Screening Report are shown there only
  const rows = await db.all(`SELECT id, issue_id, kind, manuscript_code, version, title, ref_total, verified, suspicious, unverified, miscited, retracted,
    missing_citations, uncited_references, journal_flags, self_citation_rate, problems, created_at, origin, synced_at, pending_online, (result IS NOT NULL) AS has_result
    FROM checks WHERE ${where} ORDER BY created_at DESC LIMIT 500`, params);
  res.json({ success: true, checks: rows });
}));

// the owner, a Super Admin or a case manager of a linked case (loadShared): reading and re-running a report
async function checkOr404(req, res) {
  const c = await loadShared(req.user, req.params.id);
  if (!c) { res.status(404).json({ success: false, message: 'Check not found.' }); return null; }
  if (!c.result) { res.status(410).json({ success: false, message: 'This check was saved as counts only; the full report is not stored.' }); return null; }
  return c;
}

router.get('/checks/:id', user, wrap(async (req, res) => {
  const c = await loadShared(req.user, req.params.id);
  if (!c) return res.status(404).json({ success: false, message: 'Check not found.' });
  if (!c.result) return res.status(410).json({ success: false, message: 'This check was saved as counts only; the full report is not stored.' });
  // image findings explained in plain words with the current wording (earlier reports included)
  if (c.row.kind === 'images') require('../imageExplain').explainReport(c.result);
  else if (c.row.kind === 'screening' && c.result.images?.report) require('../imageExplain').explainReport(c.result.images.report);
  // a Preliminary Review Sheet filled before the journal's scope areas: its scope read again (earlier reports included)
  else if (c.row.kind === 'manuscript') {
    const R = require('../review/sheet');
    await R.upgradeReport(c.result, c.row.id).catch(() => false);
    // the reject outcome as two decisions (outside the scope / within the scope but not suitable), earlier reports included
    if (c.result.reviewSheet && !c.result.reviewSheet.error) {
      R.refreshSummary(c.result.reviewSheet);
      // the summary with the sheet's line and outcome in the recommendation (reports saved before 29 Nov 2026 too)
      if (c.result.screening?.lines && c.result.references?.summary) c.result.screening = require('../pipeline').screeningSummary(c.result);
    }
  }
  // the Module 5 report of a Full Screening that has not finished (the page was closed while it ran, so nothing polled it):
  // the screening is named so the report page can resume it and show the complete report
  let screeningJob;
  if (c.row.kind === 'images' && c.row.user_id === req.user.id) {
    const j = await db.one(`SELECT id FROM jobs WHERE user_id = $1 AND kind = 'check' AND status IN ('queued', 'running')
      AND input->>'imagesCheckId' = $2 ORDER BY created_at DESC LIMIT 1`, [req.user.id, String(c.row.id)]).catch(() => null);
    if (j) screeningJob = j.id;
  }
  res.json({ success: true, kind: c.row.kind, result: c.result, readOnly: c.row.user_id !== req.user.id, ...(screeningJob ? { screeningJob } : {}), ...(c.row.embedded_in ? { screeningOf: c.row.embedded_in } : {}), ...(c.row.screening_error ? { screeningError: c.row.screening_error } : {}) });
}));

router.patch('/checks/:id', user, wrap(async (req, res) => {
  const b = req.body || {};
  const row = await db.one('SELECT id, result FROM checks WHERE id = $1 AND user_id = $2', [req.params.id, req.user.id]);
  if (!row) return res.status(404).json({ success: false, message: 'Check not found.' });
  if ('issueId' in b) await db.query('UPDATE checks SET issue_id = $1 WHERE id = $2', [b.issueId || null, row.id]);
  if ('manuscriptCode' in b || 'title' in b) {
    await db.query('UPDATE checks SET manuscript_code = COALESCE($1, manuscript_code), title = COALESCE($2, title) WHERE id = $3', [b.manuscriptCode ?? null, b.title ?? null, row.id]);
    if (row.result?.meta) {
      const r = await require('../reportStore').load(row.result);
      if (b.manuscriptCode !== undefined) r.meta.manuscriptCode = b.manuscriptCode;
      if (b.title !== undefined) r.meta.title = b.title;
      await db.query('UPDATE checks SET result = $1 WHERE id = $2', [JSON.stringify(r), row.id]);
      await require('../reportStore').offload(row.id, r);
    }
  }
  res.json({ success: true });
}));

router.delete('/checks/:id', user, wrap(async (req, res) => {
  await db.query('DELETE FROM checks WHERE embedded_in = $1 AND user_id = $2', [req.params.id, req.user.id]);
  await db.query('DELETE FROM checks WHERE id = $1 AND user_id = $2', [req.params.id, req.user.id]);
  res.json({ success: true });
}));

// ------------------------------------------------------------------ editor report: decision summary, correction letter, revision comparison

router.get('/checks/:id/summary', mod('reports'), wrap(async (req, res) => {
  const c = await checkOr404(req, res);
  if (!c) return;
  const ds = R.decisionSummary(c.result);
  if (req.query.format === 'docx') return sendFile(res, await W.buildDocx(W.decisionSummaryBlocks(ds)), `decision-summary-${c.row.manuscript_code || c.row.id}.docx`, DOCX);
  res.json({ success: true, summary: ds });
}));

router.get('/checks/:id/letter', mod('reports'), wrap(async (req, res) => {
  const c = await checkOr404(req, res);
  if (!c) return;
  const letter = R.correctionLetter(c.result, req.query.lang === 'ur' ? 'ur' : 'en', { askPdfs: req.query.pdfs === '1' });
  if (req.query.format === 'docx') return sendFile(res, await W.buildDocx(W.letterBlocks(letter), { rtl: letter.rtl }), `correction-letter-${letter.lang}-${c.row.manuscript_code || c.row.id}.docx`, DOCX);
  if (req.query.format === 'txt') return sendFile(res, Buffer.from('﻿' + letter.text, 'utf8'), `correction-letter-${letter.lang}.txt`, 'text/plain; charset=utf-8');
  res.json({ success: true, letter });
}));

router.get('/checks/:id/compare/:otherId', mod('reports'), wrap(async (req, res) => {
  const a = await loadShared(req.user, req.params.otherId);
  const b = await loadShared(req.user, req.params.id);
  if (!a?.result || !b?.result) return res.status(404).json({ success: false, message: 'Both checks must exist with full reports saved.' });
  if (![a, b].every(c => ['manuscript', 'references'].includes(c.row.kind))) return res.status(400).json({ success: false, message: 'Only manuscript or reference checks can be compared.' });
  const cmp = R.compareRevisions(a.result, b.result);
  if (req.query.format === 'docx') return sendFile(res, await W.buildDocx(W.revisionBlocks(cmp)), `revision-comparison-${b.row.manuscript_code || b.row.id}.docx`, DOCX);
  res.json({ success: true, comparison: cmp });
}));

/** A matched reference in the chosen style; unmatched / suspicious entries keep the author's own text (never "corrected" silently) */
const correctedText = (r, style) => (r.record && !['suspicious', 'pending'].includes(r.status)
  ? F.formatReference({ ...r.record, title: String(r.record.title || '').replace(/^(retracted|withdrawn)\s*:\s*/i, '') }, style)
  : String(r.raw || '').replace(/^\s*(\[\d+\]|\d+[.)])\s*/, ''));

/** Every reference of a report in the style the editor picks (Check Bibliography: "reformatted to your chosen style") */
router.get('/checks/:id/formatted', user, wrap(async (req, res) => {
  const c = await loadShared(req.user, req.params.id);
  if (!c) return res.status(404).json({ success: false, message: 'Check not found.' });
  if (!c.result?.references?.results) return res.status(410).json({ success: false, message: 'This report has no stored reference list.' });
  await require('../csl').ensure();
  const style = String(req.query.style || c.result.references.style || 'pjps');
  if ((style !== 'pjps' && require('../styles').styleKey(style) === 'pjps')) return res.status(400).json({ success: false, message: 'Unknown reference style.' });
  res.json({ success: true, style, items: c.result.references.results.map(r => ({ index: r.index, text: correctedText(r, style), matched: !!(r.record && !['suspicious', 'pending'].includes(r.status)) })) });
}));

/** Reference report exports: CSV, BibTeX, RIS, Word, corrected list (any style) */
router.get('/checks/:id/export', user, wrap(async (req, res) => {
  const c = await checkOr404(req, res);
  if (!c) return;
  const results = c.result.references?.results || [];
  const base = `references-${c.row.manuscript_code || c.row.id}`;
  const fmt = req.query.format;
  // a Full Screening Report's other modules as CSV: ?format=csv&part=compliance | citations | papermill
  if (fmt === 'csv' && req.query.part) {
    const CSV = require('../moduleCsv');
    const r = c.result;
    const part = String(req.query.part);
    if (part === 'papermill' && !require('../modules').permissionsOf(req.user).includes('papermill')) return res.status(403).json({ success: false, message: 'Module 4 is for editors only.' });
    const csv = part === 'compliance' ? CSV.compliance(r.compliance) : part === 'citations' && r.citations ? CSV.citations({ ...r.citations, pattern: r.pattern }) : part === 'papermill' && r.papermill ? CSV.papermill(r.papermill) : null;
    if (!csv) return res.status(404).json({ success: false, message: 'This report has no such section.' });
    return sendFile(res, Buffer.from(csv, 'utf8'), `${part}-${c.row.manuscript_code || c.row.id}.csv`, 'text/csv; charset=utf-8');
  }
  if (fmt === 'csv') {
    const csv = F.toCsv(['#', 'Status', 'Confidence', 'Reference as written', 'Finding', 'Issues', 'Registered title', 'Registered authors', 'Year', 'Journal', 'DOI', 'Found in', 'Retraction', 'Suggested correction', 'Links'],
      results.map(r => [r.index, r.statusLabel, r.confidence, r.raw, r.reason, (r.issues || []).map(i => i.message).join('; '), r.record?.title || '', (r.record?.authors || []).map(a => `${a.family} ${a.given || ''}`.trim()).join('; '),
        r.record?.year || '', r.record?.journal || '', r.record?.doi || r.parsed?.doi || '', (r.matchedIn || []).join('; '), r.retraction ? `${r.retraction.nature} ${r.retraction.date || ''}` : '', r.suggestion || '', (r.links || []).map(l => `${l.url} (${l.status})`).join('; ')]));
    return sendFile(res, Buffer.from(csv, 'utf8'), `${base}.csv`, 'text/csv; charset=utf-8');
  }
  const records = results.map(r => r.record || { ...r.parsed, authors: r.parsed?.authors || [] });
  if (fmt === 'bibtex') return sendFile(res, Buffer.from(F.toBibtex(records), 'utf8'), `${base}.bib`, 'application/x-bibtex; charset=utf-8');
  if (fmt === 'ris') return sendFile(res, Buffer.from(F.toRis(records), 'utf8'), `${base}.ris`, 'application/x-research-info-systems; charset=utf-8');
  const blocksOf = async r => (c.row.kind === 'citations' ? W.citationsBlocks(r) : c.row.kind === 'papermill' ? W.papermillBlocks(r) : c.row.kind === 'images' ? W.imagesBlocks(await require('../images').withExportThumbs(r, req.user.id))
    : c.row.kind === 'screening' ? W.screeningBlocks(r, 'editor') : W.referenceReportBlocks(r));
  if (fmt === 'docx') return sendFile(res, await W.buildDocx(await blocksOf(c.result)), `${base}.docx`, DOCX);
  if (fmt === 'pdf') return sendFile(res, await require('../pdf').buildPdf(await blocksOf(c.result)), `${base}.pdf`, 'application/pdf');
  if (fmt === 'corrected') {
    const style = req.query.style || c.result.references.style || 'pjps';
    await require('../csl').ensure();
    if ((style !== 'pjps' && require('../styles').styleKey(style) === 'pjps')) return res.status(400).json({ success: false, message: 'Unknown reference style.' });
    const txt = results.map((r, i) => `${i + 1}. ${correctedText(r, style)}`).join('\n');
    return sendFile(res, Buffer.from('﻿' + txt, 'utf8'), `${base}-corrected.txt`, 'text/plain; charset=utf-8');
  }
  res.status(400).json({ success: false, message: 'Unknown export format.' });
}));

// ------------------------------------------------------------------ Journal Check (single journal lookup)

router.post('/journal-check', mod('journal-check'), wrap(async (req, res) => {
  const { name, issn } = req.body || {};
  if (!name && !issn) return res.status(400).json({ success: false, message: 'Enter a journal name or ISSN.' });
  res.json({ success: true, journal: await checkJournal({ name: String(name || '').trim(), issn: String(issn || '').trim() }) });
}));

// ------------------------------------------------------------------ Reviewer Finder

router.post('/reviewers', mod('reviewers'), wrap(async (req, res) => {
  const b = req.body || {};
  if (!b.title || b.title.trim().length < 10) return res.status(400).json({ success: false, message: 'Enter the manuscript title (and ideally the abstract).' });
  const input = {
    title: b.title.trim(),
    abstract: (b.abstract || '').trim(),
    keywords: Array.isArray(b.keywords) ? b.keywords : String(b.keywords || '').split(/[;,]/).map(s => s.trim()).filter(Boolean),
    authors: String(b.authors || '').split(/\s*[;\n]\s*|\s*,\s*(?=[A-Z])/).map(s => s.trim()).filter(Boolean),
    affiliations: String(b.affiliations || '').split('\n').map(s => s.trim()).filter(Boolean),
    exclude: String(b.exclude || '').split(/\s*[;\n]\s*/).map(s => s.trim()).filter(Boolean),
    yearsBack: parseInt(b.yearsBack || '5', 10),
    limit: Math.min(parseInt(b.limit || '25', 10), 50)
  };
  if (cfg.DESKTOP && !isOnline()) return res.status(503).json({ success: false, message: 'Reviewer Finder needs an internet connection (it searches recent publications).' });
  const job = await createJob(req.user.id, 'reviewers', input);
  res.json({ success: true, jobId: job.id });
}));

defineJob('reviewers', (input, { update }) => findReviewers(input, { onProgress: update }));

router.post('/reviewers/export', mod('reviewers'), wrap(async (req, res) => {
  const data = req.body?.data;
  if (!data?.candidates) return res.status(400).json({ success: false, message: 'Nothing to export.' });
  if (req.body.format === 'csv') {
    const csv = F.toCsv(['Name', 'ORCID', 'Institution', 'Country', 'h-index', 'Works', 'Relevant papers', 'Works this year', 'Conflicts of interest', 'Retractions', 'Evidence', 'OpenAlex'],
      data.candidates.map(c => [c.name, c.orcid || '', c.institution || '', c.country || '', c.hIndex ?? '', c.worksCount ?? '', c.relevantCount, c.workloadThisYear, c.coi.map(x => x.message).join('; '), c.retractions.length, c.relevantWorks.map(w => `${w.title} (${w.year}${w.doi ? ', doi:' + w.doi : ''})`).join(' | '), c.profileUrl]));
    return sendFile(res, Buffer.from(csv, 'utf8'), 'reviewer-candidates.csv', 'text/csv; charset=utf-8');
  }
  sendFile(res, await W.buildDocx(W.reviewersBlocks(data)), 'reviewer-candidates.docx', DOCX);
}));

// ------------------------------------------------------------------ Reviewer report check

router.post('/reviewer-report', mod('reviewer-report'), wrap(async (req, res) => {
  const b = req.body || {};
  if (!b.text || b.text.trim().length < 30) return res.status(400).json({ success: false, message: 'Paste the reviewer report text.' });
  let manuscript = { title: b.title || '', abstract: b.abstract || '', keywords: String(b.keywords || '').split(/[;,]/).map(s => s.trim()).filter(Boolean) };
  if (b.checkId) {
    const c = await loadCheck(req.user.id, b.checkId);
    if (c?.result?.meta) manuscript = { title: manuscript.title || c.result.meta.title, abstract: manuscript.abstract || c.result.meta.abstract, keywords: manuscript.keywords.length ? manuscript.keywords : c.result.meta.keywords };
  }
  const job = await createJob(req.user.id, 'reviewer-report', { b, manuscript });
  res.json({ success: true, jobId: job.id });
}));

defineJob('reviewer-report', async ({ b, manuscript }, { userId, update }) => {
  update('Extracting citation requests', 5);
  const out = await checkReviewerReport({ text: b.text, reviewer: { name: b.reviewerName || '', orcid: b.reviewerOrcid || '' }, manuscript }, {
    onProgress: (d, n) => update(`Verifying requested references (${d}/${n})`, 10 + d / n * 80)
  });
  out.manuscript = manuscript;
  if (b.save !== false) {
    const saved = await db.one(`INSERT INTO checks(user_id, kind, manuscript_code, title, ref_total, problems, result, origin) VALUES($1, 'reviewer-report', $2, $3, $4, $5, $6, $7) RETURNING id`,
      [userId, b.manuscriptCode || null, `Reviewer report${b.reviewerName ? ' — ' + b.reviewerName : ''}${manuscript.title ? ': ' + manuscript.title : ''}`.slice(0, 300), out.items.length, JSON.stringify(out.flags.map(f => f.message)), JSON.stringify(out), cfg.DESKTOP ? 'desktop' : 'web']);
    await require('../reportStore').offload(saved.id, out);
  }
  return out;
});

// ------------------------------------------------------------------ issues & issue report

router.get('/issues', user, wrap(async (req, res) => {
  const rows = await db.all(`SELECT i.*, COUNT(c.id)::int AS manuscripts FROM issues i LEFT JOIN checks c ON c.issue_id = i.id AND c.kind IN ('manuscript','references')
    WHERE i.user_id = $1 GROUP BY i.id ORDER BY i.created_at DESC`, [req.user.id]);
  res.json({ success: true, issues: rows });
}));

router.post('/issues', mod('issues'), wrap(async (req, res) => {
  const label = String(req.body?.label || '').trim();
  if (!label) return res.status(400).json({ success: false, message: 'Enter an issue label, e.g. "Vol. 39, No. 6 (2026)".' });
  const row = await db.one('INSERT INTO issues(user_id, label) VALUES($1, $2) RETURNING *', [req.user.id, label]);
  res.json({ success: true, issue: row });
}));

router.delete('/issues/:id', mod('issues'), wrap(async (req, res) => {
  await db.query('DELETE FROM issues WHERE id = $1 AND user_id = $2', [req.params.id, req.user.id]);
  res.json({ success: true });
}));

/** Issue report (by issue id) or period report (?months=1|3|6|12) */
router.get('/issue-report', mod('issues'), wrap(async (req, res) => {
  let rows, label;
  if (req.query.issue) {
    const issue = await db.one('SELECT * FROM issues WHERE id = $1 AND user_id = $2', [req.query.issue, req.user.id]);
    if (!issue) return res.status(404).json({ success: false, message: 'Issue not found.' });
    label = issue.label;
    rows = await db.all(`SELECT * FROM checks WHERE user_id = $1 AND issue_id = $2 AND kind IN ('manuscript','references') ORDER BY manuscript_code, version`, [req.user.id, issue.id]);
  } else {
    const months = Math.min(parseInt(req.query.months || '3', 10), 24);
    label = `Last ${months} month(s)`;
    rows = await db.all(`SELECT * FROM checks WHERE user_id = $1 AND kind IN ('manuscript','references') AND created_at > now() - ($2 || ' months')::interval ORDER BY created_at DESC`, [req.user.id, String(months)]);
  }
  // Latest version per manuscript only
  const latest = new Map();
  for (const r of rows) {
    const k = r.manuscript_code || `#${r.id}`;
    if (!latest.has(k) || latest.get(k).version < r.version) latest.set(k, r);
  }
  const rep = R.issueReport([...latest.values()]);
  if (req.query.format === 'docx') return sendFile(res, await W.buildDocx(W.issueReportBlocks(label, rep)), `issue-report.docx`, DOCX);
  if (req.query.format === 'csv') {
    const csv = F.toCsv(['Manuscript', 'Version', 'Title', 'Date', 'References', 'Verified', 'Suspicious', 'Retracted', 'Miscited', 'Unverified', 'Missing citations', 'Uncited', 'High-risk journals', 'Self-citation %', 'Problems'],
      rep.rows.map(r => [r.manuscriptCode, r.version, r.title, new Date(r.date).toISOString().slice(0, 10), r.references, r.verified, r.suspicious, r.retracted, r.miscited, r.unverified, r.missingCitations, r.uncited, r.journalFlags, r.selfCitationRate, r.problems.join('; ')]));
    return sendFile(res, Buffer.from(csv, 'utf8'), 'issue-report.csv', 'text/csv; charset=utf-8');
  }
  res.json({ success: true, label, report: rep });
}));

module.exports = router;
