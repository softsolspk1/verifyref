// views/galley.js - the PJPS Galley Proof Checklist: upload the accepted manuscript (and the figure files and reporting
// checklist and supplementary files the authors sent), pick its Full Screening Report or type the screening scores, and
// the journal's 75-point checklist is answered, each answer with the evidence it was read from and the places to
// correct; every No goes to the Report (parameter, non-compliance, location, corrective action). The editor changes
// any answer (saved at once) and downloads the checklist with its Report as the journal's Word form.
import { api, esc, $, $$, toast, download, dropzone, fmtDate } from '../core.js';

const OUTCOME = {
  ready: ['Ready for typesetting', 'good', '✓'],
  'to-check': ['Ready, once the editor has checked the open points', 'warn', '?'],
  corrections: ['Corrections needed before typesetting', 'bad', '!']
};
const badgeOf = o => `<span class="badge b-${OUTCOME[o]?.[1] || 'neutral'}">${esc(o === 'ready' ? 'Ready' : o === 'to-check' ? 'Editor to check' : o === 'corrections' ? 'Corrections needed' : '—')}</span>`;

export async function renderGalleys(view) {
  view.innerHTML = `
    <div class="page-head"><div><h1>Galley Proof Checklist</h1>
      <p>Upload the accepted manuscript and the 75 points of the PJPS Galley Proof Checklist are answered from it: title page; the abstract (subheadings, background,
      word count, design, group names, its data and statements against the main Results); p-values, litre symbols, italic species names and Latin phrases,
      abbreviations and keywords; reference recency; methods details and the Methods against the Abstract; the Results against the Methods, the tables and the
      figures (values, trends, panels, units, sharpness, TIFF 600 dpi); tables; the Discussion against the Results; novelty against the five closest published
      papers; the Conclusion against the Discussion and the objectives; declarations and trial registration; screening scores; language and word limits; the
      reporting checklist (locations, excerpts, sub-items, NA reasons); supplementary files; references (abbreviations, italic “et al.”, a/b letters, book
      chapters); and Modules 1–5, PJPS Scribe and the Preliminary Review Sheet from the Full Screening Report. Cloudflare Workers AI reads the judgement points
      and the figure pictures, and every AI finding quotes the manuscript. Every No goes to the <b>Report</b> with its location (heading and page) and the
      corrective action, in the manuscript’s order. Download the checklist and its Report as the journal’s Word form.</p></div></div>
    <div class="card">
      <div class="dropzone" id="dz">
        <input type="file" id="file" accept=".docx,.doc,.pdf,.odt,.rtf,.txt" hidden>
        <div><strong>Upload the accepted manuscript</strong> — drag &amp; drop or click; fill in the options below first</div>
        <div class="muted" style="margin-top:4px">A Word file (.docx) is best: italics, tables, text boxes and figures are read from it. An old Word file (.doc) gives its tables, text boxes and captions but not italics; PDF, OpenDocument, RTF and text work with fewer checks.</div>
      </div>
      <div class="grid2" style="gap:14px;margin-top:14px">
        <div class="field" style="margin:0"><label for="g-msno">MS No <span class="muted">(optional — read from the file name otherwise)</span></label><input id="g-msno" placeholder="e.g. 16692"></div>
        <div class="field" style="margin:0"><label for="g-screen">Full Screening Report of this manuscript <span class="muted">(screening scores and integrity results)</span></label><select id="g-screen"><option value="">— none —</option></select></div>
        <div class="field" style="margin:0"><label for="g-figs">Figure files sent by the authors <span class="muted">(optional: format and dpi)</span></label><input type="file" id="g-figs" multiple accept=".tif,.tiff,.jpg,.jpeg,.png"></div>
        <div class="field" style="margin:0"><label for="g-check">Reporting checklist (CONSORT, STROBE, ARRIVE, PRISMA …) <span class="muted">(optional)</span></label><input type="file" id="g-check" multiple accept=".docx,.doc,.pdf,.odt,.rtf,.txt"></div>
        <div class="field" style="margin:0"><label for="g-supp">Supplementary files <span class="muted">(optional: Fig. S / Table S compared with the text)</span></label><input type="file" id="g-supp" multiple accept=".docx,.doc,.pdf,.odt,.rtf,.txt,.xlsx"></div>
      </div>
      <details style="margin-top:12px"><summary><b>Screening scores and Paper List</b> <span class="muted">(optional — when they were checked outside the portal)</span></summary>
        <div class="row" style="gap:14px;margin-top:10px;flex-wrap:wrap">
          <div class="field" style="margin:0;width:150px"><label for="g-ai">AI score %</label><input id="g-ai" type="number" min="0" max="100" step="0.1" placeholder="≤ 30"></div>
          <div class="field" style="margin:0;width:170px"><label for="g-si">Overall similarity %</label><input id="g-si" type="number" min="0" max="100" step="0.1" placeholder="≤ 19"></div>
          <div class="field" style="margin:0;width:170px"><label for="g-single">Largest single source %</label><input id="g-single" type="number" min="0" max="100" step="0.1" placeholder="≤ 5"></div>
        </div>
        <div class="field" style="margin:10px 0 0"><label for="g-plist">Authors as on the Paper List <span class="muted">(one per line or separated by “;”)</span></label><textarea id="g-plist" rows="3" placeholder="Sadia Suri Kashif; Saira Saeed Khan; …"></textarea></div>
      </details>
      <div id="g-busy" class="alert alert-info" hidden style="margin-top:12px"></div>
    </div>
    <div id="g-list"><div class="muted">Loading…</div></div>`;
  const input = $('#file', view);
  const busy = $('#g-busy', view);
  api('/api/checks?kind=manuscript').then(d => { $('#g-screen', view).innerHTML += d.checks.slice(0, 80).map(c => `<option value="${c.id}">${esc(c.manuscript_code || '')} ${esc((c.title || '').slice(0, 70))} · ${fmtDate(c.created_at)}</option>`).join(''); }).catch(() => {});
  dropzone($('#dz', view), input, async f => {
    const fd = new FormData();
    fd.append('file', f);
    for (const g of $('#g-figs', view).files) fd.append('figures', g);
    for (const g of $('#g-check', view).files) fd.append('checklist', g);
    for (const g of $('#g-supp', view).files) fd.append('supplementary', g);
    for (const [k, id] of [['msNo', 'g-msno'], ['screeningId', 'g-screen'], ['ai', 'g-ai'], ['si', 'g-si'], ['single', 'g-single'], ['paperList', 'g-plist']]) fd.append(k, $(`#${id}`, view).value.trim());
    busy.hidden = false;
    busy.textContent = `Reading ${f.name}, answering the 75 points (the AI reads the sections and figures) and finding the five closest published papers for the novelty point (about one to three minutes)…`;
    try {
      const d = await api('/api/galley', { form: fd });
      location.hash = `#/galley/${d.id}`;
    } catch (e) { busy.hidden = true; toast(e.message, 'error'); }
  });

  const d = await api('/api/galleys');
  const box = $('#g-list', view);
  if (!d.checklists.length) { box.innerHTML = '<div class="card empty">No galley proof checklists yet. Upload an accepted manuscript above.</div>'; return; }
  box.innerHTML = `<div class="card"><h3>Galley proof checklists</h3><table class="t"><tr><th>MS No</th><th>Title</th>${d.allUsers ? '<th>Checked by</th>' : ''}<th>Result</th><th>Updated</th><th></th></tr>
    ${d.checklists.map(s => `<tr><td><b>${esc(s.msNo || '—')}</b></td><td><a href="#/galley/${s.id}">${esc(s.title || s.filename || 'Manuscript')}</a><div class="muted" style="font-size:12px">${esc(s.filename || '')}</div></td>
      ${d.allUsers ? `<td>${esc(s.mine ? 'You' : s.userName || '—')}</td>` : ''}<td>${badgeOf(s.outcome)}</td><td class="muted">${esc(fmtDate(s.updatedAt))}</td>
      <td class="num"><button class="btn btn-sm" data-dl="${s.id}">Word</button> <button class="btn btn-sm btn-ghost" data-del="${s.id}" title="Delete">✕</button></td></tr>`).join('')}</table></div>`;
  $$('[data-dl]', box).forEach(b => (b.onclick = () => download(`/api/galley/${b.dataset.dl}/docx`).catch(e => toast(e.message, 'error'))));
  $$('[data-del]', box).forEach(b => (b.onclick = async () => {
    await api(`/api/galley/${b.dataset.del}`, { method: 'DELETE' }).catch(e => toast(e.message, 'error'));
    renderGalleys(view);
  }));
}

