// "Interview me" assistant for sathish-26-ai.github.io.
// The page does speech in and out with the browser's own Web Speech API and posts
// the text here. This Worker checks limits, asks a free Workers AI model, and
// returns a short answer about Sathish. No API keys: Workers AI is a binding.
import { DurableObject } from "cloudflare:workers";
import { SYSTEM_PROMPT, GREETING } from "./prompt.js";
import { settings, allowedOrigins, cleanMessages, answerText, admit, limitMessage, hashVisitor } from "./core.js";

// Gemma 4 can spend its whole answer on reasoning and return nothing, so Llama 3.3 70B is the default.
const MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
const FALLBACK_MODEL = "@cf/meta/llama-3.1-8b-instruct-fp8-fast";

// One instance keeps the counters for the whole site.
export class Guard extends DurableObject {
  async admit(visitor, s) {
    return admit(this.ctx.storage, visitor, Date.now(), s);
  }
}

const cors = (origin) => ({
  "Access-Control-Allow-Origin": origin,
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "content-type",
  "Access-Control-Max-Age": "86400",
  Vary: "Origin",
});

async function ask(env, messages, s) {
  const input = { messages: [{ role: "system", content: SYSTEM_PROMPT }, ...messages], temperature: 0.3 };
  if (env.TEST_AI === "echo") {
    // Local tests only: never set in wrangler.toml.
    return `Echo: ${messages.length} message(s). Last: ${messages[messages.length - 1].content}`;
  }
  if (env.TEST_AI === "empty-then-fallback") {
    // Local tests only: the stand-in for a model that returns no text.
    const fake = { run: async (m) => (m === (env.FALLBACK_MODEL || FALLBACK_MODEL) ? { response: "Fallback answer." } : { choices: [{ message: { content: null } }] }) };
    env = { ...env, AI: fake };
  }
  const model = env.MODEL || MODEL;
  try {
    const first = answerText(await env.AI.run(model, { ...input, max_tokens: s.maxAnswerTokens }));
    if (first) return first;
    console.log("primary model gave an empty answer", model);
  } catch (err) {
    console.log("primary model failed", model, String(err));
  }
  // An empty answer falls back too, not only an error.
  return answerText(await env.AI.run(env.FALLBACK_MODEL || FALLBACK_MODEL, { ...input, max_tokens: 200 }));
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin") || "";
    const okOrigin = allowedOrigins(env).includes(origin);
    const headers = okOrigin ? cors(origin) : {};

    if (request.method === "OPTIONS") return new Response(null, { status: okOrigin ? 204 : 403, headers });
    if (url.pathname === "/health") return Response.json({ ok: true, greeting: GREETING }, { headers });
    if (url.pathname !== "/ask") return new Response("Not found", { status: 404 });
    if (request.method !== "POST") return new Response("Use POST", { status: 405, headers });
    // Browsers always send Origin on a cross-site POST, so this keeps other sites from using the line.
    if (!okOrigin) return Response.json({ error: "Not allowed from this site." }, { status: 403 });

    const raw = await request.text();
    if (raw.length > 8000) return Response.json({ error: "That request is too long." }, { status: 413, headers });
    let body;
    try { body = JSON.parse(raw); } catch { return Response.json({ error: "That request didn't look right." }, { status: 400, headers }); }
    const s = settings(env);
    const clean = cleanMessages(body, s);
    if (clean.error) return Response.json({ error: clean.error }, { status: 400, headers });

    const ip = request.headers.get("CF-Connecting-IP") || "unknown";
    const visitor = await hashVisitor(ip, new Date().toISOString().slice(0, 10), env.VISITOR_SALT || "");
    const gate = await env.GUARD.get(env.GUARD.idFromName("site")).admit(visitor, s);
    if (!gate.ok) return Response.json({ error: limitMessage(gate), limit: gate.why }, { status: 429, headers });

    try {
      const answer = await ask(env, clean.messages, s);
      if (!answer) throw new Error("empty answer");
      return Response.json({ answer }, { headers });
    } catch (err) {
      console.log("ask failed", String(err));
      return Response.json(
        { error: "I can't answer right now. Please try again later, or reach Sathish on LinkedIn." },
        { status: 503, headers },
      );
    }
  },
};
