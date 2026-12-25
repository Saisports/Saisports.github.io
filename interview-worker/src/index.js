// "Interview me" assistant for sathish-26-ai.github.io.
// The page does speech in and out with the browser's own Web Speech API and posts
// the text here. This Worker checks limits, asks a free Workers AI model, and
// returns a short answer about Sathish. No API keys: Workers AI is a binding.
import { DurableObject } from "cloudflare:workers";
import { SYSTEM_PROMPT, GREETING } from "./prompt.js";
import { settings, allowedOrigins, cleanMessages, answerText, admit, limitMessage, hashVisitor,
  twinSettings, normalPhone, cleanName, randomId, twinRequest, twinDecide, twinStatus, twinLeads, twinMessage,
  vapiToken, sha256hex } from "./core.js";
import ADMIN_PAGE from "./admin-page.js";

// Gemma 4 can spend its whole answer on reasoning and return nothing, so Llama 3.3 70B is the default.
const MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
const FALLBACK_MODEL = "@cf/meta/llama-3.1-8b-instruct-fp8-fast";

// One instance keeps the counters for the whole site.
export class Guard extends DurableObject {
  async admit(visitor, s) {
    return admit(this.ctx.storage, visitor, Date.now(), s);
  }
  // The AI twin uses its own instance ("twin"), so the daily reset above never touches its saved numbers.
  async twinRequest(args) { return twinRequest(this.ctx.storage, { ...args, now: Date.now() }); }
  async twinDecide(args) { return twinDecide(this.ctx.storage, { ...args, now: Date.now() }); }
  async twinStatus(args) { return twinStatus(this.ctx.storage, { ...args, now: Date.now() }); }
  async twinLeads(s) { return twinLeads(this.ctx.storage, Date.now(), s); }
}

// Optional heads-up to Sathish when a new number comes in: an email from his own Apps Script (free).
async function notifySathish(env, lead) {
  if (!env.APPS_SCRIPT_URL || !env.NOTIFY_EMAIL) return;
  const text = `New AI twin request.\n\nName: ${lead.name || "(not given)"}\nCompany: ${lead.company || "(not given)"}\nPhone: ${lead.phone}\n\nCheck it on WhatsApp, then approve it on your admin page (/twin/admin on the Worker).`;
  await fetch(env.APPS_SCRIPT_URL, { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ secret: env.APPS_SCRIPT_SECRET, to: env.NOTIFY_EMAIL, subject: "AI twin: new request to approve", text }) });
}

async function twin(request, env, url, origin, headers, ctx) {
  const s = twinSettings(env);
  const stub = env.GUARD.get(env.GUARD.idFromName("twin"));
  const salt = env.TWIN_SALT || env.VISITOR_SALT || "twin";
  const json = (b, status = 200) => Response.json(b, { status, headers });
  const readBody = async () => { try { return JSON.parse((await request.text()).slice(0, 2000)); } catch { return null; } };

  // Sathish's admin page and its API. Same origin, key in an Authorization header, never in the URL.
  if (url.pathname === "/twin/admin") {
    return new Response(ADMIN_PAGE, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store",
      "x-robots-tag": "noindex", "referrer-policy": "no-referrer" } });
  }
  if (url.pathname.startsWith("/twin/admin/")) {
    if (!env.ADMIN_KEY || (request.headers.get("Authorization") || "") !== `Bearer ${env.ADMIN_KEY}`) {
      return Response.json({ error: "Wrong admin key." }, { status: 401 });
    }
    if (url.pathname === "/twin/admin/list") return Response.json({ leads: await stub.twinLeads(s) }, { headers: { "cache-control": "no-store" } });
    if (url.pathname === "/twin/admin/decide" && request.method === "POST") {
      const b = await readBody();
      if (!b || typeof b.id !== "string") return Response.json({ error: "Missing request." }, { status: 400 });
      return Response.json(await stub.twinDecide({ id: b.id, approve: b.approve === true, s }));
    }
    return new Response("Not found", { status: 404 });
  }

  if (request.method !== "POST") return new Response("Use POST", { status: 405, headers });
  if (!allowedOrigins(env).includes(origin)) return Response.json({ error: "Not allowed from this site." }, { status: 403 });
  const b = await readBody();
  if (!b) return json({ error: "That request didn't look right." }, 400);

  if (url.pathname === "/twin/request") {
    if (!env.ADMIN_KEY) return json({ error: "My AI twin isn't switched on yet." }, 503);
    if (b.website) return json({ ok: true, id: randomId(), secret: randomId() }); // honeypot: bots fill the hidden field
    const phone = normalPhone(b.phone);
    if (!phone) return json({ error: "Please enter your WhatsApp number with the country code, like +1 415 555 0100." }, 400);
    if (b.consent !== true) return json({ error: "Please tick the box so Sathish can contact you on WhatsApp." }, 400);
    const ip = request.headers.get("CF-Connecting-IP") || "unknown";
    const visitor = await hashVisitor(ip, new Date().toISOString().slice(0, 10), salt);
    const id = randomId(), secret = randomId();
    const lead = { phone, name: cleanName(b.name), company: cleanName(b.company) };
    const gate = await stub.twinRequest({ ...lead, visitor, secretHash: await sha256hex(salt + secret), id, s });
    if (!gate.ok) return json({ error: twinMessage(gate.why) }, 429);
    if (ctx) ctx.waitUntil(notifySathish(env, lead).catch((e) => console.log("notify failed", String(e))));
    return json({ ok: true, id, secret });
  }
  if (url.pathname === "/twin/status") {
    if (typeof b.id !== "string" || typeof b.secret !== "string") return json({ error: twinMessage("missing") }, 400);
    const start = b.start === true;
    if (start && !(env.VAPI_PRIVATE_KEY && env.VAPI_ORG_ID && env.VAPI_TWIN_ASSISTANT_ID)) {
      return json({ error: "My AI twin isn't switched on yet." }, 503);
    }
    const st = await stub.twinStatus({ id: b.id, secretHash: await sha256hex(salt + b.secret), start });
    if (!st.ok) return json({ error: twinMessage(st.why) }, 404);
    if (st.status !== "start") return json({ status: st.status });
    const token = await vapiToken({ privateKey: env.VAPI_PRIVATE_KEY, orgId: env.VAPI_ORG_ID,
      assistantId: env.VAPI_TWIN_ASSISTANT_ID, origin, now: Date.now(), minutes: 10 });
    return json({ status: "start", token, assistantId: env.VAPI_TWIN_ASSISTANT_ID });
  }
  return new Response("Not found", { status: 404 });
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
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin") || "";
    const okOrigin = allowedOrigins(env).includes(origin);
    const headers = okOrigin ? cors(origin) : {};

    if (request.method === "OPTIONS") return new Response(null, { status: okOrigin ? 204 : 403, headers });
    if (url.pathname === "/health") return Response.json({ ok: true, greeting: GREETING }, { headers });
    if (url.pathname.startsWith("/twin/")) return twin(request, env, url, origin, headers, ctx);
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
