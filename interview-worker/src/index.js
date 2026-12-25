// "Interview me" assistant for sathish-26-ai.github.io.
// The page does speech in and out with the browser's own Web Speech API and posts
// the text here. This Worker checks limits, asks a free Workers AI model, and
// returns a short answer about Sathish. No API keys: Workers AI is a binding.
import { DurableObject } from "cloudflare:workers";
import { SYSTEM_PROMPT, GREETING } from "./prompt.js";
import { settings, allowedOrigins, cleanMessages, answerText, admit, limitMessage, hashVisitor,
  twinSettings, normalPhone, cleanName, randomId, twinRequest, twinStatus, twinLeads, twinMessage, twinUse, twinVerified,
  vapiToken, sha256hex } from "./core.js";
import ADMIN_PAGE from "./admin-page.js";
import { ttsSettings, ttsAllow, toBase64 } from "./core.js";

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
  async twinUse(args) { return twinUse(this.ctx.storage, args); }
  async twinVerified(args) { return twinVerified(this.ctx.storage, { ...args, now: Date.now() }); }
  async twinStatus(args) { return twinStatus(this.ctx.storage, { ...args, now: Date.now() }); }
  async twinLeads(s) { return twinLeads(this.ctx.storage, Date.now(), s); }
  // The "tts" instance counts spoken characters and keeps the greeting's audio.
  async ttsAllow(args) { return ttsAllow(this.ctx.storage, { ...args, now: Date.now() }); }
  async getGreeting(key) { return this.ctx.storage.get("greet:" + key); }
  async putGreeting(key, b64) { await this.ctx.storage.put("greet:" + key, b64); }
}

// Optional heads-up to Sathish when a new number comes in: an email from his own Apps Script (free).
async function notifySathish(env, lead) {
  if (!env.APPS_SCRIPT_URL || !env.NOTIFY_EMAIL) return;
  const text = `New AI twin request.\n\nName: ${lead.name || "(not given)"}\nCompany: ${lead.company || "(not given)"}\nPhone: ${lead.phone}\n\nThey're getting a code on WhatsApp now. See every request on your admin page (/twin/admin on the Worker).`;
  await fetch(env.APPS_SCRIPT_URL, { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ secret: env.APPS_SCRIPT_SECRET, to: env.NOTIFY_EMAIL, subject: "AI twin: new request", text }) });
}

// Twilio Verify on Sathish's own account: sends and checks the code. API key pair if set, else Account SID + Auth Token.
async function verifyApi(env, path, form) {
  if (env.TEST_VERIFY === "fake") { // local tests only
    if (path.endsWith("VerificationCheck")) return { status: form.Code === "123456" ? "approved" : "pending" };
    return { status: "pending" };
  }
  const user = env.TWILIO_API_KEY_SID || env.TWILIO_ACCOUNT_SID, pass = env.TWILIO_API_KEY_SECRET || env.TWILIO_AUTH_TOKEN;
  const r = await fetch(`https://verify.twilio.com/v2/Services/${env.TWILIO_VERIFY_SERVICE_SID}/${path}`, {
    method: "POST",
    headers: { authorization: "Basic " + btoa(`${user}:${pass}`), "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(form),
  });
  const b = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(`verify ${r.status} ${b.code || ""}`), { code: b.code, status: r.status });
  return b;
}
const verifyReady = (env) => env.TEST_VERIFY === "fake" ||
  !!(env.TWILIO_VERIFY_SERVICE_SID && (env.TWILIO_API_KEY_SID || env.TWILIO_ACCOUNT_SID) && (env.TWILIO_API_KEY_SECRET || env.TWILIO_AUTH_TOKEN));
