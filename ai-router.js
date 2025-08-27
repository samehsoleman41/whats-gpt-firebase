// ai-router.js (ESM)
import OpenAI from "openai";

const cfg = {
  openai: {
    baseURL: "https://api.openai.com/v1",
    key: process.env.OPENAI_API_KEY,
    model: process.env.OPENAI_MODEL || "gpt-4o-mini",
  },
  deepseek: {
    baseURL: process.env.DEEPSEEK_BASE_URL || "https://api.deepseek.com/v1",
    key: process.env.DEEPSEEK_API_KEY,
    model: process.env.DEEPSEEK_MODEL || "deepseek-chat",
  },
  openrouter: {
    baseURL: "https://openrouter.ai/api/v1",
    key: process.env.OPENROUTER_API_KEY,
    model: process.env.OPENROUTER_MODEL || "openai/gpt-4o-mini",
  },
};

const ORDER = (process.env.AI_PROVIDERS || "openai")
  .split(",").map(s => s.trim()).filter(Boolean);

const MIN_GAP = Number(process.env.OPENAI_MIN_GAP_MS || 1200);
const MAX_TOK = Number(process.env.OPENAI_MAX_TOKENS || 350);

let lastCallAt = 0;
const sleep = (ms)=>new Promise(r=>setTimeout(r,ms));

async function callOne(provider, messages){
  const p = cfg[provider];
  if (!p?.key) throw new Error(`No key for provider ${provider}`);
  const client = new OpenAI({ apiKey: p.key, baseURL: p.baseURL });

  // معدل بسيط لتقليل 429
  const now = Date.now();
  const wait = Math.max(0, lastCallAt + MIN_GAP - now);
  if (wait) await sleep(wait);
  lastCallAt = Date.now();

  return client.chat.completions.create({
    model: p.model,
    messages,
    max_tokens: MAX_TOK,
  });
}

/** طلب مع Fallback + Backoff */
export async function aiReply(messages){
  const errors = [];
  for (const provider of ORDER){
    for (let attempt = 0; attempt < 3; attempt++){
      try {
        const res = await callOne(provider, messages);
        const content = res.choices?.[0]?.message?.content?.trim() || "";
        return { provider, content };
      } catch (err){
        const status = err?.status || err?.response?.status;
        errors.push({ provider, attempt, status, msg: err?.message });
        if (status === 429 || (status >= 500 && status < 600)){
          const backoff = Math.min(8000, 1000 * (2 ** attempt)) + Math.random()*300;
          await sleep(backoff);
          continue;
        }
        break; // خطأ نهائي → جرّب مزوّد تاني
      }
    }
  }
  const e = new Error("All providers failed");
  e.details = errors;
  throw e;
}
