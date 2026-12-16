// views/language.js - Module 6 PJPS Scribe: the writer's documents and the editor. The text is checked as it is
// typed (only paragraphs that changed are sent), suggestions are underlined in the text and listed as cards by area
// (correctness, clarity, engagement, delivery, academic style), with the overall score, tone, statistics, research tools
// (manuscript structure, claims without citations, reviewer feedback, AI-writing indicator) and AI rewriting.
import { api, esc, $, $$, toast, modal, download, copyText, state } from '../core.js';

const AREAS = [
  ['correctness', 'Correctness', 'Spelling, grammar and punctuation'],
  ['clarity', 'Clarity', 'Concise, easy-to-follow writing'],
  ['engagement', 'Engagement', 'Vivid, varied word choice'],
  ['delivery', 'Delivery', 'Tone, confidence and inclusive language'],
  ['style', 'Academic style', 'Research writing and journal conventions']
];
const AREA_LABEL = Object.fromEntries(AREAS.map(a => [a[0], a[1]]));

const PRESETS = {
  research: { label: 'Research article (journal submission)', goals: { domain: 'academic', formality: 'formal', audience: 'expert', intent: 'inform', passive: 'allow', abstractWords: 250 } },
  thesis: { label: 'Thesis / dissertation', goals: { domain: 'academic', formality: 'formal', audience: 'knowledgeable', intent: 'describe', passive: 'allow', abstractWords: 350 } },
  review: { label: 'Review article', goals: { domain: 'academic', formality: 'formal', audience: 'knowledgeable', intent: 'inform', passive: 'allow', abstractWords: 250 } },
  letter: { label: 'Letter / e-mail to editor or reviewers', goals: { domain: 'business', formality: 'formal', audience: 'expert', intent: 'convince', passive: 'flag', abstractWords: 250 } },
  general: { label: 'General audience (lay summary, press release)', goals: { domain: 'general', formality: 'neutral', audience: 'general', intent: 'inform', passive: 'flag', abstractWords: 250 } }
};
const DEFAULT_SETTINGS = () => ({ variant: 'en-US', preset: 'research', goals: { ...PRESETS.research.goals }, dismissed: [], disabled: [] });

const REWRITES = [
  ['improve', 'Improve'], ['academic', 'Make academic'], ['shorten', 'Shorten'], ['paraphrase', 'Paraphrase'], ['simplify', 'Simplify'],
  ['clarity', 'Clarify'], ['formal', 'More formal'], ['confident', 'More confident'], ['expand', 'Expand'], ['fix', 'Fix grammar only'], ['friendly', 'Friendlier']
];
const PROMPTS = [
  'Write a structured abstract (Background, Objective, Methods, Results, Conclusion) of this manuscript in under 250 words',
  'Suggest five informative titles for this manuscript',
  'Suggest 5-6 keywords for this manuscript',
  'Summarise the key findings in three sentences',
  'Write a cover letter to the editor submitting this manuscript',
  'Write the limitations paragraph for the Discussion',
  'Improve the flow and transitions of the selected text',
  'Draft a polite response to this reviewer comment: '
];

let cfgCache = null;
const loadConfig = async () => (cfgCache = await api('/api/language/config'));

// ------------------------------------------------------------------ document library

