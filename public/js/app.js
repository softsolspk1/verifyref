// app.js - router and navigation for the workspace (web and desktop)
import { api, state, $, esc, ICONS, toast, loadIssues, hasModule, shareManuscript } from './core.js';

// Each page's code is loaded when the page is first opened (until 1 Dec 2026 all 35 pages, about 690 KB, were loaded and
// checked with the server on every visit before anything was shown)
function page(file, names) {
  let mod = null;
  const load = () => (mod = mod || import(`./views/${file}.js`).catch(e => { mod = null; throw e; }));
  return Object.fromEntries(names.map(name => [name, (...args) => load().then(m => m[name](...args))]));
}
const { renderCheckForm } = page('check', ['renderCheckForm']);
const { renderSavedReport } = page('report', ['renderSavedReport']);
const { renderJournalCheck } = page('journal', ['renderJournalCheck']);
const { renderReviewers } = page('reviewers', ['renderReviewers']);
const { renderReviewerReport } = page('reviewerReport', ['renderReviewerReport']);
const { renderIssues } = page('issues', ['renderIssues']);
const { renderAccount } = page('account', ['renderAccount']);
const { renderRestyle } = page('restyle', ['renderRestyle']);
const { renderVerify } = page('verify', ['renderVerify']);
const { renderEvidence } = page('evidence', ['renderEvidence']);
const { renderFormat } = page('format', ['renderFormat']);
const { renderJournalFinder } = page('journalFinder', ['renderJournalFinder']);
const { renderConferences } = page('conferences', ['renderConferences']);
const { renderAssistant } = page('assistant', ['renderAssistant']);
const { renderAuthors } = page('authors', ['renderAuthors']);
const { renderActivity } = page('activity', ['renderActivity']);
const { renderAlerts } = page('alerts', ['renderAlerts']);
const { renderUsers } = page('users', ['renderUsers']);
const { renderAdmin, renderAudit } = page('admin', ['renderAdmin','renderAudit']);
const { renderDesktop } = page('desktop', ['renderDesktop']);
const { renderGetDesktop } = page('getDesktop', ['renderGetDesktop']);
const { renderHome } = page('home', ['renderHome']);
const { renderCitations } = page('citations', ['renderCitations']);
const { renderImages } = page('images', ['renderImages']);
const { renderDemo } = page('demo', ['renderDemo']);
const { renderIntegrity } = page('integrity', ['renderIntegrity']);
const { renderPeerReview } = page('peerReview', ['renderPeerReview']);
const { renderMonitoring } = page('monitoring', ['renderMonitoring']);
const { renderCases, renderCase } = page('cases', ['renderCases','renderCase']);
const { renderApiKeys } = page('apiKeys', ['renderApiKeys']);
const { renderDashboard } = page('dashboard', ['renderDashboard']);
const { renderReports } = page('reports', ['renderReports']);
const { renderLanguage, renderLanguageEditor } = page('language', ['renderLanguage','renderLanguageEditor']);
const { renderReviewSheets, renderReviewSheet } = page('reviewSheet', ['renderReviewSheets','renderReviewSheet']);
const { renderGalleys, renderGalley } = page('galley', ['renderGalleys','renderGalley']);

