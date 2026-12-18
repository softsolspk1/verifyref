// routes/galley.js - the Galley Proof Checklist: upload the accepted manuscript (with the figure files and the reporting
// checklist the authors sent, if any), pick its Full Screening Report or type the screening scores, and the journal's
// pre-typesetting checklist is answered from it (src/galley/checklist.js); the editor corrects any answer and downloads
// the filled checklist as the journal's Word form. Web platform and desktop alike. The external image/similarity
// service's credits are never spent here: every galley request runs in its credit-free zone.
const express = require('express');
const db = require('../db');
const auth = require('../auth');
const P = require('../parse');
const G = require('../galley/checklist');
const { upload: uploader } = require('../uploads');
const U = require('../uploads');
const cfg = require('../config');

const router = express.Router();
const { withoutCredits } = require('../externalSimilarity');
const wrap = fn => (req, res, next) => withoutCredits(() => Promise.resolve(fn(req, res, next))).catch(next);
const mod = auth.requireModule('galley');
const upload = uploader({ files: 40 });
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

const out = r => r && { id: r.id, msNo: r.ms_no, title: r.title, filename: r.filename, outcome: r.outcome, createdAt: r.created_at, updatedAt: r.updated_at, sheet: typeof r.data === 'string' ? JSON.parse(r.data) : r.data };
// the Super Admin sees, opens, edits and deletes every user's checklists; other users their own
const all = req => auth.isSuper(req.user);

/**
 * The figures' thumbnails out of the sheet: on R2 (galley/<token>/<k>.jpg) on the web platform, inline in the sheet on the
 * desktop and a local install; each picture keeps its number k, served by GET /galley/:id/figure/:k
 */
async function storeThumbs(sheet) {
  const pics = (sheet.figures || []).flatMap(f => f.pics);
  const r2 = U.enabled() && !cfg.DESKTOP;
  const token = require('crypto').randomBytes(9).toString('hex');
  let k = 0;
  for (const p of pics) {
    p.k = k++;
    const buf = p.thumb;
    delete p.thumb;
    if (!buf) continue;
    if (r2) {
      const key = `galley/${token}/${p.k}.jpg`;
      try { await U.putObject(key, buf, 'image/jpeg'); p.thumbKey = key; } catch (e) { console.warn(`[galley] figure thumbnail not stored: ${e.message.slice(0, 120)}`); }
    } else p.thumbData = buf.toString('base64');
  }
}

/** The user's Full Screening Report, with its id, or null */
async function screeningOf(userId, id) {
  if (!id) return null;
  const c = await db.one("SELECT id, result FROM checks WHERE id = $1 AND user_id = $2 AND kind = 'manuscript'", [id, userId]).catch(() => null);
  const r = c?.result ? await require('../reportStore').load(c.result).catch(() => null) : null;
  return r && !r._unavailable ? { ...r, id: c.id } : null;
}

/**
 * No report picked: the user's latest Full Screening Report of the same manuscript (its title, or its manuscript
 * number), so the screening scores are read without the editor finding it. -> its id or null
 */
async function sameManuscriptScreening(userId, text, msNo, kind = 'manuscript') {
  const title = String(P.extractManuscriptMeta(text).title || '').trim();
  if (title.length < 20 && !msNo) return null;
  const rows = await db.all('SELECT id, title, manuscript_code FROM checks WHERE user_id = $1 AND kind = $2 ORDER BY id DESC LIMIT 300', [userId, kind]).catch(() => []);
  const { titleSimilarity } = require('../text');
  const code = s => String(s || '').replace(/\D+/g, '');
  const hit = rows.find(r => (msNo && code(msNo).length >= 3 && code(r.manuscript_code) === code(msNo)) || (title.length >= 20 && r.title && titleSimilarity(title, r.title) >= 0.9));
  return hit ? hit.id : null;
}

/** The user's latest Module 5 image report of the same manuscript (run on its own, not in a Full Screening), as the
 * Full Screening Report holds one (summary and findings), or null */
// the version when the file name gives none: the same file checked again keeps its version, another file of the same
// manuscript number is the next version
async function versionNo(userId, msNo, filename) {
  if (!msNo) return '';
  const rows = await db.all('SELECT filename, data FROM galley_checklists WHERE user_id = $1 AND ms_no = $2 ORDER BY id', [userId, msNo]);
  const same = rows.find(r => r.filename === filename);
  if (same) { const d = typeof same.data === 'string' ? JSON.parse(same.data) : same.data; if (d?.version) return String(d.version); }
  return String(new Set(rows.map(r => r.filename)).size + 1);
}