export async function renderLanguage(view) {
  view.innerHTML = `
    <div class="page-head"><div><h1>PJPS Scribe</h1>
      <p>A writing assistant for medical and pharmaceutical research manuscripts: spelling, grammar and punctuation; clarity and conciseness; word choice and tone;
      academic and journal conventions (Methods tense, abbreviations, figure order, P values, units, claims that need a citation);
      medical and laboratory word confusions (prostrate / prostate, essay / assay), prepositions and verb forms, plural and uncountable nouns,
      drug, species and statistical names, and the typing slips found in published papers;
      AI rewriting, reviewer-style feedback and an overall writing score. Everything runs inside the portal — no browser extension.</p></div>
      <div class="row" style="gap:8px"><button class="btn" id="le-upload">Upload a file</button><button class="btn btn-primary" id="le-new">New document</button></div></div>
    <input type="file" id="le-file" accept=".docx,.doc,.pdf,.odt,.rtf,.txt" hidden>
    <div class="card le-paste">
      <div class="field"><label for="le-paste">Paste text to check</label><textarea id="le-paste" rows="5" placeholder="Paste a paragraph, an abstract or a whole manuscript…"></textarea></div>
      <button class="btn btn-primary" id="le-paste-go">Check this text</button>
    </div>
    <div id="le-docs"><div class="muted">Loading your documents…</div></div>`;
  const create = async (title, body) => {
    const d = await api('/api/language/docs', { body: { title, body, settings: DEFAULT_SETTINGS() } });
    location.hash = `#/language/${d.doc.id}`;
  };
  $('#le-new', view).onclick = () => create('Untitled document', '').catch(e => toast(e.message, 'error'));
  $('#le-paste-go', view).onclick = () => {
    const t = $('#le-paste', view).value.trim();
    if (!t) return toast('Paste some text first.', 'error');
    create(t.split('\n')[0].slice(0, 60) || 'Pasted text', t).catch(e => toast(e.message, 'error'));
  };
  const input = $('#le-file', view);
  $('#le-upload', view).onclick = () => input.click();
  input.onchange = async () => {
    const f = input.files[0];
    input.value = '';
    if (!f) return;
    const fd = new FormData();
    fd.append('file', f);
    fd.append('settings', JSON.stringify(DEFAULT_SETTINGS()));
    try {
      toast(`Opening ${f.name}…`);
      const d = await api('/api/language/import', { form: fd });
      location.hash = `#/language/${d.doc.id}`;
    } catch (e) { toast(e.message, 'error'); }
  };
  // a manuscript already uploaded in another module this session
  if (state.sharedFile) {
    const bar = document.createElement('div');
    bar.className = 'alert alert-info';
    bar.style.cssText = 'display:flex;gap:10px;align-items:center;flex-wrap:wrap';
    bar.innerHTML = `<span>Manuscript uploaded in this session: <b>${esc(state.sharedFile.name)}</b></span><button class="btn btn-sm btn-primary" type="button">Open it here</button>`;
    bar.querySelector('button').onclick = () => { const dt = new DataTransfer(); dt.items.add(state.sharedFile); input.files = dt.files; input.onchange(); };
    $('.le-paste', view).before(bar);
  }

  const d = await api('/api/language/docs');
  const box = $('#le-docs', view);
  if (!d.docs.length) { box.innerHTML = '<div class="card empty">No documents yet. Upload a manuscript, paste text or start a new document.</div>'; return; }
  box.innerHTML = `<h2>Your documents</h2><div class="le-doclist">${d.docs.map(x => `
    <a class="le-doc card" href="#/language/${x.id}">
      <div class="le-doc-score ${scoreTone(x.score)}">${x.score ?? '–'}</div>
      <div class="le-doc-body"><b>${esc(x.title)}</b><div class="muted le-doc-prev">${esc((x.preview || '').slice(0, 140)) || '<i>Empty</i>'}</div>
      <div class="muted" style="font-size:12px">${x.words.toLocaleString()} words · edited ${new Date(x.updatedAt).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</div></div>
      <button class="btn btn-sm btn-ghost le-del" data-id="${x.id}" title="Delete">Delete</button>
    </a>`).join('')}</div>`;
  box.onclick = async e => {
    const b = e.target.closest('.le-del');
    if (!b) return;
    e.preventDefault();
    if (!confirm('Delete this document? This cannot be undone.')) return;
    await api(`/api/language/docs/${b.dataset.id}`, { method: 'DELETE' });
    b.closest('.le-doc').remove();
  };
}

const scoreTone = s => (s == null ? '' : s >= 85 ? 'good' : s >= 65 ? 'warn' : 'bad');

// ------------------------------------------------------------------ editor

export async function renderLanguageEditor(view, id) {
  const [{ doc }] = await Promise.all([api(`/api/language/docs/${id}`), loadConfig()]);
  const S = { ...DEFAULT_SETTINGS(), ...(doc.settings || {}) };
  S.goals = { ...PRESETS.research.goals, ...(S.goals || {}) };
  const dismissed = new Set(S.dismissed || []);
  let personal = new Set((cfgCache.dictionary || []).map(w => w.toLowerCase()));

  // the screen follows the editor writers already know from Grammarly: the page in the middle, the suggestion cards to its
  // right and the assistant column (overall score, goals, the areas to filter by, the extra tools) at the far right
  view.innerHTML = `
    <div class="gx">
      <header class="gx-top no-print">
        <a href="#/language" class="gx-icon" title="All documents" aria-label="All documents"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 6h16M4 12h16M4 18h16"/></svg></a>
        <span class="gx-crumb">PJPS Scribe</span>
        <span class="muted le-save" id="le-save"></span>
        <span class="spacer"></span>
        <label class="gx-switch" title="Text changed since the original is shown in red, in the editor and in the Word downloads"><input type="checkbox" id="le-red"> <span>Changes in red</span></label>
        <select id="le-cols" class="gx-btn" title="Page layout"><option value="auto">Layout as in the file</option><option value="1">One column</option><option value="2">Two columns</option></select>
        <select id="le-variant" class="gx-btn" title="English variety"><option value="en-US">English (US)</option><option value="en-GB">English (UK)</option></select>
        <button class="gx-btn" id="le-ask">✦ Ask AI</button>
        <div class="le-menu"><button class="gx-btn" id="le-dl">Download ▾</button>
          <div class="le-menu-list" hidden>
            <button data-f="docx">Word document (.docx)</button><button data-f="tracked">Word with tracked changes</button>
            <button data-f="report">Language report (.docx)</button><button data-f="txt">Plain text (.txt)</button><button data-f="copy">Copy all text</button>
            <button data-f="original">Keep this version as the original</button>
          </div></div>
      </header>
      <div class="gx-body">
        <main class="gx-docpane" id="le-docpane">
          <div class="le-selbar no-print" id="le-selbar" hidden>
            ${REWRITES.slice(0, 6).map(([k, l]) => `<button class="gx-chip" data-rw="${k}">${l}</button>`).join('')}
            <select class="gx-chip" id="le-rw-more"><option value="">More…</option>${REWRITES.slice(6).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}<option value="custom">Custom instruction…</option></select>
          </div>
          <div class="gx-page" id="le-page">
            <input id="le-title" class="gx-title" value="${esc(doc.title)}" placeholder="Untitled document" aria-label="Document title">
            <div class="le-wrap" id="le-wrap">
              <div id="le-ed" class="le-ed" spellcheck="false" role="textbox" aria-multiline="true" aria-label="Document text" data-placeholder="Type or paste (Ctrl+V) your text here…"></div>
              <div class="le-pop" id="le-pop" hidden></div>
            </div>
          </div>
          <div class="gx-wc no-print"><button class="gx-wcbtn" id="le-words" title="Statistics">0 words</button></div>
        </main>
        <section class="gx-panel no-print">
          <div id="le-pane-suggestions">
            <div class="gx-panel-h"><h2>Review suggestions</h2><span class="gx-pill" id="le-count">…</span></div>
            <div id="le-bulk"></div>
            <div id="le-cards" class="le-cards"></div>
          </div>
          <div id="le-pane-research" hidden></div>
          <div id="le-pane-insights" hidden></div>
        </section>
        <aside class="gx-rail no-print">
          <button class="gx-score" id="le-score" title="See performance"><span class="gx-ring" id="le-score-n">–</span><span><b>Overall score</b><small>See performance</small></span></button>
          <button class="gx-goals" id="le-goals" title="Writing goals"><b>Goals</b><small id="le-goal-label"></small></button>
          <div class="gx-rail-h">All suggestions</div>
          <div class="le-areas" id="le-areas"></div>
          <div class="gx-rail-h">Tools</div>
          <div id="le-tabs" class="gx-tools">
            <button class="tab active" data-t="suggestions">Review suggestions</button>
            <button class="tab" data-t="research">Research tools</button>
            <button class="tab" data-t="insights">Insights and statistics</button>
          </div>
          <button class="gx-tool-ai" id="le-ai-run" title="Sentence-level rewrites from the AI editor">✦ AI sentence suggestions</button>
          <div class="gx-foot muted" id="le-foot"></div>
        </aside>
      </div>
    </div>`;

  document.body.classList.add('le-full');
  const ed = $('#le-ed', view), pop = $('#le-pop', view), pane = $('#le-docpane', view);
  // contenteditable="plaintext-only" where the browser has it: no bold or pasted HTML ever enters the text
  ed.contentEditable = 'plaintext-only';
  if (ed.contentEditable !== 'plaintext-only') ed.contentEditable = 'true';
  let cur = doc.body || '';
  let lastSel = [0, 0];
  // the text model is a plain string; the page shows it with the suggestions, the red changes and the Word columns.
  // `ta` offers the few textarea calls the editor code uses (value, selectionStart / End, setSelectionRange, focus).
  const ta = {
    get value() { return cur; },
    get selectionStart() { return selOffsets()[0]; },
    get selectionEnd() { return selOffsets()[1]; },
    setSelectionRange(s, e) { setSel(s, e); },
    focus() { ed.focus({ preventScroll: true }); }
  };
  $('#le-variant', view).value = S.variant;
  $('#le-red', view).checked = S.showChanges !== false;
  // a Word file set in columns gets a page wide enough for them
  const setCols = () => { $('#le-page', view).classList.toggle('gx-wide', !!layoutSections()?.some(x => x.cols > 1)); $('#le-cols', view).value = S.columns ? String(S.columns) : 'auto'; };
  setCols();
  let original = doc.original || '';
  let paraCache = new Map(), aiCache = new Map();
  let docResult = null, issues = [], activeId = null, area = 'all', engines = null;
  let lastText = ta.value, seq = 0, timer = null, saveTimer = null, checking = false, again = false;

  const goalLabel = () => { $('#le-goal-label', view).textContent = PRESETS[S.preset]?.label.split(' (')[0] || 'Custom'; };
  goalLabel();

  // ---------------------------------------------------------------- the editable page: text <-> DOM positions
  /** The text of the page: text nodes as they are, <br> as a line break, a block the browser added as a new line */
  function walk(root, visit) {
    let out = '';
    const rec = n => {
      for (let c = n.firstChild; c; c = c.nextSibling) {
        if (c.nodeType === 3) { const d = isZw(c) ? c.data.replace(/\u200b/g, '') : c.data; if (visit) visit(c, out.length, d.length); out += d; } else if (c.nodeName === 'BR') { if (!c.classList.contains('le-end')) { if (visit) visit(c, out.length); out += '\n'; } } else if (c.nodeType === 1) {
          if (/^(DIV|P|LI)$/.test(c.nodeName) && !c.classList.contains('le-sec') && out && !out.endsWith('\n')) out += '\n';
          rec(c);
        }
      }
    };
    rec(root);
    return out;
  }
  // an empty table cell holds an invisible character (in a .le-zw span) so the caret can go there; it is not part of the text
  function isZw(n) { return n.parentNode?.classList?.contains('le-zw'); }
  const offsetAt = (node, off) => {
    if (!ed.contains(node)) return null;
    const r = document.createRange();
    r.setStart(ed, 0);
    r.setEnd(node, off);
    const box = document.createElement('div');
    box.appendChild(r.cloneContents());
    return walk(box).length;
  };
  function selOffsets() {
    const sel = getSelection();
    if (!sel.rangeCount || !ed.contains(sel.anchorNode)) return lastSel;
    const r = sel.getRangeAt(0);
    const a = offsetAt(r.startContainer, r.startOffset), b = offsetAt(r.endContainer, r.endOffset);
    return a == null || b == null ? lastSel : [Math.min(a, b), Math.max(a, b)];
  }
  /** The DOM point of a text offset (the start of the next line rather than the end of the previous one) */
  function pointAt(off) {
    let hit = null, last = null;
    walk(ed, (n, start, tlen) => {
      const len = n.nodeType === 3 ? tlen : 1;
      // an empty cell at this place takes the caret, not the hidden tab after it
      if (!hit && len === 0 && isZw(n) && start === off) { hit = { n, start, len, zw: true }; return; }
      last = { n, start, len };
      if (!hit && off < start + len) hit = { n, start, len };
    });
    const p = hit || last;
    if (!p) return [ed, 0];
    if (p.zw) return [p.n, p.n.data.length];
    if (p.n.nodeType === 3) return [p.n, Math.max(0, Math.min(p.len, off - p.start))];
    const idx = [...p.n.parentNode.childNodes].indexOf(p.n);
    return [p.n.parentNode, off > p.start ? idx + 1 : idx];
  }
  function setSel(s, e = s) {
    s = Math.max(0, Math.min(s, cur.length)); e = Math.max(s, Math.min(e, cur.length));
    const r = document.createRange();
    r.setStart(...pointAt(s));
    r.setEnd(...pointAt(e));
    const sel = getSelection();
    sel.removeAllRanges();
    sel.addRange(r);
    lastSel = [s, e];
  }
  const hasFocus = () => { const sel = getSelection(); return document.activeElement === ed || (sel.rangeCount && ed.contains(sel.anchorNode)); };
  /** Scroll the page so a text offset is in view */
  function scrollToOffset(off) {
    const r = document.createRange();
    const [n, o] = pointAt(off);
    r.setStart(n, o);
    r.setEnd(n, o);
    const box = r.getClientRects()[0] || (n.nodeType === 3 ? n.parentNode : n).getBoundingClientRect();
    const top = pane.getBoundingClientRect().top;
    if (box) pane.scrollBy({ top: box.top - top - pane.clientHeight / 3, behavior: 'smooth' });
  }

  // ---------------------------------------------------------------- the Word file's columns and the text changed since the original
  const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  /** Sections of the uploaded Word file ([{ cols, start }] from src/language/layout.js) as text ranges */
  // the columns: as found in the uploaded file, or as the writer chose with the switch in the top bar (one / two columns)
  function fileCols() { return !!S.layout?.sections?.some(x => x.cols > 1); }
  function layoutSections() {
    if (S.columns === 1) return null;
    if (S.columns === 2 && !fileCols()) return [{ cols: 1, start: '' }, { cols: 2, start: '' }];
    return S.layout?.sections || null;
  }
  const introStart = text => { const m = text.match(/(^|\n)[ \t]*(?:\d+\.?\s*)?introduction\s*:?[ \t]*(?=\n)/i); return m ? m.index + m[1].length : -1; };
  function sectionRanges(text) {
    const secs = layoutSections();
    if (!Array.isArray(secs) || !secs.length) return [{ start: 0, end: text.length, cols: 1 }];
    const lines = paragraphs(text).map(p => ({ start: p.start, key: norm(p.text.slice(0, 120)) }));
    const out = [];
    let li = 0;
    secs.forEach((s, k) => {
      let at = -1;
      if (k === 0) at = 0;
      else {
        const key = norm(s.start).slice(0, 25);
        if (key.length < 3) return;
        for (let j = li; j < lines.length; j++) if (lines[j].key && lines[j].key.startsWith(key)) { at = lines[j].start; li = j + 1; break; }
      }
      if (at < 0) return;
      if (out.length && at <= out[out.length - 1].start) { out[out.length - 1].cols = s.cols; return; }
      out.push({ start: at, cols: s.cols });
    });
    // the columns' first paragraph not found in the text: from INTRODUCTION, as PJPS sets its articles (src/language/layout.js)
    if (secs.some(x => x.cols > 1) && !out.some(x => x.cols > 1)) {
      const at = introStart(text), cols = Math.max(...secs.map(x => x.cols));
      return at > 0 ? [{ start: 0, end: at, cols: 1 }, { start: at, end: text.length, cols }] : [{ start: 0, end: text.length, cols }];
    }
    out.forEach((s, k) => { s.end = k + 1 < out.length ? out[k + 1].start : text.length; });
    return out.length ? out : [{ start: 0, end: text.length, cols: 1 }];
  }
  // longest-common-subsequence diff, as the tracked-changes download does it (src/language/export.js)
  const tokens = s => s.match(/\s+|[^\s]+/g) || [];
  function diff(a, b) {
    const n = a.length, m = b.length;
    let s = 0;
    while (s < n && s < m && a[s] === b[s]) s++;
    let e = 0;
    while (e < n - s && e < m - s && a[n - 1 - e] === b[m - 1 - e]) e++;
    const A = a.slice(s, n - e), B = b.slice(s, m - e);
    const out = a.slice(0, s).map(v => ({ t: '=', v }));
    if (A.length * B.length > 4e6) out.push(...A.map(v => ({ t: '-', v })), ...B.map(v => ({ t: '+', v })));
    else {
      const L = Array.from({ length: A.length + 1 }, () => new Uint32Array(B.length + 1));
      for (let i = A.length - 1; i >= 0; i--) for (let j = B.length - 1; j >= 0; j--) L[i][j] = A[i] === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
      let i = 0, j = 0;
      while (i < A.length && j < B.length) {
        if (A[i] === B[j]) { out.push({ t: '=', v: A[i] }); i++; j++; } else if (L[i + 1][j] >= L[i][j + 1]) out.push({ t: '-', v: A[i++] }); else out.push({ t: '+', v: B[j++] });
      }
      while (i < A.length) out.push({ t: '-', v: A[i++] });
      while (j < B.length) out.push({ t: '+', v: B[j++] });
    }
    out.push(...a.slice(n - e).map(v => ({ t: '=', v })));
    return out;
  }
  let chgMemo = { text: null, orig: null, ranges: [] };
  /** [start, end) ranges of the text written or changed since the original (shown in red) */
  function changes(text) {
    if (!original || original === text || S.showChanges === false) return [];
    if (chgMemo.text === text && chgMemo.orig === original) return chgMemo.ranges;
    const ops = diff(original.split('\n'), text.split('\n'));
    const out = [];
    const add = (a, b) => { if (b <= a) return; const last = out[out.length - 1]; if (last && /^\s*$/.test(text.slice(last[1], a))) last[1] = b; else out.push([a, b]); };
    let pos = 0;
    for (let k = 0; k < ops.length;) {
      if (ops[k].t === '=') { pos += ops[k].v.length + 1; k++; continue; }
      const dels = [], adds = [];
      while (k < ops.length && ops[k].t === '-') dels.push(ops[k++].v);
      while (k < ops.length && ops[k].t === '+') adds.push(ops[k++].v);
      adds.forEach((p, j) => {
        if (j < dels.length) {
          let at = pos;
          for (const w of diff(tokens(dels[j]), tokens(p))) {
            if (w.t === '-') continue;
            if (w.t === '+' && w.v.trim()) add(at, at + w.v.length);
            at += w.v.length;
          }
        } else add(pos, pos + p.length);
        pos += p.length + 1;
      });
    }
    chgMemo = { text, orig: original, ranges: out };
    return out;
  }

  const paragraphs = text => {
    const out = [];
    let pos = 0;
    for (const p of text.split('\n')) { out.push({ text: p, start: pos }); pos += p.length + 1; }
    return out;
  };
  // the reference list: from its heading, or (heading lost in the Word / PDF text) from three entries in a row in the
  // second half ("Liu J, Sun C, Wang Y (2022)"), as the Full Screening reads it (src/language/screen.js)
  const REF_LINE = /^\s*(?:\[?\d{1,3}[.\])]\s*)?(?:[A-Z][A-Za-z'’-]+(?:\s[A-Z][a-z'’-]+)?,?\s+(?:[A-Z]{1,3}\.?\s?){1,3}(?:[,;(&]|\s+and\b)|[A-Z][A-Za-z'’-]+,\s+(?:[A-Z]\.\s?){1,3})/;
  const isRef = p => REF_LINE.test(p) && /\b(?:19|20)\d{2}[a-z]?\b/.test(p);
  const refEntry = p => isRef(p) && (p.match(/[A-Z][a-z'’-]+,?\s+[A-Z]{1,3}\.?[,;&]/g) || []).length >= 2;
  const refStart = text => {
    const m = text.match(/(^|\n)\s*(?:\d+\.?\s*)?(?:references?|bibliography|literature cited|works cited)\s*:?\s*(?=\n|$)/i);
    if (m) return m.index + m[1].length;
    const lines = text.split('\n');
    let pos = 0;
    for (let k = 0; k < lines.length; k++) {
      if (pos > text.length * 0.4 && isRef(lines[k])) {
        const next = lines.slice(k + 1).filter(l => l.trim()).slice(0, 2);
        if (next.length === 2 && next.every(isRef)) return pos;
      }
      pos += lines[k].length + 1;
    }
    return Infinity;
  };
  // a cover letter before the manuscript ("Dear Editor, ... Sincerely, name") is a letter, not the article
  const coverEnd = text => {
    if (!/(?:^|\n)\s*(?:cover(?:ing)?\s+letter|dear\s+(?:editors?|sirs?|madam|prof(?:essor)?|dr|reviewers?)\b)/i.test(text.slice(0, 600))) return 0;
    const m = text.slice(0, 15000).match(/(?:^|\n)\s*(?:(?:yours\s+)?(?:sincerely|faithfully|truly)(?:\s+yours)?|(?:with\s+)?(?:best|kind|warm(?:est)?)?\s*regards|respectfully(?:\s+yours)?)\s*[,.]?\s*(?=\n)/i);
    if (!m) return 0;
    let end = m.index + m[0].length + 1;
    const nl = text.indexOf('\n', end);
    const sig = text.slice(end, nl < 0 ? text.length : nl);
    if (sig.trim() && sig.trim().split(/\s+/).length <= 5 && !/[.:]\s*$/.test(sig)) end = nl < 0 ? text.length : nl + 1;
    return end;
  };
  // the surnames the document cites and its authors' names (Liu J; Xia and Fang, 2007): names, not misspellings
  const namesIn = text => {
    const out = new Set();
    for (const m of text.matchAll(/(?:^|[,;&]\s*|\n\s*(?:\d+\.?\s*)?|\band\s+)([A-Z][a-z'’]+(?:-[A-Z][a-z'’]+)?)(?:\s+[A-Z]{1,3}(?=[,.;(\s])|,\s+(?:[A-Z]\.\s?){1,3}|(?=\s+et\s+al\b|,?\s+(?:19|20)\d\d))/gm)) {
      for (const p of m[1].split('-')) if (p.length >= 2) out.add(p.toLowerCase().replace(/’/g, "'"));
    }
    return [...out].slice(0, 3000);
  };
  // the title block above the abstract: author names, departments, hospitals and cities are not spelling mistakes
  const frontEnd = text => { const from = coverEnd(text); const m = text.slice(from, from + 4000).match(/(^|\n)\s*abstract\b/i); return m ? from + m.index + m[1].length : from; };
  const keyOf = (i, text) => `${i.rule}|${text.slice(Math.max(0, i.offset - 20), i.offset + i.length + 20)}`;
  // figure and table captions placed after the reference list are still the manuscript's text ("Figure 1 Distribution of ...")
  const CAPTION = /^\s*(?:(?:Supplementary\s+)?(?:Figure|Fig\.?|Table)\s*S?\d+[A-Za-z]?)\b/;

  /** Rebuild the positioned suggestion list from the paragraph caches and the last whole-document check */
  function compute() {
    const text = ta.value;
    const refs = refStart(text), front = frontEnd(text), cover = coverEnd(text);
    const out = [];
    for (const p of paragraphs(text)) {
      if (!p.text.trim() || p.start < cover || refEntry(p.text)) continue;
      for (const src of [paraCache.get(p.text), aiCache.get(p.text)]) {
        for (const i of src || []) {
          const off = p.start + i.offset;
          if ((off >= refs && !CAPTION.test(p.text)) || (off < front && i.spelling && /^[A-Z]/.test(i.text) && p.start > 0)) continue;
          out.push({ ...i, offset: off });
        }
      }
    }
    for (const i of docResult?.issues || []) {
      // still at the same place? otherwise find the text again nearby, or drop it until the next check
      if (i.offset < cover || i.offset >= refs) continue;
      if (text.substr(i.offset, i.length) === i.text) { out.push({ ...i, doc: true }); continue; }
      const at = text.indexOf(i.text, Math.max(0, i.offset - 200));
      if (at >= 0 && Math.abs(at - i.offset) < 400 && at >= cover && at < refs) out.push({ ...i, offset: at, doc: true });
    }
    issues = out.filter(i => !dismissed.has(keyOf(i, text)) && !(i.spelling && personal.has(i.text.toLowerCase())) && !(S.disabled || []).includes(i.rule))
      .sort((a, b) => a.offset - b.offset);
    issues.forEach((i, k) => { i.id = k + 1; });
    render();
  }

  // ---------------------------------------------------------------- highlighting
  let composing = false;
  function paint() {
    if (composing) return;
    const text = cur;
    const caret = hasFocus() ? selOffsets() : null;
    const marks = [];
    let end = -1;
    const active = issues.find(i => i.id === activeId);
    for (const i of issues) {
      if (i.whole && i !== active) continue;
      if (i.offset < end || i.offset > text.length) continue;
      marks.push(i);
      end = i.offset + Math.max(i.length, 1);
    }
    const chg = changes(text);
    let ci = 0;
    // text from a to b, the changed parts in red
    const runs = (a, b) => {
      let html = '', pos = a;
      while (ci < chg.length && chg[ci][1] <= a) ci++;
      for (let k = ci; k < chg.length && chg[k][0] < b; k++) {
        const s = Math.max(pos, chg[k][0]), e = Math.min(b, chg[k][1]);
        if (s > pos) html += esc(text.slice(pos, s));
        if (e > s) html += `<span class="le-chg">${esc(text.slice(s, e))}</span>`;
        pos = Math.max(pos, e);
      }
      return html + esc(text.slice(pos, b));
    };
    let mi = 0;
    // text from a to b with its underlines (an underline running past b is cut there and continued in the next piece)
    const inline = (a, b) => {
      let html = '', pos = a;
      while (mi < marks.length && marks[mi].offset + marks[mi].length <= a && !(marks[mi].length === 0 && marks[mi].offset >= a)) mi++;
      for (let k = mi; k < marks.length && marks[k].offset < b; k++) {
        const m = marks[k];
        const s = Math.max(pos, m.offset), e = Math.min(b, m.offset + m.length);
        if (e < s || (e === s && m.length)) continue;
        html += runs(pos, s);
        html += `<mark class="le-m le-${m.category}${m.id === activeId ? ' on' : ''}${m.whole ? ' whole' : ''}${m.ai ? ' ai' : ''}${e === s ? ' zero' : ''}" data-id="${m.id}">${runs(s, e)}</mark>`;
        pos = e;
      }
      return html + runs(pos, b);
    };
    // a table (lines with tab-separated cells, as Scribe reads a Word table): shown as a table across the page; the tabs
    // and line breaks stay in the page, hidden, so the text and the caret positions are unchanged
    const table = (a, b) => {
      const rows = [];
      for (let p = a; p < b;) { const nl = text.indexOf('\n', p); const e = nl < 0 || nl >= b ? b : nl; rows.push([p, e]); p = e + 1; }
      return `<span class="le-table">${rows.map(([s, e], r) => {
        let out = `<span class="le-tr${r === 0 ? ' le-th' : ''}">`, c = s;
        for (;;) {
          const t = text.indexOf('\t', c);
          const ce = t < 0 || t >= e ? e : t;
          out += `<span class="le-td">${ce > c ? inline(c, ce) : '<span class="le-zw">\u200b</span>'}</span>`;
          if (ce >= e) break;
          out += `<span class="le-hid">${runs(ce, ce + 1)}</span>`;
          c = ce + 1;
        }
        return `${out}${e < b ? `<span class="le-hid">${runs(e, e + 1)}</span>` : ''}</span>`;
      }).join('')}</span>`;
    };
    let html = '';
    for (const sec of pages(text)) {
      html += `<div class="le-sec${sec.cols > 1 ? ' le-cols' : ''}${sec.cont ? ' le-cont' : ''}"${sec.cols > 1 ? ` style="--cols:${sec.cols}"` : ''}>`;
      for (const blk of blocks(text, sec.start, sec.end)) html += blk.table ? table(blk.start, blk.end) : inline(blk.start, blk.end);
      html += '</div>';
    }
    // the last empty line after a final line break needs something to stand on
    ed.innerHTML = `${html}<br class="le-end">`;
    ed.classList.toggle('empty', !text);
    if (caret) setSel(caret[0], caret[1]);
  }
  /** [start, end) of a section as prose and tables: two or more lines in a row with tab-separated cells are a table */
  function blocks(text, a, b) {
    const out = [];
    let pos = a, run = null;
    const flush = end => {
      if (run && run.rows >= 2) { if (run.start > pos) out.push({ start: pos, end: run.start }); out.push({ start: run.start, end, table: true }); pos = end; }
      run = null;
    };
    for (let p = a; p < b;) {
      const nl = text.indexOf('\n', p);
      const e = nl < 0 || nl >= b ? b : nl;
      if (text.slice(p, e).includes('\t')) { if (!run) run = { start: p, rows: 0 }; run.rows++; } else flush(p);
      p = e + 1;
    }
    flush(b);
    if (pos < b) out.push({ start: pos, end: b });
    return out;
  }
  // a section in columns is laid out a page at a time, as in Word: the left column, then the right, then the next page
  const PAGE = 5200;
  function pages(text) {
    const out = [];
    for (const sec of sectionRanges(text)) {
      if (sec.cols < 2) { out.push(sec); continue; }
      let a = sec.start;
      while (sec.end - a > PAGE * 1.3) {
        let nl = text.indexOf('\n', a + PAGE);
        // never between two rows of a table
        while (nl >= 0 && text.slice(text.lastIndexOf('\n', nl - 1) + 1, nl).includes('\t') && (text.slice(nl + 1, (text.indexOf('\n', nl + 1) + 1 || text.length + 1) - 1)).includes('\t')) nl = text.indexOf('\n', nl + 1);
        if (nl < 0 || nl + 1 >= sec.end) break;
        out.push({ start: a, end: nl + 1, cols: sec.cols, cont: a !== sec.start });
        a = nl + 1;
      }
      out.push({ start: a, end: sec.end, cols: sec.cols, cont: a !== sec.start });
    }
    return out;
  }
  let paintTimer = null;
  const paintSoon = () => { clearTimeout(paintTimer); paintTimer = setTimeout(paint, 350); };

  // ---------------------------------------------------------------- suggestion cards
  const clip = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

  // an open card as Grammarly lays it out: the area and kind of suggestion, the change itself (old text struck through,
  // the new text in bold), one sentence of explanation, a green Accept, Dismiss and the "⋯" menu for the rarer actions
  function cardBody(i, { head = true } = {}) {
    const reps = (i.replacements || []).slice(0, 4);
    const change = reps.length
      ? `<div class="gx-change">${reps[0] === '' ? `<span class="le-del-t">${esc(clip(i.text, 80))}</span>` : `${i.text.trim() ? `<span class="le-del-t">${esc(clip(i.text, 50))}</span> ` : ''}<b class="le-ins-t">${esc(clip(reps[0], 80))}</b>`}</div>`
      : '';
    const aiBtn = i.whole || i.ai === 'shorten' || (!reps.length && i.category !== 'correctness');
    return `${head ? `<div class="gx-card-k">${esc(AREA_LABEL[i.category] || '')} · ${esc(i.title)}</div>` : ''}${change}
      <div class="le-msg">${esc(i.message)}${i.ai ? ' <span class="badge b-info">AI</span>' : ''}${i.engine === 'languagetool' ? ' <span class="badge b-neutral">Grammar server</span>' : ''}</div>
      ${reps.length > 1 ? `<div class="le-reps">${reps.slice(1).map((r, k) => `<button class="gx-alt" data-act="accept" data-k="${k + 1}">${r === '' ? `Remove “${esc(clip(i.text.trim(), 30))}”` : esc(clip(r, 80))}</button>`).join('')}</div>` : ''}
      <div class="le-acts">
        ${reps.length ? `<button class="gx-accept" data-act="accept" data-k="0">${reps[0] === '' ? 'Remove' : 'Accept'}</button>` : aiBtn ? '<button class="gx-accept" data-act="ai">✦ Rewrite with AI</button>' : ''}
        <button class="gx-dismiss" data-act="dismiss">Dismiss</button>
        <span class="gx-more-w"><button class="gx-dots" data-act="more" title="More actions" aria-label="More actions">⋯</button>
          <span class="gx-more" hidden>
            ${reps.length && aiBtn ? '<button data-act="ai">✦ Rewrite with AI</button>' : ''}
            ${i.findSources ? '<button data-act="sources">Find sources</button>' : ''}
            ${i.spelling ? '<button data-act="dict">Add to dictionary</button>' : ''}
            <button data-act="off">Turn off this kind of suggestion</button>
          </span></span>
      </div>`;
  }

  function renderCards() {
    const counts = Object.fromEntries(AREAS.map(a => [a[0], 0]));
    for (const i of issues) counts[i.category] = (counts[i.category] || 0) + 1;
    const max = Math.max(1, ...Object.values(counts));
    $('#le-areas', view).innerHTML = `<button class="le-area ${area === 'all' ? 'on' : ''}" data-a="all"><span>All suggestions</span><b>${issues.length}</b></button>` +
      AREAS.map(([k, l, d]) => `<button class="le-area le-a-${k} ${area === k ? 'on' : ''}" data-a="${k}" title="${esc(d)}"><span>${l}</span><b>${counts[k]}</b><i class="le-bar"><i style="width:${counts[k] ? Math.max(6, counts[k] / max * 100) : 0}%"></i></i></button>`).join('');
    const list = issues.filter(i => area === 'all' || i.category === area);
    const simple = list.filter(i => i.category !== 'engagement' && i.replacements?.length === 1 && !i.ai && !i.whole);
    $('#le-bulk', view).innerHTML = simple.length >= 2 ? `<button class="gx-acceptall" id="le-accept-all">Accept all ${simple.length} quick fixes${area === 'all' ? '' : ` in ${AREA_LABEL[area]}`}</button>` : '';
    const box = $('#le-cards', view);
    box.innerHTML = list.length ? list.slice(0, 400).map(i => `
      <div class="le-card le-c-${i.category} ${i.id === activeId ? 'open' : ''}" data-id="${i.id}">
        ${i.id === activeId ? `<div class="le-card-b">${cardBody(i)}</div>` : `<div class="le-card-h"><span class="le-dot"></span><span class="le-card-p">${esc(clip(i.text.trim() || (i.replacements?.[0] ?? ''), 40))}</span><span class="le-card-t">· ${esc(i.title)}</span></div>`}
      </div>`).join('') + (list.length > 400 ? `<div class="muted">${list.length - 400} more…</div>` : '')
      : `<div class="le-clean">${ta.value.trim() ? (checking ? 'Checking…' : '<div class="gx-clean-i">✓</div>No suggestions here. Nice work!') : 'Start writing or paste your text.'}</div>`;
  }

  function render() {
    paint();
    renderCards();
    const n = issues.length;
    $('#le-count', view).textContent = checking && !docResult ? '…' : n;
    const sc = docResult?.score?.overall;
    const ring = $('#le-score-n', view);
    ring.textContent = sc ?? '–';
    ring.className = `gx-ring ${scoreTone(sc)}`;
    ring.style.setProperty('--p', sc ?? 0);
    const st = docResult?.stats;
    $('#le-words', view).textContent = `${(st?.words ?? (cur.match(/\S+/g) || []).length).toLocaleString()} words${st ? ` · ${Math.max(1, Math.round(st.readingTime / 60))} min read` : ''}`;
    showPop();
    if (!$('#le-pane-insights', view).hidden) renderInsights();
  }

  // ---------------------------------------------------------------- the card on the text (clicking an underlined word)
  function showPop() {
    const i = issues.find(x => x.id === activeId);
    const m = i && ed.querySelector(`mark[data-id="${i.id}"]`);
    if (!i || !m) { pop.hidden = true; return; }
    pop.hidden = false;
    pop.className = `le-pop le-c-${i.category}`;
    pop.innerHTML = `<div class="le-pop-h"><span class="le-dot"></span><span class="gx-card-k">${esc(AREA_LABEL[i.category] || '')} · ${esc(i.title)}</span><button class="le-x" data-act="close" title="Close">×</button></div>${cardBody(i, { head: false })}`;
    pop.dataset.id = i.id;
    const wrap = $('#le-wrap', view).getBoundingClientRect(), r = m.getClientRects()[m.getClientRects().length - 1] || m.getBoundingClientRect();
    pop.style.top = `${r.bottom - wrap.top + 6}px`;
    pop.style.left = `${Math.max(0, Math.min(r.left - wrap.left, wrap.width - 340))}px`;
  }

  function activate(id, { scroll = true } = {}) {
    activeId = id;
    render();
    const card = $(`.le-card[data-id="${id}"]`, view);
    if (card && scroll) card.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    const m = ed.querySelector(`mark[data-id="${id}"]`);
    if (m && scroll) {
      const r = m.getBoundingClientRect(), pr = pane.getBoundingClientRect();
      if (r.top < pr.top + 60 || r.bottom > pr.bottom - 40) pane.scrollBy({ top: r.top - pr.top - pane.clientHeight / 3, behavior: 'smooth' });
    }
  }

  // ---------------------------------------------------------------- editing the text
  // the page is redrawn from the text model, so the editor keeps its own undo history (Ctrl+Z, Ctrl+Y)
  const undoStack = [], redoStack = [];
  let lastPush = 0;
  function pushUndo() {
    if (undoStack.length && undoStack[undoStack.length - 1].text === cur) return;
    undoStack.push({ text: cur, sel: selOffsets() });
    if (undoStack.length > 300) undoStack.shift();
    redoStack.length = 0;
    lastPush = Date.now();
  }
  function restore(from, to) {
    const s = from.pop();
    if (!s) return;
    to.push({ text: cur, sel: selOffsets() });
    cur = s.text;
    activeId = null;
    onInput();
    paint();
    ta.focus();
    setSel(...s.sel);
  }
  /** Put new text in the model and on the page, with the caret at `caret` */
  function setText(next, caret) {
    pushUndo();
    cur = next;
    onInput();
    paint();
    ta.focus();
    setSel(caret, caret);
  }
  function replaceRange(start, end, text) {
    setText(cur.slice(0, start) + text + cur.slice(end), start + text.length);
  }

  function accept(i, k = 0) {
    const text = ta.value;
    let at = i.offset;
    if (text.substr(at, i.length) !== i.text) { at = text.indexOf(i.text, Math.max(0, i.offset - 100)); if (at < 0) return toast('The text has changed; the suggestion no longer applies.', 'error'); }
    let rep = i.replacements[k];
    let end = at + i.length;
    // removing a word: also remove one neighbouring space
    if (rep === '' && text[end] === ' ' && (at === 0 || text[at - 1] === ' ')) end++;
    activeId = null;
    replaceRange(at, end, rep);
  }

  async function acceptAll(list) {
    // from the end of the text backwards so earlier positions stay valid
    const text = ta.value;
    let out = text, n = 0;
    for (const i of [...list].sort((a, b) => b.offset - a.offset)) {
      if (out.substr(i.offset, i.length) !== i.text) continue;
      let end = i.offset + i.length;
      if (i.replacements[0] === '' && out[end] === ' ' && (i.offset === 0 || out[i.offset - 1] === ' ')) end++;
      out = out.slice(0, i.offset) + i.replacements[0] + out.slice(end);
      n++;
    }
    activeId = null;
    setText(out, selOffsets()[1]);
    toast(`${n} suggestion${n === 1 ? '' : 's'} accepted. Ctrl+Z undoes them.`);
  }

  /** Shift positions after an edit so underlines stay in place until the next check */
  function shift(oldT, newT) {
    let a = 0;
    while (a < oldT.length && a < newT.length && oldT[a] === newT[a]) a++;
    let b = 0;
    while (b < oldT.length - a && b < newT.length - a && oldT[oldT.length - 1 - b] === newT[newT.length - 1 - b]) b++;
    const delta = newT.length - oldT.length, endOld = oldT.length - b;
    issues = issues.filter(i => i.offset + i.length <= a || i.offset >= endOld).map(i => (i.offset >= endOld ? { ...i, offset: i.offset + delta } : i));
    if (docResult) docResult.issues = docResult.issues.filter(i => i.offset + i.length <= a || i.offset >= endOld).map(i => (i.offset >= endOld ? { ...i, offset: i.offset + delta } : i));
  }

  /** After every change of the text: positions shifted, the check and the save scheduled (the caller repaints) */
  function onInput() {
    const t = cur;
    if (t !== lastText) { shift(lastText, t); lastText = t; }
    pop.hidden = true;
    clearTimeout(timer);
    timer = setTimeout(check, 650);
    scheduleSave();
  }

  // ---------------------------------------------------------------- checking
  const body = extra => ({ variant: S.variant, goals: S.goals, disabled: S.disabled || [], ...extra });
  let aiAutoDone = false; // the automatic AI pass runs once, after the first full check
  async function check() {
    if (checking) { again = true; return; }
    checking = true;
    const my = ++seq;
    try {
      const text = ta.value;
      const missing = [...new Set(paragraphs(text).map(p => p.text).filter(p => p.trim() && !paraCache.has(p)))];
      for (let k = 0; k < missing.length; k += 120) {
        const chunk = missing.slice(k, k + 120);
        const r = await api('/api/language/check', { body: body({ paragraphs: chunk, names: namesIn(ta.value) }) });
        chunk.forEach((p, j) => paraCache.set(p, r.paragraphs[j]));
        engines = r.engines;
        if (missing.length > 120) { compute(); $('#le-count', view).textContent = `Checking… ${Math.min(100, Math.round((k + 120) / missing.length * 100))}%`; }
      }
      compute();
      const counts = {};
      for (const i of issues) if (!i.doc) counts[i.category] = (counts[i.category] || 0) + 1;
      const d = await api('/api/language/check', { body: body({ paragraphs: [], text: ta.value, counts }) });
      if (my === seq) { docResult = d.document; engines = d.engines || engines; }
      // the cache must not grow without limit while someone types for hours
      if (paraCache.size > 5000) { const keep = new Set(paragraphs(ta.value).map(p => p.text)); for (const k of paraCache.keys()) if (!keep.has(k)) paraCache.delete(k); }
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      checking = false;
      compute();
      renderFoot();
      if (!$('#le-pane-research', view).hidden) renderResearch();
      if (again) { again = false; check(); }
      else if (!aiAutoDone && cfgCache?.ai && S.autoAi !== false) { aiAutoDone = true; runAiSuggestions({ auto: true }); }
    }
  }

  function renderFoot() {
    const e = engines || {};
    $('#le-foot', view).innerHTML = `Checks: <b>writing rules</b> ✓ · grammar server ${e.languagetool === 'ok' ? '✓' : e.languagetool === 'unavailable' ? '(not answering)' : '(not configured)'} · AI ${cfgCache.ai ? '✓ available' : '(not switched on)'}${cfgCache.usage ? ` · ${cfgCache.usage.used}/${cfgCache.usage.limit} AI requests today` : ''}`;
  }

  // ---------------------------------------------------------------- saving
  const saveState = t => { $('#le-save', view).textContent = t; };
  function scheduleSave() { saveState('Editing…'); clearTimeout(saveTimer); saveTimer = setTimeout(save, 1200); }
  async function save(extra = {}) {
    clearTimeout(saveTimer);
    try {
      S.dismissed = [...dismissed].slice(-3000);
      await api(`/api/language/docs/${id}`, { method: 'PUT', body: { title: $('#le-title', view).value, body: ta.value, settings: S, score: docResult?.score?.overall ?? null, ...extra } });
      saveState('Saved');
    } catch (e) { saveState('Not saved'); toast(e.message, 'error'); }
  }

  // ---------------------------------------------------------------- AI helpers
  const aiOff = () => { if (!cfgCache.ai) { toast(state.app.desktop ? 'AI features need this computer to be linked to the web platform (sign in online once) and an internet connection.' : 'AI writing features are not switched on for this platform. The administrator sets ANTHROPIC_API_KEY.', 'error'); return true; } return false; };

  function resultModal(title, r, { onReplace, onInsert } = {}) {
    const opts = r.options || [];
    modal(`<h2>${esc(title)}</h2>${r.note ? `<p class="muted">${esc(r.note)}</p>` : ''}
      ${opts.map((o, k) => `<div class="le-opt"><div class="le-opt-t">${esc(o).replace(/\n/g, '<br>')}</div><div class="row" style="gap:6px;margin-top:8px">
        ${onReplace ? `<button class="btn btn-sm btn-primary" data-r="${k}">Replace</button>` : ''}${onInsert ? `<button class="btn btn-sm ${onReplace ? '' : 'btn-primary'}" data-i="${k}">Insert at cursor</button>` : ''}
        <button class="btn btn-sm btn-ghost" data-c="${k}">Copy</button></div></div>`).join('')}
      <div class="row" style="justify-content:flex-end;margin-top:12px"><button class="btn" data-close>Close</button></div>`, {
      onMount(m, close) {
        m.classList.add('le-modal');
        m.addEventListener('click', e => {
          const b = e.target.closest('button');
          if (!b) return;
          if (b.dataset.r) { onReplace(opts[+b.dataset.r]); close(); }
          if (b.dataset.i) { onInsert(opts[+b.dataset.i]); close(); }
          if (b.dataset.c) copyText(opts[+b.dataset.c]);
        });
      }
    });
  }

  async function rewrite(mode, start, end, instruction = '') {
    if (aiOff()) return;
    const text = ta.value.slice(start, end);
    if (!text.trim()) return toast('Select the text to rewrite first.', 'error');
    toast('Rewriting…');
    try {
      const r = await api('/api/language/rewrite', { body: body({ text, mode, instruction }) });
      resultModal(`${(REWRITES.find(x => x[0] === mode) || [mode, 'Rewrite'])[1]}`, r.result, {
        onReplace: t => { if (ta.value.slice(start, end) === text) replaceRange(start, end, t); else toast('The text changed meanwhile; copy the rewrite instead.', 'error'); }
      });
      refreshUsage();
    } catch (e) { toast(e.message, 'error'); }
  }

  const refreshUsage = () => loadConfig().then(renderFoot).catch(() => {});

  // ---------------------------------------------------------------- research tools
  function renderResearch() {
    const pane = $('#le-pane-research', view);
    const st = docResult?.structure;
    const claims = issues.filter(i => i.rule === 'needs-citation');
    const sections = st?.sections || [];
    pane.innerHTML = `
      <div class="card le-tool"><h3>Manuscript structure</h3>
        ${sections.length ? `<table class="le-mini"><tbody>${sections.map(s => `<tr><td><a href="#" data-goto="${s.start}">${esc(s.heading)}</a></td><td class="num">${s.words.toLocaleString()} words</td></tr>`).join('')}</tbody></table>` : '<p class="muted">No section headings found (Abstract, Introduction, Methods, Results, Discussion, References). Put each heading on its own line.</p>'}
        ${st?.missing?.length ? `<p class="txt-bad" style="margin-top:6px">Not found: ${st.missing.map(esc).join(', ')}</p>` : ''}
      </div>
      <div class="card le-tool"><h3>Claims without a citation <span class="badge b-${claims.length ? 'warn' : 'good'}">${claims.length}</span></h3>
        <p class="muted">Sentences in the Introduction and Discussion that refer to earlier work but cite nothing.</p>
        ${claims.slice(0, 12).map(c => `<div class="le-claim"><a href="#" data-issue="${c.id}">${esc(clip(c.text, 140))}</a> <button class="btn btn-sm" data-src="${c.id}">Find sources</button></div>`).join('')}
      </div>
      <div class="card le-tool"><h3>Reviewer-style feedback <span class="badge b-info">AI</span></h3>
        <p class="muted">How a peer reviewer is likely to read the manuscript: clarity, structure, academic tone, whether claims match the evidence, and the questions to expect.</p>
        <input id="le-focus" class="le-input" placeholder="Optional: what should the feedback focus on?">
        <button class="btn btn-primary btn-sm" id="le-review">Get feedback</button><div id="le-review-out"></div>
      </div>
      <div class="card le-tool"><h3>AI-written content indicator</h3>
        <p class="muted">The in-house measures used by the Paper Mill module: vocabulary favoured by AI tools, uniform sentence rhythm, stock transitions and chatbot leftovers. An indicator, not proof.</p>
        <button class="btn btn-sm" id="le-aidet">Check the text</button><div id="le-aidet-out"></div>
      </div>
      <div class="card le-tool"><h3>More checks in the portal</h3>
        <div class="le-links">
          ${state.user.permissions.includes('references') ? '<a href="#/references">Module 1 · Check the bibliography</a>' : ''}
          ${state.user.permissions.includes('restyle') ? '<a href="#/restyle">Module 2 · Format references in the journal style</a>' : ''}
          ${state.user.permissions.includes('citations') ? '<a href="#/citations">Module 3 · Do the citations support the claims?</a>' : ''}
          ${state.user.permissions.includes('manuscript') ? '<a href="#/manuscript">Similarity / full screening report</a>' : ''}
        </div>
      </div>`;
    pane.onclick = async e => {
      const g = e.target.closest('[data-goto]'), is = e.target.closest('[data-issue]'), src = e.target.closest('[data-src]');
      if (g) { e.preventDefault(); ta.focus(); ta.setSelectionRange(+g.dataset.goto, +g.dataset.goto); scrollToOffset(+g.dataset.goto); }
      if (is) { e.preventDefault(); $('#le-tabs [data-t="suggestions"]', view).click(); activate(+is.dataset.issue); }
      if (src) findSources(issues.find(i => i.id === +src.dataset.src));
    };
    $('#le-review', pane).onclick = () => runReview();
    $('#le-aidet', pane).onclick = () => runAiDetect();
  }

  async function runReview() {
    if (aiOff()) return;
    const out = $('#le-review-out', view);
    out.innerHTML = '<p class="muted">Reading the manuscript… (up to a minute)</p>';
    try {
      const r = (await api('/api/language/review', { body: body({ text: ta.value, focus: $('#le-focus', view).value }) })).result;
      out.innerHTML = `<p>${esc(r.summary)}</p>
        <table class="le-mini"><tbody>${r.scores.map(s => `<tr><td>${esc(s.criterion)}</td><td class="num"><b>${s.score}/5</b></td></tr><tr><td colspan="2" class="muted" style="font-size:12px">${esc(s.comment)}</td></tr>`).join('')}</tbody></table>
        ${r.strengths.length ? `<h4>Strengths</h4><ul>${r.strengths.map(s => `<li>${esc(s)}</li>`).join('')}</ul>` : ''}
        ${r.comments.length ? `<h4>Comments</h4>${r.comments.map(c => `<div class="le-rc"><span class="badge b-${c.severity === 'major' ? 'bad' : 'neutral'}">${esc(c.severity)}</span> <b>${esc(c.section)}</b>${c.quote ? ` — <a href="#" data-quote="${esc(c.quote)}">“${esc(clip(c.quote, 90))}”</a>` : ''}<div>${esc(c.comment)}</div></div>`).join('')}` : ''}
        ${r.questions.length ? `<h4>Questions reviewers may ask</h4><ul>${r.questions.map(q => `<li>${esc(q)}</li>`).join('')}</ul>` : ''}`;
      out.onclick = e => { const q = e.target.closest('[data-quote]'); if (!q) return; e.preventDefault(); const at = ta.value.indexOf(q.dataset.quote); if (at >= 0) { ta.focus(); ta.setSelectionRange(at, at + q.dataset.quote.length); scrollToOffset(at); } };
      refreshUsage();
    } catch (e) { out.innerHTML = `<div class="alert alert-bad">${esc(e.message)}</div>`; }
  }

  async function runAiDetect() {
    const out = $('#le-aidet-out', view);
    out.innerHTML = '<p class="muted">Measuring…</p>';
    try {
      const r = (await api('/api/language/ai-detect', { body: { text: ta.value } })).result;
      const tone = r.score >= 55 ? 'bad' : r.score >= 25 ? 'warn' : 'good';
      out.innerHTML = `<div class="le-aiscore ${tone}"><b>${r.score}</b>/100 <span>${r.score >= 55 ? 'Strong AI-writing pattern' : r.score >= 25 ? 'Some AI-writing pattern' : 'No marked AI-writing pattern'}</span></div>
        ${r.parts.length ? `<ul>${r.parts.map(p => `<li>${esc(p)}</li>`).join('')}</ul>` : ''}
        ${r.vocabulary?.top?.length ? `<p class="muted">Most frequent AI-favoured words: ${r.vocabulary.top.slice(0, 8).map(([w, n]) => `${esc(w)} ×${n}`).join(', ')}</p>` : ''}
        ${r.leftovers.length ? `<div class="alert alert-bad">Chatbot text left in the document: ${r.leftovers.map(l => esc(l.example || l.label)).join('; ')}</div>` : ''}
        ${!r.checked ? '<p class="muted">Fewer than 300 words: the indicator is unreliable on short texts.</p>' : ''}`;
    } catch (e) { out.innerHTML = `<div class="alert alert-bad">${esc(e.message)}</div>`; }
  }

  async function findSources(i) {
    if (!i) return;
    const close = modal(`<h2>Sources for this claim</h2><p class="le-q">${esc(i.text)}</p><div id="le-src-out"><p class="muted">Searching Europe PMC and Crossref…</p></div><div class="row" style="justify-content:flex-end;margin-top:12px"><button class="btn" data-close>Close</button></div>`);
    void close;
    const out = $('#le-src-out');
    try {
      const r = await api('/api/language/sources', { body: { claim: i.text } });
      out.innerHTML = r.sources.length ? `<p class="muted">Candidates found with: ${r.terms.map(esc).join(', ')}. Read the source before citing it.</p>` + r.sources.map(s => {
        const first = (s.authors || '').split(',')[0].trim().split(' ')[0] || 'Anon';
        const cite = `(${first}${/,/.test(s.authors || '') ? ' et al.' : ''}, ${s.year || 'n.d.'})`;
        const ref = `${s.authors}${s.authors ? '. ' : ''}${s.title}. ${s.journal}${s.year ? `. ${s.year}` : ''}${s.doi ? `. doi:${s.doi}` : ''}`;
        return `<div class="le-src">${s.retracted ? '<span class="badge b-bad">Retracted</span> ' : ''}<b>${esc(s.title)}</b><div class="muted">${esc(s.authors)} · ${esc(s.journal)} · ${s.year || ''} ${s.doi ? `· <a href="https://doi.org/${esc(s.doi)}" target="_blank" rel="noopener">${esc(s.doi)}</a>` : ''}</div>
          <div class="row" style="gap:6px;margin-top:6px"><button class="btn btn-sm" data-cite="${esc(cite)}">Insert ${esc(cite)}</button><button class="btn btn-sm btn-ghost" data-copy="${esc(ref)}">Copy reference</button></div></div>`;
      }).join('') : '<p>No candidates found. Try the bibliography search in Module 1 or a database search.</p>';
      out.onclick = e => {
        const c = e.target.closest('[data-cite]'), cp = e.target.closest('[data-copy]');
        if (cp) copyText(cp.dataset.copy);
        if (c) {
          const text = ta.value;
          const at = text.indexOf(i.text);
          if (at < 0) return toast('The sentence has changed.', 'error');
          // before the sentence's final full stop
          const end = at + i.text.length - (/[.!?]$/.test(i.text) ? 1 : 0);
          replaceRange(end, end, ` ${c.dataset.cite}`);
          toast('Citation inserted. Add the reference to the reference list.');
        }
      };
    } catch (e) { out.innerHTML = `<div class="alert alert-bad">${esc(e.message)}</div>`; }
  }

  // ---------------------------------------------------------------- insights: tone, statistics, readability
  function renderInsights() {
    const pane = $('#le-pane-insights', view);
    const d = docResult;
    if (!d) { pane.innerHTML = '<p class="muted">Checking…</p>'; return; }
    const st = d.stats, r = st.readability, sc = d.score;
    const fmt = s => (s >= 60 ? `${Math.floor(s / 60)} min ${s % 60} s` : `${s} s`);
    pane.innerHTML = `
      <div class="card le-tool"><h3>Tone</h3>
        ${d.tone.tones.length ? d.tone.tones.map(t => `<div class="le-tone"><span>${esc(t.label)}</span><i class="le-bar"><i style="width:${t.score}%" class="${t.good === false ? 'neg' : ''}"></i></i></div>`).join('') : '<p class="muted">Not enough text to read the tone.</p>'}
        <p class="muted" style="margin-top:6px">Formality: <b>${esc(d.tone.formality)}</b> · goal: ${esc(S.goals.formality)}</p>
        <div id="le-tone-ai"></div><button class="btn btn-sm" id="le-tone-btn">✦ Detailed tone (AI)</button>
      </div>
      <div class="card le-tool"><h3>Score by area</h3>
        <table class="le-mini"><tbody>${AREAS.map(([k, l]) => `<tr><td>${l}</td><td>${esc(sc.areas[k])}</td><td class="num">${sc.counts[k]}</td></tr>`).join('')}</tbody></table>
      </div>
      <div class="card le-tool"><h3>Readability</h3>
        <table class="le-mini"><tbody>
          <tr><td>Flesch reading ease</td><td class="num"><b>${r.flesch}</b></td></tr><tr><td colspan="2" class="muted" style="font-size:12px">${esc(r.label)}. Research articles usually score 10-40.</td></tr>
          <tr><td>Flesch-Kincaid grade</td><td class="num">${r.grade}</td></tr><tr><td>Gunning fog index</td><td class="num">${r.fog}</td></tr>
          <tr><td>SMOG index</td><td class="num">${r.smog}</td></tr><tr><td>Coleman-Liau index</td><td class="num">${r.coleman}</td></tr>
          <tr><td>Average sentence length</td><td class="num">${st.avgSentenceLength} words</td></tr><tr><td>Sentences over 30 words</td><td class="num">${st.longSentences}</td></tr>
          <tr><td>Average word length</td><td class="num">${st.avgWordLength} letters</td></tr><tr><td>Complex words (3+ syllables)</td><td class="num">${st.complexWordsPct}%</td></tr>
        </tbody></table>
      </div>
      <div class="card le-tool"><h3>Counts</h3>
        <table class="le-mini"><tbody>
          <tr><td>Words</td><td class="num">${st.words.toLocaleString()}</td></tr><tr><td>Characters</td><td class="num">${st.characters.toLocaleString()}</td></tr>
          <tr><td>Characters without spaces</td><td class="num">${st.charactersNoSpaces.toLocaleString()}</td></tr><tr><td>Sentences</td><td class="num">${st.sentences}</td></tr>
          <tr><td>Paragraphs</td><td class="num">${st.paragraphs}</td></tr><tr><td>Unique words</td><td class="num">${st.uniqueWords.toLocaleString()} (${st.uniqueWordsPct}%)</td></tr>
          <tr><td>Reading time</td><td class="num">${fmt(st.readingTime)}</td></tr><tr><td>Speaking time</td><td class="num">${fmt(st.speakingTime)}</td></tr>
        </tbody></table>
      </div>
      <div class="card le-tool"><h3>Personal dictionary</h3>
        <p class="muted">Words you added are never marked as misspelled, in any document.</p>
        <div class="chips">${[...personal].sort().map(w => `<span class="chip">${esc(w)} <a href="#" data-unword="${esc(w)}" title="Remove">×</a></span>`).join('') || '<span class="muted">Empty</span>'}</div>
      </div>`;
    $('#le-tone-btn', pane).onclick = async () => {
      if (aiOff()) return;
      const box = $('#le-tone-ai', pane);
      box.innerHTML = '<p class="muted">Reading…</p>';
      try {
        const t = (await api('/api/language/tone', { body: body({ text: ta.value }) })).result;
        box.innerHTML = `<p>${esc(t.summary)}</p>${t.tones.map(x => `<div class="le-tone"><span>${esc(x.label)}</span><i class="le-bar"><i style="width:${x.score}%" class="${x.good ? '' : 'neg'}"></i></i></div>`).join('')}`;
        refreshUsage();
      } catch (e) { box.innerHTML = `<div class="alert alert-bad">${esc(e.message)}</div>`; }
    };
    pane.onclick = async e => {
      const u = e.target.closest('[data-unword]');
      if (!u) return;
      e.preventDefault();
      const r = await api(`/api/language/dictionary/${encodeURIComponent(u.dataset.unword)}`, { method: 'DELETE' });
      personal = new Set(r.words);
      paraCache.clear();
      check();
    };
  }

  // ---------------------------------------------------------------- goals
  function goalsModal() {
    const g = S.goals;
    const sel = (id, label, opts, v) => `<div class="field"><label for="${id}">${label}</label><select id="${id}">${opts.map(([k, l]) => `<option value="${k}" ${k === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>`;
    modal(`<h2>Writing goals</h2><p class="muted">Suggestions are tailored to what you are writing and who will read it.</p>
      ${sel('g-preset', 'Document type', [...Object.entries(PRESETS).map(([k, p]) => [k, p.label]), ['custom', 'Custom']], S.preset)}
      <div class="grid grid-2">
        ${sel('g-domain', 'Domain', [['academic', 'Academic / research'], ['business', 'Business'], ['general', 'General'], ['email', 'E-mail'], ['casual', 'Casual'], ['creative', 'Creative']], g.domain)}
        ${sel('g-formality', 'Formality', [['formal', 'Formal'], ['neutral', 'Neutral'], ['informal', 'Informal']], g.formality)}
        ${sel('g-audience', 'Audience', [['expert', 'Expert (specialists, reviewers)'], ['knowledgeable', 'Knowledgeable'], ['general', 'General public']], g.audience)}
        ${sel('g-intent', 'Intent', [['inform', 'Inform'], ['describe', 'Describe'], ['convince', 'Convince'], ['tell', 'Tell a story']], g.intent)}
        ${sel('g-passive', 'Passive voice', [['allow', 'Accept it (normal in Methods and Results)'], ['flag', 'Suggest the active voice']], g.passive)}
        <div class="field"><label for="g-abs">Abstract word limit</label><input id="g-abs" type="number" min="50" max="1000" value="${g.abstractWords || 250}"></div>
      </div>
      <div class="field"><label><input type="checkbox" id="g-autoai" ${S.autoAi !== false ? 'checked' : ''}> AI sentence and paragraph suggestions when the document opens (uses the daily AI allowance; paragraphs already read are not paid for again)</label></div>
      ${(S.disabled || []).length ? `<div class="field"><label>Checks turned off</label><div class="chips">${S.disabled.map(r => `<span class="chip">${esc(r)} <a href="#" data-on="${esc(r)}">turn on</a></span>`).join('')}</div></div>` : ''}
      <div class="row" style="justify-content:flex-end;gap:8px"><button class="btn" data-close>Cancel</button><button class="btn btn-primary" id="g-save">Apply</button></div>`, {
      onMount(m, close) {
        const preset = $('#g-preset', m);
        preset.onchange = () => {
          const p = PRESETS[preset.value];
          if (!p) return;
          for (const k of ['domain', 'formality', 'audience', 'intent', 'passive']) $(`#g-${k}`, m).value = p.goals[k];
          $('#g-abs', m).value = p.goals.abstractWords;
        };
        m.addEventListener('click', e => { const on = e.target.closest('[data-on]'); if (on) { e.preventDefault(); S.disabled = S.disabled.filter(r => r !== on.dataset.on); on.closest('.chip').remove(); } });
        $('#g-save', m).onclick = () => {
          S.autoAi = $('#g-autoai', m).checked;
          S.goals = { domain: $('#g-domain', m).value, formality: $('#g-formality', m).value, audience: $('#g-audience', m).value, intent: $('#g-intent', m).value, passive: $('#g-passive', m).value, abstractWords: +$('#g-abs', m).value || 250 };
          const p = PRESETS[preset.value];
          S.preset = p && Object.keys(p.goals).every(k => String(p.goals[k]) === String(S.goals[k])) ? preset.value : 'custom';
          goalLabel();
          close();
          paraCache.clear(); aiCache.clear();
          check();
          save();
        };
      }
    });
  }

  function askModal() {
    if (aiOff()) return;
    const selStart = ta.selectionStart, selEnd = ta.selectionEnd;
    const selection = ta.value.slice(selStart, selEnd);
    modal(`<h2>✦ Ask AI</h2><p class="muted">Ask for new text from your document: an abstract, titles, keywords, a cover letter, a reply to a reviewer.${selection ? ' The selected text is included.' : ''} Facts are taken only from your document; missing details are left as [placeholders].</p>
      <textarea id="ask-p" rows="3" class="le-input" placeholder="What would you like written?"></textarea>
      <div class="chips" style="margin:8px 0">${PROMPTS.map(p => `<button class="chip le-chip" type="button">${esc(p)}</button>`).join('')}</div>
      <div class="row" style="justify-content:flex-end;gap:8px"><button class="btn" data-close>Cancel</button><button class="btn btn-primary" id="ask-go">Write</button></div>`, {
      onMount(m, close) {
        m.classList.add('le-modal');
        const p = $('#ask-p', m);
        p.focus();
        m.addEventListener('click', e => { const c = e.target.closest('.le-chip'); if (c) { p.value = c.textContent; p.focus(); } });
        $('#ask-go', m).onclick = async () => {
          if (!p.value.trim()) return;
          const b = $('#ask-go', m);
          b.disabled = true; b.textContent = 'Writing…';
          try {
            const r = (await api('/api/language/generate', { body: body({ prompt: p.value, text: ta.value, selection }) })).result;
            close();
            resultModal('AI draft', r, {
              onInsert: t => replaceRange(selEnd, selEnd, `${selEnd && ta.value[selEnd - 1] !== '\n' ? '\n\n' : ''}${t}\n`),
              onReplace: selection ? t => { if (ta.value.slice(selStart, selEnd) === selection) replaceRange(selStart, selEnd, t); } : null
            });
            refreshUsage();
          } catch (e) { toast(e.message, 'error'); b.disabled = false; b.textContent = 'Write'; }
        };
      }
    });
  }

  async function runAiSuggestions({ auto = false } = {}) {
    if (auto ? !cfgCache?.ai : aiOff()) return;
    const paras = [...new Set(paragraphs(ta.value).map(p => p.text).filter(p => p.trim().split(/\s+/).length >= 6 && !aiCache.has(p)))];
    const refs = refStart(ta.value);
    const cover = coverEnd(ta.value);
    const prose = paras.filter(p => { const at = ta.value.indexOf(p); return at < refs && at >= cover && !refEntry(p); });
    if (!prose.length) return auto ? null : toast('AI suggestions are already shown for every paragraph.');
    const btn = $('#le-ai-run', view);
    btn.disabled = true;
    try {
      for (let k = 0; k < prose.length; k += 8) {
        btn.textContent = `✦ AI reading… ${Math.round(k / prose.length * 100)}%`;
        const chunk = prose.slice(k, k + 8);
        const r = await api('/api/language/check', { body: body({ paragraphs: chunk, ai: true }) });
        if (r.engines?.ai === 'unavailable') { if (!auto) toast(r.engines.aiError || 'AI suggestions are unavailable.', 'error'); break; }
        chunk.forEach((p, j) => aiCache.set(p, (r.paragraphs[j] || []).filter(i => i.ai)));
        compute();
      }
      refreshUsage();
    } catch (e) { if (!auto) toast(e.message, 'error'); }
    btn.disabled = false;
    btn.textContent = '✦ AI sentence suggestions';
  }

  // ---------------------------------------------------------------- events
  // typing goes straight onto the page (fast, and the input methods of every language work); line breaks, pastes and
  // deletions across the page's elements are made in the text model and the page redrawn
  const editSel = (text, [s, e] = selOffsets()) => replaceRange(s, e, text);
  ed.addEventListener('beforeinput', e => {
    const t = e.inputType;
    if (t === 'historyUndo') { e.preventDefault(); return restore(undoStack, redoStack); }
    if (t === 'historyRedo') { e.preventDefault(); return restore(redoStack, undoStack); }
    if (composing || e.isComposing) return;
    const [s, en] = selOffsets();
    if (t === 'insertParagraph' || t === 'insertLineBreak') { e.preventDefault(); return editSel('\n', [s, en]); }
    if (t === 'insertFromPaste' || t === 'insertFromDrop' || t === 'insertReplacementText') {
      const data = e.dataTransfer?.getData('text/plain') ?? e.data;
      if (data == null) return;
      e.preventDefault();
      return editSel(data.replace(/\r\n?/g, '\n'), [s, en]);
    }
    if (/^format/.test(t)) { e.preventDefault(); return; }
    if (s !== en) {
      // a selection replaced or deleted
      e.preventDefault();
      return editSel(t === 'insertText' ? e.data || '' : '', [s, en]);
    }
    if (t === 'insertText') { if (Date.now() - lastPush > 1000 || /\s/.test(e.data || '')) pushUndo(); return; }
    if (/^delete/.test(t)) {
      // one character inside a text node: the browser does it; a word, a line or across elements: done here
      const sel = getSelection(), n = sel.anchorNode, o = sel.anchorOffset;
      const back = /Backward/.test(t);
      if ((t === 'deleteContentBackward' || t === 'deleteContentForward') && n?.nodeType === 3 && !isZw(n) && (back ? o > 0 : o < n.data.length)) {
        if (Date.now() - lastPush > 1000) pushUndo();
        return;
      }
      e.preventDefault();
      let a = s, b = s;
      if (/Word/.test(t)) {
        if (back) { a = s; while (a > 0 && /\s/.test(cur[a - 1]) && cur[a - 1] !== '\n') a--; while (a > 0 && /\S/.test(cur[a - 1])) a--; if (a === s && a > 0) a--; } else { b = s; while (b < cur.length && /\s/.test(cur[b]) && cur[b] !== '\n') b++; while (b < cur.length && /\S/.test(cur[b])) b++; if (b === s && b < cur.length) b++; }
      } else if (/Line/.test(t)) {
        if (back) a = cur.lastIndexOf('\n', s - 1) + 1; else { const nl = cur.indexOf('\n', s); b = nl < 0 ? cur.length : nl; }
        if (a === b) { if (back && a > 0) a--; else if (!back && b < cur.length) b++; }
      } else if (back) a = Math.max(0, s - 1); else b = Math.min(cur.length, s + 1);
      if (a !== b) replaceRange(a, b, '');
    }
  });
  ed.addEventListener('input', () => {
    if (composing) return;
    const t = walk(ed);
    if (t === cur) return;
    cur = t;
    onInput();
    // the browser may add its own <div> or <br>: redraw at once; otherwise once the typing pauses (red text, underlines)
    if (ed.querySelector('div:not(.le-sec), p, br:not(.le-end)')) paint(); else paintSoon();
  });
  ed.addEventListener('compositionstart', () => { composing = true; pushUndo(); });
  ed.addEventListener('compositionend', () => { composing = false; ed.dispatchEvent(new Event('input')); });
  ed.addEventListener('paste', e => {
    // a browser without the paste data in beforeinput
    if (e.defaultPrevented) return;
    const data = e.clipboardData?.getData('text/plain');
    if (data == null) return;
    e.preventDefault();
    editSel(data.replace(/\r\n?/g, '\n'));
  });
  ed.addEventListener('drop', e => e.preventDefault());
  const caretCheck = () => {
    if (!hasFocus()) return;
    const [s, e] = selOffsets();
    lastSel = [s, e];
    $('#le-selbar', view).hidden = e - s < 2;
    if (s !== e) return;
    const hit = issues.find(i => !i.whole && s >= i.offset && s <= i.offset + i.length);
    if (hit && hit.id !== activeId) activate(hit.id, { scroll: false });
    else if (!hit && activeId) { activeId = null; render(); }
  };
  ed.addEventListener('click', caretCheck);
  ed.addEventListener('keyup', e => { if (!['Shift', 'Control', 'Meta', 'Alt'].includes(e.key)) caretCheck(); });
  const onSelChange = () => {
    if (!view.isConnected) return document.removeEventListener('selectionchange', onSelChange);
    if (!hasFocus()) return;
    const [s, e] = selOffsets();
    lastSel = [s, e];
    $('#le-selbar', view).hidden = e - s < 2;
  };
  document.addEventListener('selectionchange', onSelChange);
  ed.addEventListener('keydown', e => {
    const k = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && k === 's') { e.preventDefault(); save(); }
    if ((e.ctrlKey || e.metaKey) && k === 'z') { e.preventDefault(); restore(e.shiftKey ? redoStack : undoStack, e.shiftKey ? undoStack : redoStack); }
    if ((e.ctrlKey || e.metaKey) && k === 'y') { e.preventDefault(); restore(redoStack, undoStack); }
    if ((e.ctrlKey || e.metaKey) && ['b', 'i', 'u'].includes(k)) e.preventDefault();
    if (e.key === 'Tab') { e.preventDefault(); editSel('\t'); }
    if (e.key === 'Escape') { activeId = null; render(); }
  });
  $('#le-cols', view).onchange = e => { S.columns = e.target.value === 'auto' ? undefined : +e.target.value; setCols(); paint(); showPop(); scheduleSave(); };
  $('#le-red', view).onchange = e => { S.showChanges = e.target.checked; paint(); scheduleSave(); };

  const onCardAction = (el, e) => {
    const card = e.target.closest('[data-id]');
    if (!card) return;
    const i = issues.find(x => x.id === +card.dataset.id);
    if (!i) return;
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (!act) { if (el === 'cards') activate(i.id === activeId ? null : i.id); return; }
    e.stopPropagation();
    if (act === 'more') { const m = e.target.closest('.gx-more-w').querySelector('.gx-more'); m.hidden = !m.hidden; return; }
    if (act === 'close') { activeId = null; render(); }
    if (act === 'accept') accept(i, +e.target.closest('[data-k]').dataset.k);
    if (act === 'dismiss') { dismissed.add(keyOf(i, ta.value)); activeId = null; compute(); scheduleSave(); }
    if (act === 'off') { S.disabled = [...new Set([...(S.disabled || []), i.rule])]; activeId = null; compute(); scheduleSave(); toast(`“${i.title}” suggestions turned off. Turn them on again under Goals.`); }
    if (act === 'dict') {
      api('/api/language/dictionary', { body: { word: i.text } }).then(r => { personal = new Set(r.words); activeId = null; compute(); toast(`“${i.text}” added to your dictionary.`); }).catch(err => toast(err.message, 'error'));
    }
    if (act === 'ai') {
      // the sentence around the suggestion
      const t = ta.value;
      let s = i.offset, en = i.offset + i.length;
      if (!i.whole) { while (s > 0 && !/[.!?\n]/.test(t[s - 1])) s--; while (en < t.length && !/[.!?\n]/.test(t[en])) en++; if (/[.!?]/.test(t[en])) en++; }
      while (/\s/.test(t[s])) s++;
      rewrite(i.ai === 'shorten' || i.rule === 'long-sentence' ? 'shorten' : 'improve', s, en);
    }
    if (act === 'sources') findSources(i);
  };
  $('#le-cards', view).addEventListener('click', e => onCardAction('cards', e));
  pop.addEventListener('click', e => onCardAction('pop', e));
  $('#le-areas', view).addEventListener('click', e => { const b = e.target.closest('[data-a]'); if (b) { area = b.dataset.a; renderCards(); } });
  $('#le-bulk', view).addEventListener('click', e => {
    if (!e.target.closest('#le-accept-all')) return;
    acceptAll(issues.filter(i => (area === 'all' || i.category === area) && i.category !== 'engagement' && i.replacements?.length === 1 && !i.ai && !i.whole));
  });
  $('#le-tabs', view).addEventListener('click', e => {
    const t = e.target.closest('[data-t]');
    if (!t) return;
    $$('#le-tabs .tab', view).forEach(x => x.classList.toggle('active', x === t));
    for (const k of ['suggestions', 'research', 'insights']) $(`#le-pane-${k}`, view).hidden = k !== t.dataset.t;
    if (t.dataset.t === 'research') renderResearch();
    if (t.dataset.t === 'insights') renderInsights();
  });
  $('#le-score', view).onclick = () => $('#le-tabs [data-t="insights"]', view).click();
  $('#le-words', view).onclick = () => $('#le-tabs [data-t="insights"]', view).click();
  $('#le-ai-run', view).onclick = () => runAiSuggestions();
  $('#le-goals', view).onclick = goalsModal;
  $('#le-ask', view).onclick = askModal;
  $('#le-variant', view).onchange = e => { S.variant = e.target.value; paraCache.clear(); aiCache.clear(); check(); save(); };
  $('#le-title', view).addEventListener('input', scheduleSave);
  $('#le-selbar', view).addEventListener('click', e => { const b = e.target.closest('[data-rw]'); if (b) rewrite(b.dataset.rw, ta.selectionStart, ta.selectionEnd); });
  $('#le-rw-more', view).onchange = e => {
    const mode = e.target.value;
    e.target.value = '';
    if (!mode) return;
    const s = ta.selectionStart, en = ta.selectionEnd;
    if (mode === 'custom') { const ins = prompt('How should the selected text be rewritten?'); if (ins) rewrite('custom', s, en, ins); return; }
    rewrite(mode, s, en);
  };
  const menu = $('.le-menu-list', view);
  $('#le-dl', view).onclick = e => { e.stopPropagation(); menu.hidden = !menu.hidden; };
  document.addEventListener('click', () => { menu.hidden = true; }, { once: false });
  menu.addEventListener('click', async e => {
    const f = e.target.closest('[data-f]')?.dataset.f;
    if (!f) return;
    menu.hidden = true;
    const title = $('#le-title', view).value || 'Document';
    try {
      if (f === 'copy') return copyText(ta.value);
      if (f === 'original') { await save({ resetOriginal: true }); original = ta.value; paint(); return toast('This version is now the original: tracked changes and red text start from here.'); }
      if (f === 'tracked' && original === ta.value) return toast('No changes since the original text yet.', 'error');
      await download('/api/language/export', { format: f, title, text: ta.value, original, layout: { sections: layoutSections() }, red: S.showChanges !== false, score: docResult?.score, stats: docResult?.stats, tone: docResult?.tone, structure: docResult?.structure,
        issues: f === 'report' ? issues.map(i => ({ category: i.category, title: i.title, message: i.message, text: i.text, replacements: i.replacements })) : undefined });
    } catch (err) { toast(err.message, 'error'); }
  });
  const onResize = () => { if (view.isConnected) showPop(); else window.removeEventListener('resize', onResize); };
  window.addEventListener('resize', onResize);
  // save on leaving the page; the portal's menu comes back
  const leave = () => { document.body.classList.remove('le-full'); if ($('#le-save', view)?.textContent === 'Editing…') save(); };
  window.addEventListener('hashchange', leave, { once: true });

  renderFoot();
  render();
  check();
}
