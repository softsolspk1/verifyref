// integrity/reportReading.js - a Cloudflare Workers AI model reads one reviewer report with the manuscript's title and
// abstract, for the Reviewer report check (editor/reviewerReport.js) and the peer-review integrity check
// (integrity/peerReview.js). It answers what the keyword rules miss:
//   - coercive citation requests however they are worded ("I strongly recommend the authors acknowledge the work of
//     ...", "the manuscript cannot be considered further without discussing ...") and requests the rules wrongly take
//     for coercion (a reviewer naming the methods paper a test comes from)
//   - whether the report discusses this manuscript (its methods, results, numbers) or is a template that fits any paper
// Its findings are added to the rules' findings, marked as the AI reading; the rules' findings are kept as they are.
// REPORT_AI_MODEL chooses the model ("off" switches it off); without Cloudflare Workers AI, or when it does not answer
// in time, the rules decide alone.
const W = require('../workersAi');

const SYSTEM = `You check peer-review reports sent to a pharmaceutical sciences journal for two integrity problems.
1. Coercive citation: the reviewer asks the authors to cite particular works that are not needed for the manuscript -
   often the reviewer's own work, one research group's or one journal's papers - or makes citing them a condition
   (for acceptance, for a favourable recommendation, "must", "mandatory"). A request to cite a specific, clearly
   relevant source for a specific statement or method (a missing key study, the original method, a guideline) is
   ordinary reviewing, not coercion.
2. Generic report: a template that could be sent for any paper - praise or criticism with nothing that refers to this
   manuscript's actual content (its compounds, methods, results, numbers, figures, tables). A short report is not
   generic if it names specific points of this manuscript.
Judge only from the text given. Quote the report's own words.
Answer with JSON only: {"specificity": <0-100, how much the report discusses this particular manuscript>,
"generic": <true if it is a template that fits any paper>, "genericReason": "<one short sentence>",
"coercion": [{"quote": "<the request, verbatim, at most 200 characters>", "reason": "<one short sentence>",
"severity": "medium" | "high"}]} - "coercion" is empty when no request is coercive.`;
const SCHEMA = {
  type: 'object',
  properties: {
    specificity: { type: 'integer' },
    generic: { type: 'boolean' },
    genericReason: { type: 'string' },
    coercion: { type: 'array', items: { type: 'object', properties: { quote: { type: 'string' }, reason: { type: 'string' }, severity: { type: 'string', enum: ['medium', 'high'] } }, required: ['quote', 'reason', 'severity'], additionalProperties: false } }
  },
  required: ['specificity', 'generic', 'genericReason', 'coercion'],
  additionalProperties: false
};

const modelOf = () => {
  const v = process.env.REPORT_AI_MODEL || '';
  if (/^off$/i.test(v)) return '';
  return W.modelName(v) || '@cf/qwen/qwen3.8-27b';
};

/**
 * { report, title, abstract } -> { specificity, generic, genericReason, coercion: [{ quote, reason, severity }], model }
 * or null (not set up, switched off, too short, no answer)
 */
async function readReport({ report = '', title = '', abstract = '' }, { timeout = 60000 } = {}) {
  const model = modelOf();
  const text = String(report || '').trim();
  if (!model || !W.enabled() || text.split(/\s+/).length < 25) return null;
  const user = `Manuscript title: ${title || '(not given)'}\nManuscript abstract: ${String(abstract || '(not given)').slice(0, 3000)}\n\nReviewer report:\n${text.slice(0, 14000)}`;
  try {
    const r = await W.chat({ model, system: SYSTEM, user, schema: SCHEMA, maxTokens: 1500, timeout });
    const j = r.json;
    if (!j || !Number.isFinite(j.specificity) || typeof j.generic !== 'boolean') return null;
    return {
      specificity: Math.max(0, Math.min(100, Math.round(j.specificity))),
      generic: j.generic,
      genericReason: String(j.genericReason || '').slice(0, 240),
      coercion: (Array.isArray(j.coercion) ? j.coercion : []).slice(0, 8).map(c => ({ quote: String(c.quote || '').slice(0, 240), reason: String(c.reason || '').slice(0, 240), severity: c.severity === 'high' ? 'high' : 'medium' })).filter(c => c.quote),
      model
    };
  } catch (e) {
    console.warn(`[review] AI reading of the reviewer report unavailable: ${e.message.slice(0, 160)}`);
    return null;
  }
}

module.exports = { readReport, modelOf };