// PJPS v4: the six modules and the Full Screening Report. The earlier tools stay in the code (routes below) but are
// switched off in src/modules.js, so they are not shown and their routes refuse access.
const NAV = [
  { path: '/home', label: 'Home', icon: 'home' },
  { path: '/dashboard', label: 'Dashboard', icon: 'dashboard', admin: true },
  { path: '/reports', label: 'Reports', icon: 'report', admin: true },
  { group: 'PJPS modules' },
  { path: '/manuscript', label: 'Full Screening Report', icon: 'manuscript', module: 'manuscript', hidden: true },
  { path: '/references', label: '1 · Check Bibliography', icon: 'refs', module: 'references' },
  { path: '/restyle', label: '2 · Reference Style & PJPS', icon: 'style', module: 'restyle' },
  { path: '/citations', label: '3 · Citations', icon: 'cite', module: 'citations' },
  { path: '/papermill', label: '4 · Paper Mill Detection', icon: 'papermill', module: 'papermill' },
  { path: '/images', label: '5 · Image Integrity', icon: 'image', module: 'images' },
  { path: '/language', label: '6 · PJPS Scribe', icon: 'assistant', module: 'language' },
  { path: '/review-sheet', label: 'Preliminary Review Sheet', icon: 'verify', module: 'review-sheet' },
  { path: '/galley', label: 'Galley Proof Checklist', icon: 'checklist', module: 'galley' },
  { path: '/demo', label: 'Demo data', icon: 'manuscript', hidden: true },
  { group: 'Earlier tools' },
  { path: '/verify', label: 'Verify Citations', icon: 'verify', module: 'verify', hidden: true },
  { path: '/evidence', label: 'Find Evidence', icon: 'evidence', module: 'evidence' },
  { path: '/format', label: 'Manuscript Format', icon: 'format', module: 'format' },
  { path: '/journal-finder', label: 'Find a Journal', icon: 'finder', module: 'journal-finder' },
  { path: '/journal', label: 'Check a Journal', icon: 'journal', module: 'journal-check' },
  { path: '/conferences', label: 'Find & Check a Conference', icon: 'conference', module: 'conferences' },
  { path: '/assistant', label: 'Thesis / Paper Assistant', icon: 'assistant', module: 'assistant' },
  { path: '/authors', label: 'Find by Author', icon: 'author', module: 'authors' },
  { path: '/reviewers', label: 'Reviewer Finder', icon: 'reviewers', module: 'reviewers' },
  { path: '/reviewer-report', label: 'Reviewer report check', icon: 'report', module: 'reviewer-report' },
  { path: '/issues', label: 'Issue report', icon: 'issue', module: 'issues' },
  { group: 'My Activity' },
  { path: '/activity', label: 'Saved reports', icon: 'activity' },
  { path: '/alerts', label: 'Alerts & notifications', icon: 'bell', badge: 'unread', hidden: true },
  { path: '/desktop', label: 'Sync & offline queue', icon: 'sync', desktop: true },
  { path: '/get-desktop', label: 'Desktop application', icon: 'desktop', web: true },
  { group: 'Administration', admin: true },
  { path: '/admin/users', label: 'Users', icon: 'users', admin: true },
  { path: '/admin/data', label: 'Datasets & journal lists', icon: 'data', admin: true },
  { path: '/admin/audit', label: 'Audit log & usage', icon: 'audit', admin: true },
  { path: '/admin/api', label: 'Integrity API', icon: 'api', admin: true, hidden: true }
];

const guard = (module, fn) => (v, m) => (hasModule(module) ? fn(v, m) : (v.innerHTML = '<div class="card empty">Your account does not have access to this tool. Ask the Super Admin to enable it.</div>'));
const adminOnly = fn => (v, m) => (state.user.role === 'super_admin' ? fn(v, m) : (v.innerHTML = '<div class="card empty">Super Admin access required.</div>'));