async function sameManuscriptImages(userId, text, msNo) {
  const id = await sameManuscriptScreening(userId, text, msNo, 'images');
  if (!id) return null;
  const c = await db.one("SELECT id, result FROM checks WHERE id = $1 AND user_id = $2 AND kind = 'images'", [id, userId]).catch(() => null);
  const r = c?.result ? await require('../reportStore').load(c.result).catch(() => null) : null;
  return r?.summary ? require('../pipeline').imagesBlock(r, c.id) : null;
}

router.post('/galley', mod, upload.fields([{ name: 'file', maxCount: 1 }, { name: 'figures', maxCount: 30 }, { name: 'checklist', maxCount: 5 }, { name: 'supplementary', maxCount: 5 }]), wrap(async (req, res) => {
  const f = req.files?.file?.[0];
  if (!f) return res.status(400).json({ success: false, message: 'Choose the manuscript file (Word or PDF).' });
  const text = (await P.extractDocument(f.buffer, f.originalname, f.mimetype)).text || '';
  if (text.trim().length < 500) return res.status(400).json({ success: false, message: 'No text could be read from this file. Upload the manuscript as a Word file or a PDF with text.' });
  const b = req.body || {};
  const figures = (req.files?.figures || []).map(x => ({ name: x.originalname, buffer: x.buffer }));
  const checklists = [];
  // the reporting checklist and the supplementary files: their text, and the tables of a Word file (a checklist's items
  // are its table rows)
  const readOne = async x => {
    const t = await P.extractDocument(x.buffer, x.originalname, x.mimetype).then(d => d.text || '').catch(() => '');
    const w = await G.readDocx(x.buffer, x.originalname).catch(() => null);
    return { name: x.originalname, text: t, tables: (w?.tables || []).map(tb => ({ rows: tb.rows, caption: tb.caption || '', supplementary: !!tb.supplementary, number: tb.number })) };
  };
  for (const x of req.files?.checklist || []) checklists.push(await readOne(x));
  const supplements = [];
  for (const x of req.files?.supplementary || []) supplements.push(await readOne(x));
  // the manuscript number typed, else the one in the file name ("1-Return-G.P-16941-FPS-...docx")
  const msNo = String(b.msNo || '').trim() || (String(f.originalname).match(/(?:G\.?P|PJPS|MS)[-_\s.]*(\d{4,6})/i) || [])[1] || '';
  // the report is looked up even when some scores are typed: the typed ones win, the others come from it (a typed
  // similarity left the AI score out)
  const screening = await screeningOf(req.user.id, b.screeningId || await sameManuscriptScreening(req.user.id, text, msNo));
  const sheet = await G.analyse(text, {
    filename: f.originalname, buffer: f.buffer, figures, checklists, supplements, screening,
    // Module 5 run on its own when the report has no figures report
    imageCheck: screening?.images?.summary ? null : await sameManuscriptImages(req.user.id, text, msNo).catch(() => null),
    scores: { ai: b.ai, si: b.si, single: b.single },
    paperList: String(b.paperList || '').slice(0, 4000),
    manuscriptNo: String(b.msNo || '').trim(),
    version: String(b.version || '').trim() || await versionNo(req.user.id, msNo, f.originalname).catch(() => '')
  });
  await storeThumbs(sheet);
  const row = await db.one('INSERT INTO galley_checklists(user_id, ms_no, title, filename, outcome, data) VALUES($1, $2, $3, $4, $5, $6) RETURNING *',
    [req.user.id, sheet.msNo, sheet.title, f.originalname, sheet.outcome, JSON.stringify(sheet)]);
  await auth.audit(req, 'galley', String(row.id), { msNo: sheet.msNo, outcome: sheet.outcome }).catch(() => null);
  res.json({ success: true, ...out(row) });
}));

