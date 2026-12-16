// views/similarity.js - the similarity (originality) report, laid out like Turnitin's viewer: the manuscript on the left
// with every match highlighted in its source's colour, the Similarity Index and the primary sources on the right. A
// source opens to show each match next to the source's own wording, with the words that differ marked; sources can be
// excluded, quotes and the bibliography excluded, small matches excluded (off by default, as in Turnitin), sections
// (abstract, methods ...) left out and small sources dropped (by percentage or word count), text flags shown,
// recomputed with the same code as the server (shared/similarity.js) and saved with the report for the export.
import { api, esc, $, $$, toast, download, ICONS } from '../core.js';
import { recompute, tokenize, MIN_MATCH } from '../shared/similarity.js';

const SOURCE_WORDS = [0, 10, 20, 30, 50, 100];

// one colour per primary source (cycled), readable on light and dark backgrounds
const COLORS = ['#d7263d', '#1b998b', '#3a50d9', '#f46036', '#8e44ad', '#2e86ab', '#c2185b', '#8d6e63', '#6b8e23', '#283593', '#e0a100', '#00897b', '#7b1fa2', '#5d4037', '#455a64'];
export const srcColor = no => COLORS[(no - 1) % COLORS.length];
const pctText = p => (p > 0 && p < 1 ? '<1%' : `${Math.round(p)}%`);
// Internet sources and publications are one group (editor's request, 16 Dec 2026); only submitted works are named apart
const TYPE = { internet: 'Internet / publication', publication: 'Internet / publication', submission: 'Submitted work' };
const LEVEL = { ok: ['Low similarity', 'good'], warn: ['Moderate similarity', 'warn'], bad: ['High similarity', 'bad'] };
const PERCENTS = [0, 0.5, 1, 2, 3, 5];

/**
 * The manuscript wording of a match next to the source's, with the words that differ marked (longest common word
 * sequence, compared as the report compares words); source words before the first and after the last shared word are
 * left out, as the source excerpt runs a few words past the match.
 */
export function diffPassage(mine, theirs) {
  const a = tokenize(mine), b = tokenize(theirs);
  if (!a.length || !b.length || a.length * b.length > 250000) return null;
  const L = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) L[i][j] = a[i].n === b[j].n ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const sa = new Uint8Array(a.length), sb = new Uint8Array(b.length);
  for (let i = 0, j = 0; i < a.length && j < b.length;) {
    if (a[i].n === b[j].n) { sa[i++] = 1; sb[j++] = 1; } else if (L[i + 1][j] >= L[i][j + 1]) i++; else j++;
  }
  const first = sb.indexOf(1), last = sb.lastIndexOf(1);
  const show = (w, same) => w.map((x, k) => (same[k] ? esc(x.raw) : `<span class="sim-diff">${esc(x.raw)}</span>`)).join(' ');
  return { mine: show(a, sa), theirs: first < 0 ? show(b, sb) : show(b.slice(first, last + 1), sb.slice(first, last + 1)), changed: sa.reduce((n, v) => n + (v ? 0 : 1), 0) };
}

/** Similarity Index ring */
function ring(p, level) {
  const r = 52, c = 2 * Math.PI * r, v = Math.max(0, Math.min(100, p));
  return `<svg class="sim-ring" viewBox="0 0 128 128" role="img" aria-label="Similarity Index ${pctText(p)}">
    <circle cx="64" cy="64" r="${r}" class="sim-ring-track"/>
    <circle cx="64" cy="64" r="${r}" class="sim-ring-val sim-${level}" stroke-dasharray="${(c * v / 100).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 64 64)"/>
    <text x="64" y="62" text-anchor="middle" class="sim-ring-n">${pctText(p)}</text><text x="64" y="82" text-anchor="middle" class="sim-ring-l">SIMILARITY</text></svg>`;
}

// titles from the databases carry markup (<i>in vitro</i>)
const plain = t => String(t || '').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
const sourceLink = x => (x.checkId ? `<a href="#/check/${x.checkId}">${esc(plain(x.title) || 'Earlier submission')}</a>`
  : x.url ? `<a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(plain(x.title) || 'Source')}</a>` : esc(plain(x.title) || 'Source'));
