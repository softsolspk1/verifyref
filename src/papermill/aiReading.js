// papermill/aiReading.js - Module 4: a Cloudflare Workers AI model reads the manuscript (title, abstract, the start of
// the methods and results) and rates it 0-100 for signs of paper-mill production. Measured with GLM 5.3 on 150 papers
// retracted for paper-mill reasons and 126 ordinary papers (scripts/benchmark-papermill-llm.js, 30 Nov 2026): with a
// rating of 88 or more counted as a signal, mill papers flagged on the held-out half rose from 22 to 26 of 80 and
// ordinary papers flagged stayed 4 of 62. PAPERMILL_AI_MODEL chooses the model ("off" switches it off); without
// Cloudflare Workers AI, or when it does not answer in time, the other signals decide as before.
const W = require('../workersAi');

const THRESHOLD = 88;
const SYSTEM = `You screen manuscripts submitted to a pharmaceutical sciences journal for signs of paper-mill production
(fabricated or mass-produced papers). Judge only from the text given. Signs include: generic, templated writing that
could fit any gene, drug or cell line; methods without the details a real laboratory would give (sources, catalogue
numbers, ethics approval numbers, sample sizes, statistics); implausibly clean or uniform results; results that do not
follow from the methods; "tortured phrases" (odd synonyms for standard terms); a title, abstract and body that do not
match; boilerplate network-pharmacology or bioinformatics pipelines with no experimental check. Ordinary papers can be
short or imperfect: do not mark weak writing alone as a paper mill.
Answer with JSON only: {"score": <0-100, likelihood of paper-mill production>, "signs": ["<short sign>", ...]}`;
const SCHEMA = { type: 'object', properties: { score: { type: 'integer' }, signs: { type: 'array', items: { type: 'string' } } }, required: ['score', 'signs'], additionalProperties: false };

const modelOf = () => {
  const v = process.env.PAPERMILL_AI_MODEL || '';
  if (/^off$/i.test(v)) return '';
  return W.modelName(v) || '@cf/zai-org/glm-5.3';
};

/** The parts the model reads: title, abstract, the start of the methods and of the results */
function excerpt(title, abstract, body) {
  // the sections as the Review Sheet reads them (numbered, bold or run-in headings too)
  const heads = require('../review/sheet').headings(body);
  const part = key => {
    const h = heads.find(x => x.key === key);
    if (!h) return '';
    const next = heads.find(x => x.start > h.start && x.key !== key);
    return body.slice(h.start + h.line.length, next ? next.start : h.start + 12000).split(/\s+/).slice(0, 700).join(' ');
  };
  const methods = part('methods'), results = part('results');
  return `Title: ${title}\n\nAbstract: ${abstract}\n\nMethods (start): ${methods}\n\nResults (start): ${results}`.slice(0, 16000);
}

/** -> { score, signs, model, flagged } or null (not set up, switched off, no answer) */
async function readManuscript({ title = '', abstract = '', body = '' }, { timeout = 60000 } = {}) {
  const model = modelOf();
  if (!model || !W.enabled() || body.length < 1500) return null;
  try {
    const r = await W.chat({ model, system: SYSTEM, user: excerpt(title, abstract, body), schema: SCHEMA, maxTokens: 2500, timeout });
    if (!Number.isFinite(r.json?.score)) return null;
    const score = Math.max(0, Math.min(100, Math.round(r.json.score)));
    return { score, signs: (r.json.signs || []).slice(0, 6).map(s => String(s).slice(0, 200)), model, flagged: score >= THRESHOLD };
  } catch (e) {
    console.warn(`[papermill] AI reading unavailable: ${e.message.slice(0, 160)}`);
    return null;
  }
}

module.exports = { readManuscript, THRESHOLD };