const ROUTES = [
  [/^\/manuscript$/, guard('manuscript', v => renderCheckForm(v, 'manuscript'))],
  [/^\/references$/, guard('references', v => renderCheckForm(v, 'references'))],
  [/^\/home$/, renderHome],
  [/^\/dashboard$/, adminOnly(renderDashboard)],
  [/^\/reports$/, adminOnly(renderReports)],
  [/^\/demo$/, renderDemo],
  [/^\/citations$/, guard('citations', renderCitations)],
  [/^\/papermill$/, guard('papermill', renderIntegrity)],
  [/^\/papermill\/peer-review$/, guard('papermill', renderPeerReview)],
  [/^\/papermill\/cases$/, guard('papermill', renderCases)],
  [/^\/papermill\/cases\/(\d+)$/, guard('papermill', (v, m) => renderCase(v, m[1]))],
  [/^\/references\/monitoring$/, guard('references', (v, m) => (state.user.role === 'researcher' ? (v.innerHTML = '<div class="card empty">Published-article monitoring is for editors.</div>') : renderMonitoring(v, m)))],
  [/^\/images$/, guard('images', renderImages)],
  [/^\/language$/, guard('language', renderLanguage)],
  [/^\/language\/(\d+)$/, guard('language', (v, m) => renderLanguageEditor(v, m[1]))],
  [/^\/review-sheet$/, guard('review-sheet', renderReviewSheets)],
  [/^\/review-sheet\/(\d+)$/, guard('review-sheet', (v, m) => renderReviewSheet(v, m[1]))],
  [/^\/galley$/, guard('galley', renderGalleys)],
  [/^\/galley\/(\d+)$/, guard('galley', (v, m) => renderGalley(v, m[1]))],
  [/^\/restyle$/, guard('restyle', renderRestyle)],
  [/^\/verify$/, guard('verify', renderVerify)],
  [/^\/evidence$/, guard('evidence', renderEvidence)],
  [/^\/format$/, guard('format', renderFormat)],
  [/^\/journal-finder$/, guard('journal-finder', renderJournalFinder)],
  [/^\/journal$/, guard('journal-check', renderJournalCheck)],
  [/^\/conferences$/, guard('conferences', renderConferences)],
  [/^\/assistant$/, guard('assistant', renderAssistant)],
  [/^\/authors$/, guard('authors', renderAuthors)],
  [/^\/reviewers$/, guard('reviewers', renderReviewers)],
  [/^\/reviewer-report$/, guard('reviewer-report', renderReviewerReport)],
  [/^\/issues$/, guard('issues', renderIssues)],
  [/^\/(activity|history)$/, renderActivity],
  [/^\/alerts$/, renderAlerts],
  [/^\/check\/(\d+)$/, (v, m) => renderSavedReport(v, m[1])],
  [/^\/desktop$/, renderDesktop],
  [/^\/get-desktop$/, renderGetDesktop],
  [/^\/admin\/users$/, adminOnly(renderUsers)],
  [/^\/admin\/data$/, adminOnly(renderAdmin)],
  [/^\/admin\/audit$/, adminOnly(renderAudit)],
  [/^\/admin\/api$/, adminOnly(renderApiKeys)],
  [/^\/admin$/, adminOnly(renderUsers)],
  [/^\/account$/, renderAccount]
];

function firstAllowedPath() {
  return state.user.role === 'super_admin' ? '/dashboard' : '/home';
}

function renderNav() {
  const isAdmin = state.user.role === 'super_admin';
  const items = NAV.filter(n => !n.hidden && (!n.admin || isAdmin) && (!n.desktop || state.app.desktop) && (!n.web || !state.app.desktop) && (!n.module || hasModule(n.module)));
  // Drop group headings with no visible items
  const visible = items.filter((n, i) => !n.group || (items[i + 1] && !items[i + 1].group));
  $('#nav').innerHTML = visible.map(n => n.group
    ? `<div class="nav-group">${esc(n.group)}</div>`
    : `<a href="#${n.path}" data-path="${n.path}">${ICONS[n.icon]}<span>${esc(n.label)}</span>${n.badge ? '<span class="nav-badge" id="unread" hidden></span>' : ''}</a>`).join('');
}

async function refreshUnread() {
  try {
    const d = await api('/api/notifications');
    const el = $('#unread');
    if (el) { el.hidden = !d.unread; el.textContent = d.unread > 99 ? '99+' : d.unread; }
  } catch (e) { /* ignore */ }
}