router.get('/galleys', mod, wrap(async (req, res) => {
  const rows = all(req)
    ? await db.all('SELECT g.id, g.user_id, g.ms_no, g.title, g.filename, g.outcome, g.created_at, g.updated_at, u.name AS user_name FROM galley_checklists g LEFT JOIN users u ON u.id = g.user_id ORDER BY g.updated_at DESC LIMIT 500')
    : await db.all('SELECT id, user_id, ms_no, title, filename, outcome, created_at, updated_at FROM galley_checklists WHERE user_id = $1 ORDER BY updated_at DESC LIMIT 200', [req.user.id]);
  res.json({ success: true, allUsers: all(req), checklists: rows.map(r => ({ id: r.id, msNo: r.ms_no, title: r.title, filename: r.filename, outcome: r.outcome, createdAt: r.created_at, updatedAt: r.updated_at,
    ...(all(req) ? { userName: r.user_name || '', mine: r.user_id === req.user.id } : {}) })) });
}));

const mine = (req, id) => all(req) ? db.one('SELECT * FROM galley_checklists WHERE id = $1', [id]) : db.one('SELECT * FROM galley_checklists WHERE id = $1 AND user_id = $2', [id, req.user.id]);

router.get('/galley/:id', mod, wrap(async (req, res) => {
  const r = await mine(req, req.params.id);
  if (!r) return res.status(404).json({ success: false, message: 'Checklist not found.' });
  const o = out(r);
  if (o.sheet) G.finish(o.sheet); // saved before the Report existed, or with the old wording
  res.json({ success: true, ...o, sections: G.SECTIONS.map(([key, label, items]) => ({ key, label, items: items.map(([k, q]) => ({ key: k, label: q, parameter: G.PARAMS[k]?.[0] || '', about: G.PARAMS[k]?.[1] || '', fix: G.FIX[k] || '' })) })) });
}));

router.put('/galley/:id', mod, wrap(async (req, res) => {
  const r = await mine(req, req.params.id);
  if (!r) return res.status(404).json({ success: false, message: 'Checklist not found.' });
  const sheet = G.applyEdits(out(r).sheet, req.body || {});
  const row = await db.one('UPDATE galley_checklists SET ms_no = $3, title = $4, outcome = $5, data = $6, updated_at = now() WHERE id = $1 AND user_id = $2 RETURNING *',
    [r.id, r.user_id, sheet.msNo, sheet.title, sheet.outcome, JSON.stringify(sheet)]);
  res.json({ success: true, ...out(row) });
}));

router.get('/galley/:id/docx', mod, wrap(async (req, res) => {
  const r = await mine(req, req.params.id);
  if (!r) return res.status(404).json({ success: false, message: 'Checklist not found.' });
  // (a checklist saved before the Report existed gets it here)
  const buf = await G.toDocx(G.finish({ ...out(r).sheet, updatedAt: r.updated_at }));
  res.setHeader('Content-Type', DOCX);
  res.setHeader('Content-Disposition', `attachment; filename="${`Galley-Proof-Checklist-${r.ms_no || r.id}.docx`.replace(/[^\w.-]+/g, '_')}"`);
  res.send(buf);
}));

// a figure's thumbnail (k: its number in the sheet's figures)
router.get('/galley/:id/figure/:k', mod, wrap(async (req, res) => {
  const r = await mine(req, req.params.id);
  const pic = r && (out(r).sheet.figures || []).flatMap(f => f.pics).find(p => String(p.k) === req.params.k);
  if (!pic || !(pic.thumbKey || pic.thumbData)) return res.status(404).json({ success: false, message: 'Picture not found.' });
  const buf = pic.thumbData ? Buffer.from(pic.thumbData, 'base64') : await U.getObject(pic.thumbKey).catch(() => null);
  if (!buf) return res.status(404).json({ success: false, message: 'Picture not available.' });
  res.setHeader('Content-Type', 'image/jpeg');
  res.setHeader('Cache-Control', 'private, max-age=86400');
  res.send(buf);
}));

router.delete('/galley/:id', mod, wrap(async (req, res) => {
  // its figure thumbnails on R2 go with it
  const r = await mine(req, req.params.id).catch(() => null);
  for (const p of (r ? out(r).sheet.figures || [] : []).flatMap(f => f.pics)) if (p.thumbKey) await U.deleteObject(p.thumbKey).catch(() => null);
  if (all(req)) await db.query('DELETE FROM galley_checklists WHERE id = $1', [req.params.id]);
  else await db.query('DELETE FROM galley_checklists WHERE id = $1 AND user_id = $2', [req.params.id, req.user.id]);
  res.json({ success: true });
}));

module.exports = router;