export async function renderGalley(view, id) {
  view.innerHTML = '<div class="muted">Loading…</div>';
  let d = await api(`/api/galley/${id}`);
  const sections = d.sections;
  const save = async edits => {
    try { const r = await api(`/api/galley/${id}`, { method: 'PUT', body: edits }); d = { ...d, ...r }; paint(); }
    catch (e) { toast(e.message, 'error'); }
  };
  const VAL = { yes: ['Yes', 'good'], no: ['No', 'bad'], na: ['NA', 'neutral'] };
  const choice = (key, a) => `<span class="rs-choice">${['yes', 'no', 'na'].map(o => `<label class="rs-opt ${a?.value === o ? 'on' : ''}"><input type="radio" name="g-${key}" value="${o}" ${a?.value === o ? 'checked' : ''}> ${VAL[o][0]}</label>`).join('')}${a && a.value !== a.auto ? ' <span class="badge b-info" title="Changed by the editor">edited</span>' : ''}${a?.value == null ? ' <span class="badge b-warn">to check</span>' : ''}</span>`;
  const tag = a => (a?.how === 'ai' ? ' <span class="badge b-info" title="Read by an AI model; the editor confirms">AI</span>' : a?.how === 'manual' ? ' <span class="badge b-neutral" title="Needs the editor’s eye">editor</span>' : '');

  // the findings of the checklist's points about one figure or table, shown above it in the review: the detail lines
  // naming it ("Table 3: statistical test", "Fig. 2: missing ...", "4.5 (Table 1): ...")
  const POINTS = { table: ['table-order', 'table-captions', 'table-footnotes', 'decimals', 'results-tables'], fig: ['fig-order', 'fig-captions', 'fig-panels', 'fig-axes', 'fig-sharp', 'fig-trends', 'fig-scale', 'results-figures'] };
  const findingsFor = (s, kind, from, to = from) => {
    const label = kind === 'table' ? 'Table' : 'Fig\\.';
    const re = new RegExp(`(?:^|\\()${label}\\s*(\\d+)(?:\\s*[–-]\\s*(\\d+))?\\b`);
    const out = [];
    for (const k of POINTS[kind]) {
      const a = s.items[k];
      if (!a || a.value === 'yes' || a.value === 'na') continue;
      for (const d of a.details || []) {
        const m = d.match(re);
        // (the analysis lines of points 18 and 19 count only where they report a value to correct or compare)
        const neutral = /^(?:Fig\.|Table) \d+: (?:cited|not cited|values quoted)/.test(d) && !/NOT in the table|figure only/.test(d);
        if (!m || neutral) continue;
        const a0 = +m[1], b0 = m[2] ? +m[2] : a0;
        if (b0 >= from && a0 <= to) out.push(d);
      }
    }
    return out.length ? `<ul class="g-issues">${out.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : '';
  };
  // a table row with its merged cells over their columns (spans: 0 for a column a merged cell covers)
  const rowHtml = (r, span, head) => r.map((c, j) => (span && span[j] === 0 ? '' : `<${head ? 'th' : 'td'}${span && span[j] > 1 ? ` colspan="${span[j]}"` : ''}>${esc(c)}</${head ? 'th' : 'td'}>`)).join('');

  // the figures of the Word file, for the editor to review: each caption with the pictures placed at it
  const figuresReview = s => {
    const fs = s.figures || [];
    if (!fs.length) return s.sources?.docx ? '<p class="muted" style="font-size:13px">No pictures were found in the Word file (upload the figure files to check them).</p>' : '';
    const n = fs.reduce((a, f) => a + f.pics.length, 0);
    const pic = p => `<figure style="margin:0;max-width:260px">${p.thumbKey || p.thumbData ? `<a href="/api/galley/${id}/figure/${p.k}" target="_blank" rel="noopener"><img src="/api/galley/${id}/figure/${p.k}" alt="${esc(p.name)}" loading="lazy" style="max-width:100%;max-height:220px;border:1px solid var(--border);border-radius:6px;background:#fff"></a>` : '<div class="muted" style="font-size:12px;padding:20px 8px;border:1px dashed var(--border);border-radius:6px">No preview (EMF / WMF picture)</div>'}
      <figcaption class="muted" style="font-size:11.5px">${esc(p.name)} · ${esc(p.format || '')}${p.width ? ` · ${p.width}×${p.height}px` : ''}${p.dpi ? ` · ${p.dpi} dpi` : ''}${p.format && p.format !== 'Word chart' && !(p.format === 'TIFF' && p.dpi >= 570) ? ' <span class="badge b-bad">not TIFF 600 dpi</span>' : ''}${read(p)}</figcaption></figure>`;
  // what was read from the picture: a Word chart's data, or the AI reading (panel letters, axis titles, printed values)
  const read = p => {
    const c = p.chart, r = p.read, bits = [];
    if (c) {
      if (c.yTitle || c.xTitle) bits.push(`Axes: Y “${esc(c.yTitle || '—')}”, X “${esc(c.xTitle || '—')}”`);
      for (const s of c.series.slice(0, 6)) bits.push(`${esc(s.name || 'Series')}: ${s.vals.slice(0, 12).map((v, i) => `${s.cats[i] ? `${esc(s.cats[i])} ` : ''}${esc(String(+(+v).toPrecision(4)))}${s.errs.length ? ` ± ${esc(String(+(+(s.errs[i] ?? s.errs[0])).toPrecision(3)))}` : ''}`).join('; ')}`);
    } else if (r) {
      if (r.panels?.length) bits.push(`Panels: ${r.panels.map(x => `${esc(x.label)} (${esc(x.corner)}${x.bold ? ', bold' : ', not bold'})`).join(', ')}`);
      if (r.yAxis || r.xAxis) bits.push(`Axes: Y “${esc(r.yAxis || '—')}”, X “${esc(r.xAxis || '—')}”`);
      if (r.values?.length) bits.push(`Values printed: ${r.values.slice(0, 20).map(esc).join(', ')}`);
      if (bits.length) bits.unshift('<span class="badge b-info">AI</span>');
    }
    return bits.length ? `<div style="margin-top:3px;line-height:1.35">${bits.join('<br>')}</div>` : '';
  };
    return `<details class="g-figures" style="margin:8px 0 4px" open><summary><b>Review the ${fs.filter(f => f.n != null).length} figure(s) and ${n} picture(s) in the Word file</b></summary>
      ${fs.map(f => `<div style="margin:10px 0 14px"><div><b>${f.n == null ? 'Pictures near no figure caption' : esc(f.caption)}</b></div>
        ${f.n == null ? '' : findingsFor(s, 'fig', f.n, f.to || f.n)}
        <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:6px">${f.pics.length ? f.pics.map(pic).join('') : '<span class="muted" style="font-size:12px">No picture found at this caption in the Word file</span>'}</div></div>`).join('')}</details>`;
  };
  // the tables read from the manuscript, for the editor to review: title, size, every row and the footnote
  const tablesReview = s => {
    const ts = s.tables || [];
    if (!ts.length) return s.sources && (s.sources.docx || s.sources.doc) ? '<p class="muted" style="font-size:13px">No tables were read from the file (a table pasted as a picture or embedded object is not read).</p>' : '';
    return `<details class="g-tables" style="margin:8px 0 4px" open><summary><b>Review the ${ts.length} table(s) read from the manuscript</b></summary>
      ${ts.map(t => `<div style="margin:10px 0 14px"><div><b>${esc(t.caption || '(no title)')}</b> <span class="muted">· ${t.size[0]} rows × ${t.size[1]} columns${t.supplementary ? ' · supplementary' : ''}</span></div>
        ${t.number != null ? findingsFor(s, 'table', t.number) : ''}
        <div style="overflow-x:auto"><table class="t g-rt" style="font-size:12px;margin-top:4px">${t.rows.map((r, i) => `<tr>${rowHtml(r, t.spans?.[i], !i)}</tr>`).join('')}</table></div>
        ${t.size[0] > t.rows.length ? `<div class="muted" style="font-size:12px">… ${t.size[0] - t.rows.length} more row(s)</div>` : ''}
        <div class="muted" style="font-size:12px;margin-top:2px">${t.footnote ? `Footnote: ${esc(t.footnote)}` : 'No footnote under the table'}</div></div>`).join('')}</details>`;
  };

  function paint() {
    const s = d.sheet;
    const sm = s.summary;
    const [olabel, otone, oicon] = OUTCOME[s.outcome] || ['—', 'neutral', '?'];
    let n = 0;
    view.innerHTML = `
      <div class="page-head"><div><h1>Galley Proof Checklist</h1><p>${esc(d.filename || '')} · checked ${esc(fmtDate(d.createdAt))}${d.updatedAt !== d.createdAt ? ` · edited ${esc(fmtDate(d.updatedAt))}` : ''}</p></div>
        <div class="row no-print" style="gap:8px"><a class="btn btn-sm" href="#/galley">← All checklists</a><button class="btn btn-sm" onclick="window.print()">Print</button><button class="btn btn-sm btn-primary" id="g-dl">Download Word form</button></div></div>
      <div class="card rs-sheet">
        <div class="rs-head"><b>PAKISTAN JOURNAL OF PHARMACEUTICAL SCIENCES</b><h2>GALLEY PROOF CHECKLIST</h2></div>
        <div class="row" style="gap:12px;align-items:center;flex-wrap:wrap"><label for="g-ms"><b>MS No</b></label><input id="g-ms" value="${esc(s.msNo || '')}" style="max-width:180px"><label for="g-ver"><b>Version Number</b></label><input id="g-ver" value="${esc(s.version || '')}" style="max-width:120px"></div>
        <textarea id="g-title" rows="2" class="rs-title" style="margin-top:8px">${esc(s.title || '')}</textarea>
        <div class="risk-banner risk-${{ good: 'low', warn: 'medium', bad: 'high' }[otone] || 'medium'}" style="margin:14px 0"><div class="risk-level">${oicon}</div>
          <div><b>${esc(olabel)}</b><div class="muted">${sm.yes} Yes · ${sm.no} No · ${sm.na} NA${sm.open ? ` · ${sm.open} for the editor to check` : ''} — of ${sm.total} points. Article type: ${esc(s.articleType?.kind || '—')}.
          ${s.sources?.screeningId ? `Screening results from <a href="#/check/${s.sources.screeningId}">Full Screening Report #${s.sources.screeningId}</a>.` : ''}${s.sources?.doc ? ' Old Word (.doc) file: tables, text boxes and captions were read, italics could not be — save it as .docx for the italics checks.' : s.sources && !s.sources.docx ? ' Not a Word file: italics, tables and embedded figures could not be read.' : ''}</div></div></div>
        ${sections.map(sec => `
          <h3>${esc(sec.label)}</h3>
          <table class="t rs-t g-t"><tr><th style="width:32px">#</th><th>Item checklist</th><th style="width:190px">Yes / No / NA</th><th>Found in the manuscript</th></tr>
          ${sec.items.map(it => {
            n++;
            const a = s.items[it.key] || {};
            const tone = a.value === 'no' ? 'g-no' : a.value == null ? 'g-open' : '';
            return `<tr class="${tone}"><td class="num">${n}</td><td title="${esc(it.parameter ? `${it.parameter}: ${it.about}` : '')}">${esc(it.label)}${tag(a)}</td><td>${choice(it.key, a)}</td>
              <td class="rs-ev">${esc(a.evidence || '')}${a.value === 'no' && a.where ? `<div class="muted" style="font-size:12px;margin-top:3px"><b>Location:</b> ${esc(a.where)}</div>` : ''}${a.details?.length ? `<details ${a.value === 'no' || a.value == null ? 'open' : ''}><summary>${a.details.length} detail(s)</summary><ul class="g-det">${a.details.map(x => `<li>${esc(x)}</li>`).join('')}</ul></details>` : ''}
                <input class="g-note no-print" data-note="${it.key}" value="${esc(a.note || '')}" placeholder="Editor’s note">${a.note ? `<div class="print-only">Editor: ${esc(a.note)}</div>` : ''}</td></tr>`;
          }).join('')}</table>${sec.key === 'tables' ? tablesReview(s) : sec.key === 'figures' ? figuresReview(s) : ''}`).join('')}
        <h3 id="g-report">Report <span class="muted" style="font-weight:normal;font-size:13px">— every point answered No, in the manuscript’s order</span></h3>
        ${(s.report || []).length ? `<div style="overflow-x:auto"><table class="t rs-t g-t"><tr><th style="width:42px">S. No.</th><th style="width:16%">Parameter</th><th>Non-Compliance</th><th style="width:18%">Location (Heading &amp; page No.)</th><th style="width:24%">Corrective Action</th></tr>
          ${s.report.map(r => `<tr class="g-no"><td class="num">${r.n}</td><td><b>${esc(r.parameter)}</b><div class="muted" style="font-size:11.5px">${esc(r.section)}</div></td><td class="rs-ev">${esc(r.finding)}</td><td>${esc(r.location)}</td><td>${esc(r.action)}</td></tr>`).join('')}</table></div>
          <p class="muted" style="font-size:12px;margin:4px 0 0">Cross-section points list both locations. ${s.pages === 'word' ? 'Page numbers are those of the Word file’s own layout.' : 'Page numbers are approximate (“p. ~n”): the file does not keep its page layout.'}</p>`
          : '<p class="muted">No point is answered No.</p>'}
        <div class="field" style="margin-top:14px"><label for="g-comments">Comments (printed on the checklist)</label><textarea id="g-comments" rows="3" placeholder="Notes to the authors or the production team">${esc(s.comments || '')}</textarea></div>
        <p class="muted" style="font-size:12px;margin:6px 0 0">Answered from the manuscript file: italics and tables are read from the Word file; references are checked with the PJPS style rules (Module 2) and the NLM / ISO journal abbreviations;
        figure files are checked for TIFF at 600 dpi. Points marked <span class="badge b-info">AI</span> were read by an AI model and points marked <span class="badge b-neutral">editor</span> need the figures or the Paper List looked at — confirm them before signing off.</p>
      </div>`;
    $('#g-dl', view).onclick = () => download(`/api/galley/${id}/docx`).catch(e => toast(e.message, 'error'));
    $$('input[type=radio]', view).forEach(r => (r.onchange = () => save({ items: { [r.name.slice(2)]: r.value } })));
    $$('[data-note]', view).forEach(el => (el.onchange = () => save({ notes: { [el.dataset.note]: el.value } })));
    const onBlur = (sel, key) => { const el = $(sel, view); if (el) el.onchange = () => save({ [key]: el.value }); };
    onBlur('#g-ms', 'msNo');
    onBlur('#g-ver', 'version');
    onBlur('#g-title', 'title');
    onBlur('#g-comments', 'comments');
  }
  paint();
}
