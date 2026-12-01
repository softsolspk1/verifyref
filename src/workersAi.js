// workersAi.js - Cloudflare Workers AI (OpenAI-compatible chat completions and embeddings over the REST API), for the
// language-model checks that can run on it instead of a paid per-token provider. Needs CLOUDFLARE_ACCOUNT_ID and
// CLOUDFLARE_AI_TOKEN (an API token with Workers AI permission). Models are named "@cf/...". Some models need the
// Workers Paid plan; a model the plan does not allow, or a refused token, is left out for a day.
/**
 * A Workers AI model name from a setting: "@cf/..." or the same without the "@" ("cf/zai-org/glm-5.3"), since Vercel
 * may read a value starting with "@" as a reference to a stored secret. -> "@cf/..." or '' when it is not one.
 */
const modelName = v => { const s = String(v || '').trim(); return /^@?cf\//.test(s) ? s.replace(/^@?/, '@') : ''; };

const BASE = id => `https://api.cloudflare.com/client/v4/accounts/${id}/ai`;
// tests on the throw-away in-memory database never call it (no cost, the same answers every run) unless they ask with
// WORKERS_AI_TEST=1, as the AI benchmarks do
const enabled = () => !!(process.env.CLOUDFLARE_ACCOUNT_ID && process.env.CLOUDFLARE_AI_TOKEN) && (process.env.PGLITE_DIR !== 'memory://' || process.env.WORKERS_AI_TEST === '1');

// usage in this process (benchmarks): calls, prompt and completion tokens, per model
const totals = { calls: 0, input: 0, output: 0, byModel: {} };
const refused = new Map();   // model -> until (ms)

const sleep = ms => new Promise(r => setTimeout(r, ms));

/** POST with retries: "capacity temporarily exceeded" (429) and server errors are tried again after a pause */
async function post(path, body, { timeout = 60000, tries = 4 } = {}) {
  for (let t = 1; ; t++) {
    try { return await postOnce(path, body, { timeout }); } catch (e) {
      const again = (e.status === 429 && !e.planRefused) || e.status >= 500;
      if (!again || t >= tries) throw e;
      await sleep(1500 * 2 ** (t - 1) + Math.random() * 500);
    }
  }
}

async function postOnce(path, body, { timeout }) {
  const r = await fetch(`${BASE(process.env.CLOUDFLARE_ACCOUNT_ID)}${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.CLOUDFLARE_AI_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeout)
  });
  const text = await r.text();
  let data = null;
  try { data = JSON.parse(text); } catch (e) { data = null; }
  if (!r.ok) {
    const msg = data?.errors?.[0]?.message || text.slice(0, 200);
    const e = new Error(`Workers AI HTTP ${r.status}: ${msg}`);
    e.status = r.status; e.planRefused = /not available on the Workers Free plan/i.test(msg);
    throw e;
  }
  return data;
}

/** The first JSON object in a model's reply (some models wrap it in prose or a code fence) */
function jsonOf(text) {
  const s = String(text || '');
  try { return JSON.parse(s); } catch (e) { /* look inside */ }
  const a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try { return JSON.parse(s.slice(a, b + 1)); } catch (e) { return null; }
}

/**
 * One chat completion. -> { text, json (when schema is given), usage } ; throws on an HTTP error.
 * schema: a JSON schema the reply must follow (asked for with response_format, and checked by parsing).
 */
async function chat({ model, system = '', user, schema = null, maxTokens = 1500, temperature = 0, timeout = 60000, reasoning = 'low' }) {
  if ((refused.get(model) || 0) > Date.now()) throw new Error(`Workers AI: ${model} left out for today`);
  const body = {
    model,
    messages: [...(system ? [{ role: 'system', content: system }] : []), { role: 'user', content: user }],
    max_tokens: maxTokens,
    temperature,
    ...(schema ? { response_format: { type: 'json_schema', json_schema: { name: 'answer', schema, strict: true } } } : {}),
    ...(reasoning ? { reasoning_effort: reasoning } : {})
  };
  let r;
  try { r = await post('/v1/chat/completions', body, { timeout }); } catch (e) {
    if (e.planRefused || e.status === 401 || e.status === 403) refused.set(model, Date.now() + 86400000);
    throw e;
  }
  const msg = r.choices?.[0]?.message || {};
  const text = typeof msg.content === 'string' ? msg.content : Array.isArray(msg.content) ? msg.content.map(c => c.text || '').join('') : '';
  const usage = { input: r.usage?.prompt_tokens || 0, output: r.usage?.completion_tokens || 0 };
  totals.calls++; totals.input += usage.input; totals.output += usage.output;
  const m = (totals.byModel[model] = totals.byModel[model] || { calls: 0, input: 0, output: 0 });
  m.calls++; m.input += usage.input; m.output += usage.output;
  return { text, json: schema ? jsonOf(text) : null, usage, finish: r.choices?.[0]?.finish_reason || null };
}

/** Embeddings of short texts (e.g. @cf/baai/bge-m3) -> [[...], ...] */
async function embed(model, texts, { timeout = 60000 } = {}) {
  const r = await post(`/run/${model}`, { text: texts }, { timeout });
  return r.result?.data || r.result?.response || [];
}

module.exports = { enabled, chat, embed, jsonOf, modelName, totals };
