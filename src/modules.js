// modules.js - the tools a user can be given access to, grouped as in the navigation, with role defaults.
// PJPS scope: six modules (the integrity features live inside them) plus the Full Screening Report that runs them all. The earlier tools stay in the code base but are
// switched off (LEGACY): they are not shown, not granted and their API routes refuse access.

const MODULES = [
  { key: 'references', label: 'Module 1 — Check Bibliography (+ published-article monitoring for editors)', group: 'PJPS modules' },
  { key: 'restyle', label: 'Module 2 — Reference Style Check & PJPS Converter', group: 'PJPS modules' },
  { key: 'citations', label: 'Module 3 — Citations (list matching, claim support, patterns)', group: 'PJPS modules' },
  { key: 'papermill', label: 'Module 4 — Paper Mill Detection (integrity screening, risk score, peer review, cases)', group: 'PJPS modules', editor: true },
  { key: 'images', label: 'Module 5 — Image Integrity Detection', group: 'PJPS modules', editor: true },
  { key: 'language', label: 'Module 6 — PJPS Scribe (medical and pharmaceutical language editing: grammar, clarity, tone, AI rewrites, research writing checks)', group: 'PJPS modules' },
  { key: 'review-sheet', label: 'Preliminary Review Sheet (the PJPS desk-review form, filled from the uploaded manuscript)', group: 'PJPS modules', editor: true },
  { key: 'galley', label: 'Galley Proof Checklist (the PJPS pre-typesetting checklist, answered from the accepted manuscript)', group: 'PJPS modules', editor: true },
  { key: 'manuscript', label: 'Screen a submission with all 6 modules at once (Full Screening Report)', group: 'Across the 6 modules', editor: true },
  { key: 'reports', label: 'Editor letters & decision summary (Modules 1-3 author version, revisions)', group: 'Across the 6 modules', editor: true }
];

// Switched off for PJPS (code kept; can be re-enabled by moving an entry back into MODULES)
const LEGACY = [
  { key: 'alerts', label: 'Alerts (follow authors / conferences)' },
  { key: 'verify', label: 'Verify Citations (now part of Module 3)' },
  { key: 'evidence', label: 'Find Evidence' },
  { key: 'format', label: 'Manuscript Format converter' },
  { key: 'journal-finder', label: 'Find a Journal' },
  { key: 'journal-check', label: 'Check a Journal' },
  { key: 'conferences', label: 'Find & Check a Conference' },
  { key: 'assistant', label: 'Thesis / Paper Assistant' },
  { key: 'authors', label: 'Find by Author' },
  { key: 'reviewers', label: 'Reviewer Finder' },
  { key: 'reviewer-report', label: 'Reviewer report check' },
  { key: 'issues', label: 'Issue report' }
];

// Module 3 includes claim support, so a user with Citations may use the claim-verification endpoint
const IMPLIES = { citations: ['verify'] };

// Modules added in v4: granted to editors whose permissions were customised before these existed
const ADDED_V4 = ['papermill', 'images'];
// Module 6 (v6): granted to editors and reviewers whose permissions were customised before it existed
const ADDED_V6 = ['language'];
// Preliminary Review Sheet (v7): granted to editors whose permissions were customised before it existed
const ADDED_V7 = ['review-sheet'];
// Galley Proof Checklist (v8): granted to editors whose permissions were customised before it existed
const ADDED_V8 = ['galley'];

const ROLES = {
  super_admin: { label: 'Super Admin' },
  editor: { label: 'Editor' },
  researcher: { label: 'Reviewer' }
};

const ALL = MODULES.map(m => m.key);

function defaultPermissions(role) {
  if (role === 'researcher') return MODULES.filter(m => !m.editor).map(m => m.key);
  return ALL.slice();
}

function expand(list) {
  const out = new Set(list);
  for (const k of list) for (const x of IMPLIES[k] || []) out.add(x);
  return [...out];
}

/** Effective module list for a user row */
function permissionsOf(u) {
  if (!u) return [];
  if (u.role === 'super_admin') return expand(ALL);
  const p = Array.isArray(u.permissions) ? u.permissions : null;
  let list = (p || defaultPermissions(u.role)).filter(k => ALL.includes(k));
  if (p && u.role === 'editor' && !p.includes('_v4')) list = [...new Set([...list, ...ADDED_V4])];
  if (p && !p.includes('_v6')) list = [...new Set([...list, ...ADDED_V6])];
  if (p && u.role === 'editor' && !p.includes('_v7')) list = [...new Set([...list, ...ADDED_V7])];
  if (p && u.role === 'editor' && !p.includes('_v8')) list = [...new Set([...list, ...ADDED_V8])];
  return expand(list);
}

/** Permissions as stored: the v4 / v6 / v7 / v8 markers record that the new modules were offered to this user */
function storePermissions(list) {
  return [...new Set([...(list || []).filter(k => ALL.includes(k)), '_v4', '_v6', '_v7', '_v8'])];
}

module.exports = { MODULES, LEGACY, ROLES, ALL, defaultPermissions, permissionsOf, storePermissions };