const metaLine = x => [x.journal, x.year, x.doi ? `doi:${x.doi}` : ''].filter(Boolean).map(esc).join(' · ');

export function renderSimilarity(body, original, { checkId = null } = {}) {
  const text = (original.document || []).map(d => d.t).join('');
  const tokens = tokenize(text);
  const all = [...(original.sources || []), ...(original.alsoMatched || [])].map(x => ({ ...x, excluded: undefined }));
  const st = original.settings || {};
  const floor = original.floor || MIN_MATCH; // the shortest match the report kept (5 words in version 5, 8 from version 6)
  const saved = { excluded: [...(st.excluded || [])], minWords: st.minWords || floor, excludeSections: [...(st.excludeSections || [])], minPercent: st.minPercent || 0, minSourceWords: st.minSourceWords || 0, includeQuotes: !!st.includeQuotes };
  const state = { excluded: new Set(saved.excluded), minWords: saved.minWords, excludeSections: new Set(saved.excludeSections), minPercent: saved.minPercent, minSourceWords: saved.minSourceWords, includeQuotes: saved.includeQuotes, open: null, focus: null, panel: 'overview', at: -1 };
  const quoted = original.quoted || null; // reports made before quotations could be included have no quoted ranges
  const quotedWords = (quoted || []).reduce((a, [p, q]) => a + q - p, 0);
  const flags = original.flags || [];
  const noBib = (original.version || 0) < 4 ? 'This report was made before the reference list was compared: run the screening again to include or exclude it' : 'No reference list was found in this manuscript (no References heading and no list extracted)';
  let pl = original;

  const sameSet = (set, list) => set.size === list.length && list.every(k => set.has(k));
  const dirty = () => state.minWords !== saved.minWords || state.minPercent !== saved.minPercent || state.minSourceWords !== saved.minSourceWords || state.includeQuotes !== saved.includeQuotes || !sameSet(state.excluded, saved.excluded) || !sameSet(state.excludeSections, saved.excludeSections);
  const filtered = () => state.excluded.size || state.minWords > floor || state.excludeSections.size || state.minPercent > 0 || state.minSourceWords > 0 || state.includeQuotes !== ((original.version || 0) >= 4); // the default: quotes included from version 4 (Turnitin)
  const compute = () => {
    const v = recompute(all, text, { tokens, total: original.summary.words, excluded: [...state.excluded], minWords: state.minWords, excludeSections: [...state.excludeSections], minPercent: state.minPercent, minSourceWords: state.minSourceWords, quoted: quoted || [], includeQuotes: state.includeQuotes });
    pl = { ...original, ...v };
  };

  const header = () => {
    const s = pl.summary;
    const [label, tone] = LEVEL[s.level] || LEVEL.ok;
    const bar = (lbl, v, cls, note = '') => `<div class="sim-break"><div class="sim-break-head"><span>${lbl}</span><b>${note || pctText(v)}</b></div><div class="sim-bar"><span class="${cls}" style="width:${note ? 0 : Math.min(100, v)}%"></span></div></div>`;
    return `<div class="card sim-head">
      <div class="sim-head-ring">${ring(s.similarity, s.level)}<span class="badge b-${tone}">${label}</span></div>
      <div class="sim-head-body">
        <div class="card-head" style="margin-bottom:6px"><h3 style="margin:0">Similarity Report</h3>
          <div class="row no-print" style="gap:6px">${checkId ? `<button class="btn btn-sm" data-dl="docx">${ICONS.download} Word</button><button class="btn btn-sm" data-dl="pdf">${ICONS.download} PDF</button><button class="btn btn-sm" data-dl="csv" title="Primary sources as a spreadsheet">${ICONS.download} CSV</button>` : ''}</div></div>
        <div class="sim-facts"><span><b>${(s.compared ?? s.words).toLocaleString()}</b> words compared${s.compared !== undefined && s.compared < s.words ? ` <span class="muted">of ${s.words.toLocaleString()} (sections excluded)</span>` : ''}</span><span><b>${s.sources}</b> primary source${s.sources === 1 ? '' : 's'}</span><span>largest source <b>${pctText(s.largestSource)}</b></span></div>
        ${bar('Internet sources and publications', s.internetAndPublications ?? Math.max(s.publications || 0, s.internet || 0), 'pub')}
        ${pl.publishedOnPjps?.length ? `<div class="alert alert-bad" style="margin:6px 0"><b>Already published on the PJPS website${pl.publishedOnPjps[0].journal && !/Article in Press/i.test(pl.publishedOnPjps[0].journal) ? '' : ' (Article in Press)'}:</b> ${pl.publishedOnPjps.map(x => `${x.url ? `<a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.title)}</a>` : esc(x.title)}${x.doi ? ` · DOI ${esc(x.doi)}` : ''} · ${esc(x.percent)}% of the manuscript`).join('; ')}</div>` : ''}
        ${pl.aiWriting ? `<div class="sim-ai" title="${esc((pl.aiWriting.parts || []).join(' · ') || 'No AI writing pattern found')}"><b>AI-writing indicator:</b> ${pl.aiWriting.leftovers ? `<span class="badge b-bad">chatbot text left in the manuscript (${pl.aiWriting.leftovers})</span> ` : ''}<span class="badge b-${pl.aiWriting.score >= 55 ? 'bad' : pl.aiWriting.score >= 25 ? 'warn' : 'good'}">${pl.aiWriting.score}/100</span> <span class="muted">an indicator, not proof (vocabulary, sentence rhythm, stock transitions); details in Module 4</span>${Number.isFinite(pl.external?.aiText) ? ` · <b>AI-text detector:</b> <span class="badge b-${pl.external.aiText >= 80 ? 'bad' : pl.external.aiText >= 50 ? 'warn' : 'good'}">${pl.external.aiText}% likely AI-written</span>` : ''}</div>` : Number.isFinite(pl.external?.aiText) ? `<div class="sim-ai"><b>AI-text detector:</b> <span class="badge b-${pl.external.aiText >= 80 ? 'bad' : pl.external.aiText >= 50 ? 'warn' : 'good'}">${pl.external.aiText}% likely AI-written</span> <span class="muted">an estimate, not proof</span></div>` : ''}
        ${flags.length ? `<div class="sim-flags-line"><b>Flags:</b> ${flags.map(f => `<a href="#" class="badge b-bad" data-flags>${f.count} ${esc(f.label.toLowerCase())}</a>`).join(' ')} <span class="muted">text changed to hide it from similarity software</span></div>` : ''}
        ${pl.submissions?.compared ? bar('Submitted works (earlier PJPS submissions)', s.submissions, 'sub') : bar('Submitted works', 0, '', 'not compared')}
        <div class="sim-private" title="${esc(pl.privacy?.statement || pl.repository || '')}">🔒 <b>Not stored · no repository.</b> ${esc(pl.submissions?.compared ? `This manuscript was not saved to any database. At your request it was compared with ${pl.submissions.candidates} earlier PJPS submission(s) sharing text.` : pl.privacy ? 'This manuscript was not saved to any database. Earlier PJPS submissions were not compared (opt-in on the Full Screening form).' : 'This manuscript was not added to any repository.')}</div>
      </div></div>`;
  };

  const toolbar = () => {
    const n = $$('.sim-m', body).length;
    const bibSec = (pl.sections || []).find(x => x.key === 'references');
    const minOpts = [floor, ...[6, 8, 10, 12, 15, 20, 30, 50].filter(v => v > floor)];
    return `<div class="sim-toolbar no-print">
      <label title="${bibSec ? `${bibSec.words.toLocaleString()} words in the reference list` : esc(noBib)}"><input type="checkbox" id="sim-bib" ${state.excludeSections.has('references') ? 'checked' : ''} ${bibSec ? '' : 'disabled'}> Exclude bibliography</label>
      <label title="${quoted ? `${quotedWords} words in quotation marks` : 'This report was made before quotations were compared: run the screening again'}"><input type="checkbox" id="sim-quotes" ${state.includeQuotes ? '' : 'checked'} ${quoted ? '' : 'disabled'}> Exclude quotes</label>
      <label title="Turnitin's default is off: every match counts">Exclude small matches <select id="sim-min">${minOpts.map(v => `<option value="${v}" ${v === state.minWords ? 'selected' : ''}>${v === floor && original.floor ? 'off' : `under ${v} words`}</option>`).join('')}</select></label>
      <span class="sim-sep"></span>
      <label title="Leave out sources whose share of the manuscript stays under this percentage">Exclude sources under <select id="sim-pct">${PERCENTS.map(v => `<option value="${v}" ${v === state.minPercent ? 'selected' : ''}>${v ? `${v}%` : 'off'}</option>`).join('')}</select></label>
      <span class="sim-sep"></span>
      <button class="btn btn-sm btn-ghost" id="sim-prev" title="Previous match">◀</button><span class="muted" id="sim-pos">${n ? `${state.at >= 0 ? state.at + 1 : '–'} / ${n}` : 'no matches'}</span><button class="btn btn-sm btn-ghost" id="sim-next" title="Next match">▶</button>
      ${state.focus ? `<span class="chip">Showing source ${state.focus} only <a href="#" id="sim-all">show all</a></span>` : ''}
      <span style="flex:1"></span>
      ${dirty() ? `<span class="muted">Filters changed</span>${checkId ? '<button class="btn btn-sm btn-primary" id="sim-save">Save with report</button>' : ''}<button class="btn btn-sm" id="sim-reset">Undo</button>` : filtered() ? '<span class="muted">Saved filters applied</span>' : ''}
    </div>`;
  };

  const doc = () => (pl.document || []).map(seg => (seg.s
    ? `<mark class="sim-m${state.focus && +state.focus !== seg.s ? ' dim' : ''}" data-src="${seg.s}" style="--c:${srcColor(seg.s)}"><sup>${seg.s}</sup>${esc(seg.t)}</mark>`
    : seg.x ? `<span class="sim-x" title="Section excluded from the comparison">${esc(seg.t)}</span>` : esc(seg.t))).join('');

  const passage = (p, no) => {
    const d = p.source ? diffPassage(p.text, p.source) : null;
    return `<div class="sim-pass">
      <div class="sim-pass-head"><span class="muted">${p.words} words${p.paraphrased ? ' · <span class="badge b-warn">paraphrased</span>' : d ? d.changed ? ` · ${d.changed} word${d.changed === 1 ? '' : 's'} changed` : ' · identical' : ''}</span><button class="btn btn-sm btn-ghost" data-goto="${p.from}">Show in text ↗</button></div>
      <div class="sim-pass-grid"><div><div class="sim-pass-l">Manuscript</div><div class="sim-pass-t" style="--c:${srcColor(no || 1)}">${d ? d.mine : esc(p.text)}</div></div>
      <div><div class="sim-pass-l">Source</div><div class="sim-pass-t src">${d ? d.theirs : p.source ? esc(p.source) : '<span class="muted">The exact passage was found in this source (paywalled full text: the wording is not shown).</span>'}</div></div></div></div>`;
  };

  const sourceItem = x => {
    const open = state.open === x.key;
    const no = x.no;
    const listed = (x.passages || []).filter(p => p.words >= state.minWords);
    return `<li class="sim-src${open ? ' open' : ''}${no ? '' : ' off'}" data-key="${esc(x.key)}">
      <div class="sim-src-row" data-toggle="${esc(x.key)}">
        <span class="sim-no" style="${no ? `background:${srcColor(no)}` : ''}">${no || '–'}</span>
        <span class="sim-src-main"><span class="sim-src-title">${sourceLink(x)}</span>
          <span class="sim-src-meta">${esc(TYPE[x.type] || x.type)}${metaLine(x) ? ` · ${metaLine(x)}` : ''}</span>
          ${no ? `<span class="sim-bar sm"><span style="width:${Math.min(100, x.percent * 4)}%;background:${srcColor(no)}"></span></span>` : `<span class="sim-src-meta">${x.excluded ? 'Excluded by the editor' : x.small ? 'Under the small-source filter' : `${x.matchedWords || 0} matched words, all credited to larger sources`}</span>`}</span>
        <span class="sim-pct">${no ? `${pctText(x.percent)}<small>${x.matches || 0} match${x.matches === 1 ? '' : 'es'} · ${x.words} words</small>` : ''}</span>
      </div>
      ${open ? `<div class="sim-src-body">
        <div class="muted" style="font-size:12px;margin-bottom:6px">Found via ${esc(x.via || '—')} · compared: ${esc(x.compared || '—')}${x.matchedWords ? ` · ${x.matchedWords} matched words` : ''}</div>
        ${listed.map(p => passage(p, no)).join('') || '<p class="muted">No match of this length.</p>'}
        <div class="row" style="gap:6px;margin-top:8px">${no ? `<button class="btn btn-sm" data-focus="${no}">Highlight only this source</button>` : ''}
          <button class="btn btn-sm ${x.excluded ? '' : 'btn-ghost btn-danger'}" data-exclude="${esc(x.key)}">${x.excluded ? 'Include again' : 'Exclude source'}</button></div>
      </div>` : ''}
    </li>`;
  };

  const panel = () => {
    const credited = pl.sources || [];
    const others = pl.alsoMatched || [];
    const secs = pl.sections || [];
    const groups = pl.groups || [];
    const tabs = [['overview', `Matches (${credited.length})`], ...(groups.length ? [['groups', 'Match groups']] : []), ['all', `All sources (${credited.length + others.length})`], ...(secs.length > 1 ? [['sections', 'Sections']] : []), ...(flags.length ? [['flags', `Flags (${flags.reduce((a, f) => a + f.count, 0)})`]] : []), ['filters', 'Filters']];
    const list = state.panel === 'all' ? [...credited, ...others] : credited;
    const snippet = m => tokens.slice(m.from, Math.min(m.to, m.from + 18)).map(w => w.raw).join(' ') + (m.to - m.from > 18 ? ' …' : '');
    return `<div class="sim-tabs">${tabs.map(([k, l]) => `<button class="${state.panel === k ? 'active' : ''}" data-panel="${k}">${l}</button>`).join('')}</div>
      ${state.panel === 'groups' ? `<div class="sim-filters">
          <p class="muted">Every match sorted, as in Turnitin, by whether it is in quotation marks and whether its sentence cites a source. The groups add up to the Similarity Index.</p>
          ${groups.map(g => `<details class="sim-group"${g.matches.length && g.key !== 'cited' ? ' open' : ''}><summary><b>${g.matches.length} ${esc(g.label)}</b> <span class="muted">${pctText(g.percent)}</span><br><span class="muted" style="font-size:12px">${esc(g.about)}</span></summary>
            ${g.matches.length ? `<ol class="sim-group-list">${g.matches.slice(0, 60).map(m => `<li><span class="sim-no" style="background:${srcColor(m.no)}">${m.no}</span> <span>${esc(snippet(m))}</span> <span class="muted">${m.words} words</span> <button class="btn btn-sm btn-ghost" data-goto="${m.from}">Show ↗</button></li>`).join('')}</ol>${g.matches.length > 60 ? `<p class="muted">… ${g.matches.length - 60} more</p>` : ''}` : '<p class="muted">None.</p>'}
          </details>`).join('')}
        </div>`
      : state.panel === 'flags' ? `<div class="sim-filters">
          <p class="muted">As in Turnitin's flags: text changed so that similarity software would miss it. The comparison read through these changes, so the matches already include the disguised text. Open the file and check the words listed.</p>
          ${flags.map(f => `<div class="sim-group"><b>${f.count} ${esc(f.label)}</b><p class="muted" style="font-size:12px;margin:4px 0">${esc(f.about)}</p><ul class="sim-group-list">${f.examples.map(e => `<li><code>${esc(e.word)}</code></li>`).join('')}</ul>${f.count > f.examples.length ? `<p class="muted">… ${f.count - f.examples.length} more</p>` : ''}</div>`).join('')}
        </div>`
      : state.panel === 'sections' ? `<div class="sim-filters">
          <p class="muted">Similarity of each section. Overlap in Materials and methods is often standard wording; untick a section to leave it out of the comparison (its words then count neither as matched nor in the total).</p>
          <table class="sim-secs"><thead><tr><th>Include</th><th>Section</th><th>Words</th><th>Similarity</th></tr></thead><tbody>
          ${secs.map(x => `<tr class="${x.excluded ? 'off' : ''}"><td><input type="checkbox" data-section="${esc(x.key)}" ${x.excluded ? '' : 'checked'} aria-label="Include ${esc(x.label)}"></td><td>${esc(x.label)}</td><td>${x.words.toLocaleString()}</td>
            <td>${x.excluded ? '<span class="muted">excluded</span>' : `<span class="sim-bar sm sim-secbar"><span style="width:${Math.min(100, x.similarity)}%"></span></span> ${pctText(x.similarity)}`}</td></tr>`).join('')}
          </tbody></table>
          <p class="muted" style="margin-top:8px">Sections are found from the manuscript's headings (Abstract, Introduction, Materials and methods, Results, Discussion, Conclusion, Declarations).</p>
        </div>`
      : state.panel === 'filters' ? `<div class="sim-filters">
          <p><b>Bibliography</b> — ${secs.some(x => x.key === 'references') ? `<label class="row" style="display:inline-flex;gap:6px;margin:0"><input type="checkbox" data-exsec="references" ${state.excludeSections.has('references') ? 'checked' : ''}> exclude bibliography (${(secs.find(x => x.key === 'references')?.words || 0).toLocaleString()} words in the reference list)</label>` : esc(noBib)}</p>
          <p><b>Quotations</b> — ${quoted ? `<label class="row" style="display:inline-flex;gap:6px;margin:0"><input type="checkbox" class="sim-quotes-f" ${state.includeQuotes ? '' : 'checked'}> exclude quoted text (${quotedWords} words in quotation marks)</label>` : esc(pl.filters.quotes)}</p>
          ${[['abstract', 'Abstract'], ['methods', 'Methods and materials']].map(([k, l]) => secs.some(x => x.key === k) ? `<p><b>${l}</b> — <label class="row" style="display:inline-flex;gap:6px;margin:0"><input type="checkbox" data-exsec="${k}" ${state.excludeSections.has(k) ? 'checked' : ''}> exclude ${l.toLowerCase()} (${(secs.find(x => x.key === k)?.words || 0).toLocaleString()} words)</label></p>` : `<p><b>${l}</b> — <span class="muted">no ${l.toLowerCase()} heading found</span></p>`).join('')}
          ${pl.filters.citations ? `<p><b>In-text citations</b> — ${esc(pl.filters.citations)}</p>` : ''}
          <p><b>Small matches</b> — ${state.minWords > floor || !original.floor ? `excluded (fewer than ${state.minWords} words)` : `not excluded (every match of ${floor} words or more counts)`}</p>
          <p><b>Small sources</b> — <label style="display:inline-flex;gap:6px;margin:0">exclude sources under <select id="sim-srcw">${SOURCE_WORDS.map(v => `<option value="${v}" ${v === state.minSourceWords ? 'selected' : ''}>${v ? `${v} words` : 'off'}</option>`).join('')}</select></label>${state.minPercent ? ` and under ${state.minPercent}%` : ''}${state.minPercent || state.minSourceWords ? ` <span class="muted">(${others.filter(x => x.small).length} left out)</span>` : ''}</p>
          <p><b>Excluded sources</b> — ${state.excluded.size ? [...state.excluded].map(k => esc(plain(all.find(x => x.key === k)?.title) || k)).join('; ') : 'none'}</p>
          <p><b>Excluded sections</b> — ${state.excludeSections.size ? secs.filter(x => x.excluded).map(x => esc(x.label)).join('; ') : 'none'}</p>
          ${pl.sameManuscript?.length ? `<p><b>Not counted</b> — earlier uploads of this same manuscript (same authors and text): ${pl.sameManuscript.map(x => `check #${esc(String(x.checkId))}${x.date ? ` (${esc(String(x.date).slice(0, 10))})` : ''}`).join('; ')}</p>` : ''}
          ${pl.selfMatches?.length ? `<p><b>Not counted</b> — the manuscript's own published version or preprint: ${pl.selfMatches.map(x => esc(x.title)).join('; ')}</p>` : ''}
        </div>`
      : list.length ? `<ol class="sim-srcs">${list.map(sourceItem).join('')}</ol>` : '<p class="muted" style="padding:12px">No matching text was found in the sources searched.</p>'}`;
  };

  const searched = () => {
    const c = pl.checked || {};
    return `<details class="card sim-method"><summary><b>What was searched and how</b> <span class="muted">— ${c.passages} passages, ${c.queries} literature searches${c.webSearches ? `, ${c.webSearches} web searches` : ''}</span></summary>
      <p class="muted">${c.passages} passages searched${c.passagesFound !== undefined ? ` (${c.passagesFound} found elsewhere${c.commonPhrases ? `, ${c.commonPhrases} of them stock wording found in many papers` : ''})` : ''}: ${c.queries} literature searches${c.openalexSearches ? `, ${c.openalexSearches} in publisher full texts` : ''}${c.wikiSearches ? `, ${c.wikiSearches} in encyclopedia articles` : ''}${c.webSearches ? `, ${c.webSearches} on the web` : ''}; ${c.neighbours ? `${c.neighbours} papers on the same subject read in full; ` : ''}${c.candidates} candidate sources, ${c.sourcesCompared} compared in full.${c.searchErrors ? ` ${c.searchErrors} search(es) failed.` : ''}</p>
      <p class="muted"><b>Databases:</b> ${(c.databases || []).map(x => String(x).replace(/\s*\(You don't have enough credits.*?\)!?\)/i, '')).map(esc).join('; ')}.</p>
      <p class="muted"><b>Method:</b> ${esc(pl.method)}</p><p class="muted"><b>Coverage:</b> ${esc(pl.coverage)}</p>
      ${pl.privacy ? `<p class="muted"><b>Privacy:</b> ${esc(pl.privacy.statement)}</p>` : ''}</details>`;
  };

  const paint = () => {
    compute();
    const scroll = $('#sim-doc', body)?.scrollTop || 0;
    body.innerHTML = `${header()}
      ${pl.earlierSubmissions?.length ? `<div class="alert alert-bad"><b>Earlier PJPS submission with the same text (Module 4):</b> ${pl.earlierSubmissions.map(esc).join('; ')}</div>` : ''}
      <div class="sim-layout">
        <div class="card sim-docwrap"><div id="sim-tools"></div><div class="sim-doc" id="sim-doc">${doc()}</div></div>
        <div class="card sim-side">${panel()}</div>
      </div>
      ${searched()}`;
    $('#sim-tools', body).innerHTML = toolbar();
    $('#sim-doc', body).scrollTop = scroll;
    wire();
  };

  const marks = () => $$('.sim-m', body).filter(m => !m.classList.contains('dim'));
  const goMark = i => {
    const list = marks();
    if (!list.length) return;
    state.at = (i + list.length) % list.length;
    $$('.sim-m.cur', body).forEach(m => m.classList.remove('cur'));
    const m = list[state.at];
    m.classList.add('cur');
    m.scrollIntoView({ block: 'center', behavior: 'smooth' });
    const pos = $('#sim-pos', body);
    if (pos) pos.textContent = `${state.at + 1} / ${list.length}`;
  };
  // the highlighted run that contains word position `from`
  const goWord = from => {
    let k = 0;
    const segs = pl.document || [];
    let words = 0;
    for (; k < segs.length; k++) { const n = tokenize(segs[k].t).length; if (words + n > from) break; words += n; }
    const seg = segs[k];
    if (!seg?.s) return;
    const idx = segs.slice(0, k + 1).filter(x => x.s).length - 1;
    const m = $$('.sim-m', body)[idx];
    if (!m) return;
    $$('.sim-m.cur', body).forEach(x => x.classList.remove('cur'));
    m.classList.add('cur');
    m.scrollIntoView({ block: 'center', behavior: 'smooth' });
  };

  function wire() {
    $$('[data-dl]', body).forEach(b => (b.onclick = () => download(`/api/checks/${checkId}/similarity?format=${b.dataset.dl}`).catch(e => toast(e.message, 'error'))));
    $('#sim-min', body).onchange = e => { state.minWords = +e.target.value; state.at = -1; paint(); };
    $('#sim-pct', body).onchange = e => { state.minPercent = +e.target.value; state.at = -1; paint(); };
    $$('#sim-quotes, .sim-quotes-f', body).forEach(q => (q.onchange = () => { state.includeQuotes = !q.checked; state.at = -1; paint(); }));
    const exSec = (key, on) => { if (on) state.excludeSections.add(key); else state.excludeSections.delete(key); state.at = -1; state.focus = null; paint(); };
    const bib = $('#sim-bib', body);
    if (bib) bib.onchange = () => exSec('references', bib.checked);
    $$('[data-exsec]', body).forEach(b => (b.onchange = () => exSec(b.dataset.exsec, b.checked)));
    const srcw = $('#sim-srcw', body);
    if (srcw) srcw.onchange = () => { state.minSourceWords = +srcw.value; state.at = -1; state.focus = null; paint(); };
    $$('[data-flags]', body).forEach(a => (a.onclick = e => { e.preventDefault(); state.panel = 'flags'; paint(); }));
    $$('[data-section]', body).forEach(b => (b.onchange = () => {
      if (b.checked) state.excludeSections.delete(b.dataset.section); else state.excludeSections.add(b.dataset.section);
      state.at = -1; state.focus = null;
      paint();
    }));
    $('#sim-prev', body).onclick = () => goMark(state.at - 1);
    $('#sim-next', body).onclick = () => goMark(state.at + 1);
    const allBtn = $('#sim-all', body);
    if (allBtn) allBtn.onclick = e => { e.preventDefault(); state.focus = null; paint(); };
    $$('[data-panel]', body).forEach(b => (b.onclick = () => { state.panel = b.dataset.panel; paint(); }));
    $$('[data-toggle]', body).forEach(r => (r.onclick = e => {
      if (e.target.closest('a')) return;
      state.open = state.open === r.dataset.toggle ? null : r.dataset.toggle;
      paint();
    }));
    $$('[data-focus]', body).forEach(b => (b.onclick = () => { state.focus = state.focus === b.dataset.focus ? null : b.dataset.focus; state.at = -1; paint(); goMark(0); }));
    $$('[data-goto]', body).forEach(b => (b.onclick = () => goWord(+b.dataset.goto)));
    $$('[data-exclude]', body).forEach(b => (b.onclick = () => {
      const k = b.dataset.exclude;
      if (state.excluded.has(k)) state.excluded.delete(k); else state.excluded.add(k);
      state.focus = null;
      paint();
    }));
    // clicking a highlight opens its source in the panel
    $$('.sim-m', body).forEach(m => (m.onclick = () => {
      const x = (pl.sources || []).find(s => String(s.no) === m.dataset.src);
      if (!x) return;
      state.open = x.key; state.panel = 'overview';
      paint();
      $(`.sim-src[data-key="${CSS.escape(x.key)}"]`, body)?.scrollIntoView({ block: 'nearest' });
    }));
    const save = $('#sim-save', body);
    if (save) save.onclick = async () => {
      save.disabled = true;
      try {
        const d = await api(`/api/checks/${checkId}/similarity`, { method: 'PATCH', body: { excluded: [...state.excluded], minWords: state.minWords, excludeSections: [...state.excludeSections], minPercent: state.minPercent, minSourceWords: state.minSourceWords, includeQuotes: state.includeQuotes } });
        const ns = d.plagiarism.settings;
        saved.excluded = [...ns.excluded];
        saved.minWords = ns.minWords;
        saved.excludeSections = [...(ns.excludeSections || [])];
        saved.minPercent = ns.minPercent || 0;
        saved.minSourceWords = ns.minSourceWords || 0;
        saved.includeQuotes = !!ns.includeQuotes;
        toast('Filters saved — the Word / PDF report uses them');
        paint();
      } catch (e) { toast(e.message, 'error'); save.disabled = false; }
    };
    const reset = $('#sim-reset', body);
    if (reset) reset.onclick = () => { state.excluded = new Set(saved.excluded); state.minWords = saved.minWords; state.excludeSections = new Set(saved.excludeSections); state.minPercent = saved.minPercent; state.minSourceWords = saved.minSourceWords; state.includeQuotes = saved.includeQuotes; paint(); };
  }

  paint();
}
