// test/smoke-web.js - boots the web edition on an in-memory database and exercises auth, Super Admin user management
// and permissions. Run: node test/smoke-web.js
process.env.PGLITE_DIR = 'memory://';
process.env.ADMIN_EMAIL = 'admin@test.local';
process.env.ADMIN_PASSWORD = 'admin-pass-123';
process.env.PORT = '0';
delete process.env.APP_MODE;
delete process.env.DATABASE_URL;
const assert = require('assert');

(async () => {
  const app = require('../server');
  const port = await app.start({ port: 0 });
  const base = `http://127.0.0.1:${port}`;
  const jar = {};
  const call = async (who, method, path, body) => {
    const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(jar[who] ? { Cookie: jar[who] } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const c = r.headers.get('set-cookie');
    if (c) jar[who] = c.split(';')[0];
    return { status: r.status, data: await r.json().catch(() => ({})) };
  };

  // Self-registration is gone
  assert.strictEqual((await call('x', 'POST', '/api/auth/register', { email: 'a@b.c' })).status, 404);
  // Super Admin signs in
  let r = await call('admin', 'POST', '/api/auth/login', { email: 'admin@test.local', password: 'admin-pass-123' });
  assert.ok(r.data.success, 'admin login'); assert.strictEqual(r.data.user.role, 'super_admin');
  // Creates a researcher with web access only and a desktop-only editor
  r = await call('admin', 'POST', '/api/admin/users', { email: 'res@test.local', name: 'Rana Researcher', role: 'researcher', allowWeb: true, allowDesktop: false });
  assert.ok(r.data.success && r.data.password, 'create researcher'); const resPw = r.data.password; const resId = r.data.user.id;
  r = await call('admin', 'POST', '/api/admin/users', { email: 'ed@test.local', name: 'Erum Editor', role: 'editor', allowWeb: false, allowDesktop: true, password: 'editor-pass-1' });
  assert.ok(r.data.success, 'create editor');
  // Every account type gets the desktop application unless the Super Admin unticks it
  r = await call('admin', 'POST', '/api/admin/users', { email: 'rev@test.local', name: 'Rafia Reviewer', role: 'reviewer' });
  assert.ok(r.data.success && r.data.user.allowDesktop !== false, 'desktop access by default');
  assert.strictEqual((await require('../src/db').one("SELECT allow_desktop FROM users WHERE email = 'rev@test.local'")).allow_desktop, true, 'desktop access stored');
  // Duplicate e-mail rejected
  assert.strictEqual((await call('admin', 'POST', '/api/admin/users', { email: 'res@test.local', name: 'Dup User' })).status, 409);
  // Researcher signs in on the web, must change password, has no editor tools
  r = await call('res', 'POST', '/api/auth/login', { email: 'res@test.local', password: resPw });
  assert.ok(r.data.success && r.data.user.mustChangePassword, 'researcher login');
  assert.ok(!r.data.user.permissions.includes('papermill') && !r.data.user.permissions.includes('images') && r.data.user.permissions.includes('restyle') && r.data.user.permissions.includes('citations'), 'reviewer permissions: Modules 1-3 only');
  assert.strictEqual((await call('res', 'POST', '/api/reviewers', { title: 'A sufficiently long manuscript title' })).status, 403, 'switched-off tool refused');
  assert.strictEqual((await call('res', 'POST', '/api/images', { result: { findings: [] } })).status, 403, 'reviewer blocked from Module 5');
  assert.strictEqual((await call('res', 'GET', '/api/admin/users')).status, 403, 'researcher blocked from admin');
  r = await call('res', 'POST', '/api/auth/password', { current: resPw, next: 'new-pass-456' });
  assert.ok(r.data.success, 'password change');
  // Desktop-only editor cannot use the web
  r = await call('ed', 'POST', '/api/auth/login', { email: 'ed@test.local', password: 'editor-pass-1' });
  assert.strictEqual(r.status, 403, 'desktop-only user blocked on web');
  // ...but can sign in through the desktop device endpoint
  r = await call('dev', 'POST', '/api/desktop/login', { email: 'ed@test.local', password: 'editor-pass-1', device: { name: 'PC-1' } });
  assert.ok(r.data.success && r.data.token, 'desktop device login'); const token = r.data.token;
  let m = await fetch(base + '/api/sync/manifest', { headers: { Authorization: `Bearer ${token}` } });
  assert.strictEqual(m.status, 200, 'manifest with device token');
  // Researcher (no desktop access) cannot link a desktop
  assert.strictEqual((await call('dev2', 'POST', '/api/desktop/login', { email: 'res@test.local', password: 'new-pass-456' })).status, 403);
  // Restrict the researcher's modules, then suspend: session ends
  r = await call('admin', 'PATCH', `/api/admin/users/${resId}`, { permissions: ['references', 'journal-check'] });
  assert.ok(r.data.success);
  r = await call('res', 'GET', '/api/auth/me');
  assert.deepStrictEqual(r.data.user.permissions.sort(), ['references'], 'switched-off modules are not granted');
  await call('admin', 'PATCH', `/api/admin/users/${resId}`, { status: 'suspended' });
  r = await call('res', 'GET', '/api/auth/me');
  assert.strictEqual(r.data.user, null, 'suspended user signed out');
  // Super Admin cannot remove the last Super Admin
  r = await call('admin', 'GET', '/api/auth/me');
  assert.strictEqual((await call('admin', 'PATCH', `/api/admin/users/${r.data.user.id}`, { role: 'editor' })).status, 400);
  // Revoking the editor's desktop access invalidates the device
  const users = (await call('admin', 'GET', '/api/admin/users')).data.users;
  const ed = users.find(u => u.email === 'ed@test.local');
  await call('admin', 'PATCH', `/api/admin/users/${ed.id}`, { allowDesktop: false });
  m = await fetch(base + '/api/sync/manifest', { headers: { Authorization: `Bearer ${token}` } });
  assert.strictEqual(m.status, 401, 'revoked device refused');
  // Audit log recorded the actions
  r = await call('admin', 'GET', '/api/admin/audit');
  assert.ok(r.data.entries.some(e => e.action === 'user-created') && r.data.entries.some(e => e.action === 'user-suspended'));
  // App metadata for the UI
  r = await call('admin', 'GET', '/api/app');
  assert.ok(r.data.styles.length >= 20 && r.data.modules.some(m => m.key === 'papermill') && r.data.modules.some(m => m.key === 'images'));

  // ---- PJPS modules (offline-safe parts)
  const wait = async id => { for (let i = 0; i < 240; i++) { await new Promise(res => setTimeout(res, 500)); const j = (await call('admin', 'GET', `/api/jobs/${id}`)).data; if (j.status === 'done' || j.status === 'error') return j; } throw new Error('job timeout'); };
  // Module 2: compliance on a pasted list without online lookup
  const fd = new FormData();
  fd.append('text', 'Khan, A., Ali, B. & Shah, C. (2019). Antibacterial Activity Of Medicinal Plants. Pakistan Journal of Pharmaceutical Sciences, Vol. 32, No. 1, pp. 1–5.\nAli B and Khan A (2018). Effect of curcumin on wound healing in rats. Pak. J. Pharm. Sci., 31(2): 455-460.');
  fd.append('style', 'pjps'); fd.append('lookup', 'false'); fd.append('save', 'true');
  let resp = await fetch(base + '/api/restyle', { method: 'POST', body: fd, headers: { Cookie: jar.admin } });
  let j = await wait((await resp.json()).jobId);
  assert.strictEqual(j.status, 'done', 'restyle: ' + j.error);
  assert.ok(j.result.compliance && j.result.compliance.summary.total === 2 && j.result.compliance.summary.nonCompliant >= 1, 'Module 2 compliance');
  assert.ok(j.result.compliance.entries[0].deviations.some(d => d.rule === 'journal'), 'journal abbreviation rule');
  console.log('  ✓ Module 2 compliance:', j.result.compliance.summary.score + '% compliant');

  // Module 4: paper mill text signals (no references -> no network)
  const ms = `Antitumour effect of a plant extract\nAhmad Khan, Sara Ali\nahmad@gmail.com\n\nAbstract\nWe studied counterfeit consciousness and bosom peril. As an AI language model I cannot.\n\nMaterials and methods\nWistar rats were used. HEp-2 cells were grown. Network pharmacology, molecular docking, hub genes and KEGG enrichment were used via the PI3K/AKT signaling pathway.\n\nResults\nThe extract inhibited proliferation, migration and invasion. ` + 'Lorem text about results. '.repeat(20);
  r = await call('admin', 'POST', '/api/papermill', { text: ms, manuscriptCode: 'PJPS-TEST-1', authors: 'Ahmad Khan\nSara Ali' });
  assert.ok(r.data.success, 'papermill start: ' + r.data.message);
  j = await wait(r.data.jobId);
  assert.strictEqual(j.status, 'done', 'papermill: ' + j.error);
  const codes = j.result.signals.map(x => x.code);
  assert.ok(['tortured', 'ai-leftover', 'template', 'cell-lines', 'methods'].every(c => codes.includes(c)), 'paper mill signals: ' + codes.join(','));
  assert.ok(['MEDIUM', 'HIGH'].includes(j.result.risk.level), 'paper mill risk level');
  const pmId = j.result.id;
  console.log('  ✓ Module 4:', j.result.risk.level, codes.join(', '));
  // Second submission with the same text under another ID: analysed as a new manuscript by default
  // (COMPARE_EARLIER_MANUSCRIPTS off); with the comparison on -> duplicate submission signal
  r = await call('admin', 'POST', '/api/papermill', { text: ms, manuscriptCode: 'PJPS-TEST-2' });
  j = await wait(r.data.jobId);
  assert.ok(!j.result.signals.some(x => x.code === 'duplicate') && j.result.checked.earlierOff, 'repeat upload analysed as a new manuscript');
  console.log('  ✓ Module 4: repeat upload analysed as a new manuscript (earlier reports not compared)');
  require('../src/config').COMPARE_EARLIER_MANUSCRIPTS = true;
  r = await call('admin', 'POST', '/api/papermill', { text: ms, manuscriptCode: 'PJPS-TEST-3' });
  j = await wait(r.data.jobId);
  require('../src/config').COMPARE_EARLIER_MANUSCRIPTS = false;
  assert.ok(j.result.signals.some(x => x.code === 'duplicate'), 'duplicate submission detected');
  console.log('  ✓ Module 4: duplicate submission found (COMPARE_EARLIER_MANUSCRIPTS=on)');
  // Editorial watchlist (STM Integrity Hub style) and the traffic-light overview
  r = await call('admin', 'POST', '/api/settings/watchlist', { type: 'email', value: 'ahmad@gmail.com', severity: 'high', note: 'case 12' });
  assert.ok(r.data.success && r.data.list.length === 1, 'watchlist entry added');
  assert.strictEqual((await call('admin', 'POST', '/api/settings/watchlist', { type: 'email', value: 'not-an-address' })).status, 400, 'invalid watchlist entry refused');
  r = await call('admin', 'POST', '/api/papermill', { text: ms, manuscriptCode: 'PJPS-TEST-3' });
  j = await wait(r.data.jobId);
  const wl = j.result.signals.find(x => x.code === 'watchlist');
  assert.ok(wl && wl.severity === 'high' && /ahmad@gmail\.com/.test(wl.evidence[0].text), 'watchlist match is a strong signal');
  assert.ok(j.result.overview.some(o => /watchlist/i.test(o.check) && o.light === 'red') && j.result.overview.some(o => o.light === 'green'), 'traffic-light overview');
  await call('admin', 'PUT', '/api/settings/watchlist', { list: [] });
  console.log('  ✓ Module 4: watchlist match and traffic-light overview');
  // Decision record + confidential export
  r = await call('admin', 'PUT', `/api/checks/${pmId}/decision`, { decision: 'investigate', notes: 'Asked for raw data' });
  assert.ok(r.data.success && r.data.decision.label === 'Needs investigation');
  resp = await fetch(base + `/api/checks/${pmId}/confidential`, { headers: { Cookie: jar.admin } });
  assert.strictEqual(resp.status, 200, 'papermill Word export');
  assert.ok((await resp.arrayBuffer()).byteLength > 3000);

  // Module 5: save a browser analysis, then a second manuscript sharing a figure is matched
  const panel = (id, h) => ({ id, label: id, imageId: 'img1', type: 'photo', box: { x: 0, y: 0, w: 120, h: 90 }, hashes: Array(8).fill(h), thumb: 'data:image/jpeg;base64,/9j/4AAQ' });
  const tiny = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  r = await call('admin', 'POST', '/api/images', { result: { meta: { manuscriptCode: 'PJPS-IMG-1', title: 'First' }, summary: { images: 1 }, panels: [panel('p1', '0f0f0f0f12345678'), panel('p2', 'ffff0000aaaa5555')], findings: [{ id: 'f1', kind: 'duplicate', level: 'high', description: 'test', score: 0.99, verification: { picture: 0.99, noise: 0.95 }, a: { panel: 'p1', label: 'Fig. 1A' }, b: { panel: 'p2', label: 'Fig. 2B' }, thumbA: tiny, thumbAW: 1, thumbAH: 1, thumbB: tiny, thumbBW: 1, thumbBH: 1 }] } });
  assert.ok(r.data.success && r.data.result.summary.level === 'HIGH', 'Module 5 saved');
  assert.deepStrictEqual(r.data.result.panels[0].box, { x: 0, y: 0, w: 120, h: 90 }, 'panel position kept (forensic viewer crops to it)');
  assert.ok(Array.isArray(r.data.result.references) && r.data.result.referencesSearched, 'compared with the image reference databases');
  const imgId = r.data.id;
  // by default a manuscript sharing that figure is analysed as a new one; with COMPARE_EARLIER_MANUSCRIPTS on it is matched
  r = await call('admin', 'POST', '/api/images', { result: { meta: { manuscriptCode: 'PJPS-IMG-2' }, summary: { images: 1 }, panels: [panel('q1', '0f0f0f0f12345679')], findings: [] } });
  assert.ok(r.data.earlier.length === 0 && r.data.result.earlierCompared === false, 'earlier screening reports not compared by default');
  require('../src/config').COMPARE_EARLIER_MANUSCRIPTS = true;
  r = await call('admin', 'POST', '/api/images', { result: { meta: { manuscriptCode: 'PJPS-IMG-3' }, summary: { images: 1 }, panels: [panel('q1', '0f0f0f0f12345679')], findings: [] } });
  require('../src/config').COMPARE_EARLIER_MANUSCRIPTS = false;
  assert.ok(r.data.earlier.some(e => e.manuscriptCode === 'PJPS-IMG-1'), 'figure re-used from an earlier manuscript');
  resp = await fetch(base + `/api/checks/${imgId}/confidential`, { headers: { Cookie: jar.admin } });
  assert.strictEqual(resp.status, 200, 'image report Word export with images');
  console.log('  ✓ Module 5: saved, earlier-manuscript match, confidential export');
  // Confidence scores (ImageTwin bands), report selection, shared link
  r = await call('admin', 'GET', `/api/checks/${imgId}`);
  const saved5 = r.data.result || r.data.check?.result || r.data;
  const f1 = (saved5.findings || []).find(f => f.id === 'f1');
  assert.ok(f1 && f1.confidence >= 66 && f1.band === 'high' && saved5.summary.byConfidence, 'confidence score of a strong finding');
  r = await call('admin', 'PUT', `/api/checks/${imgId}/decision`, { decision: null, notes: '', findingMarks: [], reportExclude: ['f1'], confidenceThreshold: 50 });
  assert.ok(r.data.success, 'report selection saved');
  r = await call('admin', 'POST', `/api/checks/${imgId}/share`, { days: 3 });
  assert.ok(r.data.success && r.data.url.startsWith('/api/shared/'), 'shared link created');
  const shareUrl = r.data.url;
  resp = await fetch(base + shareUrl);
  assert.ok(resp.status === 200 && resp.headers.get('content-type') === 'application/pdf' && (await resp.arrayBuffer()).byteLength > 2000, 'shared link opens the PDF without signing in');
  assert.strictEqual((await fetch(base + '/api/shared/' + 'x'.repeat(32))).status, 404, 'unknown shared link');
  await call('admin', 'DELETE', `/api/checks/${imgId}/share`);
  assert.strictEqual((await fetch(base + shareUrl)).status, 404, 'revoked shared link');
  console.log('  ✓ Module 5: confidence scores, report selection, shared link');

  // Module 5 (b)-(d): alteration, AI-image and chart findings; chart data compared with earlier manuscripts
  const bars = (code, label, v) => ({ label, kind: 'bars', v, spread: 0.7 });
  const mk = (code, charts, findings) => ({ result: { meta: { manuscriptCode: code }, summary: { images: 1 }, panels: [panel(code + 'p', 'aaaa5555aaaa5555')], charts, provenance: 1, findings } });
  const aiFinding = { id: 'f1', kind: 'ai', category: 'ai', level: 'high', code: 'provenance', description: 'marker', details: ['IPTC digital source type: AI-generated'], a: { panel: 'x', label: 'Fig. 4' }, b: { panel: 'x', label: 'Fig. 4' } };
  const altFinding = { id: 'f2', kind: 'alteration', category: 'manipulation', level: 'high', score: 3, description: 'smooth patch', details: [], a: { panel: 'x', label: 'Fig. 5', box: { x: 1, y: 1, w: 5, h: 5 } }, b: { panel: 'x', label: 'Fig. 5', box: { x: 1, y: 1, w: 5, h: 5 } } };
  r = await call('admin', 'POST', '/api/images', mk('PJPS-CH-1', [bars(0, 'Fig. 3 left', [62, 118, 87, 154, 121, 176])], [aiFinding, altFinding]));
  assert.ok(r.data.result.summary.byCategory.ai === 1 && r.data.result.summary.byCategory.manipulation === 1 && r.data.result.coverage.chart.done, 'categories counted');
  r = await call('admin', 'POST', '/api/images', mk('PJPS-CH-0', [bars(0, 'Fig. 2 right', [70, 133, 97, 172, 136, 197])], []));
  assert.strictEqual(r.data.result.earlierCharts.length, 0, 'chart data not compared with earlier reports by default');
  require('../src/config').COMPARE_EARLIER_MANUSCRIPTS = true;
  r = await call('admin', 'POST', '/api/images', mk('PJPS-CH-2', [bars(0, 'Fig. 2 right', [70, 133, 97, 172, 136, 197])], []));
  require('../src/config').COMPARE_EARLIER_MANUSCRIPTS = false;
  assert.ok(r.data.result.earlierCharts.some(e => e.manuscriptCode === 'PJPS-CH-1'), 'same chart data in an earlier manuscript');
  assert.ok(r.data.result.summary.level === 'HIGH', 'chart reuse raises the image risk');
  console.log('  ✓ Module 5: alteration / AI / chart findings and chart reuse across manuscripts');

  // Module 1 settings
  r = await call('admin', 'PUT', '/api/settings/age-rule', { years: 5, minShare: 40 });
  assert.ok(r.data.success && r.data.rule.minShare === 40);

  // Re-check of a Full Screening Report: complete report (from the manuscript text kept in the report) or references only
  const D = require('../src/db');
  const adminId = (await D.one("SELECT id FROM users WHERE email = 'admin@test.local'")).id;
  const fullResult = { kind: 'manuscript', meta: { title: 'Recheck test' }, screening: {}, references: { results: [{ index: 1, raw: 'Khan A (2019). A title. Pak J Pharm Sci 32: 1-5.' }] }, plagiarism: { document: [{ t: 'Words of the manuscript body. '.repeat(60), s: 0 }] } };
  const mkCheck = async res => (await D.one("INSERT INTO checks(user_id, kind, title, result) VALUES($1, 'manuscript', 'Recheck test', $2) RETURNING id", [adminId, JSON.stringify(res)])).id;
  const withText = await mkCheck(fullResult), withoutText = await mkCheck({ ...fullResult, plagiarism: null });
  r = await call('admin', 'POST', `/api/checks/${withText}/recheck`, { scope: 'full' });
  assert.ok(r.data.success && r.data.scope === 'full' && r.data.jobId, 'complete re-check started');
  r = await call('admin', 'POST', `/api/checks/${withoutText}/recheck`, { scope: 'full' });
  assert.ok(r.status === 409 && /Upload the manuscript again/.test(r.data.message), 'no kept text: asks for the file');
  r = await call('admin', 'POST', `/api/checks/${withText}/recheck`, { scope: 'references' });
  assert.ok(r.data.success && r.data.scope === 'references', 'references-only re-check started');
  console.log('  ✓ Re-check: complete report or references only');

  // Similarity report: the editor's filters are saved with the report and used by its own Word / PDF export
  const SIM = await import('../public/js/shared/similarity.js');
  const simText = Array.from({ length: 300 }, (_, i) => `word${i}`).join(' ');
  const simAll = [{ key: 'pmc:PMC1', type: 'publication', title: 'Paper one', ranges: [[0, 60]], matchedWords: 60, passages: [{ from: 0, to: 60, words: 60, text: 'word0 …', source: 'word0 …' }] },
    { key: 'url:https://x.test', type: 'internet', title: 'Web page', ranges: [[40, 90]], matchedWords: 50, passages: [{ from: 40, to: 90, words: 50, text: 'word40 …' }] }];
  const simV = SIM.recompute(simAll, simText);
  const simReport = { kind: 'plagiarism', version: 3, summary: simV.summary, sources: simV.sources, alsoMatched: simV.alsoMatched, document: simV.document, settings: { excluded: [], minWords: 8 },
    filters: { bibliography: 'excluded', quotes: 'excluded (0 quoted words)', smallMatches: 'excluded (fewer than 8 words)' }, checked: { passages: 10, queries: 10, candidates: 2, sourcesCompared: 1, databases: ['Europe PMC'] }, method: 'm', coverage: 'c', privacy: { stored: false, statement: 'Not stored.' } };
  const simId = await mkCheck({ ...fullResult, plagiarism: simReport });
  assert.strictEqual(simReport.summary.similarity, 30, 'index before filters');
  r = await call('admin', 'PATCH', `/api/checks/${simId}/similarity`, { excluded: ['pmc:PMC1'], minWords: 8 });
  assert.ok(r.data.success && r.data.plagiarism.summary.similarity === 16.7 && r.data.plagiarism.sources[0].key === 'url:https://x.test', 'excluding the paper: the web page gets its words back');
  r = await call('admin', 'GET', `/api/checks/${simId}`);
  assert.deepStrictEqual(r.data.result.plagiarism.settings.excluded, ['pmc:PMC1'], 'filters saved with the report');
  for (const f of ['docx', 'pdf']) {
    resp = await fetch(`${base}/api/checks/${simId}/similarity?format=${f}`, { headers: { Cookie: jar.admin } });
    assert.ok(resp.status === 200 && (await resp.arrayBuffer()).byteLength > 2000, `similarity report as ${f}`);
  }
  assert.strictEqual((await call('res', 'PATCH', `/api/checks/${simId}/similarity`, { excluded: [] })).status === 200, false, 'another user cannot change the report');
  console.log('  ✓ Similarity report: filters saved, own Word / PDF export');

  // a plain Word manuscript without a "References" heading: body and list are both found on upload
  const { Document, Packer, Paragraph } = require('docx');
  const plain = ['Antioxidant activity of plant extracts in diabetic rats', ...Array(8).fill('Diabetes is a growing burden in Pakistan and plant extracts are used in traditional medicine for it, as earlier studies reported (Khan et al., 2020). We treated diabetic rats for six weeks and measured glucose, liver enzymes and antioxidant enzymes at the end of the study.'),
    'Khan A, Ali B and Noor C (2020). Diabetes prevalence in Pakistan. Pak. J. Pharm. Sci., 33(2): 101-108.', 'Ahmed S and Shah K (2018). Medicinal plants of Sindh. J. Ethnopharmacol., 210: 1-10.', 'Zhang Y (2019). Antioxidant enzymes in diabetes. Free Radic. Biol. Med., 130: 20-30.'];
  const upload = async paras => {
    const fd = new FormData();
    fd.append('file', new Blob([await Packer.toBuffer(new Document({ sections: [{ children: paras.map(t => new Paragraph(t)) }] }))]), 'plain.docx');
    return (await fetch(`${base}/api/extract`, { method: 'POST', body: fd, headers: { Cookie: jar.admin } })).json();
  };
  let ex = await upload(plain);
  assert.ok(ex.success && ex.referenceCount === 3 && ex.fullManuscript && !ex.noReferenceList, 'no heading: 3 references and the manuscript text');
  ex = await upload(plain.slice(0, 9));
  assert.ok(ex.success && ex.noReferenceList && ex.referenceCount === 0 && ex.bodyText.length > 1000, 'no reference list: the text is the manuscript body, not references');
  console.log('  ✓ Plain Word manuscript: list found without a heading; no list -> text-only review');
  console.log('web smoke test: all assertions passed');
  process.exit(0);
})().catch(e => { console.error('FAILED:', e); process.exit(1); });
