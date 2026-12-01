// editor/offTopicAi.js - Module 3C: a Cloudflare Workers AI model gives a second opinion on the references the word
// test of editor/pattern.js calls unrelated or only moderately related to the manuscript. It reads the manuscript's title and abstract, each such
// reference's title and the sentences that cite it, and says whether the source is on another subject or legitimately
// used (background, a method, a statistic, a comparison). Weak ones it clears are no longer counted as off-topic,
// moderate ones it finds on another subject are; each keeps its reason. OFFTOPIC_AI_MODEL chooses the model (not set: off); without
// Cloudflare Workers AI, or when it does not answer in time, the word test decides as before.
const W = require('../workersAi');

const MAX_REFS = 30;
const SYSTEM = `You check reference lists of manuscripts submitted to a pharmaceutical sciences journal for padding: sources
cited that have nothing to do with the paper (citation stacking, coerced or purchased citations).
You are given the manuscript's title and abstract and, for each reference, its title and the manuscript sentences that
cite it (if found). For each reference decide:
- "related": the source is on the manuscript's subject, or is a legitimate supporting source for what the citing
  sentence says - a method, assay, statistical test, software, guideline, a disease or drug background, a comparison.
  A source on a neighbouring subject that supports the citing sentence is related.
- "unrelated": the source is on another subject and supports nothing the citing sentence says, or the citing sentence
  is generic padding with no link to the source's subject.
Do not mark a source unrelated because its title is short, general or worded differently from the manuscript.
Answer with JSON only: {"refs": [{"index": <reference number>, "verdict": "related" | "unrelated", "reason": "<one short sentence>"}]}`;
const SCHEMA = {
  type: 'object',
  properties: {
    refs: { type: 'array', items: { type: 'object', properties: { index: { type: 'integer' }, verdict: { type: 'string', enum: ['related', 'unrelated'] }, reason: { type: 'string' } }, required: ['index', 'verdict', 'reason'], additionalProperties: false } }
  },
  required: ['refs'],
  additionalProperties: false
};

// off until it is measured on published PJPS articles (scripts/benchmark-offtopic-ai.js): set OFFTOPIC_AI_MODEL, e.g.
// cf/qwen/qwen3.8-27b, to switch it on
const modelOf = () => W.modelName(process.env.OFFTOPIC_AI_MODEL);
const enabled = () => !!modelOf() && W.enabled();

/** The sentences of the body that cite each reference (by its position in results), at most two each */
function citingSentences(body, results) {
  const out = new Map();
  if (!body) return out;
  try {
    const { extractClaims } = require('../tools/verify');
    const refs = results.map(r => ({ ...(r.parsed || {}), raw: r.raw }));
    for (const c of extractClaims(body, refs).claims) {
      for (const i of c.refs) {
        const list = out.get(i) || [];
        if (list.length < 2) list.push(c.sentence.replace(/\s+/g, ' ').trim().slice(0, 400));
        out.set(i, list);
      }
    }
  } catch (e) { /* no citing sentences: the titles alone are judged */ }
  return out;
}

/**
 * meta { title, abstract, keywords }, results (Module 1 rows), body, weak: [{ index, title }] -> Map(index ->
 * { verdict, reason }) or null (not set up, switched off, no answer)
 */
async function judge(meta, results, body, weak, { timeout = 60000 } = {}) {
  const model = modelOf();
  if (!model || !W.enabled() || !weak.length) return null;
  const cites = citingSentences(body, results);
  const pos = new Map(results.map((r, i) => [r.index, i]));
  const items = weak.slice(0, MAX_REFS).map(w => {
    const s = cites.get(pos.get(w.index)) || [];
    return `[${w.index}] ${String(w.title || '').slice(0, 300)}\n${s.length ? s.map(x => `  cited in: "${x}"`).join('\n') : '  cited in: (no citing sentence found)'}`;
  });
  const abstract = String(meta.abstract || '') || String(body || '').split(/\s+/).slice(0, 300).join(' ');
  const user = `Manuscript title: ${meta.title || ''}\nKeywords: ${(meta.keywords || []).join(', ')}\nAbstract: ${abstract.slice(0, 3000)}\n\nReferences to judge:\n${items.join('\n\n')}`;
  try {
    const r = await W.chat({ model, system: SYSTEM, user, schema: SCHEMA, maxTokens: 400 + 120 * items.length, timeout });
    const asked = new Set(weak.slice(0, MAX_REFS).map(w => w.index));
    const out = new Map();
    for (const x of r.json?.refs || []) {
      if (asked.has(x.index) && (x.verdict === 'related' || x.verdict === 'unrelated')) out.set(x.index, { verdict: x.verdict, reason: String(x.reason || '').slice(0, 240) });
    }
    return out.size ? out : null;
  } catch (e) {
    console.warn(`[pattern] AI second opinion on off-topic references unavailable: ${e.message.slice(0, 160)}`);
    return null;
  }
}

module.exports = { judge, enabled, modelOf };