const sendCode = (env, phone, channel) => verifyApi(env, "Verifications", { To: phone, Channel: channel === "sms" ? "sms" : "whatsapp" });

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
    return new Response("Not found", { status: 404 });
  }

  if (request.method !== "POST") return new Response("Use POST", { status: 405, headers });
  if (!allowedOrigins(env).includes(origin)) return Response.json({ error: "Not allowed from this site." }, { status: 403 });
  const b = await readBody();
  if (!b) return json({ error: "That request didn't look right." }, 400);

  if (url.pathname === "/twin/request") {
    if (!env.ADMIN_KEY || !verifyReady(env)) return json({ error: "My AI twin isn't switched on yet." }, 503);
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
    const channel = b.channel === "sms" ? "sms" : "whatsapp";
    try { await sendCode(env, phone, channel); } catch (e) {
      console.log("verify send failed", String(e));
      return json({ ok: true, id, secret, sent: false, error: channel === "whatsapp"
        ? "I couldn't send a WhatsApp code to that number. Try a text message instead."
        : "I couldn't send a code to that number. Please check it and try again." });
    }
    if (ctx) ctx.waitUntil(notifySathish(env, lead).catch((e) => console.log("notify failed", String(e))));
    return json({ ok: true, id, secret, sent: true, channel });
  }
  if (url.pathname === "/twin/resend") {
    if (!verifyReady(env)) return json({ error: "My AI twin isn't switched on yet." }, 503);
    if (typeof b.id !== "string" || typeof b.secret !== "string") return json({ error: twinMessage("missing") }, 400);
    const use = await stub.twinUse({ id: b.id, secretHash: await sha256hex(salt + b.secret), kind: "send", max: 3 });
    if (!use.ok) return json({ error: twinMessage(use.why) }, 429);
    const channel = b.channel === "sms" ? "sms" : "whatsapp";
    try { await sendCode(env, use.lead.phone, channel); } catch (e) {
      console.log("verify resend failed", String(e));
      return json({ error: "I couldn't send a code to that number. Please check it and try again." }, 502);
    }
    return json({ ok: true, sent: true, channel });
  }
  if (url.pathname === "/twin/verify") {
    if (!verifyReady(env)) return json({ error: "My AI twin isn't switched on yet." }, 503);
    if (typeof b.id !== "string" || typeof b.secret !== "string") return json({ error: twinMessage("missing") }, 400);
    const code = String(b.code || "").replace(/\D/g, "");
    if (code.length < 4 || code.length > 10) return json({ error: "Enter the code from WhatsApp or your text message." }, 400);
    const use = await stub.twinUse({ id: b.id, secretHash: await sha256hex(salt + b.secret), kind: "try", max: 5 });
    if (!use.ok) return json({ error: twinMessage(use.why) }, 429);
    let check;
    try { check = await verifyApi(env, "VerificationCheck", { To: use.lead.phone, Code: code }); } catch (e) {
      console.log("verify check failed", String(e));
      return json({ error: e.status === 404 ? "That code has expired. Ask for a new one." : "I couldn't check that code just now. Please try again." }, 400);
    }
    if (check.status !== "approved") return json({ error: "That code isn't right. Please check it and try again." }, 400);
    await stub.twinVerified({ id: b.id, s });
    return json({ status: "approved" });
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

// Natural voice: Deepgram Aura on Workers AI. Returns base64 MP3, or null (the page then uses the browser voice).
async function speak(env, text) {
  const t = ttsSettings(env);
  if (env.TEST_TTS === "fake") return toBase64(new TextEncoder().encode("ID3fake-mp3:" + text.slice(0, 20))); // local tests only
  const out = await env.AI.run(t.model, { text, speaker: t.speaker, encoding: "mp3" });
  const buf = out instanceof ReadableStream ? await new Response(out).arrayBuffer()
    : out && out.audio ? Uint8Array.from(atob(out.audio), (c) => c.charCodeAt(0)).buffer
    : out instanceof ArrayBuffer ? out : null;
  return buf && buf.byteLength > 100 ? toBase64(buf) : null;
}

async function spokenAnswer(env, text, visitor) {
  const t = ttsSettings(env);
  if (!t.on) return null;
  try {
    const ok = await env.GUARD.get(env.GUARD.idFromName("tts")).ttsAllow({ visitor, chars: text.length, s: t });
    return ok ? await speak(env, text) : null;
  } catch (err) {
    console.log("tts failed", String(err));
    return null;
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
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin") || "";
    const okOrigin = allowedOrigins(env).includes(origin);
    const headers = okOrigin ? cors(origin) : {};

    if (request.method === "OPTIONS") return new Response(null, { status: okOrigin ? 204 : 403, headers });
    if (url.pathname === "/health") return Response.json({ ok: true, greeting: GREETING }, { headers });
    if (url.pathname.startsWith("/twin/")) return twin(request, env, url, origin, headers, ctx);
    if (url.pathname === "/greeting.mp3") {
      // Same text every time, so it's made once and kept: no daily cost after the first visit.
      const t = ttsSettings(env), key = (await sha256hex(t.model + t.speaker + GREETING)).slice(0, 16);
      const stub = env.GUARD.get(env.GUARD.idFromName("tts"));
      let b64 = await stub.getGreeting(key);
      if (!b64 && t.on) {
        try { b64 = await speak(env, GREETING); if (b64) await stub.putGreeting(key, b64); } catch (e) { console.log("greeting tts failed", String(e)); }
      }
      if (!b64) return new Response("No audio", { status: 404, headers });
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      return new Response(bytes, { headers: { ...headers, "content-type": "audio/mpeg", "cache-control": "public, max-age=86400" } });
    }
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
      const audio = body.voice === true ? await spokenAnswer(env, answer, visitor) : null;
      return Response.json(audio ? { answer, audio } : { answer }, { headers });
    } catch (err) {
      console.log("ask failed", String(err));
      return Response.json(
        { error: "I can't answer right now. Please try again later, or reach Sathish on LinkedIn." },
        { status: 503, headers },
      );
    }
  },
};