async function refreshConnection() {
  if (!state.app.desktop) return;
  try {
    const s = await api('/api/desktop/status');
    state.online = s.online;
    const el = $('#conn');
    el.hidden = false;
    el.className = `conn ${s.online ? 'on' : 'off'}`;
    el.innerHTML = `<span class="dot"></span>${s.online ? 'Online' : 'Offline'}${s.queue?.waiting ? ` · ${s.queue.waiting} queued` : ''}${s.lastSync ? `<span class="muted"> · synced ${new Date(s.lastSync).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>` : ''}`;
  } catch (e) { /* ignore */ }
}

// Earlier addresses of features that now live inside a module
const MOVED = [[/^\/integrity$/, '/papermill'], [/^\/peer-review$/, '/papermill/peer-review'], [/^\/cases(\/\d+)?$/, m => `/papermill/cases${m[1] || ''}`], [/^\/monitoring$/, '/references/monitoring']];

// Feature tabs inside a module
const TABS = {
  '/references': [['/references', 'Check references'], ['/references/monitoring', 'Published-article monitoring', () => state.user.role !== 'researcher']],
  '/papermill': [['/papermill', 'Integrity screening & risk score'], ['/papermill/peer-review', 'Peer-review integrity'], ['/papermill/cases', 'Cases & dashboard']]
};

function moduleTabs(view, path) {
  const root = Object.keys(TABS).find(r => path === r || path.startsWith(r + '/'));
  if (!root) return;
  const tabs = TABS[root].filter(t => !t[2] || t[2]());
  if (tabs.length < 2) return;
  const active = tabs.filter(([p]) => path === p || path.startsWith(p + '/')).sort((a, b) => b[0].length - a[0].length)[0]?.[0];
  const bar = document.createElement('div');
  bar.className = 'tabs no-print';
  bar.innerHTML = tabs.map(([p, l]) => `<a class="tab ${p === active ? 'active' : ''}" href="#${p}">${esc(l)}</a>`).join('');
  view.prepend(bar);
}

async function route() {
  let path = location.hash.replace(/^#/, '') || firstAllowedPath();
  for (const [re, to] of MOVED) { const m = path.match(re); if (m) { location.replace(`#${typeof to === 'function' ? to(m) : to}`); return; } }
  if (state.user.mustChangePassword && path !== '/account') { location.hash = '#/account'; return; }
  document.querySelectorAll('#nav a').forEach(a => a.classList.toggle('active', path === a.dataset.path || path.startsWith(a.dataset.path + '/')));
  $('#sidebar').classList.remove('open');
  // A fresh container per navigation: late async renders from the previous page land in a detached node
  const root = $('#view');
  root.innerHTML = '';
  const view = document.createElement('div');
  root.appendChild(view);
  window.scrollTo(0, 0);
  for (const [re, fn] of ROUTES) {
    const m = path.match(re);
    if (m) {
      try { moduleTabs(root, path); await fn(view, m); if (/^\/(manuscript|references|restyle|citations|papermill|images)$/.test(path)) shareManuscript(view); } catch (e) { view.innerHTML = `<div class="alert alert-bad">${esc(e.message)}</div>`; }
      return;
    }
  }
  view.innerHTML = '<div class="empty">Page not found.</div>';
}

// Light theme by default (web and desktop); dark only when the user picks it (remembered on this browser)
function themeToggle() {
  const root = document.documentElement;
  let saved = null;
  try { saved = localStorage.getItem('pjps-theme'); } catch (e) { /* storage blocked */ }
  if (saved === 'light' || saved === 'dark') root.dataset.theme = saved;
  const btn = document.createElement('button');
  btn.className = 'theme-toggle';
  btn.type = 'button';
  const isDark = () => root.dataset.theme === 'dark';
  const label = () => { btn.textContent = isDark() ? '☀ Light' : '☾ Dark'; btn.title = `Switch to the ${isDark() ? 'light' : 'dark'} theme`; };
  btn.onclick = () => {
    root.dataset.theme = isDark() ? 'light' : 'dark';
    try { localStorage.setItem('pjps-theme', root.dataset.theme); } catch (e) { /* ignore */ }
    label();
  };
  label();
  document.querySelector('.sidebar-foot .row')?.appendChild(btn);
}

async function init() {
  const me = await api('/api/auth/me');
  if (!me.user) { location.href = '/'; return; }
  state.user = me.user;
  state.app = await api('/api/app');
  $('#who').textContent = me.user.name;
  $('#who-role').textContent = `${me.user.roleLabel}${me.user.journal ? ' · ' + me.user.journal : ''}`;
  if (state.app.desktop) document.body.classList.add('is-desktop');
  renderNav();
  themeToggle();
  await loadIssues().catch(() => {});
  $('#logout').onclick = async e => { e.preventDefault(); await api('/api/auth/logout', { body: {} }); location.href = '/'; };
  $('#menu-btn').onclick = () => $('#sidebar').classList.toggle('open');
  window.addEventListener('hashchange', route);
  window.addEventListener('notifications-changed', refreshUnread);
  // Print / PDF: the page's title (the manuscript title on a report) names the PDF and heads the printed pages
  let shownTitle = null;
  window.addEventListener('beforeprint', () => {
    const h = $('.content .page-head h1')?.textContent.trim();
    if (h) { shownTitle = document.title; document.title = h.slice(0, 180); }
  });
  window.addEventListener('afterprint', () => { if (shownTitle !== null) { document.title = shownTitle; shownTitle = null; } });
  route();
  refreshUnread();
  refreshConnection();
  setInterval(refreshUnread, 60000);
  if (state.app.desktop) setInterval(refreshConnection, 15000);
}

init().catch(e => toast(e.message, 'error'));
