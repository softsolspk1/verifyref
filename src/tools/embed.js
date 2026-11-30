// tools/embed.js - sentence embeddings (all-MiniLM-L6-v2, ONNX 8-bit, about 23 MB) run on this server: texts that mean
// the same thing get vectors that point the same way, whatever their wording. Used by the novelty assessment to compare a
// manuscript's title and abstract with published works. No text leaves the server; the model files are downloaded once
// from Hugging Face into DATA_DIR/models. PJPS_EMBED=off turns it off; when the library or model cannot be loaded,
// embed() returns null and the callers fall back on word matching.
const path = require('path');
const cfg = require('../config');

const MODEL = process.env.PJPS_EMBED_MODEL || 'Xenova/all-MiniLM-L6-v2';
const OFF = /^(off|0|false|no)$/i.test(process.env.PJPS_EMBED || '');
const RETRY_MS = 10 * 60 * 1000;

let loading = null, failedAt = 0;
function load() {
  if (OFF) return Promise.resolve(null);
  if (!loading && Date.now() - failedAt > RETRY_MS) {
    loading = (async () => {
      // the model files come from Cloudflare R2 when a server stored them there (a new Vercel instance starts with an
      // empty /tmp, and Hugging Face was a slow download on every cold start); else from Hugging Face, then stored on R2
      const STORE = require('../datasetStore');
      const prefix = `models/${MODEL}/`;
      const fromR2 = await STORE.ensureLocal(prefix).then(([n]) => n > 0).catch(() => false);
      const T = await import('@huggingface/transformers');
      T.env.cacheDir = path.join(cfg.DATA_DIR, 'models');
      const fx = await T.pipeline('feature-extraction', MODEL, { dtype: 'q8' });
      if (!fromR2 && STORE.enabled()) STORE.pushDataDir({ only: prefix }).catch(e => console.warn(`[embed] model not stored on R2: ${e.message}`));
      return fx;
    })().catch(err => {
      console.warn(`[embed] model unavailable, word matching only: ${err.message}`);
      failedAt = Date.now(); loading = null;
      return null;
    });
  }
  return loading || Promise.resolve(null);
}

/** Unit vectors (Float32Array) of the texts, in order, or null when the model is not available */
async function embed(texts, { batch = 16 } = {}) {
  const fx = await load();
  if (!fx) return null;
  const out = [];
  for (let i = 0; i < texts.length; i += batch) {
    const part = texts.slice(i, i + batch).map(t => String(t || '').slice(0, 2000));
    const res = await fx(part, { pooling: 'mean', normalize: true });
    const dim = res.dims[res.dims.length - 1];
    for (let k = 0; k < part.length; k++) out.push(res.data.slice(k * dim, (k + 1) * dim));
  }
  return out;
}

const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };

/**
 * Unit vectors from a Cloudflare Workers AI embedding model ("@cf/baai/bge-large-en-v1.5"), in order, or null when it
 * is not set up or does not answer. Unlike embed(), the texts leave the server (Cloudflare does not keep or train on them).
 */
async function embedWith(model, texts, { batch = 50 } = {}) {
  const W = require('../workersAi');
  if (!W.enabled() || cfg.DESKTOP) return null;
  const out = [];
  try {
    for (let i = 0; i < texts.length; i += batch) {
      const got = await W.embed(model, texts.slice(i, i + batch).map(t => String(t || '').slice(0, 2000)));
      if (!Array.isArray(got) || got.length !== Math.min(batch, texts.length - i)) return null;
      for (const v of got) { let s = 0; for (const x of v) s += x * x; s = Math.sqrt(s) || 1; out.push(Float32Array.from(v, x => x / s)); }
    }
  } catch (e) {
    console.warn(`[embed] ${model} unavailable, the local model is used: ${e.message.slice(0, 160)}`);
    return null;
  }
  return out;
}

module.exports = { embed, embedWith, dot, load, MODEL };
